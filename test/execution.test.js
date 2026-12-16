import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolsService, { assertObjectJsonSchema, validateJsonSchemaValue } from '@deepseek-ai/dsh-tools'
import * as nativeExecutor from '@deepseek-ai/dsh-tool-executor-native'
import * as supervisor from '../src/index.js'
import { normalizeConfig, preparePlan } from '../src/plan.js'
import { executePlan, WORK_REPORT_SCHEMA } from '../src/execution.js'
import { REVIEW_REPORT_SCHEMA } from '../src/review.js'

const roleInput = {
  leadProvider: 'gateway-a',
  leadModel: 'strong',
  workers: [
    { id: 'code', provider: 'gateway-a', model: 'small-code' },
    { id: 'research', provider: 'gateway-b', model: 'small-research' },
  ],
}
const task = {
  title: '实现',
  instruction: '根据需求完成代码',
  scope: 'src/calc.js',
  criteria: '函数和测试符合约定',
  worker: 'code',
}
const input = {
  goal: '完成计算模块',
  acceptance: '实现与资料一致',
  tasks: [task, { ...task, title: '验证', worker: 'research', scope: 'test/calc.test.js' }],
}
const plan = preparePlan(input, normalizeConfig({ ...roleInput, maxRevisions: 0 }))
const firstReport = { summary: '已实现中文计算函数', deliverables: ['src/calc.js'], verification: ['测试通过'], blockers: [] }
const secondReport = { ...firstReport, summary: '完成资料检查', deliverables: ['test/calc.test.js'] }
const pass = { decision: 'approved', summary: '独立检查通过', issues: [], evidence: ['复核产物及边界测试'] }
const revise = { decision: 'revise', summary: '边界处理需要改进', issues: ['空输入测试失败'], evidence: ['检查边界行为'] }
const complete = report => ({ stopReason: 'completed', output: [], structured: report })
const deferred = () => {
  let resolve
  let reject
  const promise = new Promise((a, b) => { resolve = a; reject = b })
  return { promise, resolve, reject }
}
const parallelInput = {
  ...input,
  tasks: [
    { ...task, parallelGroup: 'independent', readPaths: ['docs/spec.md'], writePaths: ['src/calc.js'] },
    { ...input.tasks[1], parallelGroup: 'independent', readPaths: ['docs/spec.md'], writePaths: ['test/fixtures.js'] },
    { ...task, title: '整合', scope: 'src/index.js' },
  ],
}
const parallelPlan = preparePlan(parallelInput, normalizeConfig(roleInput))

/**
 * The injected model-execution boundary stands in for external model calls.
 * Its methods match the inspected, pinned DSH 0.2.2-rc.5 runtime contracts.
 * The tool registration/argument/output schema still uses the real SDK.
 */
function fixture({
  routes = [...roleInput.workers, { provider: 'gateway-a', model: 'strong' }],
  current = { provider: 'gateway-a', model: 'strong' },
  depth = 1, root = true,
  outcomes = [complete(firstReport), complete(pass), complete(secondReport), complete(pass), complete(pass)],
  invalidModel = null, unsupported = false, inheritedContext = false,
  onStart, onDispose, onResult,
} = {}) {
  const events = []
  const requests = []
  const parent = {
    id: 'lead-test',
    session: { requestHeader: () => ({ config: current }) },
    options: { provider: 'ignored-created-provider', model: 'ignored-created-model' },
  }
  const ctx = {
    subagents: {
      rootOf: () => root ? parent : {},
      resolveMaxDepth: () => depth,
      getProvider: name => {
        assert.equal(name, 'spawn')
        return {
          prepareContinuable() {},
          inheritsParentContext: inheritedContext,
          capabilities: { agentOptions: true, outputSchema: !unsupported, depthLimit: true },
        }
      },
      async startActivation(spec) {
        requests.push(spec)
        const index = requests.length
        events.push(`start:${index}`)
        onStart?.(spec)
        const response = outcomes[index - 1]
        return {
          childId: `child-${index}`,
          get result() {
            onResult?.(index)
            return response instanceof Error ? Promise.reject(response) : Promise.resolve(response)
          },
          async dispose() { events.push(`dispose:${index}`); await onDispose?.(index) },
        }
      },
    },
    sessionProjections: {
      stateOf(session, key) {
        assert.equal(session, parent.session)
        assert.equal(key, 'subagentModelSelectionPolicy')
        return routes
      },
    },
    llm: {
      async resolveCallConfig(route, signal) {
        assert.equal(signal.aborted, false)
        events.push(`resolve:${route.model}`)
        if (route.model === invalidModel) throw new Error('unavailable route')
        return route
      },
    },
  }
  return { ctx, parent, events, requests }
}

