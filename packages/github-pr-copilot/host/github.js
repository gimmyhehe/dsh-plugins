/**
 * GitHub REST + GraphQL client for `dsh-github-pr-copilot` (host half).
 *
 * One small fetch wrapper with token injection and the three call shapes the
 * panel needs:
 *
 * - `viewer()`      → who owns the token (also a cheap token check)
 * - `getRepo()`     → repository exists and is visible with this token
 * - `listPulls()`   → the whole OPEN PR list of one repository in ONE GraphQL
 *                     query, including per-PR unresolved review-thread counts
 * - `pullDetail()`  → one PR with full review threads, replies and reviews
 * - `checkRuns()`   → CI state of one commit
 * - `submitReview()` / `replyThread()` / `resolveThread()` / `approve()`
 *
 * Responses are cached in-process only (ETag / If-None-Match for REST,
 * TTL for GraphQL) — the plugin keeps no other GitHub state; the durable
 * linked-repo table lives in `host/domain.js`.
 */

const REST_BASE = 'https://api.github.com'
const GRAPHQL_BASE = 'https://api.github.com/graphql'

/** Seconds a GraphQL list/detail snapshot stays fresh. */
const LIST_TTL_MS = 30_000
const DETAIL_TTL_MS = 15_000

/** Error carrying the HTTP status so routes can map it to a status code. */
export class GitHubError extends Error {
  constructor(message, status, meta = {}) {
    super(message)
    this.name = 'GitHubError'
    this.status = status
    this.meta = meta
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Build the client around a token provider.
 *
 * @param {() => Promise<string | undefined>} getToken - resolves the stored
 *   PAT (or undefined when no token is configured).
 * @param {typeof fetch} [fetchImpl] - injectable fetch (tests use it).
 */
export function createGitHubClient(getToken, fetchImpl = globalThis.fetch) {
  let rateLimitedUntil = 0

  const requireToken = async () => {
    const token = (await getToken())?.trim()
    if (token === undefined || token === '') {
      throw new GitHubError('GitHub token 未配置', 401, { code: 'no-token' })
    }
    return token
  }

  const guardRateLimit = () => {
    if (Date.now() < rateLimitedUntil) {
      const waitMs = rateLimitedUntil - Date.now()
      throw new GitHubError(`GitHub API 限流，${Math.ceil(waitMs / 1000)} 秒后重试`, 429, {
        code: 'rate-limited',
        retryAfterMs: waitMs,
      })
    }
  }

  const noteRateLimit = (headers) => {
    const remaining = Number(headers.get('x-ratelimit-remaining'))
    const reset = Number(headers.get('x-ratelimit-reset'))
    if (remaining === 0 && Number.isFinite(reset)) {
      rateLimitedUntil = Math.max(rateLimitedUntil, reset * 1000 + 1000)
    }
  }

  /**
   * One GitHub REST call with ETag reuse and retry-after compliance.
   * @returns {Promise<{status: number, json?: unknown, etag?: string}>}
   */
  const rest = async (path, { method = 'GET', body, etag } = {}) => {
    guardRateLimit()
    const token = await requireToken()
    const headers = {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
    }
    if (body !== undefined) headers['content-type'] = 'application/json'
    if (etag !== undefined) headers['if-none-match'] = etag
    const response = await fetchImpl(REST_BASE + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    noteRateLimit(response.headers)
    if (response.status === 304) return { status: 304, etag }
    const text = await response.text()
    const json = text === '' ? undefined : safeJson(text)
    if (response.status === 202) return { status: 202, json }
    if (!response.ok) {
      throw new GitHubError(restErrorText(response.status, json), response.status, {
        code: 'http',
        documentationUrl: json?.documentation_url,
      })
    }
    return { status: response.status, json, etag: response.headers.get('etag') ?? undefined }
  }

  /** One GraphQL request; retries once on a transient 502 once. */
  const graphql = async (query, variables, depth = 0) => {
    guardRateLimit()
    const token = await requireToken()
    const response = await fetchImpl(GRAPHQL_BASE, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ query, variables }),
    })
    noteRateLimit(response.headers)
    if (response.status === 502 && depth < 1) {
      await sleep(1_200)
      return graphql(query, variables, depth + 1)
    }
    const json = safeJson(await response.text())
    if (!response.ok) {
      throw new GitHubError(restErrorText(response.status, json), response.status, { code: 'http' })
    }
    if (json?.errors?.length > 0) {
      const first = json.errors[0]
      throw new GitHubError(`GraphQL: ${first.message ?? 'request failed'}`, 422, {
        code: 'graphql',
        type: first.type,
      })
    }
    return json?.data
  }

