/**
 * Overview & settings view of `dsh-github-pr-copilot` (browser half).
 *
 * The landing view of the panel: token onboarding when no PAT is stored,
 * the linked-repo cards (each carrying its unresolved total), and the link
 * dialog with automatic workspace candidates plus a manual form.
 */

import React from 'react'
import { el, Button, Badge, Chip, EmptyState, Spinner, Section, Dialog, Field } from './components.js'

export function OverviewView({ t, zh, state, repoStats, loadingStats, actions }) {
  return el('div', { className: 'dsh-gpc-stack' },
    el(TokenCard, { t, zh, state, actions }),
    el(ReposCard, { t, zh, state, repoStats, loadingStats, actions }),
  )
}

/* ---------------------------------------------------------------------- */

function TokenCard({ t, zh, state, actions }) {
  const [open, setOpen] = React.useState(false)
  const [token, setToken] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const auth = state?.auth
  // 'gh' → authenticated through the gh CLI; 'pat' → the manually stored
  // token; 'none' → neither. gh always wins per the product decision.
  const source = auth?.source ?? 'none'
  const ghInstalled = auth?.gh?.installed === true
  const ghLoggedIn = auth?.gh?.loggedIn === true

  return el(Section, {
    title: t('GitHub 连接', 'GitHub connection'),
    actions: [
      source === 'pat'
        ? el(Button, { key: 'disconnect',
          small: true, kind: 'danger',
          disabled: busy === true,
          onClick: async () => { setBusy(true); try { await actions.removeToken() } finally { setBusy(false) } },
        }, t('断开', 'Disconnect'))
        : undefined,
    ],
  },
  el('div', { className: 'dsh-gpc-section-body' },
    el('div', { className: 'dsh-gpc-split' },
      source === 'gh'
        ? el(Chip, { tone: 'success', title: t('认证来自 gh CLI', 'Authenticated through the gh CLI') },
          t(`gh CLI · ${auth.login}`, `gh CLI · ${auth.login}`))
        : source === 'pat'
          ? el(Chip, { tone: 'success' }, t(`Token · ${auth.login}`, `Token · ${auth.login}`))
          : el(Chip, { tone: 'error' }, t('未连接 GitHub', 'GitHub not connected')),
      el('span', { className: 'dsh-gpc-split-fill' }),
      source === 'pat' && el(Button, { onClick: () => setOpen(true) }, t('更换 Token', 'Replace token')),
      source === 'none' && el(Button, {
        kind: 'primary',
        onClick: () => setOpen(true),
      }, t('配置 Token', 'Configure token')),
    ),
    source === 'gh'
      ? el('div', { className: 'dsh-gpc-thread-comment dsh-gpc-thread-comment-dim' },
        t('复用本机 gh CLI 的登录态（`gh auth`）；在终端 `gh auth login` / `gh auth switch` 即可切换账号，无需在此粘贴 Token。',
          'Reuses the local gh CLI login (`gh auth`); switch accounts from a terminal with `gh auth login` / `gh auth switch` — no token pasting needed.'))
      : ghInstalled === true
        ? el('div', { className: 'dsh-gpc-banner dsh-gpc-banner-warn' },
          ghLoggedIn === false
            ? t('检测到 gh CLI 已安装但未登录：在终端运行 gh auth login 后这里会自动连接，也可以在下方手动配置 Token。',
              'gh CLI is installed but logged out: run gh auth login in a terminal to connect automatically, or configure a token below.')
            : undefined)
        : el('div', { className: 'dsh-gpc-thread-comment dsh-gpc-thread-comment-dim' },
          t('未检测到 gh CLI。手动 Token 以凭据形式仅保存在本机 DSH 宿主中，用于拉取 PR 数据、提交评审与推送修复分支；不会出现在任何会话或日志里。',
            'No gh CLI detected. A manual token is stored only in the local DSH host credentials; it fetches PR data, submits reviews and pushes fix branches, and never appears in sessions or logs.')),
    open === true && el(Dialog, {
      title: t('配置 GitHub Token', 'Configure GitHub token'),
      onClose: () => setOpen(false),
      footer: [
        el('span', { className: 'dsh-gpc-split-fill' }),
        el(Button, { onClick: () => setOpen(false) }, t('取消', 'Cancel')),
        el(Button, {
          kind: 'primary',
          disabled: busy === true || token.trim() === '',
          onClick: async () => {
            setBusy(true)
            try {
              await actions.saveToken(token.trim())
              setToken('')
              setOpen(false)
            } finally { setBusy(false) }
          },
        }, busy === true ? el(Spinner) : t('验证并保存', 'Verify & save')),
      ],
    },
    el(Field, {
      label: t('Personal Access Token（需要 repo 与 PR 读写权限）', 'Personal access token (repo + PR read/write)'),
      type: 'password',
      value: token,
      placeholder: 'ghp_… / github_pat_…',
      onChange: (event) => setToken(event.target.value),
    }),
    el('div', { className: 'dsh-gpc-thread-comment-dim' },
      t('在 GitHub → Settings → Developer settings → Personal access tokens 创建；建议使用 fine-grained token 并只授予需要的仓库。',
        'Create it under GitHub → Settings → Developer settings → Personal access tokens; a fine-grained token scoped to the needed repositories is recommended.')),
    ),
  ),
  )
}

