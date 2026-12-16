// Offline archive acceptance. No DSH home, credentials, models, install scripts,
// or network needed: only the exact SDK dependencies already installed for tests.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { mkdirSync, mkdtempSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { runInNewContext } from 'node:vm'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolsService from '@deepseek-ai/dsh-tools'
import * as nativeExecutor from '@deepseek-ai/dsh-tool-executor-native'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const root = join(repo, '.acceptance')
mkdirSync(root, { recursive: true })
const run = mkdtempSync(join(root, 'bundle-'))
const npm = process.env.npm_execpath
assert.ok(npm, 'Run via npm run verify:bundle')
const env = { ...process.env, npm_config_offline: 'true', npm_config_ignore_scripts: 'true', npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false' }
const pack = JSON.parse(execFileSync(process.execPath, [npm, 'pack', '--offline', '--ignore-scripts', '--json', '--pack-destination', run], {
  cwd: repo, env, encoding: 'utf8', timeout: 60_000,
}))[0]
const wanted = [
  'README.md', 'client/dashboard.js', 'cordis.patch.yml', 'docs/ACCEPTANCE.md', 'examples/demo-plan.json', 'examples/model-roles.patch.yml', 'package.json',
  'src/dashboard.js', 'src/execution.js', 'src/index.js', 'src/plan.js', 'src/privacy.js',
  'src/review.js', 'src/routing.js', 'src/schedule.js', 'src/usage.js',
].sort()
assert.deepEqual(pack.files.map(({ path }) => path).sort(), wanted, 'Unexpected or missing archive files')
const archive = join(run, pack.filename)
const expectedEntries = wanted.map(path => `package/${path}`).sort()
const entries = execFileSync('tar', ['-tzf', archive], { encoding: 'utf8', timeout: 15_000 }).trim().split(/\r?\n/).sort()
assert.deepEqual(entries, expectedEntries, 'Archive must contain only known files')
execFileSync('tar', ['-xzf', archive, '-C', run], { timeout: 15_000 })
const packagedDir = join(run, 'package')
const manifest = JSON.parse(readFileSync(join(packagedDir, 'package.json'), 'utf8'))
assert.equal(manifest.engines.dsh, '0.2.2-rc.5')
assert.equal(manifest.dsh.bundle.patch, './cordis.patch.yml')
assert.equal(manifest.dsh.client.platform, 'web')
assert.deepEqual(manifest.dsh.client.inject, ['@deepseek-ai/dsh-client-ui-tool'])
assert.match(readFileSync(join(packagedDir, manifest.dsh.bundle.patch), 'utf8'), /id: multimodel-supervisor\s+name: dsh-multimodel-supervisor/)
const requirePackaged = createRequire(join(packagedDir, 'package.json'))
const hostEntry = requirePackaged.resolve(manifest.name)
const clientEntry = requirePackaged.resolve(`${manifest.name}/client`)
assert.equal(hostEntry, join(packagedDir, 'src/index.js'))
assert.equal(clientEntry, join(packagedDir, 'client/dashboard.js'))
const supervisor = await import(pathToFileURL(hostEntry).href)
const ctx = new Context()
const fibers = []
let plugin
let statusResult
const toolNames = () => ctx.tools.schemas().map(x => x.name)
async function call(name, args = {}) {
  const batch = await ctx.tools.execute({ calls: [{ type: 'tool-call', id: name, name, arguments: JSON.stringify(args) }], signal: AbortSignal.timeout(5_000) })
  assert.equal(batch.results.length, 1)
  const result = batch.results[0].result
  assert.equal(result.isError, false, `Tool failed: ${name}`)
  return result
}
try {
  fibers.push(await ctx.plugin(SystemPrompt, {}))
  fibers.push(await ctx.plugin(ToolsService))
  fibers.push(await ctx.plugin(nativeExecutor))
  const before = toolNames()
  assert.ok(!before.some(name => name.startsWith('multimodel_')))
  plugin = await ctx.plugin(supervisor, {
    leadProvider: 'fixture', leadModel: 'lead',
    workers: [{ id: 'worker', provider: 'fixture', model: 'small', capabilities: ['coding'] }],
  })
  const names = toolNames()
  for (const name of ['multimodel_ping', 'multimodel_status', 'multimodel_plan']) assert.ok(names.includes(name))
  // Execution and live-session tools require the actual host delegation services;
  // this offline SDK fixture intentionally does not provide those services.
  for (const name of ['multimodel_execute', 'multimodel_usage', 'multimodel_dashboard']) assert.ok(!names.includes(name))
  assert.deepEqual((await call('multimodel_ping')).value, { status: 'loaded', plugin: 'multimodel-supervisor', targetHost: '0.2.2-rc.5' })
  statusResult = await call('multimodel_status')
  assert.equal(statusResult.value.ready, true)
  assert.equal(statusResult.meta.kind, 'roles')
  const plan = await call('multimodel_plan', { goal: 'fixture goal', acceptance: 'fixture check', tasks: [{ title: 'fixture task', instruction: 'inspect only', scope: 'fixture.txt', criteria: 'read only', worker: 'worker' }] })
  assert.equal(plan.value.status, 'preview')
  assert.equal(plan.meta.kind, 'plan')
  assert.deepEqual(JSON.parse(plan.content[0].text), plan.value)
  await plugin.dispose()
  plugin = undefined
  assert.deepEqual(toolNames(), before, 'Native registrations must be reversed on unload')
} finally {
  if (plugin) await plugin.dispose()
  for (const fiber of fibers.reverse()) await fiber.dispose()
}

let entry
runInNewContext(readFileSync(clientEntry, 'utf8'), { window: { __ModuleLoader__: { load: value => { assert.equal(entry, undefined); entry = value } } } })
assert.equal(entry.id, manifest.name)
const cards = new Map()
const client = entry.factory(name => { assert.equal(name, 'react'); return React })
client.apply({ slots: { inject(name, cb) { assert.equal(name, 'tool.call.toolview'); cb() }, register(options, component) {
  assert.equal(cards.has(options.key), false); cards.set(options.key, component)
} } })
assert.deepEqual([...cards.keys()].sort(), ['multimodel_dashboard', 'multimodel_execute', 'multimodel_plan', 'multimodel_status', 'multimodel_usage'])
const rendered = renderToStaticMarkup(React.createElement(cards.get('multimodel_status'), { toolName: 'multimodel_status', phase: 'result', block: { meta: statusResult.meta, isError: false } }))
assert.match(rendered, /Lead · 主模型/)
assert.match(rendered, /fixture \/ small/)
assert.doesNotMatch(rendered, /没有可识别的管理数据/)

console.log(JSON.stringify({ result: 'passed', archive, integrity: pack.integrity, files: pack.entryCount,
  node: process.version, sdk: manifest.engines.dsh, hostEntry: 'passed', nativeToolCallUnload: 'passed',
  clientFactoryAndSsr: 'passed', fullDshHost: 'not_run', realModelApi: 'not_run' }, null, 2))
