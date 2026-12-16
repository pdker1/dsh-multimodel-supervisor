/** Bounded, replayable presentation facts; no execution authority. */
import { hasCredentialLikeData } from './privacy.js'

const str = { type: 'string', required: true }
const num = { type: 'number', required: true }
const textList = { type: 'array', items: { type: 'string' }, required: true }
const object = properties => ({ type: 'object', additionalProperties: false, properties })
const list = items => ({ type: 'array', items, required: true })
const route = object({ provider: str, model: str })
const role = object({ id: str, provider: str, model: str, capabilities: textList, maxDifficulty: str })
const verdict = object({ decision: str, summary: str, issues: textList, evidence: textList, issueCount: num, evidenceCount: num })
const attempt = object({ attempt: num, status: str, review: verdict, failure: { type: 'string' } })
const task = object({
  id: str, title: str, worker: str, provider: str, model: str, batchId: str, status: str,
  routing: str, taskType: { type: 'string' }, difficulty: { type: 'string' },
  attempts: list(attempt), scope: { type: 'string' }, failure: { type: 'string' },
})
const usageNumbers = {
  activations: num, reportedCalls: num, observedCalls: num, pricedCalls: num,
  usageCoverage: str, costCoverage: str,
  accountedTokens: { type: 'number' }, totalTokens: { type: 'number' },
  inputTokens: { type: 'number' }, outputTokens: { type: 'number' },
  cacheReadTokens: { type: 'number' }, cacheWriteTokens: { type: 'number' },
  estimatedCost: { type: 'number' },
}
export const dashboardViewSchema = object({
  version: { ...num, const: 1 },
  kind: { ...str, enum: ['roles', 'plan', 'run', 'usage', 'dashboard'] },
  status: str,
  plannedTasks: { type: 'number' },
  roles: object({
    ready: { type: 'boolean', required: true }, lead: route, reviewer: route,
    workers: list(role), maxTasks: num, maxRevisions: num, maxParallel: num,
    pricingCurrency: str, configuredPrices: num,
  }),
  reviewer: route,
  tasks: list(task),
  audit: object({ review: verdict, failure: { type: 'string' } }),
  usage: object({
    status: str, currency: str,
    totals: { ...object(usageNumbers), required: true },
    byModel: list(object({ provider: str, model: str, ...usageNumbers })),
    byRole: list(object({ role: str, ...usageNumbers })),
    byTask: list(object({ taskId: str, ...usageNumbers })),
  }),
})

function safeText(value, limit = 160) {
  if (typeof value !== 'string') return ''
  if (hasCredentialLikeData(value)) return '[withheld]'
  return value.length <= limit ? value : value.slice(0, limit - 1) + '…'
}
const safeList = values => (values ?? []).slice(0, 2).map(value => safeText(value, 150))
const safeRoute = value => value ? { provider: safeText(value.provider, 200), model: safeText(value.model, 200) } : undefined
const safeReview = value => value ? {
  decision: value.decision, summary: safeText(value.summary, 200), issues: safeList(value.issues),
  evidence: safeList(value.evidence), issueCount: value.issues.length, evidenceCount: value.evidence.length,
} : undefined
const base = (kind, status) => ({ version: 1, kind, status, tasks: [] })

