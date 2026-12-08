import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolsService, { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools'
import * as nativeExecutor from '@deepseek-ai/dsh-tool-executor-native'
import * as supervisor from '../src/index.js'
import { normalizeConfig, preparePlan } from '../src/plan.js'
import { executePlan, WORK_REPORT_SCHEMA } from '../src/execution.js'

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
const complete = report => ({ stopReason: 'completed', output: [], structured: report })

/**
 * The injected model-execution boundary stands in for external model calls.
 * Its methods match the inspected, pinned DSH 0.2.2-rc.5 runtime contracts.
 * The tool registration/argument/output schema still uses the real SDK.
 */
function fixture({
  routes = roleInput.workers,
  current = { provider: 'gateway-a', model: 'strong' },
  depth = 1, root = true,
  outcomes = [complete(firstReport), complete(secondReport)],
  invalidModel = null, unsupported = false,
  onStart,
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
          async dispose() { events.push(`dispose:${index}`) },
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

test('native delegation uses different routes, caller delivery, and serial handoff', async () => {
  const f = fixture()
  const signal = new AbortController().signal
  const result = await executePlan(f.ctx, f.parent, plan, signal)
  assert.equal(result.status, 'executed')
  assert.equal(result.reviewRequired, true)
  assert.deepEqual(f.events, [
    'resolve:small-code', 'resolve:small-research',
    'start:1', 'dispose:1', 'start:2', 'dispose:2',
  ])
  assert.equal(result.tasks[0].sessionId, 'child-1')
  assert.equal(result.tasks[1].sessionId, 'child-2')
  assert.deepEqual(f.requests[0].agentOptions, { provider: 'gateway-a', model: 'small-code', reasoningEffort: undefined })
  assert.equal(f.requests[1].agentOptions.provider, 'gateway-b')
  assert.equal(f.requests[0].provider, 'spawn')
  assert.equal(f.requests[0].delivery, 'caller')
  assert.equal(f.requests[0].parent, f.parent)
  assert.equal(f.requests[0].signal, signal)
  assert.equal(f.requests[0].maxDepth, 1)
  assert.deepEqual(f.requests[0].outputSchema, WORK_REPORT_SCHEMA)
  assert.match(f.requests[1].prompt[0].text, /已实现中文计算函数/)
  assert.match(f.requests[1].prompt[0].text, /src\/calc\.js/)
  assert.deepEqual(result.tasks[0].report, firstReport)
})

test('reject unauthorized routes, wrong lead, disabled delegation and unavailable models before any child starts', async () => {
  for (const [overrides, expected] of [
    [{ routes: null }, /Enable native subagent model selection/],
    [{ routes: [roleInput.workers[0]] }, /not authorized/],
    [{ current: { provider: 'gateway-a', model: 'small-code' } }, /configured lead/],
    [{ root: false }, /root lead/],
    [{ depth: 0 }, /disabled/],
    [{ unsupported: true }, /spawn backend/],
    [{ invalidModel: 'small-research' }, /unavailable route/],
  ]) {
    const f = fixture(overrides)
    await assert.rejects(executePlan(f.ctx, f.parent, plan, new AbortController().signal), expected)
    assert.equal(f.requests.length, 0)
  }
  const f = fixture()
  await assert.rejects(executePlan(f.ctx, undefined, plan, new AbortController().signal), /live lead/)
})

test('incomplete child reports, unresolved blockers, or execution failure stop handoffs', async () => {
  for (const response of [
    complete({ ...firstReport, blockers: ['缺少依赖'] }),
    complete(undefined),
    complete({ ...firstReport, summary: 'x'.repeat(16001) }),
    { stopReason: 'max-tokens', output: [] },
    new Error('credential-like raw exception must not appear'),
  ]) {
    const f = fixture({ outcomes: [response] })
    const result = await executePlan(f.ctx, f.parent, plan, new AbortController().signal)
    assert.equal(result.status, 'needs_lead')
    assert.equal(result.reviewRequired, true)
    assert.equal(result.tasks.length, 1)
    assert.equal(result.tasks[0].status, 'blocked')
    assert.equal(f.requests.length, 1)
    assert.ok(f.events.includes('dispose:1'))
    assert.doesNotMatch(JSON.stringify(result), /credential-like raw exception/)
  }
})

test('the native activation is disposed even when the caller cancels', async () => {
  const controller = new AbortController()
  const f = fixture({ onStart: () => controller.abort(new DOMException('Stop', 'AbortError')) })
  await assert.rejects(executePlan(f.ctx, f.parent, plan, controller.signal), { name: 'AbortError' })
  assert.equal(f.requests.length, 1)
  assert.ok(f.events.includes('dispose:1'))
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
    // Exercise the real defineTool wrapper with an injected parent and backend,
    // without claiming that it represents an authenticated model session.
    const value = await definition.execute(input, { agent: f.parent, signal })
    assert.equal(value.status, 'executed')
    assert.deepEqual(validateJsonSchemaValue(definition.output.schema, value), [])
    await dependencies.dispose()
    fibers.pop()
    assert.equal(ctx.tools.get('multimodel_execute'), undefined)
  } finally {
    for (const fiber of fibers.reverse()) await fiber.dispose()
  }
})
