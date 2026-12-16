import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { normalizeConfig, preparePlan } from '../src/plan.js'

test('documented demo plan is a valid preview with two distinct worker routes and serial dependency', () => {
  const args = JSON.parse(readFileSync(new URL('../examples/demo-plan.json', import.meta.url), 'utf8'))
  const config = normalizeConfig({
    leadProvider: 'gateway-a', leadModel: 'strong-model',
    workers: [
      { id: 'code', provider: 'gateway-a', model: 'small-code-model', capabilities: ['coding', 'testing'], maxDifficulty: 'standard', priority: 10 },
      { id: 'research', provider: 'gateway-b', model: 'small-general-model', capabilities: ['research', 'documentation', 'analysis', 'general'], maxDifficulty: 'standard', priority: 20 },
    ],
  })
  const preview = preparePlan(args, config)
  assert.equal(preview.status, 'preview')
  assert.deepEqual(preview.tasks.map(t => t.worker.id), ['code', 'research'])
  assert.deepEqual(preview.tasks.map(t => t.routing.mode), ['auto', 'auto'])
  assert.equal(preview.batches.length, 2)
  assert.deepEqual(preview.reviewer, preview.lead)
})