test('native delegation uses different routes, caller delivery and reviewed serial handoff', async () => {
  const f = fixture()
  const signal = new AbortController().signal
  const result = await executePlan(f.ctx, f.parent, plan, signal)
  assert.equal(result.status, 'approved')
  assert.equal(result.reviewRequired, false)
  assert.deepEqual(f.events, [
    'resolve:small-code', 'resolve:small-research', 'resolve:strong',
    'start:1', 'dispose:1', 'start:2', 'dispose:2',
    'start:3', 'dispose:3', 'start:4', 'dispose:4', 'start:5', 'dispose:5',
  ])
  assert.equal(result.tasks[0].sessionId, 'child-1')
  assert.equal(result.tasks[0].reviewSessionId, 'child-2')
  assert.equal(result.tasks[1].sessionId, 'child-3')
  assert.equal(result.tasks[1].reviewSessionId, 'child-4')
  assert.equal(result.integration.reviewSessionId, 'child-5')
  assert.deepEqual(f.requests[0].agentOptions, { provider: 'gateway-a', model: 'small-code', reasoningEffort: undefined })
  assert.equal(f.requests[1].agentOptions.model, 'strong')
  assert.equal(f.requests[2].agentOptions.provider, 'gateway-b')
  assert.equal(f.requests[0].provider, 'spawn')
  assert.equal(f.requests[0].delivery, 'caller')
  assert.equal(f.requests[0].parent, f.parent)
  assert.equal(f.requests[0].signal, signal)
  assert.equal(f.requests[0].maxDepth, 1)
  assert.deepEqual(f.requests[0].outputSchema, WORK_REPORT_SCHEMA)
  assert.deepEqual(f.requests[1].outputSchema, REVIEW_REPORT_SCHEMA)
  assert.match(f.requests[1].prompt[0].text, /independent senior reviewer/)
  assert.match(f.requests[1].prompt[0].text, /已实现中文计算函数/)
  assert.match(f.requests[2].prompt[0].text, /src\/calc\.js/)
  assert.match(f.requests[2].prompt[0].text, /独立检查通过/)
  assert.match(f.requests[4].prompt[0].text, /final integration audit/)
  assert.match(f.requests[4].prompt[0].text, /test\/calc\.test\.js/)
  assert.deepEqual(result.tasks[0].report, firstReport)
  assert.deepEqual(result.tasks[0].review, pass)
})

test('independent workers really overlap; no review or next batch until every sibling settles and reviews pass', { timeout: 3000 }, async () => {
  const w1 = deferred(), w2 = deferred(), bothStarted = deferred(), secondDisposed = deferred()
  const finishSecondCleanup = deferred(), thirdReport = { ...firstReport, summary: 'integration implementation' }
  const f = fixture({
    outcomes: [w1.promise, w2.promise, complete(pass), complete(pass), complete(thirdReport), complete(pass), complete(pass)],
    onResult(index) { if (index === 2) bothStarted.resolve() },
    onDispose(index) {
      if (index === 2) { secondDisposed.resolve(); return finishSecondCleanup.promise }
    },
  })
  const resultPromise = executePlan(f.ctx, f.parent, parallelPlan, new AbortController().signal)
  try {
    await bothStarted.promise
    assert.equal(f.requests.length, 2)
    assert.ok(f.requests.every(r => r.outputSchema === WORK_REPORT_SCHEMA))
    const data = f.requests.map(r => JSON.parse(r.prompt[0].text.split('Plan data (JSON):\n')[1]))
    assert.deepEqual(data.map(d => d.previousHandoffs), [[], []])
    assert.deepEqual(data[0].task.writePaths, ['src/calc.js'])
    w2.resolve(complete(secondReport))
    await secondDisposed.promise
    w1.resolve(complete(firstReport))
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(f.requests.length, 2, 'must wait for delayed sibling cleanup too')
    finishSecondCleanup.resolve()
    const result = await resultPromise
    assert.equal(result.status, 'approved')
    assert.deepEqual(result.tasks.map(row => [row.id, row.batchId, row.sessionId, row.reviewSessionId]), [
      ['task-1', 'batch-1', 'child-1', 'child-3'], ['task-2', 'batch-1', 'child-2', 'child-4'],
      ['task-3', 'batch-2', 'child-5', 'child-6'],
    ])
    const laterData = JSON.parse(f.requests[4].prompt[0].text.split('Plan data (JSON):\n')[1])
    assert.deepEqual(laterData.previousHandoffs.map(h => h.taskId), ['task-1', 'task-2'])
    assert.equal(result.integration.reviewSessionId, 'child-7')
  } finally {
    w1.resolve(complete(firstReport)); w2.resolve(complete(secondReport)); finishSecondCleanup.resolve()
    await resultPromise.catch(() => {})
  }
})