  /* ------------------------------------------------------------------ */
  /* Domain calls                                                        */
  /* ------------------------------------------------------------------ */

  const viewer = async () => {
    const data = await graphql('query { viewer { login name } }')
    return { login: data?.viewer?.login ?? '', name: data?.viewer?.name ?? '' }
  }

  const getRepo = async (owner, name) => {
    const { json } = await rest(`/repos/${encode(owner)}/${encode(name)}`)
    return {
      owner: json.owner.login,
      name: json.name,
      fullName: json.full_name,
      cloneUrl: json.clone_url,
      defaultBranch: json.default_branch,
      private: json.private,
    }
  }

  const listPulls = async (owner, name, limit) => {
    const data = await graphql(LIST_PULLS_QUERY, { owner, name, first: Math.min(limit, 50) })
    const nodes = data?.repository?.pullRequests?.nodes ?? []
    return nodes.map(projectPullSummary).filter((pr) => pr !== undefined)
  }

  const pullDetail = async (owner, name, number) => {
    const data = await graphql(PULL_DETAIL_QUERY, { owner, name, number })
    const pr = data?.repository?.pullRequest
    if (pr === undefined || pr === null) {
      throw new GitHubError(`PR #${number} 不存在或不可见`, 404, { code: 'not-found' })
    }
    return projectPullDetail(pr)
  }

  const checkRuns = async (owner, name, ref) => {
    const { json } = await rest(`/repos/${encode(owner)}/${encode(name)}/commits/${encode(ref)}/check-runs`)
    const runs = Array.isArray(json?.check_runs) ? json.check_runs : []
    return runs.map((run) => ({
      name: run.name,
      status: run.status,
      conclusion: run.conclusion,
      url: run.html_url,
    }))
  }

  const submitReview = async (owner, name, number, { event, body, comments }) => {
    const { json } = await rest(`/repos/${encode(owner)}/${encode(name)}/pulls/${number}/reviews`, {
      method: 'POST',
      body: {
        body: body === '' ? undefined : body,
        event,
        comments: comments.map((comment) => ({
          path: comment.path,
          line: comment.line,
          body: comment.body,
        })),
      },
    })
    return { id: json?.id, htmlUrl: json?.html_url }
  }

  const replyThread = async (owner, name, number, commentId, body) => {
    const { json } = await rest(`/repos/${encode(owner)}/${encode(name)}/pulls/${number}/comments`, {
      method: 'POST',
      body: { body, in_reply_to: commentId },
    })
    return { id: json?.id, htmlUrl: json?.html_url }
  }

  const resolveThread = async (threadNodeId) => {
    const data = await graphql(
      'mutation($threadId: ID!) { resolveReviewThread(input: { threadId: $threadId }) { thread { isResolved } } }',
      { threadId: threadNodeId },
    )
    return { isResolved: data?.resolveReviewThread?.thread?.isResolved === true }
  }

  return {
    viewer,
    getRepo,
    listPulls,
    pullDetail,
    checkRuns,
    submitReview,
    replyThread,
    resolveThread,
    listPullsCached: ttlCache(LIST_TTL_MS, listPulls),
    pullDetailCached: ttlCache(DETAIL_TTL_MS, pullDetail),
    invalidate() {
      cacheRegistry.forEach((clear) => clear())
    },
  }
}

/* ---------------------------------------------------------------------- */
/* GraphQL documents                                                      */
/* ---------------------------------------------------------------------- */

const LIST_PULLS_QUERY = `query($owner: String!, $name: String!, $first: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequests(first: $first, states: OPEN, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes {
        number
        title
        isDraft
        createdAt
        updatedAt
        author { login }
        headRefName
        baseRefName
        headRefOid
        additions
        deletions
        changedFiles
        reviewRequests(first: 20) {
          nodes { requestedReviewer { __typename ... on User { login } ... on Mannequin { login } } }
        }
        latestReviews: reviews(last: 25) { nodes { state author { login } } }
        reviewThreads(first: 100) { nodes { isResolved isOutdated } }
      }
    }
  }
}`

