import { defineTool } from '@deepseek-ai/dsh-tools'
import Schema from '@deepseek-ai/schemastery'
import { modelStatus, normalizeConfig, preparePlan } from './plan.js'
import { executePlan } from './execution.js'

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
  maxRevisions: Schema.number().default(2),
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
const planParameters = {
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
}
const textArray = { type: 'array', items: { type: 'string' }, required: true }
const reportSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    summary: string, deliverables: textArray, verification: textArray, blockers: textArray,
  },
}
const reviewSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    decision: { ...string, enum: ['approved', 'revise', 'blocked'] },
    summary: string, issues: textArray, evidence: textArray,
  },
}
const reviewFields = {
  reviewSessionId: { type: 'string' },
  review: reviewSchema,
  failure: { type: 'string' },
}
const executionRowSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    id: string, title: string,
    worker: { ...workerSchema, required: true },
    status: { ...string, enum: ['approved', 'blocked'] },
    attempts: {
      type: 'array', required: true,
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          attempt: { type: 'number', required: true },
          status: { ...string, enum: ['approved', 'revise', 'blocked'] },
          sessionId: { type: 'string' },
          report: reportSchema,
          ...reviewFields,
        },
      },
    },
    sessionId: { type: 'string' },
    report: reportSchema,
    ...reviewFields,
  },
}

/**
 * Ping and plan preview work even when the optional delegation services
 * are absent. Execution is registered in their dependency-owned scope.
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
          maxRevisions: { type: 'number', required: true },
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
    parameters: planParameters,
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          status: { ...string, const: 'preview' },
          goal: string, acceptance: string,
          lead: { ...routeSchema, required: true },
          reviewer: { ...routeSchema, required: true },
          maxRevisions: { type: 'number', required: true },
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

  ctx.inject(['subagents', 'sessionProjections', 'llm'], (scope) => {
    const busy = new Set()
    scope.tools.register(defineTool({
      name: 'multimodel_execute',
      description: 'Execute an explicitly requested multi-model plan using the configured lead, authorized native spawn workers and independent strong-model reviewer. Check multimodel_status, preview the plan first, then pass the same goal, acceptance and ordered tasks. Workers may modify files within existing DSH permissions. Only the root lead may execute. Every task must receive evidence-based independent approval before later tasks start. Only an explicit actionable revise verdict allows scoped rework by the same worker, bounded by maxRevisions, with a fresh independent review. A separate final audit checks the combined result; failed final audit requires lead intervention. Approved means all gates passed; needs_lead means incomplete or rejected work. Never include credentials. Respect plan mode and do not start implementation when only planning is authorized.',
      parameters: planParameters,
      isConcurrencySafe: () => false,
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: {
            status: { ...string, enum: ['approved', 'needs_lead'] },
            reviewRequired: { type: 'boolean', required: true },
            goal: string,
            reviewer: { ...routeSchema, required: true },
            maxRevisions: { type: 'number', required: true },
            tasks: { type: 'array', items: executionRowSchema, required: true },
            integration: { type: 'object', additionalProperties: false, properties: reviewFields },
            message: string,
          },
        },
        render,
      },
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        const parent = exec.agent
        if (!parent) throw new Error('Delegation requires a live lead conversation.')
        if (busy.has(parent)) throw new Error('The lead already has an active multi-model execution.')
        const plan = preparePlan(args, config)
        busy.add(parent)
        try {
          return await executePlan(scope, parent, plan, exec.signal)
        } finally {
          busy.delete(parent)
        }
      },
    }))
  })
}
