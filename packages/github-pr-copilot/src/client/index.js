/**
 * `dsh-github-pr-copilot` — browser half.
 *
 * Registers one whole panel in the DSH shell:
 *
 * - `sidebar.panellist` — the GitHub icon that selects the panel
 * - `main` (key `github-pr`) — the panel itself
 * - workspace rows — a GitHub button next to each linked workspace's "..."
 *   menu (`workspace-entry.js`, DOM adaptation because 0.2.x ships no
 *   workspace-row slot)
 *
 * The panel is a plain React tree over two data sources: the host routes
 * (`src/client/api.js`) for GitHub facts, and `ctx.uiWorkspace` for opening
 * the sessions the host half creates. Every text goes through
 * `ctx.locale.resolveText` so the panel follows the GUI language.
 */

import React from 'react'
import { api } from './api.js'
import { CSS } from './styles.js'
import { VIEW_KEY, OPEN_REPO_EVENT, REPOS_CHANGED_EVENT } from './shared.js'
import * as workspaceEntry from './workspace-entry.js'
import { PullsView } from './pr-list.js'
import { PullDetailView } from './pr-detail.js'
import { OverviewView } from './settings.js'
import { el, Button, Spinner, GithubMark, Banner, isZh } from './components.js'

export const name = 'github-pr-copilot'

export const inject = ['slots', 'layout', 'uiWorkspace', 'locale', 'workspaces']

export const PANEL_ID = 'github-pr'

const DETAIL_POLL_MS = 10_000

export function apply(ctx) {
  const style = document.createElement('style')
  style.setAttribute('data-dsh-github-pr-copilot', '')
  style.textContent = CSS
  document.head.append(style)
  ctx.effect(() => () => style.remove(), 'github-pr-copilot: panel styles')

  const t = (zh, en) => ctx.locale.resolveText({ zh, en })

  ctx.slots.inject('main', function* () {
    yield ctx.slots.register({
      name: 'main',
      key: PANEL_ID,
      inject: () => ({ ctx, t }),
    }, PanelApp)
  })

  ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
    name: 'sidebar.panellist',
    id: PANEL_ID,
    order: 100,
    label: () => ctx.locale.resolveText({ zh: 'GitHub PR', en: 'GitHub PR' }),
  }, PanelIcon))

  workspaceEntry.apply(ctx)
}

function PanelIcon({ size = 18 }) {
  return el(GithubMark, { size })
}

/* ---------------------------------------------------------------------- */
/* The panel                                                              */
/* ---------------------------------------------------------------------- */