export function rolesView(value) {
  return {
    ...base('roles', value.ready ? 'ready' : 'unconfigured'),
    roles: {
      ready: value.ready, ...(value.lead ? { lead: safeRoute(value.lead) } : {}),
      ...(value.reviewer ? { reviewer: safeRoute(value.reviewer) } : {}),
      workers: value.workers.map(w => ({
        id: safeText(w.id, 32), ...safeRoute(w), capabilities: [...w.capabilities], maxDifficulty: w.maxDifficulty,
      })),
      maxTasks: value.maxTasks, maxRevisions: value.maxRevisions, maxParallel: value.maxParallel,
      pricingCurrency: value.pricingCurrency, configuredPrices: value.modelPrices.length,
    },
  }
}
const batchMap = batches => new Map(batches.flatMap(batch => batch.taskIds.map(id => [id, batch.id])))
function taskView(t, batches, status) {
  return {
    id: t.id, title: safeText(t.title, 120), worker: safeText(t.worker.id, 32), ...safeRoute(t.worker),
    batchId: batches.get(t.id) ?? t.batchId ?? 'unknown', status,
    routing: t.routing.mode,
    ...(t.routing.taskType ? { taskType: t.routing.taskType, difficulty: t.routing.difficulty } : {}),
    ...(t.scope ? { scope: safeText(t.scope, 180) } : {}),
    ...(t.failure ? { failure: safeText(t.failure, 180) } : {}),
    attempts: (t.attempts ?? []).map(a => ({
      attempt: a.attempt, status: a.status,
      ...(a.review ? { review: safeReview(a.review) } : {}),
      ...(a.failure ? { failure: safeText(a.failure, 180) } : {}),
    })),
  }
}
export function planView(value) {
  const batches = batchMap(value.batches)
  return {
    ...base('plan', 'preview'), reviewer: safeRoute(value.reviewer), plannedTasks: value.tasks.length,
    tasks: value.tasks.map(t => taskView(t, batches, 'planned')),
  }
}
function usageCounts(value) {
  return {
    activations: value.activations, observedCalls: value.observedCalls, reportedCalls: value.reportedCalls,
    pricedCalls: value.pricedCalls, usageCoverage: value.usageCoverage, costCoverage: value.costCoverage,
    ...(value.tokens ? Object.fromEntries(['accountedTokens', 'totalTokens', 'inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']
      .filter(key => value.tokens[key] !== undefined).map(key => [key, value.tokens[key]])) : {}),
    ...(value.estimatedCost !== undefined ? { estimatedCost: value.estimatedCost } : {}),
  }
}
function usageViewData(usage) {
  return {
    status: usage.status, currency: usage.currency, totals: usageCounts(usage.totals),
    byModel: usage.byModel.map(row => ({ ...safeRoute(row), ...usageCounts(row) })),
    byRole: usage.byRole.map(row => ({ role: row.role, ...usageCounts(row) })),
    byTask: usage.byTask.map(row => ({ taskId: row.taskId, ...usageCounts(row) })),
  }
}
export function usageView(value) {
  return value.found ? { ...base('usage', value.usage.status), usage: usageViewData(value.usage) } : base('usage', 'none')
}
export function runView(value) {
  const batches = batchMap(value.batches)
  return {
    ...base('run', value.status), reviewer: safeRoute(value.reviewer), plannedTasks: batches.size,
    tasks: value.tasks.map(t => taskView(t, batches, t.status)),
    ...(value.integration ? { audit: {
      ...(value.integration.review ? { review: safeReview(value.integration.review) } : {}),
      ...(value.integration.failure ? { failure: safeText(value.integration.failure, 180) } : {}),
    } } : {}),
    usage: usageViewData(value.usage),
  }
}
export function currentDashboard(status, record) {
  const view = { ...rolesView(status), kind: 'dashboard', status: 'none' }
  if (!record) return view
  const usage = record.meter.snapshot(), final = record.resultView
  const settled = new Map(final?.tasks.map(task => [task.id, task]) ?? [])
  return {
    ...view, status: usage.status, plannedTasks: record.planView.tasks.length,
    tasks: record.planView.tasks.map(task => settled.has(task.id) ? { ...task, ...settled.get(task.id) } : {
      ...task,
      // Native completion is NOT independent approval. Partial snapshots
      // deliberately distinguish activation presence from review verdict.
      status: usage.activations.some(a => a.taskId === task.id)
        ? 'unconfirmed' : 'not_started',
    }),
    ...(final?.audit ? { audit: final.audit } : {}),
    usage: usageViewData(usage),
  }
}

/** Host fallback for non-Web clients; never use input / report bodies. */
export function pendingDashboard(title, kind = 'read') {
  return () => ({ card: 'generic', title, kind })
}
export function presentDashboard(title) {
  return (_args, result) => {
    const meta = result?.meta
    if (result?.isError || meta?.version !== 1 || !Array.isArray(meta.tasks)
      || (meta.roles && !Array.isArray(meta.roles.workers)) || (meta.usage && !meta.usage.totals)) return { card: 'generic', title }
    const summary = [
      `Status: ${safeText(meta.status, 32)}`,
      ...(meta.roles ? [`Workers: ${meta.roles.workers.length} | parallel: ${meta.roles.maxParallel}`] : []),
      ...(meta.tasks.length ? meta.tasks.slice(0, 12).map(t => `${safeText(t?.id, 32)} | ${safeText(t?.worker, 32)} | ${safeText(t?.status, 32)}`) : []),
      ...(meta.usage ? [`Reported tokens: ${meta.usage.totals.accountedTokens ?? 'unknown'} | coverage: ${meta.usage.totals.usageCoverage}`] : []),
    ].join('\n')
    return { card: 'generic', title, content: [{ type: 'text', text: summary }] }
  }
}
