import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Context } from '@deepseek-ai/cordis'
import SessionStore from '@deepseek-ai/dsh-session'
import { createAssistantMessage } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolsService, { validateJsonSchemaValue } from '@deepseek-ai/dsh-tools'
import * as nativeExecutor from '@deepseek-ai/dsh-tool-executor-native'
import * as supervisor from '../src/index.js'
import { normalizeConfig, modelStatus } from '../src/plan.js'
import { UsageMeter } from '../src/usage.js'

const worker = { id: 'code', provider: 'gateway-a', model: 'small' }
const reviewer = { provider: 'gateway-a', model: 'strong' }
// Synthetic numbers for arithmetic tests only, not advertised prices.
const pricing = {
  pricingCurrency: 'CNY',
  modelPrices: [
    { provider: worker.provider, model: worker.model, inputPerMillion: 2, outputPerMillion: 4, cacheReadPerMillion: 0.5, cacheWritePerMillion: 3 },
    { ...reviewer, inputPerMillion: 10, outputPerMillion: 20 },
  ],
}
const roleInput = { leadProvider: reviewer.provider, leadModel: reviewer.model, workers: [worker], ...pricing }
const planInput = { goal: 'Verify a module', acceptance: 'Evidence', tasks: [
  { title: 'Work', instruction: 'Check the module.', scope: 'src/a.js', criteria: 'Actual evidence', worker: 'code' },
] }
const usage = { inputTokens: 100, outputTokens: 20, cacheReadTokens: 40, cacheWriteTokens: 10, reasoningTokens: 5, totalTokens: 170 }
const pass = { decision: 'approved', summary: 'Review passed', issues: [], evidence: ['Independent check'] }
const revise = { decision: 'revise', summary: 'Repair required', issues: ['Fix boundary'], evidence: [] }
const report = { summary: 'Checked module', deliverables: ['src/a.js'], verification: ['Tested'], blockers: [] }
const complete = structured => ({ stopReason: 'completed', output: [], structured })
const source = route => ({ kind: 'model', provider: route.provider, model: route.model })
const priceOfWorker = (100 * 2 + 20 * 4 + 40 * 0.5 + 10 * 3) / 1000000

function eventsFixture() {
  const listeners = new Map()
  return {
    ctx: { on(name, fn) { listeners.set(name, fn); return () => listeners.delete(name) } },
    emit(name, ...args) { listeners.get(name)?.(...args) },
    size: () => listeners.size,
  }
}
const childSession = (id, parent = 'parent') => ({ id, header: { parentSession: parent, origin: 'subagent', isSeeded: false } })
const message = (seq, route, value, extra = {}) => ({
  seq, type: 'assistant/message', data: { message: { source: source(route) }, usage: value, ...extra },
})
const attempt = (seq, ...values) => ({
  seq, type: 'assistant/attempt',
  data: { stream: values.map(value => ({ type: 'chunk', time: 0, chunk: { type: 'usage', usage: value } })) },
})
const header = (seq, route) => ({ seq, type: 'request/header', data: { header: { config: route } } })
const close = (meter, f, id, session, outcome = 'completed') => {
  meter.confirm(id, id)
  f.emit('session/disposed', session)
  meter.finish(id, outcome)
}

test('pricing configuration is explicit, exact-route, single currency and validates zero rates', () => {
  const config = normalizeConfig(roleInput)
  assert.deepEqual(modelStatus(config).modelPrices, pricing.modelPrices)
  assert.deepEqual(normalizeConfig({ ...roleInput, modelPrices: [] }).modelPrices, [])
  assert.equal(normalizeConfig({ ...roleInput, modelPrices: [{ ...pricing.modelPrices[0], inputPerMillion: 0 }] }).modelPrices[0].inputPerMillion, 0)
  for (const patch of [
    { pricingCurrency: 'EUR' }, { modelPrices: null }, { modelPrices: [pricing.modelPrices[0], pricing.modelPrices[0]] },
    { modelPrices: [{ ...pricing.modelPrices[0], model: 'unconfigured' }] },
    { modelPrices: [{ ...pricing.modelPrices[0], inputPerMillion: undefined }] },
    { modelPrices: [{ ...pricing.modelPrices[0], outputPerMillion: -1 }] },
    { modelPrices: [{ ...pricing.modelPrices[0], cacheReadPerMillion: NaN }] },
    { modelPrices: [{ ...pricing.modelPrices[0], cacheWritePerMillion: '1' }] },
  ]) assert.throws(() => normalizeConfig({ ...roleInput, ...patch }), /pricingCurrency|modelPrices|price|Price/)
})

