// Scoped test double for verify-profile.ps1, NOT a real DSH host.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const home = process.env.DSH_HOME
assert.match(home, /dsh-supervisor-acceptance-[a-f0-9]+[\\/]home$/)
assert.equal(process.env.npm_config_offline, 'true')
assert.equal(process.env.npm_config_ignore_scripts, 'true')
const name = 'dsh-multimodel-supervisor'
const dir = join(home, 'profiles', 'web')
const file = join(dir, 'package.json')
const args = process.argv.slice(2)
if (args[0] === '--version') {
  console.log(process.env.TEST_DSH_VERSION || '0.2.2-rc.5')
} else if (args.join(' ') === '--profile web --dump-default-config') {
  assert.equal(existsSync(file), false)
  mkdirSync(dir, { recursive: true })
  writeFileSync(file, JSON.stringify({ dependencies: {}, dsh: { profile: { bundles: ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app'] } } }))
  console.log('- id: base')
} else {
  const manifest = JSON.parse(readFileSync(file, 'utf8'))
  if (args[0] === 'plugin' && args[3] === 'add') {
    assert.deepEqual(args.slice(1, 4), ['--profile', 'web', 'add'])
    assert.match(args[4], /^file:.*dsh-multimodel-supervisor-0\.1\.0\.tgz$/)
    assert.deepEqual(args.slice(5), ['--offline', '--ignore-scripts'])
    manifest.dependencies[name] = args[4]
    manifest.dsh.profile.bundles.push(name)
    writeFileSync(file, JSON.stringify(manifest))
    console.log('fixture installed')
  } else if (args.join(' ') === '--profile web --dump-config') {
    console.log('- id: base')
    if (manifest.dependencies?.[name]) console.log('- id: multimodel-supervisor\n  name: dsh-multimodel-supervisor')
  } else if (args.join(' ') === `plugin --profile web remove ${name}`) {
    assert.ok(manifest.dependencies[name])
    delete manifest.dependencies[name]
    if (!Object.keys(manifest.dependencies).length) delete manifest.dependencies
    manifest.dsh.profile.bundles = manifest.dsh.profile.bundles.filter(x => x !== name)
    writeFileSync(file, JSON.stringify(manifest))
    console.log('fixture removed')
  } else throw Error(`Unexpected fixture args: ${JSON.stringify(args)}`)
}