test('batch split enforces the cap, waits for review/revision and preserves handoff order', async () => {
  const grouped = { ...parallelInput, tasks: [
    ...parallelInput.tasks.slice(0, 2), { ...parallelInput.tasks[0], writePaths: ['src/third.js'] },
  ] }
  const configured = preparePlan(grouped, normalizeConfig(roleInput))
  const f = fixture({ outcomes: [
    complete(firstReport), complete(secondReport), complete(revise), complete(firstReport), complete(pass), complete(pass),
    complete(firstReport), complete(pass), complete(pass),
  ] })
  const result = await executePlan(f.ctx, f.parent, configured, new AbortController().signal)
  assert.equal(result.status, 'approved')
  assert.equal(result.maxParallel, 2)
  assert.deepEqual(result.batches.map(b => b.taskIds), [['task-1', 'task-2'], ['task-3']])
  assert.deepEqual(f.requests.map(r => r.agentOptions.model), [
    'small-code', 'small-research', 'strong', 'small-code', 'strong', 'strong', 'small-code', 'strong', 'strong',
  ])
  assert.equal(result.tasks[0].attempts.length, 2)
  assert.match(f.requests[3].prompt[0].text, /revisionFeedback/)
  assert.match(f.requests[3].prompt[0].text, /writePaths/)
  assert.deepEqual(result.tasks.map(r => r.id), ['task-1', 'task-2', 'task-3'])
  assert.ok(f.events.indexOf('dispose:6') < f.events.indexOf('start:7'))
  const serial = preparePlan(grouped, normalizeConfig({ ...roleInput, maxParallel: 1 }))
  const sequential = fixture({ outcomes: [
    complete(firstReport), complete(pass), complete(secondReport), complete(pass), complete(firstReport), complete(pass), complete(pass),
  ] })
  assert.equal((await executePlan(sequential.ctx, sequential.parent, serial, new AbortController().signal)).status, 'approved')
  assert.ok(sequential.events.indexOf('dispose:1') < sequential.events.indexOf('start:2'))
})

test('maximum configured concurrency is four and larger groups split without oversubscribing', async () => {
  const grouped = { ...parallelInput, tasks: Array.from({ length: 5 }, (_, i) => ({
    ...parallelInput.tasks[0], writePaths: [`src/independent-${i}.js`],
  })) }
  const configured = preparePlan(grouped, normalizeConfig({ ...roleInput, maxParallel: 4 }))
  let active = 0, peak = 0
  const f = fixture({
    outcomes: [
      ...Array(4).fill(complete(firstReport)), ...Array(4).fill(complete(pass)),
      complete(firstReport), complete(pass), complete(pass),
    ],
    onStart() { peak = Math.max(peak, ++active) },
    onDispose() { active-- },
  })
  const result = await executePlan(f.ctx, f.parent, configured, new AbortController().signal)
  assert.equal(result.status, 'approved')
  assert.equal(peak, 4)
  assert.equal(active, 0)
  assert.deepEqual(result.batches.map(b => b.taskIds.length), [4, 1])
  assert.equal(f.requests.length, 11)
})

test('conflicting declaration or unavailable route prevents the entire plan from starting', async () => {
  const f = fixture()
  const bad = structuredClone(parallelPlan)
  bad.tasks[1].readPaths = ['SRC']
  // Even a forged precomputed schedule cannot bypass declaration checks.
  bad.batches = [{ id: 'bad', taskIds: ['task-1'] }]
  await assert.rejects(executePlan(f.ctx, f.parent, bad, new AbortController().signal), /Parallel scope conflict/)
  assert.equal(f.requests.length, 0)
  const laterConflict = structuredClone(parallelPlan)
  laterConflict.tasks.reverse()
  laterConflict.tasks[1].readPaths = ['src']
  await assert.rejects(executePlan(f.ctx, f.parent, laterConflict, new AbortController().signal), /Parallel scope conflict/)
  assert.equal(f.requests.length, 0)
  const denied = fixture({ invalidModel: 'small-research' })
  await assert.rejects(executePlan(denied.ctx, denied.parent, parallelPlan, new AbortController().signal), /unavailable route/)
  assert.equal(denied.requests.length, 0)
})

const autoRoles = {
  ...roleInput,
  workers: [
    { ...roleInput.workers[0], capabilities: ['coding'], maxDifficulty: 'simple', priority: 10 },
    { ...roleInput.workers[1], capabilities: ['research', 'coding'], maxDifficulty: 'standard', priority: 20 },
  ],
}
const autoInput = {
  ...parallelInput,
  tasks: [
    { ...parallelInput.tasks[0], worker: 'auto', taskType: 'coding', difficulty: 'simple' },
    { ...parallelInput.tasks[1], worker: 'auto', taskType: 'research', difficulty: 'standard' },
    { ...parallelInput.tasks[2], worker: 'auto', taskType: 'coding', difficulty: 'standard' },
  ],
}

