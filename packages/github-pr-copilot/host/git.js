/**
 * Local Git helpers for `dsh-github-pr-copilot` (host half).
 *
 * All Git access happens through short-lived `git` invocations with a JSON
 * output mode where possible. Credentials never enter argv: the push helper
 * attaches the token through an `http.extraHeader` argument, which stays in
 * this process and is never written to logs.
 */

import { spawn } from 'node:child_process'

/** Run `git` in one working tree; rejects on a non-zero exit. */
export function git(path, args, { token } = {}) {
  return new Promise((resolve, reject) => {
    const forward = token === undefined ? [] : ['-c', `http.extraheader=AUTHORIZATION: basic ${authHeader(token)}`]
    const child = spawn('git', ['-C', path, ...forward, ...args], {
      windowsHide: true,
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => reject(new GitError(`无法启动 git：${error.message}`, 'spawn')))
    child.on('close', (code) => {
      if (code === 0) resolve(stdout)
      else reject(new GitError(trim(stderr) || `git ${args[0]} 退出码 ${code}`, 'exit'))
    })
  })
}

/** Git failure the routes can map onto a friendly message. */
export class GitError extends Error {
  constructor(message, kind) {
    super(message)
    this.name = 'GitError'
    this.kind = kind
  }
}

/** `origin` remote URL of one clone, or undefined when there is none. */
export async function remoteUrl(path) {
  const url = (await git(path, ['remote', 'get-url', 'origin'])).trim()
  return url === '' ? undefined : url
}

/**
 * Parse a GitHub `owner/name` out of an HTTPS or SSH remote URL.
 * @returns {{owner: string, name: string} | undefined}
 */
export function parseGithubRepo(url) {
  if (typeof url !== 'string') return undefined
  const patterns = [
    /^git@github\.com:([^/]+)\/([^#?]+?)(?:\.git)?$/i,
    /^https?:\/\/(?:[^@]+@)?github\.com\/([^/]+)\/([^#?]+?)(?:\.git)?$/i,
    /^ssh:\/\/git@github\.com\/([^/]+)\/([^#?]+?)(?:\.git)?$/i,
  ]
  for (const pattern of patterns) {
    const match = pattern.exec(url.trim())
    if (match === null) continue
    const [, owner, name] = match
    if (owner === undefined || name === undefined) continue
    if (name === '' || name.includes('/')) continue
    return { owner, name: name.replace(/\.git$/, '') }
  }
  return undefined
}

/** Best-effort `git remote get-url origin` — undefined on any failure. */
export async function tryRemoteRepo(path) {
  try {
    return parseGithubRepo(await remoteUrl(path))
  } catch {
    return undefined
  }
}

/** Commits on HEAD that are not on the given upstream ref, newest first. */
export async function commitsAhead(path, upstreamRef) {
  const out = await git(path, ['log', '--oneline', `${upstreamRef}..HEAD`])
  return out.split('\n').map((line) => line.trim()).filter((line) => line !== '')
}

/** Whether the working tree has uncommitted changes. */
export async function isDirty(path) {
  const out = await git(path, ['status', '--porcelain'])
  return out.trim() !== ''
}

/** Current abbreviated HEAD sha. */
export async function headSha(path) {
  return (await git(path, ['rev-parse', '--short', 'HEAD'])).trim()
}

/**
 * Push the session's local fix branch back to the PR head branch.
 *
 * `target` is either `origin` (same-repo PR) or an explicit repository URL
 * (cross-fork PR). The token, when supplied, travels in an HTTP header.
 *
 * @returns {Promise<{sha: string, pushed: boolean, commits: string[]}>}
 */
export async function pushToPullBranch({ path, branch, target, token }) {
  const remote = target === '' || target === 'origin' ? 'origin' : target
  const refspec = `HEAD:refs/heads/${branch}`
  await git(path, ['fetch', remote, branch], { token })
  const commits = await commitsAhead(path, 'FETCH_HEAD')
  if (commits.length === 0 && !(await isDirty(path))) {
    return { pushed: false, sha: await headSha(path), commits }
  }
  await git(path, ['push', remote, refspec], { token })
  return { pushed: true, sha: await headSha(path), commits }
}

/** Base64 of `x-access-token:<token>` as GitHub expects for PAT pushes. */
function authHeader(token) {
  return Buffer.from(`x-access-token:${token}`).toString('base64')
}

function trim(text) {
  return typeof text === 'string' ? text.trim() : ''
}
