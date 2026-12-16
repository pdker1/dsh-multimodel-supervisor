import test from 'node:test'
import assert from 'node:assert/strict'
import { Context } from '@deepseek-ai/cordis'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolsService from '@deepseek-ai/dsh-tools'
import * as nativeExecutor from '@deepseek-ai/dsh-tool-executor-native'
import * as supervisor from '../src/index.js'

test('F01: the real DSH SDK loads, calls, and unloads the native tool', { timeout: 15000 }, async () => {
  const ctx = new Context()
  const fibers = []
  try {
    fibers.push(await ctx.plugin(SystemPrompt, {}))
    fibers.push(await ctx.plugin(ToolsService))
    fibers.push(await ctx.plugin(nativeExecutor))
    const plugin = await ctx.plugin(supervisor)
    fibers.push(plugin)

    assert.ok(ctx.tools.schemas().some(schema => schema.name === 'multimodel_ping'))
    const batch = await ctx.tools.execute({
      calls: [{
        type: 'tool-call',
        id: 'f01-smoke-call',
        name: 'multimodel_ping',
        arguments: '{}',
      }],
      signal: new AbortController().signal,
    })
    assert.equal(batch.results.length, 1)
    const { callId, result } = batch.results[0]
    const expected = {
      status: 'loaded',
      plugin: 'multimodel-supervisor',
      targetHost: '0.2.2-rc.5',
    }
    assert.equal(callId, 'f01-smoke-call')
    assert.equal(result.isError, false)
    assert.deepEqual(result.value, expected)
    assert.deepEqual(JSON.parse(result.content[0].text), expected)

    await plugin.dispose()
    fibers.pop()
    assert.ok(!ctx.tools.schemas().some(schema => schema.name === 'multimodel_ping'))
  } finally {
    for (const fiber of fibers.reverse()) await fiber.dispose()
  }
})