test('auto-routed workers are used by native execution, with same-worker revision and unchanged independent reviewer', async () => {
  const configured = preparePlan(autoInput, normalizeConfig(autoRoles))
  const f = fixture({ outcomes: [
    complete(firstReport), complete(secondReport), complete(revise), complete(firstReport), complete(pass), complete(pass),
    complete(secondReport), complete(pass), complete(pass),
  ] })
  const result = await executePlan(f.ctx, f.parent, configured, new AbortController().signal)
  assert.equal(result.status, 'approved')
  assert.deepEqual(result.tasks.map(t => t.worker.id), ['code', 'research', 'research'])
  assert.deepEqual(result.tasks.map(t => t.routing), configured.tasks.map(t => t.routing))
  assert.deepEqual(f.requests.map(r => r.agentOptions.model), [
    'small-code', 'small-research', 'strong', 'small-code', 'strong', 'strong', 'small-research', 'strong', 'strong',
  ])
  assert.match(f.requests[0].prompt[0].text, /"taskType": "coding"/)
  assert.match(f.requests[3].prompt[0].text, /"difficulty": "simple"/)
  assert.match(f.requests[4].prompt[0].text, /"taskType": "coding"/)
  assert.equal(result.tasks[0].attempts.length, 2)
})

test('unavailable or unauthorized auto-selected Worker fails preflight without fallback even if another candidate is authorized', async () => {
  const configured = preparePlan({ ...autoInput, tasks: [autoInput.tasks[0]] }, normalizeConfig(autoRoles))
  assert.deepEqual(configured.tasks[0].routing.eligibleWorkers, ['code', 'research'])
  const unavailable = fixture({ invalidModel: 'small-code' })
  await assert.rejects(executePlan(unavailable.ctx, unavailable.parent, configured, new AbortController().signal), /unavailable route/)
  assert.equal(unavailable.requests.length, 0)
  assert.deepEqual(unavailable.events, ['resolve:small-code'])
  const denied = fixture({ routes: [roleInput.workers[1], { provider: 'gateway-a', model: 'strong' }] })
  await assert.rejects(executePlan(denied.ctx, denied.parent, configured, new AbortController().signal), /not authorized/)
  assert.equal(denied.requests.length, 0)
  assert.deepEqual(denied.events, [])
  const authorizedWithoutOtherCandidate = fixture({
    routes: [roleInput.workers[0], { provider: 'gateway-a', model: 'strong' }],
    outcomes: [complete(firstReport), complete(pass), complete(pass)],
  })
  assert.equal((await executePlan(authorizedWithoutOtherCandidate.ctx, authorizedWithoutOtherCandidate.parent, configured, new AbortController().signal)).status, 'approved')
})

test('worker failure waits for in-flight peer and keeps the peer candidate unapproved', { timeout: 3000 }, async () => {
  const peer = deferred(), firstDisposed = deferred()
  const secret = 'sk-' + 'fakecredentialonlyfortests12345'
  const f = fixture({
    outcomes: [complete({ ...firstReport, summary: secret }), peer.promise],
    onDispose(index) { if (index === 1) firstDisposed.resolve() },
  })
  let done = false
  const resultPromise = executePlan(f.ctx, f.parent, parallelPlan, new AbortController().signal).then(v => { done = true; return v })
  try {
    await firstDisposed.promise
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(done, false)
    assert.equal(f.requests.length, 2)
    peer.resolve(complete(secondReport))
    const result = await resultPromise
    assert.equal(result.status, 'needs_lead')
    assert.equal(result.tasks.length, 2)
    assert.match(result.tasks[0].failure, /credential/)
    assert.match(result.tasks[1].failure, /unreviewed/)
    assert.equal(result.tasks[1].review, undefined)
    assert.equal(f.requests.length, 2)
    assert.ok(!JSON.stringify(result).includes(secret))
  } finally { peer.resolve(complete(secondReport)); await resultPromise.catch(() => {}) }
})

test('blocked reviewer skips remaining sibling review and prevents later batches', async () => {
  const f = fixture({ outcomes: [complete(firstReport), complete(secondReport), complete({ ...pass, decision: 'blocked' })] })
  const result = await executePlan(f.ctx, f.parent, parallelPlan, new AbortController().signal)
  assert.equal(result.status, 'needs_lead')
  assert.equal(result.tasks.length, 2)
  assert.match(result.tasks[1].failure, /unreviewed/)
  assert.equal(f.requests.length, 3)
  assert.equal(result.integration, undefined)
})

