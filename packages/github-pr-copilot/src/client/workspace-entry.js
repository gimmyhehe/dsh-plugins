/**
 * Workspace-row entry (browser half).
 *
 * Puts one GitHub button on every sidebar workspace row whose directory is a
 * linked repository — right next to the row's "..." menu, before its "+"
 * (new-session) button. Clicking it selects the panel and navigates straight
 * to that repo's PR list.
 *
 * Why DOM adaptation instead of a slot: `dsh-client-ui-workspace` renders the
 * workspace "..." menu from a fixed item array (rename / delete) — there is
 * no workspace-row slot in 0.2.x. The row's action strip, however, is stable
 * DOM (`data-row-key="workspace:<id>"` + a `[class*="_rowActions"]` cell),
 * and the same technique already ships in this monorepo's
 * `dsh-workspace-open-in-editor`. Selectors stay structural (no build
 * hashes), and every step degrades to "leave the row alone".
 */

import { VIEW_KEY, OPEN_REPO_EVENT, REPOS_CHANGED_EVENT } from './shared.js'

const PANEL_ID = 'github-pr'

const MARK_ATTR = 'data-dsh-github-pr-copilot-row'
const ROW_SELECTOR = '[data-row-key^="workspace:"]'
const ACTIONS_SELECTOR = '[class*="_rowActions"]'
const ROW_KEY_PREFIX = 'workspace:'

/** GitHub mark, 16px, currentColor so it follows the theme. */
const GITHUB_ICON =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">' +
      '<path d="M6.766 11.328c-2.063-.25-3.516-1.734-3.516-3.656 0-.781.281-1.625.75-2.188-.203-.515-.172-1.609.063-2.062.625-.078 1.468.25 1.968.703.594-.187 1.219-.281 1.985-.281.765 0 1.39.094 1.953.265.484-.437 1.344-.765 1.969-.687.218.422.25 1.515.046 2.047.5.593.766 1.39.766 2.203 0 1.922-1.453 3.375-3.547 3.64.531.344.89 1.094.89 1.954v1.625c0 .468.391.734.86.547C13.781 14.359 16 11.53 16 8.03 16 3.61 12.406 0 7.984 0 3.563 0 0 3.61 0 8.031a7.88 7.88 0 0 0 5.172 7.422c.422.156.828-.125.828-.547v-1.25c-.219.094-.5.156-.75.156-1.031 0-1.64-.562-2.078-1.609-.172-.422-.36-.672-.719-.719-.187-.015-.25-.093-.25-.187 0-.188.313-.328.625-.328.453 0 .844.281 1.25.86.313.452.64.655 1.031.655s.641-.14 1-.5c.266-.265.47-.5.657-.656" fill="currentColor"/></svg>',
  )

export const name = 'github-pr-copilot-workspace-entry'

/**
 * Install the workspace-row buttons. Called from the panel module's own
 * `apply` — this is one module, not a second plugin; the services it needs
 * (workspaces / layout / locale) are already covered by that module's inject
 * list.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx - client Cordis context.
 */