test('usage tracks exact native identities, ignores unrelated sessions and duplicate events, counts retry frames once', () => {
  const f = eventsFixture(), meter = new UsageMeter(f.ctx, { id: 'parent' }, pricing)
  meter.start()
  const id = meter.reserve(worker, 'worker', 'task-1', 1)
  const session = childSession(id)
  const unrelated = childSession('unrelated')
  const wrongParent = childSession(id, 'other')
  f.emit('session/created', unrelated)
  f.emit('session/created', wrongParent)
  f.emit('session/event', wrongParent, message(1, worker, usage))
  f.emit('session/event', unrelated, message(1, worker, usage))
  f.emit('session/created', session)
  f.emit('session/event', session, header(1, worker))
  f.emit('session/event', session, attempt(2, { inputTokens: 1, outputTokens: 1 }, { inputTokens: 10, outputTokens: 2, totalTokens: 12 }))
  f.emit('session/event', session, message(3, worker, usage, { stream: [{ type: 'chunk', chunk: { type: 'usage', usage } }] }))
  f.emit('session/event', session, message(3, worker, usage))
  f.emit('session/event', { ...session }, message(4, worker, usage))
  close(meter, f, id, session)
  meter.status = 'approved'
  const result = meter.snapshot()
  assert.equal(result.totals.observedActivations, 1)
  assert.equal(result.totals.observedCalls, 2)
  assert.equal(result.totals.reportedCalls, 2)
  assert.equal(result.totals.tokens.accountedTokens, 182)
  assert.equal(result.totals.tokens.totalTokens, 182)
  assert.equal(result.totals.tokens.reasoningTokens, 5)
  assert.equal(result.totals.usageCoverage, 'reported')
  assert.equal(result.totals.costCoverage, 'estimated')
  assert.ok(Math.abs(result.totals.estimatedCost - (priceOfWorker + 0.000028)) < 1e-12)
  assert.equal(result.activations[0].sessionId, id)
  meter.close()
  assert.equal(f.size(), 0)
})

test('missing, malformed, unpriced and route-unverified events are explicitly unknown or partial', () => {
  const f = eventsFixture(), meter = new UsageMeter(f.ctx, { id: 'parent' }, pricing)
  meter.start()
  const a = meter.reserve(worker, 'worker', 'task-1', 1), sa = childSession(a)
  f.emit('session/created', sa)
  f.emit('session/event', sa, message(1, worker, undefined))
  f.emit('session/event', sa, message(2, worker, { inputTokens: -1, outputTokens: 3 }))
  f.emit('session/event', sa, message(3, worker, { inputTokens: 100, outputTokens: 2, totalTokens: 50 }))
  f.emit('session/event', sa, message(4, worker, { inputTokens: 10, outputTokens: 2 }))
  f.emit('session/event', sa, message(5, reviewer, usage))
  close(meter, f, a, sa)
  const b = meter.reserve(reviewer, 'reviewer', 'task-1', 1), sb = childSession(b)
  f.emit('session/created', sb)
  f.emit('session/event', sb, message(1, reviewer, usage)) // cache rate not configured
  close(meter, f, b, sb)
  const c = meter.reserve(reviewer, 'integration'), sc = childSession(c)
  f.emit('session/created', sc)
  close(meter, f, c, sc)
  const result = meter.snapshot()
  assert.equal(result.totals.reportedCalls, 3)
  assert.equal(result.totals.missingUsageCalls, 3)
  assert.equal(result.totals.routeUnverifiedCalls, 1)
  assert.equal(result.totals.pricedCalls, 1)
  assert.equal(result.totals.tokens.accountedTokens, 352)
  assert.equal(result.totals.tokens.totalTokens, undefined)
  assert.equal(result.totals.usageCoverage, 'partial')
  assert.equal(result.totals.costCoverage, 'partial')
  assert.equal(result.activations[2].tokens, undefined)
  assert.equal(result.activations[2].estimatedCost, undefined)
  assert.equal(result.activations[2].usageCoverage, 'unknown')
  meter.close()
})