/* ---------------------------------------------------------------------- */

function ReposCard({ t, zh, state, repoStats, loadingStats, actions }) {
  const repos = state?.repos ?? []
  return el(Section, {
    title: t('关联的仓库', 'Linked repositories'),
    count: repos.length,
    actions: [el(LinkButton, { key: 'link', t, state, actions })],
  },
  el('div', { className: 'dsh-gpc-section-body' },
    repos.length === 0
      ? el(EmptyState, {
        title: t('还没有关联仓库', 'No linked repositories'),
        hint: t('点击右上角「关联仓库」，自动发现本地工作区对应的 GitHub 仓库。',
          'Use Link repository to auto-discover GitHub repos behind your local workspaces.'),
      })
      : repos.map((repo) => {
        const stats = repoStats[repo.id]
        return el('div', { key: repo.id, className: 'dsh-gpc-row', onClick: () => actions.openPulls(repo.id) },
          stats === undefined
            ? el(Badge, { tone: 'idle' }, '…')
            : stats.error !== undefined
              ? el(Badge, { tone: 'warn', title: stats.error }, '!')
              : el(Badge, { tone: stats.unresolved > 0 ? 'error' : 'idle' },
                stats.unresolved),
          el('span', { className: 'dsh-gpc-row-title' }, `${repo.owner}/${repo.name}`),
          el('span', { className: 'dsh-gpc-row-meta' },
            loadingStats === true && stats === undefined ? el(Spinner) : undefined,
            el('span', { className: 'dsh-gpc-mono', title: repo.path }, repo.path),
            stats !== undefined && stats.error === undefined
              ? ` · ${stats.pulls} PR`
              : undefined),
          el('span', { className: 'dsh-gpc-split-fill' }),
          el(Button, {
            small: true,
            onClick: (event) => {
              event.stopPropagation()
              if (window.confirm(t(`解除关联 ${repo.owner}/${repo.name}？`, `Unlink ${repo.owner}/${repo.name}?`))) {
                void actions.unlink(repo.id)
              }
            },
          }, t('解除', 'Unlink')),
        )
      }),
  ),
  )
}

function LinkButton({ t, state, actions }) {
  const [open, setOpen] = React.useState(false)
  if (open === true) {
    return el(LinkDialog, { t, state, onClose: () => setOpen(false), actions })
  }
  return el(Button, { small: true, onClick: () => setOpen(true) }, t('＋ 关联仓库', '+ Link repository'))
}

