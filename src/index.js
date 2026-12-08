import { defineTool } from '@deepseek-ai/dsh-tools'
import Schema from '@deepseek-ai/schemastery'
import { modelStatus, normalizeConfig, preparePlan } from './plan.js'

export const name = 'multimodel-supervisor'
export const inject = ['tools']

export const Config = Schema.object({
  leadProvider: Schema.string().default(''),
  leadModel: Schema.string().default(''),
  reviewerProvider: Schema.string().default(''),
  reviewerModel: Schema.string().default(''),
  workers: Schema.array(Schema.object({
    id: Schema.string().required(),
    provider: Schema.string().required(),
    model: Schema.string().required(),
  })).default([]),
  maxTasks: Schema.number().default(6),
})

const string = { type: 'string', required: true }
const routeSchema = {
  type: 'object',
  additionalProperties: false,
  properties: { provider: string, model: string },
}
const workerSchema = {
  type: 'object',
  additionalProperties: false,
  properties: { id: string, provider: string, model: string },
}
const taskSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: string, title: string, instruction: string, scope: string, criteria: string,
    worker: { ...workerSchema, required: true },
  },
}
const render = (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }]

/**
 * F01: a side-effect-free smoke tool. It verifies that the host loaded the
 * bundle and can call its registered tool. Model selection and scheduling
 * will be implemented and verified in separate changes.
 */
export function apply(ctx, input = {}) {
  const config = normalizeConfig(input)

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

  ctx.tools.register(defineTool({
    name: 'multimodel_status',
    description: 'Show the user-configured model roles and task limit. ready means the role configuration is complete; runtime model availability is not checked.',
    parameters: {},
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ready: { type: 'boolean', required: true },
          lead: routeSchema,
          reviewer: routeSchema,
          workers: { type: 'array', items: workerSchema, required: true },
          maxTasks: { type: 'number', required: true },
          message: string,
        },
      },
      render,
    },
    async execute(_args, exec) {
      exec.signal.throwIfAborted()
      return modelStatus(config)
    },
  }))

  ctx.tools.register(defineTool({
    name: 'multimodel_plan',
    description: 'Preview an ordered multi-model task plan. Check multimodel_status and assign each task to a configured worker alias. Return a validated plan only; this does not run models, tools or write files.',
    parameters: {
      goal: { ...string, description: 'The user goal and relevant constraints.' },
      acceptance: { ...string, description: 'Overall acceptance criteria.' },
      tasks: {
        type: 'array', required: true,
        items: {
          type: 'object', additionalProperties: false,
          properties: {
            title: string, instruction: string, scope: string, criteria: string,
            worker: { ...string, description: 'An alias from multimodel_status.' },
          },
        },
      },
    },
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          status: { ...string, const: 'preview' },
          goal: string, acceptance: string,
          lead: { ...routeSchema, required: true },
          reviewer: { ...routeSchema, required: true },
          tasks: { type: 'array', items: taskSchema, required: true },
        },
      },
      render,
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      return preparePlan(args, config)
    },
  }))
}
