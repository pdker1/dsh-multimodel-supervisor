// Conservative guard for common credential formats in plugin-managed data.
// This is not a DLP system and does not inspect files or native session logs.
const credentialPattern = /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----|\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-[A-Za-z0-9-]{16,}|AKIA[A-Z0-9]{16})\b|\bBearer\s+[A-Za-z0-9._~+/-]{16,}|\b(?:api[_ -]?key|secret[_ -]?key|access[_ -]?token|password)\s*[:=]\s*["']?[A-Za-z0-9._~+/-]{16,}/i

export function hasCredentialLikeData(value) {
  if (typeof value === 'string') return credentialPattern.test(value)
  if (Array.isArray(value)) return value.some(hasCredentialLikeData)
  if (value && typeof value === 'object') return Object.values(value).some(hasCredentialLikeData)
  return false
}

export function assertNoCredentials(value) {
  if (hasCredentialLikeData(value)) {
    throw new Error('Potential credential data was withheld. Remove secrets before configuring roles or dispatching tasks.')
  }
  return value
}
