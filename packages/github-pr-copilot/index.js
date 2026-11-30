/**
 * `dsh-github-pr-copilot` — host half.
 *
 * A GitHub PR review hub for the DSH Web GUI:
 *
 * - durable repo links + PAT storage (credentials service, never logged)
 * - PR list/detail over the GitHub REST + GraphQL API, served to the browser
 *   half through one authenticated route prefix (`/github-pr/…`) on the same
 *   origin as the page
 * - AI review / AI fix as ordinary visible DSH agent sessions in the repo's
 *   workspace, started through `agents.create` + `followup`
 * - a `github_review_submit` agent tool that turns review sessions into the
 *   structured, per-finding findings list the panel shows
 * - a gated approve: every review thread resolved (+ optional CI gate)
 *
 * Every browser request passes the same Host/Origin + authenticated-peer
 * fence the built-in `open-in-app` routes use (`connection.requestRejection`).
 */

import { stat } from 'node:fs/promises'
import { defineTool } from '@deepseek-ai/dsh-tools'
import z from '@deepseek-ai/schemastery'
import { createGitHubClient, GitHubError } from './host/github.js'
import { openStore, repoIdOf, repoNameOf, newFindingId } from './host/domain.js'
import { pushToPullBranch, tryRemoteRepo } from './host/git.js'
import { reviewPrompt, fixPrompt } from './host/prompts.js'
import { startPrSession, reviewTitle, fixTitle } from './host/sessions.js'
import { ghAuthToken, ghStatus, invalidateGhToken } from './host/ghcli.js'

export const name = 'github-pr-copilot'

export const inject = [
  'webServer',
  'connection',
  'credentials',
  'storageDomain',
  'tools',
  'agents',
  'workspaceRegistry',
]

/** Profile-level settings; the panel's own settings (token, repos) are data. */
export const Config = z.object({
  pollIntervalSec: z.number().step(1).min(10).max(3600).default(60),
  maxPulls: z.number().step(1).min(5).max(100).default(50),
  ciGate: z.boolean().default(true),
  reviewPreset: z.string().default(''),
  fixPreset: z.string().default(''),
})

const ROUTE_PREFIX = '/github-pr'
const CREDENTIAL_REF = 'GITHUB_PR_COPILOT_TOKEN'
const MAX_BODY_BYTES = 256 * 1024
const MAX_THREAD_SUMMARY = 30

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {import('@deepseek-ai/schemastery').infer<typeof Config>} config
 */