test('caller cancellation drains every pending worker before execution returns', { timeout: 3000 }, async () => {
  const controller = new AbortController()
  const both = deferred(), cleanupEntered = deferred(), cleanup = deferred(), pending = deferred()
  const f = fixture({
    outcomes: [pending.promise, pending.promise],
    onResult(index) { if (index === 2) both.resolve() },
    onDispose(index) { if (index === 2) { cleanupEntered.resolve(); return cleanup.promise } },
  })
  let done = false
  const execution = executePlan(f.ctx, f.parent, parallelPlan, controller.signal).finally(() => { done = true })
  const rejected = assert.rejects(execution, { name: 'AbortError' })
  try {
    await both.promise
    controller.abort(new DOMException('Stop', 'AbortError'))
    await cleanupEntered.promise
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(done, false)
    assert.equal(f.requests.length, 2)
    cleanup.resolve()
    await rejected
    assert.equal(f.events.filter(e => e.startsWith('dispose:')).length, 2)
  } finally { controller.abort(); pending.resolve(complete(firstReport)); cleanup.resolve(); await rejected.catch(() => {}) }
})

test('native cancellation of one worker propagates to pending siblings', { timeout: 3000 }, async () => {
  const pending = deferred()
  const f = fixture({ outcomes: [new DOMException('Cancelled', 'AbortError'), pending.promise] })
  try {
    await assert.rejects(executePlan(f.ctx, f.parent, parallelPlan, new AbortController().signal), { name: 'AbortError' })
    assert.equal(f.requests.length, 2)
    assert.equal(f.events.filter(e => e.startsWith('dispose:')).length, 2)
  } finally { pending.resolve(complete(firstReport)) }
})

test('reject unauthorized routes, wrong lead, disabled delegation and unavailable models before any child starts', async () => {
  for (const [overrides, expected] of [
    [{ routes: null }, /Enable native subagent model selection/],
    [{ routes: [roleInput.workers[0]] }, /not authorized/],
    [{ routes: roleInput.workers }, /reviewer is not authorized/],
    [{ current: { provider: 'gateway-a', model: 'small-code' } }, /configured lead/],
    [{ root: false }, /root lead/],
    [{ depth: 0 }, /disabled/],
    [{ unsupported: true }, /spawn backend/],
    [{ inheritedContext: true }, /spawn backend/],
    [{ invalidModel: 'small-research' }, /unavailable route/],
    [{ invalidModel: 'strong' }, /unavailable route/],
  ]) {
    const f = fixture(overrides)
    await assert.rejects(executePlan(f.ctx, f.parent, plan, new AbortController().signal), expected)
    assert.equal(f.requests.length, 0)
  }
  const f = fixture()
  await assert.rejects(executePlan(f.ctx, undefined, plan, new AbortController().signal), /live lead/)
})

test('incomplete child reports, unresolved blockers, or execution failure stop handoffs', async () => {
  for (const [outcomes, count] of [
    [[complete({ ...firstReport, blockers: ['缺少依赖'] }), complete(pass)], 2],
    [[complete(undefined)], 1],
    [[complete({ ...firstReport, summary: 'x'.repeat(16001) })], 1],
    [[{ stopReason: 'max-tokens', output: [] }], 1],
    [[new Error('credential-like raw exception must not appear')], 1],
  ]) {
    const f = fixture({ outcomes })
    const result = await executePlan(f.ctx, f.parent, plan, new AbortController().signal)
    assert.equal(result.status, 'needs_lead')
    assert.equal(result.reviewRequired, true)
    assert.equal(result.tasks.length, 1)
    assert.equal(result.tasks[0].status, 'blocked')
    assert.equal(f.requests.length, count)
    assert.ok(f.events.includes('dispose:1'))
    assert.doesNotMatch(JSON.stringify(result), /credential-like raw exception/)
  }
})

test('mandatory review rejects missing, unsupported, contradictory and evidence-free verdicts', async () => {
  for (const verdict of [
    complete(revise),
    complete({ ...pass, decision: 'blocked', issues: ['没有权限读取产物'] }),
    complete(undefined),
    complete({ ...pass, decision: 'ok' }),
    complete({ ...pass, issues: ['有未解决问题'] }),
    complete({ ...pass, evidence: [] }),
    complete({ ...pass, evidence: ['  '] }),
    complete({ ...revise, issues: [] }),
    { stopReason: 'error', output: [] },
    new Error('raw reviewer exception must not appear'),
  ]) {
    const f = fixture({ outcomes: [complete(firstReport), verdict] })
    const result = await executePlan(f.ctx, f.parent, plan, new AbortController().signal)
    assert.equal(result.status, 'needs_lead')
    assert.equal(result.reviewRequired, true)
    assert.equal(result.tasks.length, 1)
    assert.equal(result.tasks[0].status, 'blocked')
    assert.equal(f.requests.length, 2)
    assert.ok(f.events.includes('dispose:2'))
    assert.equal(result.integration, undefined)
    assert.doesNotMatch(JSON.stringify(result), /raw reviewer exception/)
  }
})

