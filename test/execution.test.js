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
const plan = preparePlan(input, normalizeConfig(roleInput))
const firstReport = { summary: '已实现中文计算函数', deliverables: ['src/calc.js'], verification: ['测试通过'], blockers: [] }
const secondReport = { ...firstReport, summary: '完成资料检查', deliverables: ['test/calc.test.js'] }
const pass = { decision: 'approved', summary: '独立检查通过', issues: [], evidence: ['复核产物及边界测试'] }
const revise = { decision: 'revise', summary: '边界处理需要改进', issues: ['空输入测试失败'], evidence: ['检查边界行为'] }
const complete = report => ({ stopReason: 'completed', output: [], structured: report })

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
  onStart, onDispose,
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
            return response instanceof Error ? Promise.reject(response) : Promise.resolve(response)
          },
          async dispose() { events.push(`dispose:${index}`); onDispose?.(index) },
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
  const f = fixture()
  try {
    fibers.push(await ctx.plugin(SystemPrompt, {}))
    fibers.push(await ctx.plugin(ToolsService))
    fibers.push(await ctx.plugin(nativeExecutor))
    fibers.push(await ctx.plugin(supervisor, roleInput))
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
    assert.deepEqual(validateJsonSchemaValue(definition.output.schema, value), [])
    await dependencies.dispose()
    fibers.pop()
    assert.equal(ctx.tools.get('multimodel_execute'), undefined)
  } finally {
    for (const fiber of fibers.reverse()) await fiber.dispose()
  }
})
