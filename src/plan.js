/**
 * F02: validate administrator-chosen routes and the lead's proposed task plan.
 * This module is pure: a valid plan is only a preview, never an execution.
 */

import { assertNoCredentials } from './privacy.js'
import { buildBatches, normalizeParallelTask } from './schedule.js'
import { normalizeWorkerCapabilities, selectWorker } from './routing.js'
import { normalizePricing } from './usage.js'

const aliasPattern = /^[a-z][a-z0-9-]{0,31}$/
const MAX_FIELD_CHARS = 4000

function text(value, field, limit = MAX_FIELD_CHARS) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit) {
    throw new Error(`${field} must be non-empty text of at most ${limit} characters.`)
  }
  return assertNoCredentials(value)
}

function route(provider, model, label) {
  if (typeof provider !== 'string' || typeof model !== 'string') {
    throw new Error(`${label} provider and model must be strings.`)
  }
  const p = provider.trim()
  const m = model.trim()
  if (!p && !m) return null
  if (!p || !m || p.length > 200 || m.length > 200) {
    throw new Error(`${label} needs both a provider and model ID (each at most 200 characters).`)
  }
  return assertNoCredentials({ provider: p, model: m })
}

function sameModel(a, b) {
  return a?.provider === b?.provider && a?.model === b?.model
}

export function normalizeConfig(input = {}) {
  const {
    leadProvider = '', leadModel = '',
    reviewerProvider = '', reviewerModel = '',
    workers = [], maxTasks = 6, maxRevisions = 2, maxParallel = 2,
  } = input
  if (!Number.isSafeInteger(maxTasks) || maxTasks < 1 || maxTasks > 12) {
    throw new Error('maxTasks must be an integer from 1 through 12.')
  }
  if (!Number.isSafeInteger(maxRevisions) || maxRevisions < 0 || maxRevisions > 5) {
    throw new Error('maxRevisions must be an integer from 0 through 5.')
  }
  if (!Number.isSafeInteger(maxParallel) || maxParallel < 1 || maxParallel > 4) {
    throw new Error('maxParallel must be an integer from 1 through 4.')
  }
  if (!Array.isArray(workers) || workers.length > 12) {
    throw new Error('workers must be a list of at most 12 model roles.')
  }
  const lead = route(leadProvider, leadModel, 'Lead')
  const reviewer = route(reviewerProvider, reviewerModel, 'Reviewer') ?? lead
  const seen = new Set()
  const normalizedWorkers = workers.map(worker => {
    const id = worker?.id
    if (typeof id !== 'string' || !aliasPattern.test(id) || seen.has(id) || ['lead', 'reviewer', 'auto'].includes(id)) {
      throw new Error('Every worker must have a unique lowercase alias (lead, reviewer and auto are reserved).')
    }
    assertNoCredentials(id)
    const assigned = route(worker.provider, worker.model, `Worker ${id}`)
    if (!assigned) throw new Error(`Worker ${id} needs a model route.`)
    if ((lead && sameModel(assigned, lead)) || (reviewer && sameModel(assigned, reviewer))) {
      throw new Error(`Worker ${id} must use a different model route from the lead and reviewer.`)
    }
    seen.add(id)
    return assertNoCredentials({ id, ...assigned, ...normalizeWorkerCapabilities(worker, id) })
  })
  const pricing = normalizePricing(input, [...normalizedWorkers, reviewer])
  return { lead, reviewer, workers: normalizedWorkers, maxTasks, maxRevisions, maxParallel, ...pricing }
}

export function modelStatus(config) {
  const ready = Boolean(config.lead && config.reviewer && config.workers.length)
  return {
    ready,
    ...(config.lead ? { lead: { ...config.lead } } : {}),
    ...(config.reviewer ? { reviewer: { ...config.reviewer } } : {}),
    workers: config.workers.map(worker => ({ ...worker, capabilities: [...worker.capabilities] })),
    maxTasks: config.maxTasks,
    maxRevisions: config.maxRevisions,
    maxParallel: config.maxParallel,
    pricingCurrency: config.pricingCurrency,
    modelPrices: config.modelPrices.map(price => ({ ...price })),
    message: ready
      ? 'Role configuration is complete. Runtime model availability has not been checked.'
      : 'Set the lead provider/model and at least one worker in the plugin configuration.',
  }
}

export function preparePlan(input, config) {
  if (!modelStatus(config).ready) {
    throw new Error('Complete model-role configuration before preparing a plan.')
  }
  const goal = text(input?.goal, 'goal')
  const acceptance = text(input.acceptance, 'acceptance')
  if (!Array.isArray(input.tasks) || !input.tasks.length || input.tasks.length > config.maxTasks) {
    throw new Error(`Provide 1–${config.maxTasks} ordered tasks.`)
  }
  const tasks = input.tasks.map((task, i) => {
    const id = `task-${i + 1}`
    const alias = text(task?.worker, `${id}.worker`, 32)
    return {
      id,
      title: text(task.title, `${id}.title`, 120),
      instruction: text(task.instruction, `${id}.instruction`),
      scope: text(task.scope, `${id}.scope`),
      criteria: text(task.criteria, `${id}.criteria`),
      ...selectWorker(task, alias, config.workers, id),
      ...normalizeParallelTask(task, id),
    }
  })
  return {
    status: 'preview',
    goal,
    acceptance,
    lead: { ...config.lead },
    reviewer: { ...config.reviewer },
    maxRevisions: config.maxRevisions,
    maxParallel: config.maxParallel,
    tasks,
    batches: buildBatches(tasks, config.maxParallel),
  }
}