test('final integration audit is mandatory even after per-task approval', async () => {
  for (const verdict of [complete(revise), complete({ ...pass, evidence: [] }), { stopReason: 'error', output: [] }]) {
    const f = fixture({ outcomes: [complete(firstReport), complete(pass), complete(secondReport), complete(pass), verdict] })
    const result = await executePlan(f.ctx, f.parent, plan, new AbortController().signal)
    assert.equal(result.status, 'needs_lead')
    assert.equal(result.reviewRequired, true)
    assert.ok(result.tasks.every(task => task.status === 'approved'))
    assert.ok(result.integration)
    assert.equal(f.requests.length, 5)
  }
  const f = fixture({ outcomes: [complete(firstReport), complete(pass), complete(pass)] })
  const single = preparePlan({ ...input, tasks: [task] }, normalizeConfig(roleInput))
  const approved = await executePlan(f.ctx, f.parent, single, new AbortController().signal)
  assert.equal(approved.status, 'approved')
  assert.equal(f.requests.length, 3)
})

test('actionable review initiates bounded rework on the same worker and fresh independent review', async () => {
  const f = fixture({ outcomes: [
    complete(firstReport), complete(revise),
    complete({ ...firstReport, summary: '边界已修复' }), complete(pass),
    complete(secondReport), complete(pass), complete(pass),
  ] })
  const result = await executePlan(f.ctx, f.parent, preparePlan(input, normalizeConfig(roleInput)), new AbortController().signal)
  assert.equal(result.status, 'approved')
  assert.equal(result.maxRevisions, 2)
  const row = result.tasks[0]
  assert.deepEqual(row.attempts.map(a => [a.attempt, a.status, a.sessionId, a.reviewSessionId]), [
    [1, 'revise', 'child-1', 'child-2'], [2, 'approved', 'child-3', 'child-4'],
  ])
  assert.equal(row.sessionId, 'child-3')
  assert.equal(row.report.summary, '边界已修复')
  assert.deepEqual(f.requests.slice(0, 4).map(r => r.agentOptions.model), ['small-code', 'strong', 'small-code', 'strong'])
  const feedbackPrompt = f.requests[2].prompt[0].text
  assert.match(feedbackPrompt, /revisionFeedback/)
  assert.ok(feedbackPrompt.includes(revise.issues[0]))
  assert.ok(feedbackPrompt.includes(task.scope))
  assert.ok(f.requests[3].prompt[0].text.includes(revise.issues[0]))
  assert.ok(f.requests[4].prompt[0].text.includes('边界已修复'))
  assert.equal(f.requests.length, 7)
})

test('revision budget counts additional attempts and stops before dispatching other tasks', async () => {
  for (const limit of [0, 1, 2, 5]) {
    const outcomes = Array.from({ length: limit + 1 }, () => [complete(firstReport), complete(revise)]).flat()
    const f = fixture({ outcomes })
    const result = await executePlan(f.ctx, f.parent, preparePlan(input, normalizeConfig({ ...roleInput, maxRevisions: limit })), new AbortController().signal)
    assert.equal(result.status, 'needs_lead')
    assert.equal(result.tasks.length, 1)
    assert.equal(result.tasks[0].status, 'blocked')
    assert.equal(result.tasks[0].attempts.length, limit + 1)
    assert.match(result.tasks[0].failure, /budget exhausted/)
    assert.equal(f.requests.length, 2 * (limit + 1))
    assert.equal(f.events.filter(e => e.startsWith('dispose:')).length, f.requests.length)
  }
})

test('blocked, invalid, and failed reviews do not consume revision budget', async () => {
  for (const verdict of [
    complete({ ...pass, decision: 'blocked' }),
    complete({ ...revise, issues: [] }),
    complete({ ...pass, evidence: [] }),
    new Error('model failure'),
  ]) {
    const f = fixture({ outcomes: [complete(firstReport), verdict] })
    const result = await executePlan(f.ctx, f.parent, preparePlan(input, normalizeConfig(roleInput)), new AbortController().signal)
    assert.equal(result.status, 'needs_lead')
    assert.equal(result.tasks[0].attempts.length, 1)
    assert.equal(f.requests.length, 2)
  }
})