test('absent event feed, seeded or mismatched identity never produces fictitious usage or zero price', () => {
  const empty = new UsageMeter({}, { id: 'parent' }, pricing)
  empty.start()
  const id = empty.reserve(worker, 'worker', 'task-1', 1)
  empty.confirm(id, id); empty.finish(id, 'completed')
  assert.equal(empty.snapshot().totals.usageCoverage, 'unknown')
  assert.equal(empty.snapshot().totals.tokens, undefined)
  const f = eventsFixture(), meter = new UsageMeter(f.ctx, { id: 'parent' }, pricing)
  meter.start()
  const a = meter.reserve(worker, 'worker', 'task-1', 1)
  const s = childSession(a)
  s.header.isSeeded = true
  f.emit('session/created', s); f.emit('session/event', s, message(1, worker, usage))
  close(meter, f, a, s)
  const b = meter.reserve(worker, 'worker', 'task-2', 1), sb = childSession(b)
  f.emit('session/created', sb); f.emit('session/event', sb, message(1, worker, usage))
  meter.confirm(b, 'unmatched'); f.emit('session/disposed', sb); meter.finish(b, 'completed')
  assert.equal(meter.snapshot().totals.reportedCalls, 0)
  assert.equal(meter.snapshot().totals.estimatedCost, undefined)
  meter.close()
})

test('interleaved independent activations keep counters separate and ignore events after disposal', () => {
  const f = eventsFixture(), meter = new UsageMeter(f.ctx, { id: 'parent' }, pricing)
  meter.start()
  const a = meter.reserve(worker, 'worker', 'task-1', 1), sa = childSession(a)
  const b = meter.reserve(worker, 'worker', 'task-2', 1), sb = childSession(b)
  f.emit('session/created', sa); f.emit('session/created', sb)
  f.emit('session/event', sa, header(1, worker)); f.emit('session/event', sb, header(1, worker))
  meter.confirm(a, a); meter.confirm(b, b)
  f.emit('session/event', sb, message(2, worker, usage))
  f.emit('session/event', sa, message(2, worker, { inputTokens: 1, outputTokens: 2, totalTokens: 3 }))
  assert.equal(meter.snapshot().totals.usageCoverage, 'partial')
  close(meter, f, b, sb)
  f.emit('session/event', sb, message(3, worker, usage))
  close(meter, f, a, sa)
  const result = meter.snapshot()
  assert.deepEqual(result.activations.map(row => row.tokens.accountedTokens), [3, 170])
  assert.equal(result.byModel.length, 1)
  assert.equal(result.byModel[0].tokens.accountedTokens, 173)
  assert.equal(result.byRole[0].reportedCalls, 2)
  assert.deepEqual(result.byTask.map(row => [row.taskId, row.tokens.accountedTokens]), [['task-1', 3], ['task-2', 170]])
  assert.equal(result.totals.usageCoverage, 'reported')
  meter.close()
})

test('unpriced valid usage remains numeric; explicit zero rates are valid free estimates', () => {
  const f = eventsFixture(), meter = new UsageMeter(f.ctx, { id: 'parent' }, {
    pricingCurrency: 'USD', modelPrices: [{ ...worker, inputPerMillion: 0, outputPerMillion: 0 }],
  })
  meter.start()
  const a = meter.reserve(worker, 'worker', 'task-1', 1), sa = childSession(a)
  f.emit('session/created', sa)
  f.emit('session/event', sa, message(1, worker, { inputTokens: 1, outputTokens: 2, totalTokens: 3 }))
  close(meter, f, a, sa)
  const b = meter.reserve(reviewer, 'integration'), sb = childSession(b)
  f.emit('session/created', sb)
  f.emit('session/event', sb, message(1, reviewer, { inputTokens: 4, outputTokens: 5, totalTokens: 9 }))
  close(meter, f, b, sb)
  const result = meter.snapshot()
  assert.equal(result.activations[0].estimatedCost, 0)
  assert.equal(result.activations[1].estimatedCost, undefined)
  assert.equal(result.activations[1].tokens.totalTokens, 9)
  assert.equal(result.totals.estimatedCost, 0)
  assert.equal(result.totals.costCoverage, 'partial')
  meter.close()
})

