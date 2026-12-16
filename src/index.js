import { defineTool } from '@deepseek-ai/dsh-tools'
import Schema from '@deepseek-ai/schemastery'
import { modelStatus, normalizeConfig, preparePlan } from './plan.js'
import { executePlan } from './execution.js'
import { DIFFICULTIES, TASK_TYPES } from './routing.js'
import { UsageMeter } from './usage.js'
import { currentDashboard, dashboardViewSchema, pendingDashboard, planView, presentDashboard, rolesView, runView, usageView } from './dashboard.js'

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
    capabilities: Schema.array(Schema.string()).default([]),
    maxDifficulty: Schema.string().default('standard'),
    priority: Schema.number().default(50),
  })).default([]),
  maxTasks: Schema.number().default(6),
  maxRevisions: Schema.number().default(2),
  maxParallel: Schema.number().default(2),
  pricingCurrency: Schema.string().default('USD'),
  modelPrices: Schema.array(Schema.object({
    provider: Schema.string().required(),
    model: Schema.string().required(),
    inputPerMillion: Schema.number().required(),
    outputPerMillion: Schema.number().required(),
    cacheReadPerMillion: Schema.number(),
    cacheWritePerMillion: Schema.number(),
  })).default([]),
})

const string = { type: 'string', required: true }
const routeSchema = {
  type: 'object',
  additionalProperties: false,
  properties: { provider: string, model: string },
}
const number = { type: 'number', required: true }
const currencySchema = { type: 'string', enum: ['USD', 'CNY'], required: true }
const priceSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    provider: string, model: string, inputPerMillion: number, outputPerMillion: number,
    cacheReadPerMillion: { type: 'number' }, cacheWritePerMillion: { type: 'number' },
  },
}
const roleType = { ...string, enum: ['worker', 'reviewer', 'integration'] }
const usageFields = {
  activations: number, observedActivations: number, observedCalls: number, reportedCalls: number,
  missingUsageCalls: number, exactTotalCalls: number, pricedCalls: number, routeUnverifiedCalls: number,
  usageCoverage: { ...string, enum: ['unknown', 'partial', 'reported'] },
  costCoverage: { ...string, enum: ['unknown', 'partial', 'estimated'] },
  tokens: {
    type: 'object', additionalProperties: false,
    properties: Object.fromEntries(['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens',
      'reasoningTokens', 'totalTokens', 'accountedTokens'].map(name => [name, { type: 'number' }])),
  },
  estimatedCost: { type: 'number' },
}
const usageGroupSchema = fields => ({ type: 'object', additionalProperties: false, properties: { ...fields, ...usageFields } })
const usageSchema = {
  type: 'object', additionalProperties: false,
  properties: {
    scope: { ...string, const: 'delegated-children' },
    status: { ...string, enum: ['running', 'approved', 'needs_lead', 'cancelled', 'failed'] },
    currency: currencySchema,
    observerEnabled: { type: 'boolean', required: true },
    totals: { ...usageGroupSchema({}), required: true },
    byRole: { type: 'array', required: true, items: usageGroupSchema({ role: roleType }) },
    byModel: { type: 'array', required: true, items: usageGroupSchema({ provider: string, model: string }) },
    byTask: { type: 'array', required: true, items: usageGroupSchema({ taskId: string }) },
    activations: { type: 'array', required: true, items: usageGroupSchema({
      activationId: string, sessionId: { type: 'string' }, role: roleType,
      provider: string, model: string, taskId: { type: 'string' }, attempt: { type: 'number' },
      outcome: { ...string, enum: ['running', 'completed', 'stopped', 'failed', 'cancelled'] },
    }) },
  },
}
const workerSchema = {
  type: 'object',
  additionalProperties: false,
  properties: { id: string, provider: string, model: string },
}
const taskTypeSchema = { type: 'string', enum: [...TASK_TYPES] }
const difficultySchema = { type: 'string', enum: [...DIFFICULTIES] }
const configuredWorkerSchema = {
  ...workerSchema,
  properties: {
    ...workerSchema.properties,
    capabilities: { type: 'array', items: taskTypeSchema, required: true },
    maxDifficulty: { ...difficultySchema, required: true },
    priority: { type: 'number', required: true },
  },
}
const routingSchema = {
  type: 'object', additionalProperties: false, required: true,
  properties: {
    mode: { ...string, enum: ['manual', 'auto'] },
    taskType: taskTypeSchema,
    difficulty: difficultySchema,
    eligibleWorkers: { type: 'array', items: { type: 'string' } },
    reason: string,
  },
}
const paths = { type: 'array', items: { type: 'string' } }
const parallelFields = {
  parallelGroup: { type: 'string', description: 'Optional contiguous independent group alias. Omit for serial tasks.' },
  readPaths: { ...paths, description: 'Explicit workspace-relative paths read by this task; required in a parallel group, may be empty.' },
  writePaths: { ...paths, description: 'Explicit workspace-relative paths written by this task; required in a parallel group, may be empty.' },
}
const batchesSchema = {
  type: 'array', required: true,
  items: { type: 'object', additionalProperties: false, properties: {
    id: string, taskIds: { ...paths, required: true },
  } },
}
const taskSchema = {
  type: 'object',
  additionalProperties: false,
  properties: {
    id: string, title: string, instruction: string, scope: string, criteria: string,
    worker: { ...workerSchema, required: true },
    routing: routingSchema,
    ...parallelFields,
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
        worker: { ...string, description: 'A configured worker alias, or auto to select by declared taskType and difficulty.' },
        taskType: { ...taskTypeSchema, description: 'Lead-assessed task type; required with auto or difficulty.' },
        difficulty: { ...difficultySchema, description: 'Lead-assessed difficulty; required with auto or taskType.' },
        ...parallelFields,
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
    routing: routingSchema,
    batchId: string,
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
    description: 'Show user-configured model roles, declared Worker task capabilities, maxDifficulty, priority and limits. ready means role configuration is complete; runtime model availability and capability claims are not verified.',
    parameters: {},
    presentCall: pendingDashboard('Multi-model roles'),
    presentResult: presentDashboard('Multi-model roles'),
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          ready: { type: 'boolean', required: true },
          lead: routeSchema,
          reviewer: routeSchema,
          workers: { type: 'array', items: configuredWorkerSchema, required: true },
          maxTasks: { type: 'number', required: true },
          maxRevisions: { type: 'number', required: true },
          maxParallel: { type: 'number', required: true },
          pricingCurrency: currencySchema,
          modelPrices: { type: 'array', required: true, items: priceSchema },
          message: string,
        },
      },
      render,
      presentationMeta: (_args, value) => rolesView(value),
    },
    async execute(_args, exec) {
      exec.signal.throwIfAborted()
      return modelStatus(config)
    },
  }))

  ctx.tools.register(defineTool({
    name: 'multimodel_plan',
    description: 'Preview an ordered multi-model plan and bounded execution batches. Use a configured worker alias, or worker=auto plus taskType and difficulty assessed by the Lead. Auto selects a declared matching capability and smallest adequate difficulty, then lower priority and config order; no matching Worker means revise the plan. Only explicitly independent contiguous parallelGroup tasks with complete readPaths and writePaths declarations may run together; reject overlapping write/read or write/write scopes. Omit group fields for dependent, uncertain, shared-resource or serial tasks. Return a validated preview only; no model calls or writes.',
    parameters: planParameters,
    presentCall: pendingDashboard('Multi-model plan'),
    presentResult: presentDashboard('Multi-model plan'),
    output: {
      schema: {
        type: 'object', additionalProperties: false,
        properties: {
          status: { ...string, const: 'preview' },
          goal: string, acceptance: string,
          lead: { ...routeSchema, required: true },
          reviewer: { ...routeSchema, required: true },
          maxRevisions: { type: 'number', required: true },
          maxParallel: { type: 'number', required: true },
          tasks: { type: 'array', items: taskSchema, required: true },
          batches: batchesSchema,
        },
      },
      render,
      presentationMeta: (_args, value) => planView(value),
    },
    async execute(args, exec) {
      exec.signal.throwIfAborted()
      return preparePlan(args, config)
    },
  }))

  ctx.inject(['subagents', 'sessionProjections', 'llm'], (scope) => {
    // One executing plan per plugin instance; distinct parent sessions may
    // share the same workspace, so do not overlap plugin-managed plans.
    let busy = false
    // Current-live-session state, bounded projection only (not raw prompts,
    // reports, or historical Session objects). No cross-session lookup.
    const lastRuns = new WeakMap()
    scope.tools.register(defineTool({
      name: 'multimodel_dashboard',
      description: 'Show an interactive native Web card of configured roles, latest execution, task batches, independent review excerpts and reported usage. Read-only; never starts models, changes configuration or approves work. In-progress, cancelled and failed runs without a final verdict show unconfirmed tasks.',
      parameters: {},
      isConcurrencySafe: () => true,
      presentCall: pendingDashboard('Multi-model supervisor dashboard'),
      presentResult: presentDashboard('Multi-model supervisor dashboard'),
      output: {
        schema: dashboardViewSchema,
        render,
        presentationMeta: (_args, value) => value,
      },
      async execute(_args, exec) {
        exec.signal.throwIfAborted()
        return currentDashboard(modelStatus(config), lastRuns.get(exec.agent?.session))
      },
    }))
    scope.tools.register(defineTool({
      name: 'multimodel_usage',
      description: 'Read the current conversation’s latest delegated-child execution usage, including failed/cancelled plans. Counts come from native Session usage events only; missing data is unknown. Costs are estimates using configured rates, not bills. Root Lead planning, unrelated sessions and unreported provider usage are excluded.',
      parameters: {},
      isConcurrencySafe: () => true,
      presentCall: pendingDashboard('Multi-model usage'),
      presentResult: presentDashboard('Multi-model usage'),
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: { found: { type: 'boolean', required: true }, usage: usageSchema, message: string },
        },
        render,
        presentationMeta: (_args, value) => usageView(value),
      },
      async execute(_args, exec) {
        exec.signal.throwIfAborted()
        const meter = lastRuns.get(exec.agent?.session)?.meter
        return meter
          ? { found: true, usage: meter.snapshot(), message: 'Only reported delegated-child usage; estimates are not provider bills.' }
          : { found: false, message: 'No execution usage recorded for this live conversation.' }
      },
    }))
    scope.tools.register(defineTool({
      name: 'multimodel_execute',
      description: 'Execute an explicitly requested multi-model plan using the configured lead, authorized native spawn workers and independent reviewer. Preview first and pass the same plan parameters. Auto worker routing requires Lead-assessed taskType and difficulty, uses only configured capabilities, and all selected routes must pass DSH authorization and availability preflight; never silently switch to another model on failure. Only explicitly independent contiguous groups with disjoint write/read and write/write declared paths may run concurrently, bounded by maxParallel. No hidden dependencies or shared resources; omit group fields if uncertain. Worker activations in a batch settle before serial independent review and same-worker bounded revision; every task in the batch must approve before another batch starts. Existing DSH permissions apply, declared paths are not a sandbox. A mandatory final audit checks the combined result. Approved means all gates passed; needs_lead means incomplete or rejected work. Never include credentials. Respect plan mode.',
      parameters: planParameters,
      isConcurrencySafe: () => false,
      presentCall: pendingDashboard('Multi-model execution', 'execute'),
      presentResult: presentDashboard('Multi-model execution'),
      output: {
        schema: {
          type: 'object', additionalProperties: false,
          properties: {
            status: { ...string, enum: ['approved', 'needs_lead'] },
            reviewRequired: { type: 'boolean', required: true },
            goal: string,
            reviewer: { ...routeSchema, required: true },
            maxRevisions: { type: 'number', required: true },
            maxParallel: { type: 'number', required: true },
            batches: batchesSchema,
            tasks: { type: 'array', items: executionRowSchema, required: true },
            integration: { type: 'object', additionalProperties: false, properties: reviewFields },
            usage: { ...usageSchema, required: true },
            message: string,
          },
        },
        render,
        presentationMeta: (_args, value) => runView(value),
      },
      async execute(args, exec) {
        exec.signal.throwIfAborted()
        const parent = exec.agent
        if (!parent) throw new Error('Delegation requires a live lead conversation.')
        if (busy) throw new Error('The plugin already has an active multi-model execution.')
        const plan = preparePlan(args, config)
        const meter = new UsageMeter(scope, parent.session, config)
        const record = { meter, planView: planView(plan) }
        lastRuns.set(parent.session, record)
        busy = true
        try {
          const result = await executePlan(scope, parent, plan, exec.signal, meter)
          record.resultView = runView(result)
          return result
        } finally {
          busy = false
        }
      },
    }))
  })
}
