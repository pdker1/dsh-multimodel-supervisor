import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConfig, modelStatus, preparePlan } from '../src/plan.js'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolsService from '@deepseek-ai/dsh-tools'
import * as nativeExecutor from '@deepseek-ai/dsh-tool-executor-native'
import * as supervisor from '../src/index.js'

const roleInput = {
  leadProvider: 'gateway-a',
  leadModel: 'strong-model',
  workers: [
    { id: 'code', provider: 'gateway-a', model: 'small-code-model' },
    { id: 'research', provider: 'gateway-b', model: 'small-general-model' },
  ],
}
const task = {
  title: '实现计算函数',
  instruction: '保留中文和换行。\n```js\nreturn 1 + 1\n```',
  scope: 'src/calc.js',
  criteria: '输入边界测试通过\n不得修改其他文件。',
  worker: 'code',
}
const input = {
  goal: '协作完成\n计算模块',
  acceptance: '检查全部测试\n输出明确证据',
  tasks: [task, { ...task, title: '检查资料', worker: 'research' }],
}

test('roles are explicitly configured; the reviewer defaults to the lead', () => {
  const roles = normalizeConfig(roleInput)
  assert.equal(modelStatus(roles).ready, true)
  assert.deepEqual(roles.reviewer, roles.lead)
  assert.equal(modelStatus(normalizeConfig()).ready, false)
  const independent = normalizeConfig({
    ...roleInput, reviewerProvider: 'gateway-c', reviewerModel: 'strong-reviewer',
  })
  assert.equal(independent.reviewer.model, 'strong-reviewer')
})

test('reject ambiguous and invalid roles before planning', () => {
  assert.throws(() => normalizeConfig({ ...roleInput, leadModel: '' }), /both a provider and model/)
  assert.throws(() => normalizeConfig({ ...roleInput, reviewerModel: 'reviewer' }), /both a provider and model/)
  assert.throws(() => normalizeConfig({ ...roleInput, workers: [roleInput.workers[0], roleInput.workers[0]] }), /unique/)
  assert.throws(() => normalizeConfig({ ...roleInput, workers: [{ id: 'lead', provider: 'a', model: 'b' }] }), /reserved/)
  assert.throws(() => normalizeConfig({ ...roleInput, workers: [{ id: 'code', provider: 'gateway-a', model: 'strong-model' }] }), /different model/)
  assert.throws(() => normalizeConfig({ ...roleInput, maxTasks: 0 }), /integer/)
})

test('revision cap is configuration-only and credential-like input is rejected without echoing it', () => {
  assert.equal(modelStatus(normalizeConfig(roleInput)).maxRevisions, 2)
  for (const maxRevisions of [-1, 6, 1.5, NaN, '2']) {
    assert.throws(() => normalizeConfig({ ...roleInput, maxRevisions }), /maxRevisions/)
  }
  const config = normalizeConfig({ ...roleInput, maxRevisions: 0 })
  assert.equal(preparePlan({ ...input, maxRevisions: 100 }, config).maxRevisions, 0)
  const secret = 'sk-' + 'fakecredentialonlyfortests12345'
  const errors = [
    () => normalizeConfig({ ...roleInput, leadModel: secret }),
    () => preparePlan({ ...input, goal: secret }, config),
    () => preparePlan({ ...input, tasks: [{ ...task, instruction: 'password: ' + 'fakepasswordonlyfortests' }] }, config),
  ]
  for (const call of errors) {
    assert.throws(call, error => /Potential credential/.test(error.message) && !error.message.includes(secret) && !error.message.includes('fakepassword'))
  }
})

test('ordered preview preserves multiline Chinese, code, and assigned provider routes', () => {
  const plan = preparePlan(input, normalizeConfig(roleInput))
  assert.equal(plan.status, 'preview')
  assert.equal(plan.goal, input.goal)
  assert.equal(plan.tasks[0].instruction, task.instruction)
  assert.equal(plan.tasks[0].criteria, task.criteria)
  assert.deepEqual(plan.tasks.map(x => x.id), ['task-1', 'task-2'])
  assert.equal(plan.tasks[1].worker.provider, 'gateway-b')
  assert.equal(plan.tasks[0].worker.model, 'small-code-model')
  assert.deepEqual(preparePlan(input, normalizeConfig(roleInput)), plan)
})