export async function apply(ctx, config) {
  /**
   * The effective token prefers the installed `gh` CLI (`gh auth token`, so a
   * working gh means zero manual setup) and falls back to the PAT the panel
   * stored in the credentials service.
   */
  const effectiveToken = async () => {
    const ghToken = await ghAuthToken()
    if (ghToken !== '') return ghToken
    return (await ctx.credentials.resolve(CREDENTIAL_REF))?.value
  }
  const gh = createGitHubClient(effectiveToken)
  const store = await openStore(ctx)
  let viewerLogin = ''
  let viewerLookup = undefined

  /** Lazily learn the token owner once; cleared on token change. */
  const ensureViewer = () => {
    if (viewerLookup === undefined) {
      viewerLookup = gh.viewer()
        .then((viewer) => {
          viewerLogin = viewer.login
          return viewer
        })
        .catch(() => {
          viewerLookup = undefined
          return { login: '', name: '' }
        })
    }
    return viewerLookup
  }

  /* ------------------------------------------------------------------ */
  /* Helpers shared by the route handlers                                */
  /* ------------------------------------------------------------------ */

  const connection = Reflect.get(ctx, 'connection')

  const loadRepo = (repoId) => {
    const repo = store.getRepo(repoId)
    if (repo === undefined) throw new HttpError(404, '该仓库未关联或已解除关联')
    return repo
  }

  const gitPushToken = effectiveToken

  /** Live agent status of one run; 'gone' means the session left the registry. */
  const agentStatusOf = (sessionId) => ctx.agents.get(sessionId)?.status ?? 'gone'

  const runViews = (repoId, prNumber) =>
    store.listRuns(repoId, prNumber).map((run) => ({ ...run, agentStatus: agentStatusOf(run.sessionId) }))

  const reviewView = (repoId, prNumber) => {
    const review = store.getReview(repoId, prNumber)
    if (review === undefined) return undefined
    return { ...review, agentStatus: agentStatusOf(review.sessionId) }
  }

  /** CI check-runs of one commit, folded into one state + failing names. */
  const ciStateOf = async (repo, sha) => {
    const runs = await gh.checkRuns(repo.owner, repo.name, sha)
    const failing = runs.filter((run) => run.conclusion === 'failure' || run.conclusion === 'timed_out' || run.conclusion === 'startup_failure')
    const pending = runs.filter((run) => run.conclusion === null || run.conclusion === undefined)
    const state = failing.length > 0 ? 'failed' : pending.length > 0 ? 'running' : runs.length === 0 ? 'none' : 'passed'
    return {
      state,
      total: runs.length,
      failing: failing.map((run) => run.name),
    }
  }

  /** Approve eligibility with machine-readable reasons. */
  const approveGate = async (repo, pr) => {
    const reasons = []
    const unresolved = pr.threads.filter((thread) => thread.isResolved !== true)
    if (unresolved.length > 0) reasons.push({ code: 'unresolved', message: `还有 ${unresolved.length} 条未解决的检视意见` })
    if (pr.isDraft) reasons.push({ code: 'draft', message: 'PR 处于草稿状态' })
    let ci = undefined
    if (config.ciGate && pr.headSha !== '') {
      ci = await ciStateOf(repo, pr.headSha)
      if (ci.state === 'failed') {
        reasons.push({ code: 'ci', message: `CI 存在失败项：${ci.failing.slice(0, 3).join('、')}` })
      }
    }
    return { eligible: reasons.length === 0, reasons, ci }
  }

  const threadSummary = (pr) => {
    const unresolved = pr.threads.filter((thread) => thread.isResolved !== true)
    const lines = unresolved.slice(0, MAX_THREAD_SUMMARY).map((thread) => {
      const first = thread.comments[0]
      const author = first?.author ?? '?'
      const position = `${thread.path}${thread.line === null ? '' : `:${thread.line}`}`
      const body = (first?.body ?? '').replace(/\s+/g, ' ').slice(0, 80)
      return `- ${position}（${author}）：${body}`
    })
    if (unresolved.length > MAX_THREAD_SUMMARY) lines.push(`- ……共 ${unresolved.length} 条`)
    return lines.join('\n')
  }

  const prOf = async (repoId, number) => {
    const repo = loadRepo(repoId)
    const pr = await gh.pullDetail(repo.owner, repo.name, number)
    return { repo, pr }
  }

  /* ------------------------------------------------------------------ */
  /* Route table                                                         */
  /* ------------------------------------------------------------------ */

  const get = new Map()
  const post = new Map()
  const del = new Map()

  get.set('state', async () => {
    const [described, ghState] = await Promise.all([
      ctx.credentials.describe(CREDENTIAL_REF),
      ghStatus(),
    ])
    const patConfigured = described.configured === true
    // gh wins per product decision; the stored PAT is only the fallback.
    const source = ghState.loggedIn === true ? 'gh' : patConfigured === true ? 'pat' : 'none'
    const hasToken = source !== 'none'
    if (hasToken === true && viewerLogin === '') void ensureViewer()
    return {
      auth: {
        hasToken,
        login: viewerLogin,
        source,
        gh: ghState,
      },
      repos: store.listRepos().map((repo) => ({ id: repo.id, owner: repo.owner, name: repo.name, path: repo.path })),
      pollIntervalSec: config.pollIntervalSec,
      presets: { review: config.reviewPreset, fix: config.fixPreset },
      ciGate: config.ciGate,
    }
  })

  post.set('token', async (body) => {
    const token = typeof body?.token === 'string' ? body.token.trim() : ''
    if (token === '') throw new HttpError(400, 'token 不能为空')
    const probe = createGitHubClient(async () => token)
    const viewer = await probe.viewer()
    await ctx.credentials.set(CREDENTIAL_REF, token)
    gh.invalidate()
    invalidateGhToken()
    viewerLookup = undefined
    viewerLogin = viewer.login
    return { login: viewer.login }
  })

  del.set('token', async () => {
    await ctx.credentials.unset(CREDENTIAL_REF)
    gh.invalidate()
    invalidateGhToken()
    viewerLookup = undefined
    viewerLogin = ''
    return { removed: true }
  })

  get.set('candidates', async () => {
    const linked = new Set(store.listRepos().map((repo) => repo.id))
    const candidates = []
    for (const workspace of ctx.workspaceRegistry.list()) {
      const remote = await tryRemoteRepo(workspace.path)
      if (remote === undefined) continue
      const id = repoIdOf(remote.owner, remote.name)
      candidates.push({
        workspaceId: workspace.id,
        path: workspace.path,
        owner: remote.owner,
        name: remote.name,
        linked: linked.has(id),
      })
    }
    return { candidates }
  })

  post.set('link', async (body) => {
    const owner = typeof body?.owner === 'string' ? body.owner.trim() : ''
    const name = typeof body?.name === 'string' ? body.name.trim() : ''
    const path = typeof body?.path === 'string' ? body.path.trim() : ''
    const workspaceId = typeof body?.workspaceId === 'string' ? body.workspaceId : ''
    if (owner === '' || name === '' || path === '') throw new HttpError(400, 'owner、仓库名与本地路径均不能为空')
    const info = await stat(path).catch(() => undefined)
    if (info === undefined || !info.isDirectory()) throw new HttpError(400, '本地路径不存在或不是目录')
    const remote = await tryRemoteRepo(path)
    if (remote !== undefined && repoIdOf(remote.owner, remote.name) !== repoIdOf(owner, name)) {
      throw new HttpError(400, `本地路径的 origin 是 ${remote.owner}/${remote.name}，与要关联的仓库不一致`)
    }
    const repo = await gh.getRepo(owner, name)
    const record = store.putRepo(repo.owner, repo.name, path, workspaceId)
    return { repo: { id: record.id, owner: record.owner, name: record.name, path: record.path } }
  })

  post.set('unlink', async (body) => {
    const id = typeof body?.repoId === 'string' ? body.repoId : ''
    if (id === '' || store.getRepo(id) === undefined) throw new HttpError(404, '该仓库未关联或已解除关联')
    store.deleteRepo(id)
    return { removed: true }
  })

  get.set('pulls', async (query) => {
    const repo = loadRepo(String(query.get('repoId') ?? ''))
    const pulls = await gh.listPullsCached(repo.owner, repo.name, config.maxPulls)
    return { repoId: repo.id, pulls }
  })

  post.set('refresh', async (body) => {
    const repo = loadRepo(typeof body?.repoId === 'string' ? body.repoId : '')
    gh.invalidate()
    const pulls = await gh.listPulls(repo.owner, repo.name, config.maxPulls)
    return { repoId: repo.id, pulls }
  })

  get.set('pull', async (query) => {
    const repoId = String(query.get('repoId') ?? '')
    const number = Number(query.get('number'))
    if (!Number.isInteger(number) || number <= 0) throw new HttpError(400, 'PR 编号无效')
    const { repo, pr } = await prOf(repoId, number)
    const gate = await approveGate(repo, pr)
    const ci = gate.ci
    return {
      repoId,
      repoPath: repo.path,
      pr,
      approve: { eligible: gate.eligible, reasons: gate.reasons },
      ci: ci === undefined ? undefined : { state: ci.state, total: ci.total, failing: ci.failing },
      aiReview: reviewView(repoId, number),
      runs: runViews(repoId, number),
    }
  })

  post.set('review', async (body) => {
    const number = toPrNumber(body?.number)
    const { repo, pr } = await prOf(String(body?.repoId ?? ''), number)
    const prompt = reviewPrompt({
      repoName: repoNameOf(repo.owner, repo.name),
      pr,
      localPath: repo.path,
      unresolvedSummary: threadSummary(pr),
    })
    const { sessionId } = await startPrSession(ctx, {
      path: repo.path,
      title: reviewTitle(repoNameOf(repo.owner, repo.name), number, pr.title),
      prompt,
      preset: config.reviewPreset,
    })
    store.addRun({
      sessionId,
      kind: 'review',
      repoId: repo.id,
      repoName: repoNameOf(repo.owner, repo.name),
      prNumber: number,
      branch: '',
      headRepo: '',
      target: {},
    })
    return { sessionId }
  })

  post.set('fix', async (body) => {
    const number = toPrNumber(body?.number)
    const repoId = String(body?.repoId ?? '')
    const { repo, pr } = await prOf(repoId, number)
    const headRepo = pr.headRepo === undefined ? '' : pr.headRepo.url
    const headOwner = pr.headRepo?.owner ?? repo.owner
    const headName = pr.headRepo?.name ?? repo.name
    const pushTarget = headRepo === '' || `${headOwner.toLowerCase()}/${headName.toLowerCase()}` === repo.id
      ? 'origin'
      : headRepo

    let source = 'github'
    let promptBody = ''
    let file = ''
    let line = null
    let subject = ''
    let target = {}

    if (typeof body?.threadId === 'string' && body.threadId !== '') {
      const thread = pr.threads.find((entry) => entry.id === body.threadId)
      if (thread === undefined) throw new HttpError(404, '该检视会话不存在（可能已被删除）')
      const last = thread.comments.at(-1)
      promptBody = (last ?? thread.comments[0])?.body ?? ''
      file = thread.path
      line = thread.line
      subject = `${file}:${line ?? ''} 检视意见`
      target = { threadId: thread.id, commentId: 0, findingId: '', body: '', path: file, line }
    } else if (typeof body?.findingId === 'string' && body.findingId !== '') {
      const review = store.getReview(repoId, number)
      const finding = review?.findings.find((entry) => entry.id === body.findingId)
      if (finding === undefined) throw new HttpError(404, '该 AI 检视意见不存在')
      source = 'ai'
      promptBody = finding.comment + (finding.suggestion === '' ? '' : `\n建议：${finding.suggestion}`)
      file = finding.file
      line = finding.line
      subject = `${file}:${line ?? ''} AI 检视意见`
      target = { threadId: '', commentId: 0, findingId: finding.id, body: '', path: file, line }
    } else {
      throw new HttpError(400, '缺少 threadId 或 findingId')
    }

    const prompt = fixPrompt({
      repoName: repoNameOf(repo.owner, repo.name),
      pr,
      localPath: repo.path,
      source,
      body: promptBody,
      file,
      line,
    })
    const { sessionId } = await startPrSession(ctx, {
      path: repo.path,
      title: fixTitle(repoNameOf(repo.owner, repo.name), number, subject),
      prompt,
      preset: config.fixPreset,
    })
    store.addRun({
      sessionId,
      kind: 'fix',
      repoId: repo.id,
      repoName: repoNameOf(repo.owner, repo.name),
      prNumber: number,
      branch: pr.headBranch,
      headRepo: pushTarget,
      target,
    })
    return { sessionId }
  })

  post.set('push', async (body) => {
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : ''
    const run = store.getRun(sessionId)
    if (run === undefined || run.kind !== 'fix') throw new HttpError(404, '找不到对应的修复会话')
    const repo = loadRepo(run.repoId)
    const token = await gitPushToken()
    if (token === undefined || token === '') throw new HttpError(409, '未配置 GitHub token，无法推送')
    try {
      const result = await pushToPullBranch({
        path: repo.path,
        branch: run.branch,
        target: run.headRepo === '' ? 'origin' : run.headRepo,
        token,
      })
      return result
    } catch (error) {
      if (error instanceof Error && /403|Authentication failed|could not read Username|permission/i.test(error.message)) {
        throw new HttpError(409, `推送被拒绝：${error.message}（token 可能没有该分支的推送权限）`)
      }
      throw error
    }
  })

  post.set('submit-review', async (body) => {
    const number = toPrNumber(body?.number)
    const repoId = String(body?.repoId ?? '')
    const event = body?.event === 'REQUEST_CHANGES' ? 'REQUEST_CHANGES' : 'COMMENT'
    const summary = typeof body?.body === 'string' ? body.body.trim() : ''
    if (event === 'REQUEST_CHANGES' && summary === '') throw new HttpError(400, 'REQUEST_CHANGES 需要填写评审总结')
    const comments = Array.isArray(body?.comments) ? body.comments : []
    if (comments.length === 0 && summary === '') throw new HttpError(400, '没有可提交的评审内容')
    const { repo } = await prOf(repoId, number)
    const mapped = comments.map((comment) => ({
      path: String(comment?.path ?? ''),
      line: comment?.line === null || comment?.line === undefined ? null : Number(comment.line),
      body: String(comment?.body ?? ''),
    })).filter((comment) => comment.path !== '' && comment.body !== '')
    const review = await gh.submitReview(repo.owner, repo.name, number, {
      event,
      body: summary,
      comments: mapped.filter((comment) => comment.line !== null),
    })
    const findingUpdates = comments
      .filter((comment) => typeof comment?.id === 'string' && comment.id !== '')
      .map((comment) => ({ id: comment.id, state: 'submitted' }))
    if (findingUpdates.length > 0) store.markFindings(repoId, number, findingUpdates)
    return { reviewId: review.id, htmlUrl: review.htmlUrl }
  })

  post.set('finding-update', async (body) => {
    const number = toPrNumber(body?.number)
    const repoId = String(body?.repoId ?? '')
    const findingId = typeof body?.findingId === 'string' ? body.findingId : ''
    if (findingId === '') throw new HttpError(400, '缺少 findingId')
    const update = {}
    if (typeof body?.comment === 'string') update.comment = body.comment
    if (typeof body?.suggestion === 'string') update.suggestion = body.suggestion
    if (body?.line !== undefined) update.line = body.line === null ? null : Number(body.line)
    if (body?.state === 'dismissed' || body?.state === 'submitted' || body?.state === 'reported') update.state = body.state
    const review = store.markFindings(repoId, number, [{ id: findingId, ...update }])
    if (review === undefined) throw new HttpError(404, '该 PR 没有已保存的 AI 检视结论')
    return { review }
  })

  post.set('reply', async (body) => {
    const number = toPrNumber(body?.number)
    const commentId = Number(body?.commentId)
    const text = typeof body?.body === 'string' ? body.body.trim() : ''
    if (!Number.isInteger(commentId) || commentId <= 0) throw new HttpError(400, 'commentId 无效')
    if (text === '') throw new HttpError(400, '回复内容不能为空')
    const repo = loadRepo(String(body?.repoId ?? ''))
    const result = await gh.replyThread(repo.owner, repo.name, number, commentId, text)
    return { commentId: result.id, htmlUrl: result.htmlUrl }
  })

  post.set('resolve', async (body) => {
    const number = toPrNumber(body?.number)
    const threadId = typeof body?.threadId === 'string' ? body.threadId : ''
    if (threadId === '') throw new HttpError(400, '缺少 threadId')
    const repo = loadRepo(String(body?.repoId ?? ''))
    const result = await gh.resolveThread(threadId)
    return { isResolved: result.isResolved }
  })

  post.set('approve', async (body) => {
    const number = toPrNumber(body?.number)
    const repoId = String(body?.repoId ?? '')
    const summary = typeof body?.body === 'string' ? body.body.trim() : ''
    const { repo, pr } = await prOf(repoId, number)
    const gate = await approveGate(repo, pr)
    if (!gate.eligible) {
      throw new HttpError(409, `暂不能 approve：${gate.reasons.map((reason) => reason.message).join('；')}`)
    }
    const review = await gh.submitReview(repo.owner, repo.name, number, {
      event: 'APPROVE',
      body: summary === '' ? undefined : summary,
      comments: [],
    })
    return { reviewId: review.id, htmlUrl: review.htmlUrl }
  })

  /* ------------------------------------------------------------------ */
  /* HTTP plumbing                                                       */
  /* ------------------------------------------------------------------ */

  const dispatch = async (req, res) => {
    if (connection !== undefined) {
      const rejection = connection.requestRejection(req)
      if (rejection !== undefined) {
        res.statusCode = rejection
        res.end()
        return
      }
    }

    const url = new URL(req.url ?? '/', 'http://localhost')
    if (!url.pathname.startsWith(ROUTE_PREFIX)) {
      res.statusCode = 404
      res.end()
      return
    }
    const subpath = url.pathname.slice(ROUTE_PREFIX.length).replace(/^\/+/, '').replace(/\/+$/, '')
    const table = req.method === 'GET' ? get : req.method === 'POST' ? post : req.method === 'DELETE' ? del : undefined
    const handler = table?.get(subpath)
    if (handler === undefined) {
      sendJson(res, 405, { error: { message: `不支持的方法或路径：${req.method} ${subpath}` } })
      return
    }

    try {
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : await readJson(req)
      // GET handlers take (query: URLSearchParams); body-carrying methods
      // take (body, query). Passing the empty body first used to shadow the
      // query for GET routes — the PR list fetches failed with
      // "query.get is not a function".
      const data = req.method === 'GET' || req.method === 'HEAD'
        ? await handler(url.searchParams)
        : await handler(body ?? {}, url.searchParams)
      sendJson(res, 200, data === undefined ? { ok: true } : data)
    } catch (error) {
      if (error instanceof GitHubError) {
        sendJson(res, error.status >= 400 && error.status < 600 ? error.status : 502, {
          error: { message: error.message, code: error.meta?.code },
        })
        return
      }
      if (error instanceof HttpError) {
        sendJson(res, error.status, { error: { message: error.message } })
        return
      }
      ctx.logger.warn(`github-pr-copilot: ${subpath} failed: ${String(error?.stack ?? error)}`)
      sendJson(res, 500, { error: { message: `宿主处理失败：${String(error?.message ?? error)}` } })
    }
  }

  ctx.effect(
    () => ctx.webServer.register({ kind: 'prefix', path: ROUTE_PREFIX, handler: dispatch }),
    'github-pr-copilot: /github-pr routes',
  )

  /* ------------------------------------------------------------------ */
  /* The structured AI-review submission tool                            */
  /* ------------------------------------------------------------------ */

  ctx.tools.register(
    defineTool({
      name: 'github_review_submit',
      description:
        'Submit the structured findings of a GitHub pull-request review started from the dsh-github-pr-copilot '
        + 'panel. Call it exactly once at the end of a PR review task; its findings appear in the panel, where the '
        + 'user can edit and publish them as a GitHub review.',
      parameters: {
        repository: { type: 'string', required: true, description: 'Repository in owner/name form, exactly as the task prompt stated.' },
        pullNumber: { type: 'number', required: true, description: 'The PR number under review.' },
        summary: { type: 'string', description: '2-3 sentence overall quality summary.' },
        findings: {
          type: 'array',
          required: true,
          description: 'Review findings, most severe first.',
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              file: { type: 'string', required: true, description: 'Repository-relative file path.' },
              line: { type: 'number', description: 'Line number in the post-diff file; omit when not locatable.' },
              severity: { type: 'string', required: true, description: 'One of blocker, major, minor, nit.' },
              comment: { type: 'string', required: true, description: 'The review comment body.' },
              suggestion: { type: 'string', description: 'Concrete fix suggestion, may be empty.' },
            },
          },
        },
      },
      output: {
        schema: { type: 'json' },
        render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
      },
      async execute(args, exec) {
        const repoId = repoIdOf(
          String(args.repository).split('/')[0] ?? '',
          String(args.repository).split('/')[1] ?? '',
        )
        const repo = store.getRepo(repoId)
        if (repo === undefined) {
          return { stored: false, reason: `仓库 ${args.repository} 未在面板中关联，结论无法保存` }
        }
        const severityRank = new Map([
          ['blocker', 0],
          ['major', 1],
          ['minor', 2],
          ['nit', 3],
        ])
        const findings = args.findings
          .map((finding) => normalizeFinding(finding))
          .sort((a, b) => (severityRank.get(a.severity) ?? 9) - (severityRank.get(b.severity) ?? 9))
        store.putReview({
          repoId,
          repoName: repoNameOf(repo.owner, repo.name),
          prNumber: args.pullNumber,
          sessionId: exec.agent?.id ?? '',
          summary: typeof args.summary === 'string' ? args.summary : '',
          findings,
          reportedAt: Date.now(),
        })
        return { stored: true, findings: findings.length, repository: args.repository, pullNumber: args.pullNumber }
      },
    }),
  )
}

