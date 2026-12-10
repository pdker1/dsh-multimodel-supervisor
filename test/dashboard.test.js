import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import TestRenderer, { act } from 'react-test-renderer'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolsService, { validateJsonSchemaValue, valueSchemaSpecToJsonSchema } from '@deepseek-ai/dsh-tools'
import * as nativeExecutor from '@deepseek-ai/dsh-tool-executor-native'
import * as supervisor from '../src/index.js'
import { modelStatus, normalizeConfig, preparePlan } from '../src/plan.js'
import { currentDashboard, dashboardViewSchema, planView, presentDashboard, rolesView, runView, usageView } from '../src/dashboard.js'
const canonicalSchema = valueSchemaSpecToJsonSchema(dashboardViewSchema)

const configured = {
  leadProvider: 'gateway', leadModel: 'strong', workers: [
    { id: 'code', provider: 'gateway', model: 'small-code', capabilities: ['coding'], maxDifficulty: 'standard' },
    { id: 'research', provider: 'gateway', model: 'small-research', capabilities: ['research'], maxDifficulty: 'simple' },
  ],
}
const status = modelStatus(normalizeConfig(configured))
const args = { goal: 'Private goal not stored in presentation', acceptance: 'Check', tasks: [
  { title: '计算模块', instruction: 'private instruction', criteria: 'pass tests', scope: 'src/calc.js',
    worker: 'auto', taskType: 'coding', difficulty: 'simple', parallelGroup: 'group-a', readPaths: ['docs/spec.md'], writePaths: ['src/calc.js'] },
  { title: '资料整理', instruction: 'private instruction 2', criteria: 'read spec', scope: 'docs/notes.md',
    worker: 'research', parallelGroup: 'group-a', readPaths: ['docs/spec.md'], writePaths: ['docs/notes.md'] },
] }
const plan = preparePlan(args, normalizeConfig(configured))
const counters = { activations: 5, observedCalls: 5, reportedCalls: 5, pricedCalls: 5,
  usageCoverage: 'reported', costCoverage: 'estimated',
  tokens: { accountedTokens: 1877, totalTokens: 1877, inputTokens: 1500, outputTokens: 377 }, estimatedCost: 0.0034 }
