/**
 * Client↔host API for `dsh-github-pr-copilot` (browser half).
 *
 * Every call is a same-origin fetch against the `/github-pr/*` route prefix
 * the host half registered on the DSH web server — the same carrier the
 * built-in `open-in-app` routes use, so page authentication applies and no
 * extra handshake is needed.
 */

const BASE = 'github-pr'

export class ApiError extends Error {
  constructor(message, status) {
    super(message)
    this.name = 'ApiError'
    this.status = status
  }
}

/** One JSON GET/POST/DELETE against the plugin's host routes. */
export async function call(path, { method = 'GET', body } = {}) {
  const response = await fetch(`${BASE}/${path}`, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = await response.json().catch(() => undefined)
  if (!response.ok) {
    throw new ApiError(json?.error?.message ?? `请求失败（${response.status}）`, response.status)
  }
  return json
}

export const api = {
  state: () => call('state'),
  saveToken: (token) => call('token', { method: 'POST', body: { token } }),
  removeToken: () => call('token', { method: 'DELETE' }),
  candidates: () => call('candidates'),
  link: (owner, name, path, workspaceId) =>
    call('link', { method: 'POST', body: { owner, name, path, workspaceId } }),
  unlink: (repoId) => call('unlink', { method: 'POST', body: { repoId } }),
  pulls: (repoId) => call(`pulls?repoId=${encodeURIComponent(repoId)}`),
  refreshPulls: (repoId) => call('refresh', { method: 'POST', body: { repoId } }),
  pull: (repoId, number) => call(`pull?repoId=${encodeURIComponent(repoId)}&number=${number}`),
  startReview: (repoId, number) => call('review', { method: 'POST', body: { repoId, number } }),
  submitReview: (repoId, number, event, body, comments) =>
    call('submit-review', { method: 'POST', body: { repoId, number, event, body, comments } }),
  updateFinding: (repoId, number, findingId, patch) =>
    call('finding-update', { method: 'POST', body: { repoId, number, findingId, ...patch } }),
  startFix: (repoId, number, target) =>
    call('fix', { method: 'POST', body: { repoId, number, ...target } }),
  push: (sessionId) => call('push', { method: 'POST', body: { sessionId } }),
  reply: (repoId, number, commentId, body) =>
    call('reply', { method: 'POST', body: { repoId, number, commentId, body } }),
  resolveThread: (repoId, number, threadId) =>
    call('resolve', { method: 'POST', body: { repoId, number, threadId } }),
  approve: (repoId, number, body) => call('approve', { method: 'POST', body: { repoId, number, body } }),
}
