/**
 * gh CLI detection and token access (host half).
 *
 * The panel prefers an existing `gh` installation over a manually configured
 * PAT: `gh auth token` hands out the stored credential, so users with a
 * working gh never paste a token at all. When gh is missing or logged out,
 * every consumer falls back to the panel's own credential store.
 *
 * The desktop host often runs with a minimal PATH (no /opt/homebrew/bin), so
 * detection probes the PATH plus the usual install locations. Results are
 * cached: the executable lookup for the process lifetime, the token for a
 * short TTL (and invalidatable, so a `gh auth login`/logout is picked up
 * without a restart).
 */

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'

/** Where gh installs outside PATH (Apple Silicon Homebrew, Intel Homebrew, system). */
const GH_PATH_CANDIDATES = ['/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh']

/** How long a successful `gh auth token` answer stays trusted. */
const TOKEN_TTL_MS = 5 * 60_000

/** Maximum time a gh probe may take before we stop waiting. */
const PROBE_TIMEOUT_MS = 5_000

/** Resolved executable path, `null` once proven absent, undefined = not probed. */
let resolvedPath
/** Last `gh auth token` result: { value, at, failure } — failure is cached too. */
let tokenCache = { value: '', at: 0, failure: false }

/**
 * Run one gh command and capture stdout.
 *
 * @param {string} exe - absolute (or PATH-resolved) executable path.
 * @param {string[]} args - command arguments.
 * @returns {Promise<{ ok: boolean, stdout: string }>} exit status and output.
 */
function runGh(exe, args) {
  return new Promise((resolve) => {
    let stdout = ''
    let settled = false
    const finish = (ok) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve({ ok, stdout: stdout.trim() })
    }
    const child = spawn(exe, args, {
      stdio: ['ignore', 'pipe', 'ignore'],
      // gh reads its config under $HOME; the desktop host env has it, but be explicit.
      env: { ...process.env, HOME: process.env.HOME ?? '' },
    })
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish(false)
    }, PROBE_TIMEOUT_MS)
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk)
      if (stdout.length > 8_192) child.stdout.destroy()
    })
    child.on('error', () => finish(false))
    child.on('close', (code) => finish(code === 0))
  })
}

/**
 * Locate the gh executable: PATH first, then the well-known install paths.
 * Memoized after the first probe — a missing gh is also cached (negative).
 *
 * @returns {Promise<string | undefined>} executable path, or undefined when
 *   gh is not installed anywhere we look.
 */
export async function detectGhCli() {
  if (resolvedPath !== undefined) return resolvedPath ?? undefined
  for (const candidate of ['gh', ...GH_PATH_CANDIDATES]) {
    if (candidate !== 'gh' && !existsSync(candidate)) continue
    const { ok, stdout } = await runGh(candidate, ['--version'])
    if (ok && stdout !== '') {
      resolvedPath = candidate
      return candidate
    }
  }
  resolvedPath = null
  return undefined
}

/**
 * Read the stored GitHub token through `gh auth token`.
 *
 * @returns {Promise<string>} the token, or '' when gh is absent or logged out.
 */
export async function ghAuthToken() {
  const exe = await detectGhCli()
  if (exe === undefined) return ''
  const fresh = Date.now() - tokenCache.at < TOKEN_TTL_MS
  if (fresh) return tokenCache.value
  const { ok, stdout } = await runGh(exe, ['auth', 'token', '--hostname', 'github.com'])
  const value = ok && /^[A-Za-z0-9_]{20,}$/.test(stdout) ? stdout : ''
  tokenCache = { value, at: Date.now(), failure: value === '' }
  return value
}

/**
 * Current gh status for UI hints.
 *
 * @returns {Promise<{ installed: boolean, loggedIn: boolean }>} installation
 *   and login state (login implies installed).
 */
export async function ghStatus() {
  const exe = await detectGhCli()
  if (exe === undefined) return { installed: false, loggedIn: false }
  const token = await ghAuthToken()
  return { installed: true, loggedIn: token !== '' }
}

/** Drop the cached token so the next read re-probes (after auth events). */
export function invalidateGhToken() {
  tokenCache = { value: '', at: 0, failure: false }
}
