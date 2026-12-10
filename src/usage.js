/**
 * F05c: usage from the pinned native Session event feed, never model text.
 * Only reserved, newly created local child sessions of this plan are observed.
 */
import { randomUUID } from 'node:crypto'

const currencyOptions = ['USD', 'CNY']
const priceFields = ['inputPerMillion', 'outputPerMillion', 'cacheReadPerMillion', 'cacheWritePerMillion']
const tokenFields = ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'reasoningTokens', 'totalTokens']
const count = value => Number.isSafeInteger(value) && value >= 0
const keyOf = route => JSON.stringify([route.provider, route.model])
const maxSafe = BigInt(Number.MAX_SAFE_INTEGER)

export function normalizePricing(input, routes) {
  const { pricingCurrency = 'USD', modelPrices = [] } = input
  if (!currencyOptions.includes(pricingCurrency)) throw new Error('pricingCurrency must be USD or CNY.')
  if (!Array.isArray(modelPrices) || modelPrices.length > 13) throw new Error('modelPrices must be a list of at most 13 routes.')
  const allowed = new Set(routes.filter(Boolean).map(keyOf)), seen = new Set()
  const prices = modelPrices.map(entry => {
    if (!entry || typeof entry.provider !== 'string' || typeof entry.model !== 'string') {
      throw new Error('Each model price requires a configured provider and model.')
    }
    const route = { provider: entry.provider.trim(), model: entry.model.trim() }
    const key = keyOf(route)
    if (!allowed.has(key) || seen.has(key)) throw new Error('Each price needs a unique configured Worker or Reviewer route.')
    seen.add(key)
    for (let i = 0; i < priceFields.length; i++) {
      const value = entry[priceFields[i]]
      if (i >= 2 && value === undefined) continue
      if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1000000) {
        throw new Error('Price rates must be finite non-negative numbers up to 1000000 per million tokens.')
      }
      route[priceFields[i]] = value
    }
    return route
  })
  return { pricingCurrency, modelPrices: prices }
}

function usageOf(event) {
  if (event.type === 'assistant/message') return event.data?.usage
  // One attempt may emit several cumulative usage frames. The pinned SDK's
  // BlockAssembler keeps only the last one; do not sum frames or double-count
  // the stream embedded inside an assistant/message.
  const stream = event.data?.stream
  if (!Array.isArray(stream)) return undefined
  for (let i = stream.length - 1; i >= 0; i--) {
    const record = stream[i]
    if (record?.type === 'chunk' && record.chunk?.type === 'usage') return record.chunk.usage
  }
}

function normalizeUsage(value) {
  if (!value || !count(value.inputTokens) || !count(value.outputTokens)) return null
  const result = {}
  for (const field of tokenFields) {
    const v = value[field]
    if (v === undefined) continue
    if (!count(v)) return null
    result[field] = v
  }
  // DSH counts input/cache components separately. Reasoning is a detail,
  // not an additional billing component beyond the reported output.
  const accounted = BigInt(result.inputTokens) + BigInt(result.outputTokens)
    + BigInt(result.cacheReadTokens ?? 0) + BigInt(result.cacheWriteTokens ?? 0)
  if (accounted > maxSafe) return null
  if (result.totalTokens !== undefined && BigInt(result.totalTokens) < accounted) return null
  return { ...result, accountedTokens: Number(accounted) }
}

function estimate(usage, price) {
  if (!price || (usage.totalTokens !== undefined && usage.totalTokens !== usage.accountedTokens)) return undefined
  if ((usage.cacheReadTokens ?? 0) > 0 && price.cacheReadPerMillion === undefined) return undefined
  if ((usage.cacheWriteTokens ?? 0) > 0 && price.cacheWritePerMillion === undefined) return undefined
  return (usage.inputTokens * price.inputPerMillion + usage.outputTokens * price.outputPerMillion
    + (usage.cacheReadTokens ?? 0) * (price.cacheReadPerMillion ?? 0)
    + (usage.cacheWriteTokens ?? 0) * (price.cacheWritePerMillion ?? 0)) / 1000000
}

function accumulator() {
  return {
    observedCalls: 0, reportedCalls: 0, exactTotalCalls: 0, pricedCalls: 0, routeUnverifiedCalls: 0,
    totals: new Map(), cost: 0,
  }
}

function addCall(acc, usage, price, routeVerified) {
  acc.observedCalls++
  if (!routeVerified) acc.routeUnverifiedCalls++
  if (!usage) return
  acc.reportedCalls++
  if (usage.totalTokens !== undefined) acc.exactTotalCalls++
  for (const [key, value] of Object.entries(usage)) {
    acc.totals.set(key, (acc.totals.get(key) ?? 0n) + BigInt(value))
  }
  const cost = routeVerified ? estimate(usage, price) : undefined
  if (cost !== undefined) {
    acc.pricedCalls++
    acc.cost += cost
  }
}

