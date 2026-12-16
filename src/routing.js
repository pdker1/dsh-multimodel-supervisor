/**
 * F05b: deterministic capability routing. Declarations are configuration,
 * not measured model quality, prices, inferred capabilities, or permissions.
 */
export const TASK_TYPES = Object.freeze(['coding', 'testing', 'research', 'documentation', 'analysis', 'general'])
export const DIFFICULTIES = Object.freeze(['simple', 'standard', 'complex'])

export function normalizeWorkerCapabilities(worker, id) {
  const { capabilities = [], maxDifficulty = 'standard', priority = 50 } = worker
  if (!Array.isArray(capabilities) || capabilities.length > TASK_TYPES.length
    || capabilities.some(type => !TASK_TYPES.includes(type))
    || new Set(capabilities).size !== capabilities.length) {
    throw new Error(`Worker ${id} capabilities must be a list of unique supported task types.`)
  }
  if (!DIFFICULTIES.includes(maxDifficulty)) {
    throw new Error(`Worker ${id} maxDifficulty must be simple, standard or complex.`)
  }
  if (!Number.isSafeInteger(priority) || priority < 0 || priority > 100) {
    throw new Error(`Worker ${id} priority must be an integer from 0 through 100.`)
  }
  return { capabilities: [...capabilities], maxDifficulty, priority }
}

const routeOnly = ({ id, provider, model }) => ({ id, provider, model })
const difficultyRank = difficulty => DIFFICULTIES.indexOf(difficulty)

/**
 * Select only configured Worker aliases, never Lead/Reviewer, raw routes or
 * hidden fallback. Stable ties use configuration order; lower priority wins.
 */
export function selectWorker(task, alias, workers, id) {
  const auto = alias === 'auto'
  const classified = task.taskType !== undefined || task.difficulty !== undefined
  if (classified || auto) {
    if (!TASK_TYPES.includes(task.taskType) || !DIFFICULTIES.includes(task.difficulty)) {
      throw new Error(`${id} requires a supported taskType and difficulty for classified routing.`)
    }
  }
  const eligible = classified || auto ? workers
    .map((worker, index) => ({ worker, index }))
    .filter(({ worker }) => worker.capabilities.includes(task.taskType)
      && difficultyRank(worker.maxDifficulty) >= difficultyRank(task.difficulty))
    .sort((a, b) => difficultyRank(a.worker.maxDifficulty) - difficultyRank(b.worker.maxDifficulty)
      || a.worker.priority - b.worker.priority || a.index - b.index)
    .map(({ worker }) => worker) : []
  let selected
  if (auto) {
    selected = eligible[0]
    if (!selected) {
      throw new Error(`${id} has no configured Worker matching the declared type and difficulty; Lead must revise the task or configuration.`)
    }
  } else {
    selected = workers.find(worker => worker.id === alias)
    if (!selected) throw new Error(`${id}.worker is not a configured worker alias.`)
    if (classified && !eligible.includes(selected)) {
      throw new Error(`${id} explicitly selected Worker does not match the declared type and difficulty.`)
    }
  }
  return {
    worker: routeOnly(selected),
    routing: {
      mode: auto ? 'auto' : 'manual',
      ...(classified ? { taskType: task.taskType, difficulty: task.difficulty, eligibleWorkers: eligible.map(worker => worker.id) } : {}),
      reason: auto
        ? 'Matched declared capability, then smallest adequate difficulty, lower configured priority and configuration order.'
        : classified ? 'Lead selected a Worker matching the declared capability and difficulty.'
          : 'Lead explicitly selected a configured Worker without capability classification.',
    },
  }
}