const capabilityRoles = {
  ...roleInput,
  workers: [
    { ...roleInput.workers[0], capabilities: ['coding', 'testing'], maxDifficulty: 'standard', priority: 0 },
    { ...roleInput.workers[1], capabilities: ['research', 'documentation'], maxDifficulty: 'complex', priority: 10 },
    { id: 'light-first', provider: 'gateway-c', model: 'light-1', capabilities: ['coding'], maxDifficulty: 'simple', priority: 20 },
    { id: 'light-preferred', provider: 'gateway-c', model: 'light-2', capabilities: ['coding', 'general'], maxDifficulty: 'simple', priority: 10 },
    { id: 'light-tie', provider: 'gateway-d', model: 'light-3', capabilities: ['coding'], maxDifficulty: 'simple', priority: 10 },
  ],
}
const auto = (taskType, difficulty) => ({ ...task, worker: 'auto', taskType, difficulty })

test('configured capabilities are explicit, validated and not inferred from model name', () => {
  const old = modelStatus(normalizeConfig(roleInput))
  assert.deepEqual(old.workers.map(w => ({ capabilities: w.capabilities, maxDifficulty: w.maxDifficulty, priority: w.priority })),
    Array(2).fill({ capabilities: [], maxDifficulty: 'standard', priority: 50 }))
  const config = normalizeConfig(capabilityRoles)
  const status = modelStatus(config)
  status.workers[0].capabilities.push('research')
  assert.deepEqual(config.workers[0].capabilities, ['coding', 'testing'])
  for (const patch of [
    { capabilities: ['unknown'] }, { capabilities: ['coding', 'coding'] },
    { capabilities: 'coding' }, { capabilities: null }, { maxDifficulty: 'expert' },
    { maxDifficulty: null }, { priority: -1 }, { priority: 101 }, { priority: 0.5 }, { priority: '10' },
    { id: 'auto' },
  ]) {
    assert.throws(() => normalizeConfig({ ...roleInput, workers: [{ ...roleInput.workers[0], ...patch }] }),
      /capabilities|maxDifficulty|priority|reserved/)
  }
  assert.throws(() => preparePlan({ ...input, tasks: [auto('coding', 'simple')] }, normalizeConfig(roleInput)), /no configured Worker/)
})

test('automatic routing matches capability, picks smallest adequate declared tier, then priority and stable order', () => {
  const config = normalizeConfig(capabilityRoles)
  const args = { ...input, tasks: [auto('coding', 'simple'), auto('coding', 'standard'), auto('research', 'complex'), auto('testing', 'simple')] }
  const preview = preparePlan(args, config)
  assert.deepEqual(preview.tasks.map(t => t.worker.id), ['light-preferred', 'code', 'research', 'code'])
  assert.deepEqual(preview.tasks[0].routing.eligibleWorkers, ['light-preferred', 'light-tie', 'light-first', 'code'])
  assert.equal(preview.tasks[0].routing.mode, 'auto')
  assert.equal(preview.tasks[0].routing.taskType, 'coding')
  assert.equal(preview.tasks[0].routing.difficulty, 'simple')
  assert.match(preview.tasks[0].routing.reason, /smallest adequate/)
  assert.deepEqual(preview.tasks[0].worker, { id: 'light-preferred', provider: 'gateway-c', model: 'light-2' })
  assert.deepEqual(preparePlan(args, config), preview)
  assert.throws(() => preparePlan({ ...input, tasks: [auto('coding', 'complex')] }, config), /no configured Worker/)
  assert.throws(() => preparePlan({ ...input, tasks: [auto('analysis', 'simple')] }, config), /no configured Worker/)
})