export function apply(ctx) {
  const text = (zh, en) => ctx.locale.resolveText({ zh, en })
  /** Linked repos by canonical-ish path prefix: path → { id, label }. */
  let linked = new Map()
  let frame = 0
  let timer = 0
  let generation = 0

  const workspacePath = (workspaceId) => {
    try {
      const items = ctx.workspaces.list.getSnapshot()?.items ?? []
      return items.find((item) => item.workspaceId === workspaceId)?.path
    } catch {
      return undefined
    }
  }

  /** Linked-repo record for one absolute path, matching exact or parent dir. */
  const repoOfPath = (path) => {
    if (linked.size === 0) return undefined
    const normalized = path.replace(/\/+$/, '')
    const exact = linked.get(normalized)
    if (exact !== undefined) return exact
    // A linked repo directory may itself be open as a workspace child; walk up.
    let parent = normalized
    while (parent !== '') {
      const cut = parent.lastIndexOf('/')
      if (cut <= 0) break
      parent = parent.slice(0, cut)
      const found = linked.get(parent)
      if (found !== undefined) return found
    }
    return undefined
  }

  /** Re-read /github-pr/state (same origin, page-authenticated). */
  const loadRepos = async () => {
    const mine = ++generation
    try {
      const response = await fetch('github-pr/state', { headers: { accept: 'application/json' } })
      if (!response.ok) throw new Error(`state answered ${response.status}`)
      const payload = await response.json()
      if (mine !== generation) return
      const next = new Map()
      for (const repo of payload?.repos ?? []) {
        if (typeof repo?.id !== 'string' || typeof repo.path !== 'string') continue
        next.set(repo.path.replace(/\/+$/, ''), { id: repo.id, label: `${repo.owner}/${repo.name}` })
      }
      linked = next
    } catch {
      // Route absent or not authenticated yet: stay dormant, retry on the next
      // workspace-list or locale change.
      if (mine === generation) linked = new Map()
    }
    schedule()
  }

  /** Open the panel at one repo's PR list (mount or already-mounted paths). */
  const openPanel = (repo) => {
    try {
      sessionStorage.setItem(VIEW_KEY, JSON.stringify({ kind: 'pulls', repoId: repo.id }))
    } catch {
      // Storage disabled: the event below still steers a mounted panel.
    }
    window.dispatchEvent(new CustomEvent(OPEN_REPO_EVENT, { detail: { repoId: repo.id } }))
    ctx.layout.selectPanel(PANEL_ID)
  }

  /** Reconcile every rendered workspace row: ensure/drop its button. */
  const sync = () => {
    frame = 0
    for (const row of document.querySelectorAll(ROW_SELECTOR)) {
      const key = row.getAttribute('data-row-key') ?? ''
      const workspaceId = key.startsWith(ROW_KEY_PREFIX) ? key.slice(ROW_KEY_PREFIX.length) : ''
      if (workspaceId === '') continue
      const path = workspacePath(workspaceId)
      const repo = path === undefined ? undefined : repoOfPath(path)
      const button = ensureButton(row)
      if (button === undefined) continue
      if (repo === undefined) {
        button.hidden = true
        continue
      }
      button.hidden = false
      const label = text(`打开 ${repo.label} 的 PR 面板`, `Open the PR panel for ${repo.label}`)
      if (button.dataset.repo !== repo.id) {
        button.dataset.repo = repo.id
        button.title = label
        button.setAttribute('aria-label', label)
      }
    }
  }

  const schedule = () => {
    if (frame !== 0 || timer !== 0) return
    // Coalesce the burst a row re-render (or a streaming chat) produces.
    timer = setTimeout(() => {
      timer = 0
      if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(sync)
      else sync()
    }, 120)
  }

  /** Last-or-create the button inside one row's action strip. */
  const ensureButton = (row) => {
    const actions = row.querySelector(ACTIONS_SELECTOR)
    if (actions === null) return undefined
    const existing = actions.querySelector(`[${MARK_ATTR}]`)
    if (existing !== null) return existing
    const anchor = actions.lastElementChild
    if (anchor === null || typeof anchor !== 'object') return undefined

    const button = document.createElement('button')
    button.type = 'button'
    button.setAttribute(MARK_ATTR, '1')
    // Borrow the neighbouring icon button's classes so hover, size and focus
    // ring stay identical to the row's own buttons across theme changes.
    button.className = anchor.className
    button.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;padding:0'
    button.draggable = false

    const icon = document.createElement('img')
    icon.alt = ''
    icon.width = 14
    icon.height = 14
    icon.draggable = false
    icon.style.cssText = 'width:14px;height:14px;display:block;pointer-events:none'
    icon.src = GITHUB_ICON
    button.append(icon)

    button.addEventListener('dragstart', (event) => event.stopPropagation())
    button.addEventListener('click', (event) => {
      event.preventDefault()
      event.stopPropagation()
      const repo = button.dataset.repo === undefined ? undefined : linkedById(button.dataset.repo)
      if (repo !== undefined) openPanel(repo)
    })

    actions.insertBefore(button, anchor)
    return button
  }

  const linkedById = (repoId) => {
    for (const repo of linked.values()) if (repo.id === repoId) return repo
    return undefined
  }

  ctx.effect(() => {
    const target = document.body === null ? document : document.body
    const observer = new MutationObserver(() => schedule())
    observer.observe(target, { childList: true, subtree: true })

    const unsubscribe = ctx.workspaces.list.subscribe(() => {
      void loadRepos()
      schedule()
    })
    const unsubscribeLocale = ctx.locale.subscribe(schedule)

    // The mounted panel broadcasts linked-repo changes; follow them live.
    const onReposChanged = (event) => {
      const repos = event?.detail?.repos
      if (Array.isArray(repos)) {
        const next = new Map()
        for (const repo of repos) {
          if (typeof repo?.id !== 'string' || typeof repo.path !== 'string') continue
          next.set(repo.path.replace(/\/+$/, ''), { id: repo.id, label: `${repo.owner}/${repo.name}` })
        }
        linked = next
        schedule()
      }
    }
    window.addEventListener(REPOS_CHANGED_EVENT, onReposChanged)

    // Safety net for states the panel never broadcasts (unmounted, another
    // tab): re-read the state route occasionally.
    const poll = setInterval(() => { void loadRepos() }, 60_000)

    void loadRepos()

    return () => {
      observer.disconnect()
      unsubscribe()
      unsubscribeLocale()
      window.removeEventListener(REPOS_CHANGED_EVENT, onReposChanged)
      clearInterval(poll)
      generation++
      if (timer !== 0) clearTimeout(timer)
      if (frame !== 0 && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
      for (const button of document.querySelectorAll(`[${MARK_ATTR}]`)) button.remove()
    }
  }, 'github-pr-copilot: workspace row buttons')
}
