/**
 * F05a: opt-in batches with conservative declared path conflict checking.
 * This is scheduling validation, NOT a filesystem sandbox or alias resolver.
 */
import { assertNoCredentials } from './privacy.js'

const groupPattern = /^[a-z][a-z0-9-]{0,31}$/
const segmentPattern = /^[A-Za-z0-9_.-]+$/
const reserved = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i

function normalizePaths(paths, field) {
  if (!Array.isArray(paths) || paths.length > 32) {
    throw new Error(`${field} must be an explicit array of at most 32 relative paths.`)
  }
  const seen = new Set()
  return paths.map(path => {
    if (typeof path !== 'string' || !path.length || path.length > 240
      || path.split('/').some(part => !segmentPattern.test(part) || part === '.' || part === '..'
        || part.endsWith('.') || reserved.test(part))) {
      throw new Error(`${field} requires unambiguous workspace-relative paths with / separators; no wildcards, root, absolute paths or aliases.`)
    }
    assertNoCredentials(path)
    const key = path.toLowerCase()
    if (seen.has(key)) throw new Error(`${field} contains a duplicate path.`)
    seen.add(key)
    return path
  })
}

export function normalizeParallelTask(task, id) {
  if (task.parallelGroup === undefined) {
    if (task.readPaths !== undefined || task.writePaths !== undefined) {
      throw new Error(`${id} must declare parallelGroup along with readPaths and writePaths, or omit all three.`)
    }
    return {}
  }
  if (typeof task.parallelGroup !== 'string' || !groupPattern.test(task.parallelGroup)) {
    throw new Error(`${id}.parallelGroup must be a lowercase group alias.`)
  }
  const parallelGroup = assertNoCredentials(task.parallelGroup)
  const readPaths = normalizePaths(task.readPaths, `${id}.readPaths`)
  const writePaths = normalizePaths(task.writePaths, `${id}.writePaths`)
  if (!readPaths.length && !writePaths.length) {
    throw new Error(`${id} needs at least one declared read or write path for parallel execution.`)
  }
  return { parallelGroup, readPaths, writePaths }
}

function overlaps(a, b) {
  a = a.toLowerCase()
  b = b.toLowerCase()
  return a === b || a.startsWith(b + '/') || b.startsWith(a + '/')
}

function conflicts(a, b) {
  return a.writePaths.some(path => [...b.readPaths, ...b.writePaths].some(other => overlaps(path, other)))
    || b.writePaths.some(path => a.readPaths.some(other => overlaps(path, other)))
}

/** All groups are validated before any activation, even when cap=1. */
export function buildBatches(tasks, maxParallel) {
  if (!Number.isSafeInteger(maxParallel) || maxParallel < 1 || maxParallel > 4) {
    throw new Error('maxParallel must be an integer from 1 through 4.')
  }
  const scheduled = tasks.map(task => ({ ...task, ...normalizeParallelTask(task, task.id) }))
  const seenGroups = new Set()
  const batches = []
  let cursor = 0
  while (cursor < scheduled.length) {
    const first = scheduled[cursor++]
    const group = [first]
    if (first.parallelGroup !== undefined) {
      if (seenGroups.has(first.parallelGroup)) throw new Error('Parallel groups must be contiguous.')
      seenGroups.add(first.parallelGroup)
      while (cursor < scheduled.length && scheduled[cursor].parallelGroup === first.parallelGroup) {
        group.push(scheduled[cursor++])
      }
      for (let i = 0; i < group.length; i++) {
        for (let j = i + 1; j < group.length; j++) {
          if (conflicts(group[i], group[j])) {
            throw new Error(`Parallel scope conflict between ${group[i].id} and ${group[j].id}. Use serial tasks or disjoint declared paths.`)
          }
        }
      }
    }
    for (let i = 0; i < group.length; i += maxParallel) {
      batches.push({ id: `batch-${batches.length + 1}`, taskIds: group.slice(i, i + maxParallel).map(task => task.id) })
    }
  }
  return batches
}