test('manual routing is backward compatible and classified manual override must meet capability constraints', () => {
  const config = normalizeConfig(capabilityRoles)
  const preview = preparePlan({ ...input, tasks: [task, { ...auto('coding', 'simple'), worker: 'code' }] }, config)
  assert.deepEqual(preview.tasks.map(t => t.routing.mode), ['manual', 'manual'])
  assert.equal(preview.tasks[0].routing.taskType, undefined)
  assert.equal(preview.tasks[1].worker.id, 'code')
  assert.deepEqual(preview.tasks[1].routing.eligibleWorkers, ['light-preferred', 'light-tie', 'light-first', 'code'])
  assert.throws(() => preparePlan({ ...input, tasks: [{ ...auto('coding', 'simple'), worker: 'research' }] }, config), /does not match/)
  assert.throws(() => preparePlan({ ...input, tasks: [{ ...auto('coding', 'complex'), worker: 'code' }] }, config), /does not match/)
  assert.throws(() => preparePlan({ ...input, tasks: [{ ...auto('coding', 'simple'), worker: 'lead' }] }, config), /configured worker/)
  assert.throws(() => preparePlan({ ...input, tasks: [{ ...auto('coding', 'simple'), worker: 'code' }] }, normalizeConfig(roleInput)), /does not match/)
})

test('automatic routing fails closed for absent, invalid or credential-like classification without echoing raw values', () => {
  const config = normalizeConfig(capabilityRoles)
  const secret = 'sk-' + 'fakecredentialonlyfortests12345'
  for (const malformed of [
    { ...task, worker: 'auto' },
    auto('coding', undefined), auto(undefined, 'standard'), auto('coding', 'high'), auto('code', 'simple'),
    auto(null, 'simple'), auto(secret, 'simple'), { ...task, taskType: 'coding' },
  ]) {
    assert.throws(() => preparePlan({ ...input, tasks: [malformed] }, config),
      error => /taskType and difficulty/.test(error.message) && !error.message.includes(secret))
  }
})

test('parallel schedule is opt-in, contiguous, bounded and allows shared reads', () => {
  const roles = normalizeConfig(roleInput)
  assert.equal(modelStatus(roles).maxParallel, 2)
  assert.deepEqual(preparePlan(input, roles).batches.map(batch => batch.taskIds), [['task-1'], ['task-2']])
  const independent = n => ({
    ...task, parallelGroup: 'independent', readPaths: ['docs/spec.md'], writePaths: [`src/module-${n}.js`],
  })
  const grouped = { ...input, tasks: [independent(1), independent(2), independent(3), task] }
  const bounded = preparePlan({ ...grouped, maxParallel: 99 }, roles)
  assert.equal(bounded.maxParallel, 2)
  assert.deepEqual(bounded.batches.map(batch => batch.taskIds), [['task-1', 'task-2'], ['task-3'], ['task-4']])
  assert.deepEqual(preparePlan(grouped, normalizeConfig({ ...roleInput, maxParallel: 1 })).batches.map(batch => batch.taskIds),
    [['task-1'], ['task-2'], ['task-3'], ['task-4']])
  for (const maxParallel of [0, 5, 1.5, '2', NaN]) {
    assert.throws(() => normalizeConfig({ ...roleInput, maxParallel }), /maxParallel/)
  }
})

test('reject ambiguous paths, overlapping writes and noncontiguous groups before dispatch', () => {
  const roles = normalizeConfig(roleInput)
  const a = { ...task, parallelGroup: 'independent', readPaths: ['docs/spec.md'], writePaths: ['src/a'] }
  const b = { ...a, writePaths: ['src/b'], readPaths: ['docs/spec.md'] }
  const preview = tasks => preparePlan({ ...input, tasks }, roles)
  assert.doesNotThrow(() => preview([a, b]))
  for (const bad of [
    { ...b, writePaths: ['SRC/A'] },
    { ...b, writePaths: ['src/a/file.js'] },
    { ...b, readPaths: ['src/a/file.js'] },
    { ...b, writePaths: ['docs'] },
    { ...b, readPaths: ['src'], writePaths: [] },
  ]) assert.throws(() => preview([a, bad]), /Parallel scope conflict/)
  for (const path of ['.', '..', '/root', 'C:/src/x.js', 'src/../a', 'src\\a', 'src/*', 'src//a', 'src/a.', 'src/COM1.js', 'src/FOO~1.js', 'src/a b', 'src/a:stream']) {
    assert.throws(() => preview([a, { ...b, writePaths: [path] }]), /workspace-relative/)
  }
  assert.throws(() => preview([a, { ...b, writePaths: ['src/B', 'src/b'] }]), /duplicate/)
  assert.throws(() => preview([a, { ...b, writePaths: [] , readPaths: [] }]), /at least one/)
  assert.throws(() => preview([a, { ...b, readPaths: undefined }]), /explicit array/)
  assert.throws(() => preview([a, task, b]), /contiguous/)
  assert.throws(() => preview([{ ...task, readPaths: [] }]), /parallelGroup/)
})