/* ---------------------------------------------------------------------- */
/* Utilities                                                              */
/* ---------------------------------------------------------------------- */

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.name = 'HttpError'
    this.status = status
  }
}

function toPrNumber(value) {
  const number = Number(value)
  if (!Number.isInteger(number) || number <= 0) throw new HttpError(400, 'PR 编号无效')
  return number
}

function normalizeFinding(finding) {
  const severity = ['blocker', 'major', 'minor', 'nit'].includes(finding?.severity) ? finding.severity : 'minor'
  return {
    id: newFindingId(),
    file: String(finding?.file ?? ''),
    line: Number.isInteger(finding?.line) && finding.line > 0 ? finding.line : null,
    severity,
    comment: String(finding?.comment ?? ''),
    suggestion: String(finding?.suggestion ?? ''),
    state: 'reported',
  }
}

function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

async function readJson(req) {
  const declared = Number(req.headers['content-length'])
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) throw new HttpError(413, '请求体过大')
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    size += buffer.byteLength
    if (size > MAX_BODY_BYTES) throw new HttpError(413, '请求体过大')
    chunks.push(buffer)
  }
  const text = Buffer.concat(chunks).toString('utf8')
  if (text.trim() === '') return {}
  try {
    return JSON.parse(text)
  } catch {
    throw new HttpError(400, '请求体不是合法 JSON')
  }
}