const PULL_DETAIL_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      number
      title
      body
      isDraft
      createdAt
      updatedAt
      author { login }
      headRefName
      baseRefName
      headRefOid
      additions
      deletions
      changedFiles
      mergeable
      headRepository { name url owner { login } }
      reviewThreads(first: 100) {
        nodes {
          id
          isResolved
          isOutdated
          path
          line
          comments(first: 50) {
            nodes {
              databaseId
              body
              createdAt
              url
              path
              line
              originalLine
              commit { abbreviatedOid }
              author { login }
              pullRequestReview { state }
            }
          }
        }
      }
      reviews(first: 50) {
        nodes { databaseId state body submittedAt author { login } }
      }
    }
  }
}`

/* ---------------------------------------------------------------------- */
/* Projection helpers                                                     */
/* ---------------------------------------------------------------------- */

function projectPullSummary(pr) {
  if (pr === undefined || pr === null) return undefined
  const threads = pr.reviewThreads?.nodes ?? []
  return {
    number: pr.number,
    title: pr.title,
    author: pr.author?.login ?? '',
    isDraft: pr.isDraft === true,
    createdAt: pr.createdAt,
    updatedAt: pr.updatedAt,
    headBranch: pr.headRefName,
    baseBranch: pr.baseRefName,
    headSha: pr.headRefOid,
    additions: pr.additions ?? 0,
    deletions: pr.deletions ?? 0,
    changedFiles: pr.changedFiles ?? 0,
    requestedReviewers: (pr.reviewRequests?.nodes ?? [])
      .map((node) => node?.requestedReviewer?.login)
      .filter((login) => typeof login === 'string'),
    latestReviews: (pr.latestReviews?.nodes ?? []).map((review) => ({
      state: review.state,
      author: review.author?.login ?? '',
    })),
    unresolvedCount: threads.filter((thread) => thread.isResolved !== true).length,
    threadCount: threads.length,
  }
}

function projectPullDetail(pr) {
  const summary = projectPullSummary(pr)
  if (summary === undefined) return undefined
  const threads = (pr.reviewThreads?.nodes ?? []).map((thread) => {
    const comments = (thread.comments?.nodes ?? []).map((comment) => ({
      id: comment.databaseId,
      body: comment.body,
      author: comment.author?.login ?? '',
      createdAt: comment.createdAt,
      url: comment.url,
      path: comment.path,
      line: comment.line ?? comment.originalLine ?? null,
      commit: comment.commit?.abbreviatedOid ?? '',
      reviewState: comment.pullRequestReview?.state ?? null,
    }))
    return {
      id: thread.id,
      isResolved: thread.isResolved === true,
      isOutdated: thread.isOutdated === true,
      path: thread.path,
      line: thread.line ?? comments[0]?.line ?? null,
      comments,
    }
  })
  const reviews = (pr.reviews?.nodes ?? []).map((review) => ({
    id: review.databaseId,
    state: review.state,
    body: review.body ?? '',
    author: review.author?.login ?? '',
    submittedAt: review.submittedAt,
  }))
  return {
    ...summary,
    body: typeof pr.body === 'string' ? pr.body : '',
    mergeable: pr.mergeable,
    headRepo: pr.headRepository?.name
      ? {
          name: pr.headRepository.name,
          url: pr.headRepository.url,
          owner: pr.headRepository.owner?.login ?? '',
        }
      : undefined,
    threads,
    reviews,
  }
}

/* ---------------------------------------------------------------------- */
/* Small utilities                                                        */
/* ---------------------------------------------------------------------- */

function encode(segment) {
  return encodeURIComponent(String(segment))
}

function safeJson(text) {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

function restErrorText(status, json) {
  const message = typeof json?.message === 'string' ? json.message : ''
  if (status === 401) return 'GitHub token 无效或已过期'
  if (status === 403) return message === '' ? 'GitHub 拒绝访问（权限不足或限流）' : `GitHub 拒绝访问：${message}`
  if (status === 404) return 'GitHub 上找不到该资源'
  if (status === 422) return message === '' ? 'GitHub 校验失败' : `GitHub 校验失败：${message}`
  return message === '' ? `GitHub API 请求失败（${status}）` : `GitHub API 请求失败：${message}`
}

/** Memoize an async fn by its args with a TTL; negative results are not cached. */
const cacheRegistry = []
function ttlCache(ttlMs, fn) {
  const cache = new Map()
  const clear = () => cache.clear()
  cacheRegistry.push(clear)
  const keyOf = (args) => JSON.stringify(args)
  return async (...args) => {
    const key = keyOf(args)
    const hit = cache.get(key)
    const now = Date.now()
    if (hit !== undefined && now - hit.at < ttlMs) return hit.value
    const value = await fn(...args)
    cache.set(key, { value, at: now })
    if (cache.size > 128) cache.clear()
    return value
  }
}