function LinkDialog({ t, state, onClose, actions }) {
  const [candidates, setCandidates] = React.useState(undefined)
  const [error, setError] = React.useState(undefined)
  const [busyId, setBusyId] = React.useState('')
  const [manual, setManual] = React.useState({ owner: '', name: '', path: '' })
  const [manualBusy, setManualBusy] = React.useState(false)

  React.useEffect(() => {
    let active = true
    actions.loadCandidates().then(
      (data) => { if (active === true) setCandidates(data.candidates) },
      (failure) => { if (active === true) setError(String(failure?.message ?? failure)) },
    )
    return () => { active = false }
  }, [])

  return el(Dialog, {
    title: t('关联仓库', 'Link repository'),
    onClose,
  },
  state?.auth?.hasToken !== true
    ? el('div', { className: 'dsh-gpc-banner dsh-gpc-banner-warn' },
      t('请先配置 GitHub Token，否则无法验证仓库。', 'Configure a GitHub token first — repos cannot be verified without one.'))
    : undefined,
  error !== undefined ? el('div', { className: 'dsh-gpc-banner dsh-gpc-banner-error' }, String(error)) : undefined,
  candidates === undefined
    ? el(Spinner, { label: t('正在扫描本地工作区…', 'Scanning local workspaces…') })
    : el(React.Fragment, undefined,
      t('自动发现（本地工作区的 origin 指向 GitHub）', 'Auto-discovered (workspaces whose origin points at GitHub)'),
      candidates.length === 0
        ? el(EmptyState, { title: t('没有发现候选仓库', 'No candidates found') })
        : candidates.map((candidate, index) => el('div', { key: index, className: 'dsh-gpc-run' },
          el('span', { className: 'dsh-gpc-row-title' }, `${candidate.owner}/${candidate.name}`),
          el('span', { className: 'dsh-gpc-mono dsh-gpc-row-meta', title: candidate.path }, candidate.path),
          candidate.linked === true
            ? el(Chip, { tone: 'success' }, t('已关联', 'linked'))
            : el(Button, {
              small: true,
              disabled: busyId !== '' || state?.auth?.hasToken !== true,
              onClick: async () => {
                setBusyId(candidate.path)
                try {
                  await actions.link(candidate.owner, candidate.name, candidate.path, candidate.workspaceId)
                  onClose()
                } catch (failure) {
                  setError(String(failure?.message ?? failure))
                } finally { setBusyId('') }
              },
            }, busyId === candidate.path ? el(Spinner) : t('关联', 'Link')),
          )),
      el('hr', { style: { border: 'none', borderTop: '1px solid var(--gpc-border)', width: '100%' } }),
      t('手动关联', 'Manual link'),
      el('div', { className: 'dsh-gpc-finding-inputs' },
        el('input', {
          className: 'dsh-gpc-input',
          placeholder: t('owner', 'owner'),
          value: manual.owner,
          onChange: (event) => setManual({ ...manual, owner: event.target.value }),
        }),
        el('input', {
          className: 'dsh-gpc-input',
          placeholder: t('repo', 'repo'),
          value: manual.name,
          onChange: (event) => setManual({ ...manual, name: event.target.value }),
        }),
        el('input', {
          className: 'dsh-gpc-input',
          placeholder: t('本地克隆路径', 'local clone path'),
          value: manual.path,
          onChange: (event) => setManual({ ...manual, path: event.target.value }),
        }),
      ),
      el('div', { className: 'dsh-gpc-split' },
        el('span', { className: 'dsh-gpc-split-fill' }),
        el(Button, {
          kind: 'primary',
          disabled: manualBusy === true
            || manual.owner.trim() === '' || manual.name.trim() === '' || manual.path.trim() === '',
          onClick: async () => {
            setManualBusy(true)
            try {
              await actions.link(manual.owner.trim(), manual.name.trim(), manual.path.trim(), '')
              onClose()
            } catch (failure) {
              setError(String(failure?.message ?? failure))
            } finally { setManualBusy(false) }
          },
        }, manualBusy === true ? el(Spinner) : t('验证并关联', 'Verify & link')),
      ),
    ),
  )
}
