/**
 * PR list view of `dsh-github-pr-copilot` (browser half).
 *
 * The repository's open PRs in three filters — all, awaiting my review, mine
 * — each row carrying the unresolved-thread badge that is the panel's
 * headline number.
 */

import React from 'react'
import { el, Button, Badge, Chip, EmptyState, Spinner, timeAgo, isZh } from './components.js'

export function PullsView({ t, zh, repoId, viewerLogin, pulls, loading, actions }) {
  const [filter, setFilter] = React.useState('all')

  const awaiting = (pull) =>
    pull.requestedReviewers.includes(viewerLogin)
    || (viewerLogin !== '' && !pull.latestReviews.some((review) => review.author === viewerLogin && review.state === 'APPROVED'))
  const mine = (pull) => pull.author === viewerLogin

  const filtered = pulls.filter((pull) => {
    if (filter === 'awaiting') return awaiting(pull) && !mine(pull)
    if (filter === 'mine') return mine(pull)
    return true
  })

  const decisionOf = (pull) => {
    const approved = pull.latestReviews.some((review) => review.state === 'APPROVED')
    const changes = pull.latestReviews.some((review) => review.state === 'CHANGES_REQUESTED')
    if (changes) return el(Chip, { tone: 'error' }, t('需要修改', 'changes requested'))
    if (approved) return el(Chip, { tone: 'success' }, t('已通过', 'approved'))
    return el(Chip, {}, t('待检视', 'awaiting review'))
  }

  return el('div', { className: 'dsh-gpc-stack' },
    el('div', { className: 'dsh-gpc-split' },
      el('div', { className: 'dsh-gpc-tabs' },
        el('button', {
          className: `dsh-gpc-tab${filter === 'all' ? ' dsh-gpc-tab-active' : ''}`,
          onClick: () => setFilter('all'),
        }, t(`全部（${pulls.length}）`, `All (${pulls.length})`)),
        el('button', {
          className: `dsh-gpc-tab${filter === 'awaiting' ? ' dsh-gpc-tab-active' : ''}`,
          onClick: () => setFilter('awaiting'),
        }, t('等待我检视', 'Awaiting my review')),
        el('button', {
          className: `dsh-gpc-tab${filter === 'mine' ? ' dsh-gpc-tab-active' : ''}`,
          onClick: () => setFilter('mine'),
        }, t('我创建的', 'Authored by me')),
      ),
      el('span', { className: 'dsh-gpc-split-fill' }),
      loading === true ? el(Spinner) : undefined,
      el(Button, { small: true, onClick: () => actions.refreshPulls(repoId) }, t('刷新', 'Refresh')),
    ),
    loading === true && pulls.length === 0
      ? el(Spinner, { label: t('正在拉取 PR 列表…', 'Loading pull requests…') })
      : filtered.length === 0
        ? el(EmptyState, {
          title: t('没有符合条件的 PR', 'No matching pull requests'),
          hint: t('当前过滤条件下没有 open 状态的 PR。', 'No open PRs match this filter.'),
        })
        : filtered.map((pull) => el('div', {
          key: pull.number,
          className: 'dsh-gpc-row',
          onClick: () => actions.openPull(repoId, pull.number),
        },
          pull.unresolvedCount > 0
            ? el(Badge, { tone: 'error', title: t('未解决检视意见', 'unresolved review threads') }, pull.unresolvedCount)
            : el(Badge, { tone: 'idle' }, '0'),
          el('span', { className: 'dsh-gpc-row-title' },
            pull.isDraft === true ? el(Chip, { tone: 'warn' }, t('草稿', 'draft')) : undefined,
            ' ',
            pull.title),
          decisionOf(pull),
          el('span', { className: 'dsh-gpc-row-meta' },
            `#${pull.number} · ${pull.author} · `,
            el('span', { className: 'dsh-gpc-mono' }, `${pull.headBranch}→${pull.baseBranch}`),
            ` · +${pull.additions}/−${pull.deletions} · ${timeAgo(pull.updatedAt, zh)}`),
        )),
  )
}

/** Re-render on locale change without new props. */
export function useZh(ctx) {
  const [, force] = React.useReducer((count) => count + 1, 0)
  React.useEffect(() => ctx.locale.subscribe(() => force()), [])
  return isZh(ctx)
}