test('credential-like report or review data is withheld instead of displayed or forwarded', async () => {
  const secret = 'sk-' + 'fakecredentialonlyfortests12345'
  const cases = [
    [[complete({ ...firstReport, verification: [secret] })], 1],
    [[complete(firstReport), complete({ ...revise, issues: [secret] })], 2],
    [[complete(firstReport), complete(pass), complete({ ...pass, evidence: [secret] })], 3],
    [[{ stopReason: secret }], 1],
    [[complete(firstReport), { stopReason: secret }], 2],
  ]
  for (const [outcomes, count] of cases) {
    const f = fixture({ outcomes })
    const single = preparePlan({ ...input, tasks: [task] }, normalizeConfig(roleInput))
    const result = await executePlan(f.ctx, f.parent, single, new AbortController().signal)
    assert.equal(result.status, 'needs_lead')
    assert.equal(f.requests.length, count)
    assert.ok(!JSON.stringify(result).includes(secret))
    assert.ok(!JSON.stringify(f.requests).includes(secret))
  }
})

test('cancelling a pending revision disposes the handle and prevents another review', { timeout: 3000 }, async () => {
  const controller = new AbortController()
  let release
  const pending = new Promise(resolve => { release = resolve })
  const f = fixture({
    outcomes: [complete(firstReport), complete(revise), pending],
    onResult: index => {
      if (index === 3) queueMicrotask(() => controller.abort(new DOMException('Stop', 'AbortError')))
    },
  })
  try {
    await assert.rejects(executePlan(f.ctx, f.parent, preparePlan(input, normalizeConfig(roleInput)), controller.signal), { name: 'AbortError' })
    assert.equal(f.requests.length, 3)
    assert.equal(f.events.filter(e => e === 'dispose:3').length, 1)
  } finally { release(complete(firstReport)) }
})

test('failed worker cleanup on revision is escalated without further dispatch', async () => {
  const f = fixture({
    outcomes: [complete(firstReport), complete(revise), complete(firstReport)],
    onDispose(index) { if (index === 3) throw new Error('raw cleanup error') },
  })
  const result = await executePlan(f.ctx, f.parent, preparePlan(input, normalizeConfig(roleInput)), new AbortController().signal)
  assert.equal(result.status, 'needs_lead')
  assert.equal(result.tasks[0].attempts.length, 2)
  assert.match(result.tasks[0].failure, /cleanup failed/)
  assert.doesNotMatch(JSON.stringify(result), /raw cleanup error/)
  assert.equal(f.requests.length, 3)
})

test('revoked worker authorization prevents a revision and raw preflight failure is not echoed', async () => {
  const routes = [...roleInput.workers, { provider: 'gateway-a', model: 'strong' }]
  const f = fixture({
    routes,
    outcomes: [complete(firstReport), complete(revise)],
    onDispose(index) { if (index === 2) routes.splice(0, 1) },
  })
  const configured = preparePlan(input, normalizeConfig(roleInput))
  const result = await executePlan(f.ctx, f.parent, configured, new AbortController().signal)
  assert.equal(result.status, 'needs_lead')
  assert.equal(f.requests.length, 2)
  assert.equal(result.tasks[0].attempts[1].status, 'blocked')
  const preflight = fixture()
  preflight.ctx.llm.resolveCallConfig = async () => { throw new Error('private provider exception') }
  await assert.rejects(executePlan(preflight.ctx, preflight.parent, configured, new AbortController().signal),
    error => /unavailable route/.test(error.message) && !error.message.includes('private provider exception'))
  assert.equal(preflight.requests.length, 0)
})

test('configured independent reviewer route is used for each fresh review and must be authorized', async () => {
  const reviewer = { provider: 'gateway-c', model: 'strong-reviewer' }
  const customPlan = preparePlan(input, normalizeConfig({
    ...roleInput, reviewerProvider: reviewer.provider, reviewerModel: reviewer.model,
  }))
  const f = fixture({ routes: [...roleInput.workers, reviewer] })
  const result = await executePlan(f.ctx, f.parent, customPlan, new AbortController().signal)
  assert.equal(result.status, 'approved')
  assert.deepEqual(result.reviewer, reviewer)
  for (const i of [1, 3, 4]) {
    assert.equal(f.requests[i].agentOptions.provider, reviewer.provider)
    assert.equal(f.requests[i].agentOptions.model, reviewer.model)
  }
  const denied = fixture()
  await assert.rejects(executePlan(denied.ctx, denied.parent, customPlan, new AbortController().signal), /reviewer is not authorized/)
  assert.equal(denied.requests.length, 0)
})

test('the native activation is disposed even when the caller cancels', async () => {
  const controller = new AbortController()
  const f = fixture({ onStart: () => controller.abort(new DOMException('Stop', 'AbortError')) })
  await assert.rejects(executePlan(f.ctx, f.parent, plan, controller.signal), { name: 'AbortError' })
  assert.equal(f.requests.length, 1)
  assert.ok(f.events.includes('dispose:1'))
})