function PanelApp({ ctx, t }) {
  const zh = useLocale(ctx)
  const [view, setView] = React.useState(loadView)
  const [state, setState] = React.useState(undefined)
  const [repoStats, setRepoStats] = React.useState({})
  const [pulls, setPulls] = React.useState({ repoId: undefined, items: [] })
  const [detail, setDetail] = React.useState(undefined)
  const [loadingDetail, setLoadingDetail] = React.useState(false)
  const [banner, setBanner] = React.useState(undefined)

  const notice = (message, tone = 'error') => {
    setBanner({ message, tone })
    if (tone !== 'error') setTimeout(() => setBanner(undefined), 6000)
  }
  const guard = async (operation) => {
    try {
      return await operation()
    } catch (error) {
      notice(String(error?.message ?? error))
      return undefined
    }
  }

  /* ---------------- data effects ---------------- */

  React.useEffect(() => {
    void guard(async () => setState(await api.state()))
    const timer = setInterval(() => {
      void guard(async () => setState(await api.state()))
    }, Math.max(20, (state?.pollIntervalSec ?? 60) * 1000))
    return () => clearInterval(timer)
  }, [])

  React.useEffect(() => {
    sessionStorage.setItem(VIEW_KEY, JSON.stringify(view))
  }, [view])

  // Tell the workspace-row buttons (and any other listener) which repos are
  // linked right now, so they appear/disappear the moment a link changes.
  React.useEffect(() => {
    window.dispatchEvent(new CustomEvent(REPOS_CHANGED_EVENT, {
      detail: { repos: state?.repos ?? [] },
    }))
  }, [state?.repos])

  // The workspace-row entry dispatches this when the panel is already
  // mounted; the sessionStorage write covers the mounting path.
  React.useEffect(() => {
    const handler = (event) => {
      const repoId = event?.detail?.repoId
      if (typeof repoId === 'string' && repoId !== '') setView({ kind: 'pulls', repoId })
    }
    window.addEventListener(OPEN_REPO_EVENT, handler)
    return () => window.removeEventListener(OPEN_REPO_EVENT, handler)
  }, [])

  // Overview: unresolved totals per linked repo.
  React.useEffect(() => {
    if (view.kind !== 'overview' || (state?.repos ?? []).length === 0) return
    let active = true
    void (async () => {
      const next = {}
      for (const repo of state.repos) {
        try {
          const data = await api.pulls(repo.id)
          next[repo.id] = {
            pulls: data.pulls.length,
            unresolved: data.pulls.reduce((sum, pull) => sum + pull.unresolvedCount, 0),
          }
        } catch (error) {
          next[repo.id] = { pulls: 0, unresolved: 0, error: String(error?.message ?? error) }
        }
      }
      if (active === true) setRepoStats(next)
    })()
    return () => { active = false }
  }, [view.kind, state?.repos])

  // PR list view: load + poll.
  React.useEffect(() => {
    if (view.kind !== 'pulls') return
    let active = true
    const load = () => guard(async () => {
      const data = await api.pulls(view.repoId)
      if (active === true) setPulls({ repoId: view.repoId, items: data.pulls })
    })
    void load()
    const timer = setInterval(load, Math.max(20, (state?.pollIntervalSec ?? 60) * 1000))
    return () => { active = false; clearInterval(timer) }
  }, [view.kind, view.repoId, state?.pollIntervalSec])

  // PR detail view: load + poll while visible.
  React.useEffect(() => {
    if (view.kind !== 'pull') return
    let active = true
    const load = async () => {
      setLoadingDetail(true)
      try {
        const data = await api.pull(view.repoId, view.number)
        if (active === true) { setDetail(data); setBanner(undefined) }
      } catch (error) {
        if (active === true) notice(String(error?.message ?? error))
      } finally {
        if (active === true) setLoadingDetail(false)
      }
    }
    void load()
    const timer = setInterval(load, DETAIL_POLL_MS)
    return () => { active = false; clearInterval(timer); setDetail(undefined) }
  }, [view.kind, view.repoId, view.number])

  /* ---------------- navigation ---------------- */

  const goto = (next) => setView(next)
  const openPulls = (repoId) => goto({ kind: 'pulls', repoId })
  const openPull = (repoId, number) => goto({ kind: 'pull', repoId, number })
  const backToOverview = () => goto({ kind: 'overview' })
  const backToPulls = () => goto({ kind: 'pulls', repoId: view.repoId })

  /* ---------------- actions ---------------- */

  const actions = {
    refresh: () => {
      if (view.kind === 'pull') return guard(async () => setDetail(await api.pull(view.repoId, view.number)))
      if (view.kind === 'pulls') return guard(async () => setPulls({ repoId: view.repoId, items: (await api.refreshPulls(view.repoId)).pulls }))
      return guard(async () => setState(await api.state()))
    },
    saveToken: (token) => guard(async () => {
      const result = await api.saveToken(token)
      setState(await api.state())
      notice(t(`已连接为 ${result.login}`, `Connected as ${result.login}`), 'warn')
      return result
    }),
    removeToken: () => guard(async () => {
      await api.removeToken()
      setState(await api.state())
      notice(t('已断开 GitHub 连接', 'GitHub connection removed'), 'warn')
    }),
    loadCandidates: () => api.candidates(),
    link: async (owner, name, path, workspaceId) => {
      await api.link(owner, name, path, workspaceId)
      setState(await api.state())
    },
    unlink: async (repoId) => {
      await guard(async () => {
        await api.unlink(repoId)
        setState(await api.state())
        setRepoStats((current) => {
          const next = { ...current }
          delete next[repoId]
          return next
        })
      })
    },
    refreshPulls: async (repoId) => {
      await guard(async () => {
        const data = await api.refreshPulls(repoId)
        setPulls({ repoId, items: data.pulls })
      })
    },
    openPulls,
    openPull,

    startReview: () => guard(async () => {
      const result = await api.startReview(view.repoId, view.number)
      notice(t(`检视会话已创建，结论将在完成后出现在下方（会话 ${result.sessionId.slice(0, 12)}…）`,
        `Review session started; findings will appear below when it finishes (${result.sessionId.slice(0, 12)}…)`), 'warn')
      return result
    }),
    submitReview: async (event, body, comments) => {
      const result = await guard(async () =>
        api.submitReview(view.repoId, view.number, event, body, comments))
      if (result !== undefined) {
        notice(t('评审已提交到 GitHub', 'Review submitted to GitHub'), 'warn')
        setDetail(await api.pull(view.repoId, view.number))
      }
      return result
    },
    updateFinding: async (findingId, patch) => {
      await api.updateFinding(view.repoId, view.number, findingId, patch).catch(() => {})
    },
    startFixThread: (threadId) => guard(async () => {
      const result = await api.startFix(view.repoId, view.number, { threadId })
      notice(t(`修复会话已创建（${result.sessionId.slice(0, 12)}…），完成后在「会话」区推送`,
        `Fix session started (${result.sessionId.slice(0, 12)}…); push it from the sessions area when done`), 'warn')
      return result
    }),
    startFixFinding: (findingId) => guard(async () => {
      const result = await api.startFix(view.repoId, view.number, { findingId })
      notice(t(`修复会话已创建（${result.sessionId.slice(0, 12)}…），完成后在「会话」区推送`,
        `Fix session started (${result.sessionId.slice(0, 12)}…); push it from the sessions area when done`), 'warn')
      return result
    }),
    push: async (sessionId) => {
      const result = await guard(async () => api.push(sessionId))
      if (result === undefined) return undefined
      if (result.pushed !== true) {
        notice(t('没有可推送的新提交（本地与 PR 分支一致）', 'Nothing to push — the local branch matches the PR branch'), 'warn')
      } else {
        notice(t(`已推送 ${result.commits.length} 个提交到 PR 分支（HEAD ${result.sha}）`,
          `Pushed ${result.commits.length} commit(s) to the PR branch (HEAD ${result.sha})`), 'warn')
      }
      return result
    },
    replyResolve: async (threadId, sha) => {
      await guard(async () => {
        const detailNow = detail ?? await api.pull(view.repoId, view.number)
        const thread = detailNow.pr.threads.find((entry) => entry.id === threadId)
        const lastId = thread?.comments.at(-1)?.id
        if (lastId !== undefined) {
          await api.reply(view.repoId, view.number, lastId, `Fixed in ${sha} (AI)`)
        }
        await api.resolveThread(view.repoId, view.number, threadId)
        notice(t('已回复并 Resolve 该检视会话', 'Replied to and resolved the thread'), 'warn')
        setDetail(await api.pull(view.repoId, view.number))
      })
    },
    reply: async (commentId, body) => {
      await guard(async () => {
        await api.reply(view.repoId, view.number, commentId, body)
        notice(t('回复已发送', 'Reply posted'), 'warn')
        setDetail(await api.pull(view.repoId, view.number))
      })
    },
    resolveThread: async (threadId) => {
      await guard(async () => {
        await api.resolveThread(view.repoId, view.number, threadId)
        notice(t('已 Resolve', 'Resolved'), 'warn')
        setDetail(await api.pull(view.repoId, view.number))
      })
    },
    approve: async (body) => {
      await guard(async () => {
        await api.approve(view.repoId, view.number, body)
        notice(t('已提交 Approve 评审', 'APPROVE review submitted'), 'warn')
        setDetail(await api.pull(view.repoId, view.number))
      })
    },
    openSession: (sessionId) => {
      ctx.uiWorkspace.openSession(sessionId)
    },
  }

  /* ---------------- render ---------------- */

  const bannerView = banner === undefined ? undefined : el(Banner, {
    tone: banner.tone,
    onClose: () => setBanner(undefined),
  }, banner.message)

  const repoOf = (repoId) => (state?.repos ?? []).find((repo) => repo.id === repoId)
  const repoLabel = (repo) => repo === undefined ? '' : `${repo.owner}/${repo.name}`

  return el('div', { className: 'dsh-gpc-root' },
    el('div', { className: 'dsh-gpc-topbar' },
      el('div', { className: 'dsh-gpc-topbar-title' },
        el(GithubMark, { size: 16 }),
        t('GitHub PR', 'GitHub PR'),
      ),
      view.kind === 'pulls' || view.kind === 'pull'
        ? el('button', { className: 'dsh-gpc-link', onClick: backToOverview }, repoLabel(repoOf(view.repoId)))
        : undefined,
      view.kind === 'pull'
        ? el('span', { className: 'dsh-gpc-topbar-sub' }, `#${view.number}`)
        : undefined,
      view.kind === 'pull'
        ? el('button', { className: 'dsh-gpc-link', onClick: backToPulls }, t('‹ 返回列表', '‹ back to list'))
        : undefined,
      el('span', { className: 'dsh-gpc-topbar-spacer' }),
      el('button', { className: 'dsh-gpc-link', onClick: () => void actions.refresh() }, t('刷新', 'Refresh')),
    ),
    el('div', { className: 'dsh-gpc-body' },
      el('div', { className: 'dsh-gpc-content' },
        view.kind === 'overview'
          ? el(OverviewView, {
            t, zh, state, repoStats,
            loadingStats: state !== undefined && Object.keys(repoStats).length < (state.repos ?? []).length,
            actions,
          })
          : view.kind === 'pulls'
            ? el(PullsView, {
              t, zh, repoId: view.repoId,
              viewerLogin: state?.auth?.login ?? '',
              pulls: pulls.repoId === view.repoId ? pulls.items : [],
              loading: pulls.repoId !== view.repoId,
              actions,
            })
            : el(PullDetailView, {
              t, zh, detail, loading: loadingDetail, actions, banner: bannerView, ctx,
            }),
      ),
    ),
  )
}

/* ---------------------------------------------------------------------- */

/** Re-render on locale changes. */
function useLocale(ctx) {
  const [, force] = React.useReducer((count) => count + 1, 0)
  React.useEffect(() => ctx.locale.subscribe(() => force()), [])
  return isZh(ctx)
}

/** Restore the last panel view across remounts (session switches). */
function loadView() {
  try {
    const raw = sessionStorage.getItem(VIEW_KEY)
    if (raw === null) return { kind: 'overview' }
    const parsed = JSON.parse(raw)
    if (parsed?.kind === 'pulls' && typeof parsed.repoId === 'string') return { kind: 'pulls', repoId: parsed.repoId }
    if (parsed?.kind === 'pull' && typeof parsed.repoId === 'string' && Number.isInteger(parsed.number)) {
      return { kind: 'pull', repoId: parsed.repoId, number: parsed.number }
    }
  } catch {
    /* Corrupt storage: fall back to the overview. */
  }
  return { kind: 'overview' }
}