function usage(status = 'needs_lead') {
  return { status, currency: 'CNY', totals: counters,
    byModel: [{ provider: 'gateway', model: 'small-code', ...counters }],
    byRole: [{ role: 'worker', ...counters }], byTask: [{ taskId: 'task-1', ...counters }],
    activations: [{ taskId: 'task-1', outcome: 'completed' }],
  }
}
const good = { decision: 'approved', summary: '独立检查通过', issues: [], evidence: ['边界测试通过'] }
const bad = { decision: 'revise', summary: '需要修正', issues: ['缺少边界处理', '测试失败', '第三项未显示'], evidence: ['独立测试'] }
function run() {
  return {
    status: 'needs_lead', reviewer: plan.reviewer, batches: plan.batches,
    tasks: [
      { ...plan.tasks[0], status: 'approved', attempts: [{ attempt: 1, status: 'revise', review: bad },
        { attempt: 2, status: 'approved', review: good, report: { summary: 'private report content' } }] },
      { ...plan.tasks[1], status: 'blocked', attempts: [{ attempt: 1, status: 'blocked', failure: 'Missing reviewer verdict' }] },
    ], usage: usage(),
  }
}
function loadClient() {
  const componentByTool = new Map()
  let registration, factoryCalls = 0
  const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  const code = readFileSync(new URL('../client/dashboard.js', import.meta.url), 'utf8')
  vm.runInNewContext(code, { window: { __ModuleLoader__: { load(entry) { registration = entry } } } })
  assert.equal(registration.id, manifest.name)
  assert.equal(manifest.exports['./client'], './client/dashboard.js')
  assert.equal(manifest.dsh.client.platform, 'web')
  assert.deepEqual(manifest.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-tool'])
  assert.equal(factoryCalls, 0, 'bundle must register lazily')
  const plugin = registration.factory(id => {
    factoryCalls++
    assert.equal(id, 'react', 'only host platform React dependency')
    return React
  })
  assert.equal(factoryCalls, 1)
  plugin.apply({ slots: {
    inject(name, callback) { assert.equal(name, 'tool.call.toolview'); return callback() },
    register(options, component) {
      assert.equal(options.name, 'tool.call.toolview')
      assert.ok(!componentByTool.has(options.key))
      componentByTool.set(options.key, component)
      return () => componentByTool.delete(options.key)
    },
  } })
  assert.equal(componentByTool.size, 5)
  return componentByTool
}
const props = (toolName, meta, overrides = {}) => ({ toolName, phase: 'result', block: { isError: false, meta }, ...overrides })
const flatten = element => JSON.stringify(element.toJSON())

test('bounded presentation metadata omits private prompts, full reports and credential-like review values', () => {
  const preview = planView(plan)
  assert.deepEqual(validateJsonSchemaValue(canonicalSchema, rolesView(status)), [])
  assert.deepEqual(validateJsonSchemaValue(canonicalSchema, preview), [])
  assert.equal(preview.tasks[0].worker, 'code')
  assert.equal(preview.tasks[0].batchId, 'batch-1')
  assert.doesNotMatch(JSON.stringify(preview), /Private goal|private instruction/)
  const result = run()
  result.tasks[0].attempts[0].review.issues = ['sk-' + 'fakecredentialonlyfortests12345', 'Second issue', 'Third issue']
  const projected = runView(result)
  assert.deepEqual(validateJsonSchemaValue(canonicalSchema, projected), [])
  assert.equal(projected.tasks[0].attempts[0].review.issues[0], '[withheld]')
  assert.equal(projected.tasks[0].attempts[0].review.issues.length, 2)
  assert.equal(projected.tasks[0].attempts[0].review.issueCount, 3)
  assert.doesNotMatch(JSON.stringify(projected), /private report content|fakecredential|Third issue/)
  assert.equal(presentDashboard('Test')({}, { meta: projected, isError: false }).card, 'generic')
  assert.equal(presentDashboard('Test')({}, { meta: { version: 1 }, isError: false }).content, undefined)
})

test('latest dashboard distinguishes model completion from approval and exposes only the current run summary', () => {
  const empty = currentDashboard(status)
  assert.equal(empty.status, 'none')
  assert.equal(empty.tasks.length, 0)
  const record = { planView: planView(plan), meter: { snapshot: () => usage('cancelled') } }
  const pending = currentDashboard(status, record)
  assert.equal(pending.status, 'cancelled')
  assert.deepEqual(pending.tasks.map(t => t.status), ['unconfirmed', 'not_started'])
  assert.equal(pending.tasks[0].attempts.length, 0)
  record.resultView = runView(run())
  record.meter.snapshot = () => usage()
  const final = currentDashboard(status, record)
  assert.deepEqual(final.tasks.map(t => t.status), ['approved', 'blocked'])
  assert.deepEqual(validateJsonSchemaValue(canonicalSchema, final), [])
})

test('native Web factory registers all five unique tool keys; React renders real projected state', () => {
  const cards = loadClient()
  for (const [name, view] of [
    ['multimodel_status', rolesView(status)], ['multimodel_plan', planView(plan)], ['multimodel_execute', runView(run())],
    ['multimodel_usage', usageView({ found: true, usage: usage() })],
    ['multimodel_dashboard', currentDashboard(status, { planView: planView(plan), meter: { snapshot: () => usage() }, resultView: runView(run()) })],
  ]) {
    const markup = renderToStaticMarkup(React.createElement(cards.get(name), props(name, view)))
    assert.ok(markup.includes('aria-label='))
    assert.doesNotMatch(markup, /没有可识别的管理数据/)
    if (view.tasks.length) assert.match(markup, /计算模块/)
  }
})

test('dashboard tabs, task filtering, usage grouping and inspect button are interactive', () => {
  const cards = loadClient(), name = 'multimodel_dashboard', Card = cards.get(name)
  const view = currentDashboard(status, { planView: planView(plan), meter: { snapshot: () => usage() }, resultView: runView(run()) })
  let inspected = 0, root
  act(() => { root = TestRenderer.create(React.createElement(Card, props(name, view, { inspect: () => inspected++ }))) })
  assert.match(flatten(root), /计算模块/)
  assert.match(flatten(root), /资料整理/)
  assert.match(flatten(root), /查看 2 轮执行/)
  const select = root.root.findByType('select')
  act(() => select.props.onChange({ target: { value: 'blocked' } }))
  assert.doesNotMatch(flatten(root), /计算模块/)
  assert.match(flatten(root), /资料整理/)
  const button = title => root.root.findAllByType('button').find(node => node.props.children === title)
  act(() => button('模型角色').props.onClick())
  assert.match(flatten(root), /Lead · 主模型/)
  act(() => button('用量与成本').props.onClick())
  assert.match(flatten(root), /未缓存输入/)
  act(() => button('按角色').props.onClick())
  assert.match(flatten(root), /执行模型/)
  act(() => button('按任务').props.onClick())
  assert.match(flatten(root), /task-1/)
  act(() => button('查看原生记录').props.onClick())
  assert.equal(inspected, 1)
  act(() => root.unmount())
})

test('preparing, failed, malformed and missing records use explicit safe fallback', () => {
  const name = 'multimodel_execute', Card = loadClient().get(name)
  const render = p => renderToStaticMarkup(React.createElement(Card, p))
  assert.match(render(props(name, undefined, { phase: 'preparing', block: {} })), /准备调用/)
  assert.match(render(props(name, undefined, { phase: 'start', block: {} })), /等待原生工具结果/)
  assert.match(render(props(name, runView(run()), { block: { isError: true, meta: runView(run()) } })), /调用未成功/)
  for (const value of [undefined, {}, { ...runView(run()), version: 99 }, { ...runView(run()), tasks: [null] },
    { ...runView(run()), plannedTasks: 0 }, { ...runView(run()), usage: { totals: {} } },
    { ...runView(run()), usage: { ...runView(run()).usage, byRole: [{ role: { toString: null } }] } }]) {
    assert.match(render(props(name, value)), /没有可识别的管理数据/)
  }
  const markup = render(props(name, { ...runView(run()), tasks: runView(run()).tasks.slice(0, 1) }))
  assert.match(markup, /另有 1 个计划任务未启动/)
  const zero = usageView({ found: false })
  assert.match(renderToStaticMarkup(React.createElement(loadClient().get('multimodel_usage'), props('multimodel_usage', zero))), /尚未记录执行用量/)
})

test('real DSH tool dispatcher materializes status and plan presentationMeta without changing canonical output', { timeout: 15000 }, async () => {
  const ctx = new Context(), fibers = []
  try {
    fibers.push(await ctx.plugin(SystemPrompt, {}))
    fibers.push(await ctx.plugin(ToolsService))
    fibers.push(await ctx.plugin(nativeExecutor))
    fibers.push(await ctx.plugin(supervisor, configured))
    for (const [name, argument, expected] of [['multimodel_status', {}, rolesView(status)], ['multimodel_plan', args, planView(plan)]]) {
      const batch = await ctx.tools.execute({ calls: [{ type: 'tool-call', id: name, name, arguments: JSON.stringify(argument) }], signal: new AbortController().signal })
      const result = batch.results[0].result
      assert.equal(result.isError, false)
      assert.deepEqual(result.meta, expected)
      assert.notEqual(result.value, undefined)
      assert.deepEqual(JSON.parse(result.content[0].text), result.value)
    }
  } finally {
    for (const fiber of fibers.reverse()) await fiber.dispose()
  }
})