test('cancellation during the final reviewer cleanup does not report approval', async () => {
  const controller = new AbortController()
  const f = fixture({ onDispose(index) {
    if (index === 5) controller.abort(new DOMException('Stop', 'AbortError'))
  } })
  await assert.rejects(executePlan(f.ctx, f.parent, plan, controller.signal), { name: 'AbortError' })
  assert.equal(f.requests.length, 5)
  assert.ok(f.events.includes('dispose:5'))
})

test('real SDK exposes execution only with native dependencies and validates its canonical result', { timeout: 15000 }, async () => {
  const ctx = new Context()
  const fibers = []
  const pending = deferred(), parallelStarted = deferred()
  const f = fixture({ outcomes: [
    complete(firstReport), complete(revise), complete(firstReport), complete(pass),
    complete(secondReport), complete(pass), complete(pass),
    pending.promise, complete(secondReport), complete(pass), complete(pass),
    complete(firstReport), complete(pass), complete(pass),
  ], onResult(index) { if (index === 9) parallelStarted.resolve() } })
  try {
    fibers.push(await ctx.plugin(SystemPrompt, {}))
    fibers.push(await ctx.plugin(ToolsService))
    fibers.push(await ctx.plugin(nativeExecutor))
    fibers.push(await ctx.plugin(supervisor, autoRoles))
    assert.ok(ctx.tools.get('multimodel_plan'))
    assert.equal(ctx.tools.get('multimodel_execute'), undefined)
    const dependencies = await ctx.plugin({
      name: 'f03-native-model-test-boundary',
      apply(scope) {
        scope.provide('subagents', f.ctx.subagents)
        scope.provide('sessionProjections', f.ctx.sessionProjections)
        scope.provide('llm', f.ctx.llm)
      },
    })
    fibers.push(dependencies)
    const definition = ctx.tools.get('multimodel_execute')
    assert.ok(definition)
    const signal = new AbortController().signal
    const agentless = await ctx.tools.execute({
      calls: [{ type: 'tool-call', id: 'f03-agentless', name: 'multimodel_execute', arguments: JSON.stringify(input) }],
      signal,
    })
    assert.equal(agentless.results[0].result.isError, true)
    assert.doesNotThrow(() => assertObjectJsonSchema(WORK_REPORT_SCHEMA))
    assert.doesNotThrow(() => assertObjectJsonSchema(REVIEW_REPORT_SCHEMA))
    // Exercise the real defineTool wrapper with an injected parent and backend,
    // without claiming that it represents an authenticated model session.
    const value = await definition.execute(input, { agent: f.parent, signal })
    assert.equal(value.status, 'approved')
    assert.equal(value.reviewRequired, false)
    assert.equal(value.tasks[0].attempts.length, 2)
    assert.equal(value.tasks[0].attempts[0].status, 'revise')
    assert.deepEqual(validateJsonSchemaValue(definition.output.schema, value), [])
    const previewBatch = await ctx.tools.execute({
      calls: [{ type: 'tool-call', id: 'f05b-plan', name: 'multimodel_plan', arguments: JSON.stringify(autoInput) }],
      signal,
    })
    const preview = previewBatch.results[0].result
    assert.equal(preview.isError, false)
    assert.deepEqual(preview.value.batches, parallelPlan.batches)
    let parallel
    try {
      parallel = definition.execute(autoInput, { agent: f.parent, signal })
      await parallelStarted.promise
      // Separate root sessions may still share the workspace: one plan lock.
      await assert.rejects(definition.execute(input, { agent: { ...f.parent, id: 'another-root' }, signal }), /active multi-model execution/)
      pending.resolve(complete(firstReport))
      const parallelValue = await parallel
      assert.equal(parallelValue.status, 'approved')
      assert.deepEqual(validateJsonSchemaValue(definition.output.schema, parallelValue), [])
      assert.deepEqual(parallelValue.tasks.map(row => row.batchId), ['batch-1', 'batch-1', 'batch-2'])
      assert.deepEqual(parallelValue.tasks.map(row => row.routing.mode), ['auto', 'auto', 'auto'])
      assert.deepEqual(parallelValue.tasks.map(row => row.worker.id), ['code', 'research', 'research'])
    } finally {
      pending.resolve(complete(firstReport))
      await parallel?.catch(() => {})
    }
    await dependencies.dispose()
    fibers.pop()
    assert.equal(ctx.tools.get('multimodel_execute'), undefined)
  } finally {
    for (const fiber of fibers.reverse()) await fiber.dispose()
  }
})
