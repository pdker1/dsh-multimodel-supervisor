import { defineTool } from '@deepseek-ai/dsh-tools'

export const name = 'multimodel-supervisor'
export const inject = ['tools']

/**
 * F01: a side-effect-free smoke tool. It verifies that the host loaded the
 * bundle and can call its registered tool. Model selection and scheduling
 * will be implemented and verified in separate changes.
 */
export function apply(ctx) {
  ctx.tools.register(defineTool({
    name: 'multimodel_ping',
    description: 'Check whether MultiModel Supervisor is loaded. This is a plugin entry smoke check, not a model or collaboration readiness check.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          status: { type: 'string', required: true, const: 'loaded' },
          plugin: { type: 'string', required: true, const: name },
          targetHost: { type: 'string', required: true, const: '0.2.2-rc.5' },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(_args, exec) {
      exec.signal.throwIfAborted()
      return { status: 'loaded', plugin: name, targetHost: '0.2.2-rc.5' }
    },
  }))
}