test('reject missing or oversized fields and tasks assigned outside the role configuration', () => {
  const roles = normalizeConfig(roleInput)
  assert.throws(() => preparePlan(input, normalizeConfig()), /Complete model-role/)
  assert.throws(() => preparePlan({ ...input, goal: ' ' }, roles), /goal/)
  assert.throws(() => preparePlan({ ...input, acceptance: undefined }, roles), /acceptance/)
  assert.throws(() => preparePlan({ ...input, tasks: [] }, roles), /ordered tasks/)
  assert.throws(() => preparePlan({ ...input, tasks: [{ ...task, criteria: '' }] }, roles), /criteria/)
  assert.throws(() => preparePlan({ ...input, tasks: [{ ...task, scope: undefined }] }, roles), /scope/)
  assert.throws(() => preparePlan({ ...input, tasks: [{ ...task, worker: 'arbitrary' }] }, roles), /configured worker/)
  assert.throws(() => preparePlan({ ...input, tasks: [{ ...task, instruction: 'x'.repeat(4001) }] }, roles), /4000/)
  assert.throws(() => preparePlan(input, normalizeConfig({ ...roleInput, maxTasks: 1 })), /1–1/)
})

test('real DSH SDK validates configuration, status and preview, including failed input', { timeout: 15000 }, async () => {
  const ctx = new Context()
  const fibers = []
  try {
    fibers.push(await ctx.plugin(SystemPrompt, {}))
    fibers.push(await ctx.plugin(ToolsService))
    fibers.push(await ctx.plugin(nativeExecutor))
    let i = 0
    const call = async (name, args) => {
      const batch = await ctx.tools.execute({
        calls: [{ type: 'tool-call', id: `f02-${++i}`, name, arguments: JSON.stringify(args) }],
        signal: new AbortController().signal,
      })
      return batch.results[0].result
    }
    const unconfiguredPlugin = await ctx.plugin(supervisor)
    fibers.push(unconfiguredPlugin)
    const unconfigured = await call('multimodel_status', {})
    assert.equal(unconfigured.isError, false)
    assert.equal(unconfigured.value.ready, false)
    assert.equal((await call('multimodel_plan', input)).isError, true)
    await unconfiguredPlugin.dispose()
    fibers.pop()

    fibers.push(await ctx.plugin(supervisor, roleInput))
    const status = await call('multimodel_status', {})
    assert.equal(status.isError, false)
    assert.equal(status.value.ready, true)
    assert.equal(status.value.reviewer.model, 'strong-model')
    const plan = await call('multimodel_plan', input)
    assert.equal(plan.isError, false)
    assert.deepEqual(plan.value, preparePlan(input, normalizeConfig(roleInput)))
    assert.deepEqual(JSON.parse(plan.content[0].text), plan.value)
    const unknown = await call('multimodel_plan', { ...input, tasks: [{ ...task, worker: 'unknown' }] })
    assert.equal(unknown.isError, true)
    const missing = await call('multimodel_plan', { ...input, tasks: [{ ...task, scope: undefined }] })
    assert.equal(missing.isError, true)
    const legacyPlugin = fibers.pop()
    await legacyPlugin.dispose()
    fibers.push(await ctx.plugin(supervisor, capabilityRoles))
    const richStatus = await call('multimodel_status', {})
    assert.equal(richStatus.isError, false)
    assert.deepEqual(richStatus.value.workers[0].capabilities, ['coding', 'testing'])
    const classified = { ...input, tasks: [auto('coding', 'simple'), auto('research', 'complex')] }
    const routed = await call('multimodel_plan', classified)
    assert.equal(routed.isError, false)
    assert.deepEqual(routed.value, preparePlan(classified, normalizeConfig(capabilityRoles)))
    assert.equal((await call('multimodel_plan', { ...input, tasks: [auto('analysis', 'complex')] })).isError, true)
  } finally {
    for (const fiber of fibers.reverse()) await fiber.dispose()
  }
})