test('actual DSH SessionStore events feed usage for each Worker, revision, review and final audit; cancelled plan remains queryable', { timeout: 15000 }, async () => {
  const ctx = new Context(), fibers = []
  let index = 0, mode = 'normal', pendingStarted, unblock, allowed = true
  const started = new Promise(resolve => { pendingStarted = resolve })
  const pending = new Promise(resolve => { unblock = resolve })
  let controller, active
  try {
    fibers.push(await ctx.plugin(SessionStore))
    fibers.push(await ctx.plugin(SystemPrompt, {}))
    fibers.push(await ctx.plugin(ToolsService))
    fibers.push(await ctx.plugin(nativeExecutor))
    const parentSession = ctx.sessions.create(randomUUID())
    const otherSession = ctx.sessions.create(randomUUID())
    const parent = { session: parentSession, options: reviewer }
    const outcomes = [complete(report), complete(revise), complete(report), complete(pass), complete(pass)]
    fibers.push(await ctx.plugin(supervisor, roleInput))
    fibers.push(await ctx.plugin({
      name: 'native-usage-test-boundary',
      apply(scope) {
        scope.provide('sessionProjections', { stateOf: () => allowed ? [worker, reviewer] : [reviewer] })
        scope.provide('llm', { resolveCallConfig: async route => route })
        scope.provide('subagents', {
          rootOf: agent => agent, resolveMaxDepth: () => 1,
          getProvider: () => ({ prepareContinuable() {}, inheritsParentContext: false, capabilities: { depthLimit: true, agentOptions: true, outputSchema: true } }),
          async startActivation(spec) {
            const session = ctx.sessions.prepare(spec.childId, {
              meta: { parentSession: parentSession.id, origin: 'subagent', isSeeded: false },
            })
            const detach = ctx.sessions.enter(session)
            ctx.sessions.announce(session)
            const route = spec.agentOptions
            const observed = route.model === worker.model ? usage : { inputTokens: 50, outputTokens: 10, totalTokens: 60 }
            // Actual SessionStore validates and publishes the committed event.
            session.append([
              ['request/header', { header: { config: { provider: route.provider, model: route.model } }, reason: 'initial', startsSeries: true }],
              ...(mode === 'normal' && index === 0 ? [['assistant/attempt', {
                turn: 1, step: 1, stream: [{ type: 'chunk', time: 0, chunk: { type: 'usage', usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12 } } }],
              }]] : []),
              ['assistant/message', {
                turn: 1, step: 1, message: createAssistantMessage({ source: source(route), content: [{ type: 'text', text: 'private test content' }] }),
                usage: observed, stream: [{ type: 'chunk', time: 0, chunk: { type: 'usage', usage: observed } }],
              }, { surfaceOp: 'append' }],
            ])
            const result = mode === 'normal' ? Promise.resolve(outcomes[index++]) : pending
            if (mode !== 'normal') pendingStarted()
            return { childId: spec.childId, result, async dispose() { detach() } }
          },
        })
      },
    }))
    const definition = ctx.tools.get('multimodel_execute')
    const usageTool = ctx.tools.get('multimodel_usage')
    const dashboardTool = ctx.tools.get('multimodel_dashboard')
    const signal = new AbortController().signal
    const statusTool = ctx.tools.get('multimodel_status')
    const status = await statusTool.execute({}, { signal })
    assert.equal(status.pricingCurrency, 'CNY')
    assert.deepEqual(status.modelPrices, pricing.modelPrices)
    assert.deepEqual(validateJsonSchemaValue(statusTool.output.schema, status), [])
    assert.equal((await usageTool.execute({}, { agent: parent, signal })).found, false)
    assert.equal((await dashboardTool.execute({}, { agent: parent, signal })).status, 'none')
    const result = await definition.execute(planInput, { agent: parent, signal })
    assert.equal(result.status, 'approved')
    assert.equal(result.usage.observerEnabled, true)
    assert.equal(result.usage.totals.activations, 5)
    assert.equal(result.usage.totals.observedActivations, 5)
    assert.equal(result.usage.totals.reportedCalls, 6)
    assert.equal(result.usage.totals.tokens.accountedTokens, 532)
    assert.equal(result.usage.totals.usageCoverage, 'reported')
    assert.equal(result.usage.totals.costCoverage, 'estimated')
    assert.ok(Math.abs(result.usage.totals.estimatedCost - (2 * priceOfWorker + 3 * 0.0007 + 0.000028)) < 1e-12)
    assert.equal(result.usage.byRole.find(row => row.role === 'worker').reportedCalls, 3)
    assert.equal(result.usage.byRole.find(row => row.role === 'reviewer').reportedCalls, 2)
    assert.equal(result.usage.byRole.find(row => row.role === 'integration').reportedCalls, 1)
    assert.equal(result.usage.byTask[0].tokens.accountedTokens, 472)
    assert.deepEqual(result.usage.activations.map(row => row.attempt), [1, 1, 2, 2, undefined])
    assert.deepEqual(validateJsonSchemaValue(definition.output.schema, result), [])
    const latest = await usageTool.execute({}, { agent: parent, signal })
    assert.deepEqual(latest.usage, result.usage)
    assert.deepEqual(validateJsonSchemaValue(usageTool.output.schema, latest), [])
    assert.equal((await usageTool.execute({}, { agent: { session: otherSession }, signal })).found, false)
    const dashboard = await dashboardTool.execute({}, { agent: parent, signal })
    assert.equal(dashboard.status, 'approved')
    assert.equal(dashboard.tasks[0].attempts.length, 2)
    assert.equal(dashboard.audit.review.decision, 'approved')
    assert.equal(dashboard.usage.totals.accountedTokens, result.usage.totals.tokens.accountedTokens)
    assert.deepEqual(validateJsonSchemaValue(dashboardTool.output.schema, dashboard), [])
    assert.equal((await dashboardTool.execute({}, { agent: { session: otherSession }, signal })).status, 'none')
    assert.doesNotMatch(JSON.stringify(latest), /private test content/)
    // Cancellation captures a committed output prefix and preserves its
    // usage in the same root session, but cannot imply complete billing.
    mode = 'cancel'; controller = new AbortController()
    active = definition.execute(planInput, { agent: parent, signal: controller.signal })
    const rejection = assert.rejects(active, { name: 'AbortError' })
    await started
    const inFlight = await usageTool.execute({}, { agent: parent, signal })
    assert.equal(inFlight.usage.status, 'running')
    assert.equal((await dashboardTool.execute({}, { agent: parent, signal })).tasks[0].status, 'unconfirmed')
    controller.abort(new DOMException('Stop', 'AbortError'))
    await rejection
    const cancelled = await usageTool.execute({}, { agent: parent, signal })
    assert.equal(cancelled.usage.status, 'cancelled')
    assert.equal(cancelled.usage.totals.reportedCalls, 1)
    assert.equal(cancelled.usage.totals.tokens.accountedTokens, 170)
    assert.equal(cancelled.usage.totals.usageCoverage, 'partial')
    assert.equal(cancelled.usage.totals.costCoverage, 'partial')
    assert.equal(cancelled.usage.activations[0].outcome, 'cancelled')
    assert.deepEqual(validateJsonSchemaValue(usageTool.output.schema, cancelled), [])
    const stoppedDashboard = await dashboardTool.execute({}, { agent: parent, signal })
    assert.equal(stoppedDashboard.status, 'cancelled')
    assert.equal(stoppedDashboard.tasks[0].status, 'unconfirmed')
    assert.equal(stoppedDashboard.tasks[0].attempts.length, 0)
    assert.deepEqual(validateJsonSchemaValue(dashboardTool.output.schema, stoppedDashboard), [])
    allowed = false
    await assert.rejects(definition.execute(planInput, { agent: parent, signal }), /not authorized/)
    const failed = await usageTool.execute({}, { agent: parent, signal })
    assert.equal(failed.usage.status, 'failed')
    assert.equal(failed.usage.totals.activations, 0)
    assert.equal(failed.usage.totals.tokens, undefined)
  } finally {
    controller?.abort(); unblock(complete(report)); await active?.catch(() => {})
    for (const fiber of fibers.reverse()) await fiber.dispose()
  }
})