function summarize(rows) {
  const acc = accumulator()
  let observedActivations = 0
  let allSettledObserved = rows.length > 0
  for (const row of rows) {
    if ((row.observed || row.session) && !row.identityMismatch) observedActivations++
    if (!row.observed || !row.disposed || !row.confirmed || row.identityMismatch || row.outcome !== 'completed' || !row.stats.observedCalls) {
      allSettledObserved = false
    }
    if (row.identityMismatch) continue
    for (const field of ['observedCalls', 'reportedCalls', 'exactTotalCalls', 'pricedCalls', 'routeUnverifiedCalls', 'cost']) {
      acc[field] += row.stats[field]
    }
    for (const [key, value] of row.stats.totals) acc.totals.set(key, (acc.totals.get(key) ?? 0n) + value)
  }
  const overflow = [...acc.totals.values()].some(value => value > maxSafe)
  const allReported = allSettledObserved && acc.reportedCalls === acc.observedCalls && !overflow
  // No reported usage is unknown, not zero. Optional fields stay absent.
  const tokens = {}
  for (const [key, value] of acc.totals) {
    if (key === 'totalTokens' && acc.exactTotalCalls !== acc.reportedCalls) continue
    if (value <= maxSafe) tokens[key] = Number(value)
  }
  return {
    activations: rows.length, observedActivations,
    observedCalls: acc.observedCalls, reportedCalls: acc.reportedCalls,
    missingUsageCalls: acc.observedCalls - acc.reportedCalls, exactTotalCalls: acc.exactTotalCalls,
    pricedCalls: acc.pricedCalls, routeUnverifiedCalls: acc.routeUnverifiedCalls,
    usageCoverage: !acc.reportedCalls ? 'unknown' : allReported ? 'reported' : 'partial',
    costCoverage: !acc.pricedCalls ? 'unknown'
      : allReported && acc.pricedCalls === acc.reportedCalls && acc.exactTotalCalls === acc.reportedCalls ? 'estimated' : 'partial',
    ...(acc.reportedCalls ? { tokens } : {}),
    ...(acc.pricedCalls ? { estimatedCost: acc.cost } : {}),
  }
}

export class UsageMeter {
  constructor(ctx, parentSession, pricing = { pricingCurrency: 'USD', modelPrices: [] }) {
    this.ctx = ctx
    this.parentId = parentSession?.id
    this.currency = pricing.pricingCurrency
    this.prices = new Map(pricing.modelPrices.map(price => [keyOf(price), price]))
    this.rows = new Map()
    this.disposers = []
    this.status = 'running'
    this.observerEnabled = false
  }

  start() {
    if (typeof this.ctx.on !== 'function' || typeof this.parentId !== 'string') return
    try {
      const register = (name, fn) => {
        const dispose = this.ctx.on(name, fn)
        if (typeof dispose !== 'function') throw new Error('Usage observer unavailable')
        this.disposers.push(dispose)
      }
      register('session/created', session => {
        const row = this.rows.get(session.id)
        if (row && !row.session && !row.disposed && row.outcome === 'running'
          && session.header?.parentSession === this.parentId && session.header?.origin === 'subagent'
          && session.header?.isSeeded === false) row.session = session
      })
      register('session/event', (session, event) => {
        const row = this.rows.get(session.id)
        if (!row || row.session !== session || row.disposed || row.outcome !== 'running') return
        if (!count(event?.seq) || event.seq <= row.lastSeq) return
        row.lastSeq = event.seq
        if (event.type === 'request/header') {
          const config = event.data?.header?.config
          row.routeVerified = config?.provider === row.provider && config?.model === row.model
        } else if (event.type === 'assistant/message' || event.type === 'assistant/attempt') {
          // A committed message has explicit provider/model attribution. An
          // attempt without a message can use only the preceding logged header.
          const source = event.data?.message?.source
          const verified = event.type === 'assistant/message'
            ? source?.kind === 'model' && source.provider === row.provider && source.model === row.model
            : row.routeVerified
          addCall(row.stats, normalizeUsage(usageOf(event)), this.prices.get(keyOf(row)), verified)
        }
      })
      register('session/disposed', session => {
        const row = this.rows.get(session.id)
        if (row?.session === session) { row.disposed = true; row.session = undefined; row.observed = true }
      })
      this.observerEnabled = true
    } catch {
      this.close()
    }
  }

  reserve(route, role, taskId, attempt) {
    const id = randomUUID()
    this.rows.set(id, {
      id, provider: route.provider, model: route.model, role, taskId, attempt,
      outcome: 'running', session: undefined, observed: false, disposed: false, lastSeq: -1,
      routeVerified: false, identityMismatch: false, stats: accumulator(),
    })
    return id
  }

  confirm(id, actualId) {
    const row = this.rows.get(id)
    if (row && id !== actualId) row.identityMismatch = true
    else if (row) row.confirmed = true
  }

  finish(id, outcome) {
    const row = this.rows.get(id)
    if (row) {
      row.outcome = outcome
      row.observed ||= Boolean(row.session)
      row.session = undefined
    }
  }

  close() {
    for (const dispose of this.disposers.splice(0)) {
      try { dispose() } catch { /* telemetry never changes execution verdict */ }
    }
    // Do not retain live Session objects or their content.
    for (const row of this.rows.values()) row.session = undefined
  }

  snapshot() {
    const rows = [...this.rows.values()]
    const group = (field, getIdentity, source = rows) => {
      const groups = new Map()
      for (const row of source) {
        const key = field(row)
        if (!groups.has(key)) groups.set(key, [])
        groups.get(key).push(row)
      }
      return [...groups.values()].map(items => ({ ...getIdentity(items[0]), ...summarize(items) }))
    }
    return {
      scope: 'delegated-children', status: this.status, currency: this.currency, observerEnabled: this.observerEnabled,
      totals: summarize(rows),
      byRole: group(row => row.role, row => ({ role: row.role })),
      byModel: group(keyOf, row => ({ provider: row.provider, model: row.model })),
      byTask: group(row => row.taskId, row => ({ taskId: row.taskId }), rows.filter(row => row.taskId)),
      activations: rows.map(row => ({
        activationId: row.id, ...(row.confirmed ? { sessionId: row.id } : {}),
        role: row.role, provider: row.provider, model: row.model,
        ...(row.taskId ? { taskId: row.taskId, attempt: row.attempt } : {}),
        outcome: row.outcome, ...summarize([row]),
      })),
    }
  }
}
