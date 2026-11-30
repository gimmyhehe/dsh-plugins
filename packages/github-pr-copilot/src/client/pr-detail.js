/**
 * PR detail view of `dsh-github-pr-copilot` (browser half).
 *
 * Four sections over one live-fetched PR:
 *
 * - gate bar — unresolved count, CI chip, and the approve button that only
 *   unlocks when the server-side gate is green
 * - review threads — every GitHub review conversation with per-thread actions
 *   (AI fix, reply, resolve, open on GitHub)
 * - AI review — the structured findings of the latest AI session, editable
 *   one by one before being published as a real GitHub review
 * - runs — the panel-started sessions with live agent status, the host-side
 *   push action, and a reply+resolve shortcut after pushing a fix
 */

import React from 'react'
import {
  el, Button, Badge, Chip, Spinner, EmptyState, Section, SeverityChip, timeAgo, Dialog, Field,
} from './components.js'

/* ---------------------------------------------------------------------- */

export function PullDetailView({ ctx, t, zh, detail, loading, actions, banner }) {
  if (detail === undefined) {
    return el(Spinner, { label: t('正在加载 PR…', 'Loading pull request…') })
  }
  const { pr, approve, ci, aiReview, runs, repoId } = detail
  // The host nests submitted reviews inside `pr` (they come from the same
  // GraphQL pull query); read them defensively so a missing field cannot
  // crash the whole detail view again.
  const reviews = Array.isArray(detail.reviews) ? detail.reviews : Array.isArray(pr?.reviews) ? pr.reviews : []
  return el('div', { className: 'dsh-gpc-stack' },
    banner,
    el(HeaderCard, { t, zh, pr, onRefresh: actions.refresh, loading }),
    el(GateBar, { t, zh, pr, approve, ci, actions }),
    el(ThreadsSection, { t, zh, pr, repoId, actions }),
    el(AiReviewSection, { t, zh, repoId, pr, aiReview, actions }),
    el(RunsSection, { t, zh, runs, actions }),
    el(ReviewsSection, { t, zh, reviews }),
  )
}

/* ---------------------------------------------------------------------- */

function HeaderCard({ t, zh, pr, onRefresh, loading }) {
  return el('div', { className: 'dsh-gpc-card' },
    el('div', { className: 'dsh-gpc-card-title' },
      pr.isDraft === true ? el(Chip, { tone: 'warn' }, t('草稿', 'draft')) : undefined,
      el('span', { style: { fontWeight: 600 } }, pr.title),
      el('span', { className: 'dsh-gpc-topbar-sub' }, `#${pr.number}`),
      el('span', { className: 'dsh-gpc-split-fill' }),
      loading === true ? el(Spinner) : undefined,
      el(Button, { small: true, onClick: onRefresh }, t('刷新', 'Refresh')),
    ),
    el('div', { className: 'dsh-gpc-row-meta' },
      `${t('作者', 'by')} ${pr.author}　`,
      el('span', { className: 'dsh-gpc-mono' }, `${pr.headBranch} → ${pr.baseBranch}`),
      `　+${pr.additions}/−${pr.deletions}（${pr.changedFiles} ${t('个文件', 'files')}）`,
      `　${t('更新于', 'updated')} ${timeAgo(pr.updatedAt, zh)}`,
    ),
  )
}

/* ---------------------------------------------------------------------- */

function GateBar({ t, zh, pr, approve, ci, actions }) {
  const unresolved = pr.threads.filter((thread) => thread.isResolved !== true).length
  const [confirming, setConfirming] = React.useState(false)
  const [body, setBody] = React.useState('')
  const [busy, setBusy] = React.useState(false)

  const approveDisabled = approve?.eligible !== true
  const reasonText = (approve?.reasons ?? []).map((reason) => reason.message).join('；')

  return el('div', { className: 'dsh-gpc-card' },
    el('div', { className: 'dsh-gpc-split' },
      unresolved > 0
        ? el(Badge, { tone: 'error', title: t('未解决的检视意见数', 'Unresolved review threads') }, unresolved)
        : el(Badge, { tone: 'idle' }, t('无未解决意见', 'no unresolved')),
      t('条未解决检视意见', ' unresolved threads'),
      el('span', { className: 'dsh-gpc-split-fill' }),
      ci === undefined ? undefined : el(CiChip, { ci, t }),
      pr.mergeable === 'MERGEABLE'
        ? el(Chip, { tone: 'success' }, t('可合并', 'mergeable'))
        : pr.mergeable === 'CONFLICTING'
          ? el(Chip, { tone: 'error' }, t('存在冲突', 'conflicts'))
          : el(Chip, {}, t('合并状态未知', 'mergeable unknown')),
      el(Button, {
        kind: 'success',
        disabled: approveDisabled,
        title: approveDisabled ? reasonText : t('提交 APPROVE 评审', 'Submit an APPROVE review'),
        onClick: () => { setConfirming(true) },
      }, '✓ ', t('Approve', 'Approve')),
    ),
    confirming && el(Dialog, {
      title: t('确认 Approve', 'Confirm approve'),
      onClose: () => setConfirming(false),
      footer: [
        el('span', { className: 'dsh-gpc-split-fill' }),
        el(Button, { onClick: () => setConfirming(false) }, t('取消', 'Cancel')),
        el(Button, {
          kind: 'success',
          disabled: busy,
          onClick: async () => {
            setBusy(true)
            try {
              await actions.approve(body)
              setConfirming(false)
            } finally {
              setBusy(false)
            }
          },
        }, busy === true ? el(Spinner) : t('确认 Approve', 'Approve now')),
      ],
    },
    el(Field, {
      label: t('评审总结（可选）', 'Review summary (optional)'),
      value: body,
      onChange: (event) => setBody(event.target.value),
      placeholder: t('可填写一句话总结…', 'One-line summary…'),
    }),
    reasonText === '' ? undefined : el('div', { className: 'dsh-gpc-thread-comment-dim' }, reasonText),
    ),
  )
}

function CiChip({ ci, t }) {
  if (ci.state === 'none') return el(Chip, {}, t('无 CI 检查', 'no CI'))
  if (ci.state === 'failed') {
    return el(Chip, { tone: 'error', title: `${t('失败项', 'failing')}: ${ci.failing.join(', ')}` },
      t('CI 未通过', `CI failing (${ci.total})`))
  }
  if (ci.state === 'running') return el(Chip, { tone: 'warn' }, t('CI 运行中', `CI running (${ci.total})`))
  return el(Chip, { tone: 'success' }, t(`CI 通过 (${ci.total})`, `CI passed (${ci.total})`))
}

/* ---------------------------------------------------------------------- */

function ThreadsSection({ t, zh, pr, repoId, actions }) {
  const unresolved = pr.threads.filter((thread) => thread.isResolved !== true)
  const resolved = pr.threads.filter((thread) => thread.isResolved === true)
  const [showResolved, setShowResolved] = React.useState(false)

  return el(Section, {
    title: t('检视意见', 'Review threads'),
    count: `${unresolved.length}/${pr.threads.length}`,
    actions: [
      resolved.length > 0 ? el(Button, { key: 'toggle-resolved',
        small: true,
        onClick: () => setShowResolved(!showResolved),
      }, showResolved === true ? t('隐藏已解决', 'Hide resolved') : t('显示已解决', `Show resolved (${resolved.length})`)) : undefined,
    ],
  },
  unresolved.length === 0 && pr.threads.length === 0
    ? el(EmptyState, { title: t('还没有检视意见', 'No review comments yet') })
    : el('div', { className: 'dsh-gpc-section-body' },
      ...unresolved.map((thread) => el(ThreadCard, { key: thread.id, thread, t, zh, repoId, actions, resolved: false })),
      showResolved === true
        ? resolved.map((thread) => el(ThreadCard, { key: thread.id, thread, t, zh, repoId, actions, resolved: true }))
        : [],
    ),
  )
}

function ThreadCard({ thread, t, zh, repoId, actions, resolved }) {
  const [replyOpen, setReplyOpen] = React.useState(false)
  const [replyText, setReplyText] = React.useState('')
  const [busy, setBusy] = React.useState(false)
  const [revealed, setRevealed] = React.useState(false)
  const comments = thread.comments
  const first = comments[0]
  const replies = comments.slice(1)
  const lastId = comments.at(-1)?.id

  return el('div', {
    className: `dsh-gpc-thread${resolved === true ? ' dsh-gpc-thread-resolved' : ''}`,
  },
    el('div', { className: 'dsh-gpc-thread-head' },
      el('span', { className: 'dsh-gpc-thread-pos' },
        `${thread.path}${thread.line === null ? '' : `:${thread.line}`}`),
      el('span', { className: 'dsh-gpc-thread-author' }, first?.author ?? '?'),
      thread.isOutdated === true ? el(Chip, { tone: 'warn' }, t('已过时', 'outdated')) : undefined,
      resolved === true ? el(Chip, { tone: 'success' }, t('已解决', 'resolved')) : undefined,
      el('span', { className: 'dsh-gpc-split-fill' }),
      resolved === true ? undefined : el(Button, {
        small: true,
        disabled: busy === true,
        title: t('让 AI 在本地修复这条意见', 'Have the AI fix this thread locally'),
        onClick: async () => {
          setBusy(true)
          try { await actions.startFixThread(thread.id) } finally { setBusy(false) }
        },
      }, busy === true ? el(Spinner) : `🤖 ${t('AI 修复', 'AI fix')}`),
      resolved === true ? undefined : el(Button, { small: true, onClick: () => setReplyOpen(!replyOpen) }, t('回复', 'Reply')),
      resolved === true ? undefined : el(Button, {
        small: true,
        disabled: busy === true,
        onClick: async () => {
          setBusy(true)
          try { await actions.resolveThread(thread.id) } finally { setBusy(false) }
        },
      }, t('Resolve')),
      first?.url !== undefined ? el('a', {
        className: 'dsh-gpc-link',
        href: first.url,
        target: '_blank',
        rel: 'noreferrer',
        onClick: (event) => event.stopPropagation(),
      }, 'GitHub') : undefined,
    ),
    first === undefined ? undefined : el('div', { className: 'dsh-gpc-thread-comment' }, first.body),
    replies.length > 0
      ? el('button', {
        className: 'dsh-gpc-btn dsh-gpc-btn-small',
        type: 'button',
        onClick: () => setRevealed(!revealed),
      }, revealed === true ? t('收起回复', 'Collapse replies') : t(`展开 ${replies.length} 条回复`, `Show ${replies.length} replies`))
      : undefined,
    revealed === true
      ? replies.map((comment, index) => el('div', { key: index, className: 'dsh-gpc-stack' },
        el('span', { className: 'dsh-gpc-thread-author' },
          `${comment.author} · ${timeAgo(comment.createdAt, zh)}${comment.commit === '' ? '' : ` · ${comment.commit}`}`),
        el('div', { className: 'dsh-gpc-thread-comment dsh-gpc-thread-comment-dim' }, comment.body),
      ))
      : undefined,
    replyOpen === true && el('div', { className: 'dsh-gpc-stack' },
      el('textarea', {
        className: 'dsh-gpc-textarea',
        value: replyText,
        placeholder: t('回复这条检视意见…', 'Reply to this thread…'),
        onChange: (event) => setReplyText(event.target.value),
      }),
      el('div', { className: 'dsh-gpc-split' },
        el(Button, { small: true, onClick: () => setReplyOpen(false) }, t('取消', 'Cancel')),
        el(Button, {
          small: true, kind: 'primary',
          disabled: replyText.trim() === '' || busy === true || lastId === undefined,
          onClick: async () => {
            setBusy(true)
            try {
              await actions.reply(lastId, replyText)
              setReplyText('')
              setReplyOpen(false)
            } finally { setBusy(false) }
          },
        }, busy === true ? el(Spinner) : t('发送', 'Send')),
      ),
    ),
  )
}

/* ---------------------------------------------------------------------- */

function AiReviewSection({ t, zh, repoId, pr, aiReview, actions }) {
  const [starting, setStarting] = React.useState(false)
  // Local editable mirror of the latest findings; re-synced when a new
  // review lands from the host.
  const [findings, setFindings] = React.useState(aiReview?.findings ?? [])
  const [summary, setSummary] = React.useState(aiReview?.summary ?? '')
  const [event, setEvent] = React.useState('COMMENT')
  const [submitting, setSubmitting] = React.useState(false)

  React.useEffect(() => {
    setFindings(aiReview?.findings ?? [])
    setSummary(aiReview?.summary ?? '')
  }, [aiReview?.reportedAt])

  if (aiReview === undefined) {
    return el(Section, { title: t('AI 检视', 'AI review') },
      el(EmptyState, {
        title: t('还没有 AI 检视结论', 'No AI review yet'),
        hint: t('AI 会检视整个 diff，结构化意见在这里逐条列出，可编辑后提交为 GitHub Review。',
          'The AI reviews the full diff; findings appear here one by one, editable before publishing.'),
        action: el(Button, {
          kind: 'primary',
          disabled: starting === true,
          onClick: async () => {
            setStarting(true)
            try { await actions.startReview() } finally { setStarting(false) }
          },
        }, starting === true ? el(Spinner) : `🤖 ${t('让 AI 检视这个 PR', 'Run AI review')}`),
      }),
    )
  }

  const pending = findings.filter((finding) => finding.state !== 'dismissed' && finding.state !== 'submitted')

  const patchFinding = (id, patch) => {
    setFindings(findings.map((finding) => (finding.id === id ? { ...finding, ...patch } : finding)))
  }

  return el(Section, {
    title: t('AI 检视结论', 'AI review findings'),
    count: `${pending.length}/${findings.length}`,
    actions: [
      el(Button, {
        key: 'rerun',
        small: true,
        disabled: starting === true,
        onClick: async () => {
          setStarting(true)
          try { await actions.startReview() } finally { setStarting(false) }
        },
      }, starting === true ? el(Spinner) : t('重新检视', 'Re-run')),
    ],
  },
  el('div', { className: 'dsh-gpc-section-body' },
    el('div', { className: 'dsh-gpc-split' },
      aiReview.agentStatus === 'running'
        ? el(Chip, { tone: 'info' }, t('检视会话运行中…', 'review session running…'))
        : el('span', { className: 'dsh-gpc-thread-author' },
          t(`结论来自会话 ${aiReview.sessionId.slice(0, 18)}… · ${timeAgo(new Date(aiReview.reportedAt).toISOString(), zh)}`,
            `from session ${aiReview.sessionId.slice(0, 18)}… · ${timeAgo(new Date(aiReview.reportedAt).toISOString(), zh)}`)),
      el('span', { className: 'dsh-gpc-split-fill' }),
      el('button', { className: 'dsh-gpc-link', onClick: () => actions.openSession(aiReview.sessionId) },
        t('打开检视会话', 'Open review session')),
    ),
    el(Field, {
      label: t('评审总结', 'Review summary'),
      value: summary,
      onChange: (change) => setSummary(change.target.value),
    }),
    findings.length === 0
      ? el(EmptyState, { title: t('这次检视没有发现需要报告的问题', 'No findings reported') })
      : findings.map((finding) => el(FindingCard, {
        key: finding.id,
        finding, t, zh, repoId,
        onPatch: (patch) => patchFinding(finding.id, patch),
        onCommit: (patch) => { patchFinding(finding.id, patch); void actions.updateFinding(finding.id, patch) },
        onFix: () => actions.startFixFinding(finding.id),
      })),
    el('div', { className: 'dsh-gpc-split' },
      el('select', {
        className: 'dsh-gpc-select',
        style: { width: 'auto' },
        value: event,
        onChange: (change) => setEvent(change.target.value),
      },
      el('option', { value: 'COMMENT' }, t('提交为 COMMENT', 'Publish as COMMENT')),
      el('option', { value: 'REQUEST_CHANGES' }, t('提交为 REQUEST_CHANGES', 'Publish as REQUEST_CHANGES')),
      ),
      el('span', { className: 'dsh-gpc-split-fill' }),
      el(Button, {
        kind: 'primary',
        disabled: submitting === true || (pending.length === 0 && summary.trim() === ''),
        onClick: async () => {
          setSubmitting(true)
          try {
            const comments = pending.map((finding) => ({
              id: finding.id,
              path: finding.file,
              line: finding.line,
              body: finding.comment + (finding.suggestion === '' ? '' : `\n\n建议：${finding.suggestion}`),
            }))
            await actions.submitReview(event, summary.trim(), comments)
          } finally { setSubmitting(false) }
        },
      }, submitting === true ? el(Spinner) : t('提交为 GitHub Review', 'Publish as GitHub review')),
    ),
  ),
  )
}

function FindingCard({ finding, t, zh, repoId, onPatch, onCommit, onFix }) {
  const dimmed = finding.state === 'dismissed' || finding.state === 'submitted'
  return el('div', { className: `dsh-gpc-finding${dimmed === true ? ' dsh-gpc-finding-dim' : ''}` },
    el('div', { className: 'dsh-gpc-finding-head' },
      el('input', {
        type: 'checkbox',
        checked: finding.state !== 'dismissed' && finding.state !== 'submitted',
        disabled: finding.state === 'submitted',
        onChange: (change) => onCommit({ state: change.target.checked === true ? 'reported' : 'dismissed' }),
      }),
      el(SeverityChip, { severity: finding.severity }),
      finding.state === 'submitted' ? el(Chip, { tone: 'success' }, t('已提交', 'submitted')) : undefined,
      el('span', { className: 'dsh-gpc-split-fill' }),
      finding.state === 'submitted' ? undefined : el(Button, {
        small: true,
        title: t('让 AI 修复这条意见', 'Have the AI fix this finding'),
        onClick: onFix,
      }, `🤖 ${t('AI 修复', 'AI fix')}`),
      finding.state === 'dismissed' ? el(Button, {
        small: true,
        onClick: () => onCommit({ state: 'reported' }),
      }, t('恢复', 'Restore')) : undefined,
    ),
    el('div', { className: 'dsh-gpc-finding-inputs' },
      el('input', {
        className: 'dsh-gpc-input',
        value: finding.file,
        onChange: (change) => onPatch({ file: change.target.value }),
        onBlur: () => onCommit({ file: finding.file }),
        placeholder: t('文件路径', 'file path'),
      }),
      el('input', {
        className: 'dsh-gpc-input',
        value: finding.line ?? '',
        onChange: (change) => onPatch({ line: change.target.value === '' ? null : Number(change.target.value) }),
        onBlur: () => onCommit({ line: finding.line }),
        placeholder: t('行号', 'line'),
      }),
      el('div', { style: { display: 'flex', alignItems: 'center', color: 'var(--gpc-text-dim)', fontSize: 11.5 } },
        t('（提交时定位到该行）', '(anchored to this line)')),
    ),
    el('textarea', {
      className: 'dsh-gpc-textarea',
      value: finding.comment,
      onChange: (change) => onPatch({ comment: change.target.value }),
      onBlur: () => onCommit({ comment: finding.comment }),
      placeholder: t('意见内容…', 'Comment body…'),
    }),
    el('textarea', {
      className: 'dsh-gpc-textarea',
      style: { minHeight: 36 },
      value: finding.suggestion,
      onChange: (change) => onPatch({ suggestion: change.target.value }),
      onBlur: () => onCommit({ suggestion: finding.suggestion }),
      placeholder: t('改进建议（可选）', 'Suggestion (optional)'),
    }),
  )
}

/* ---------------------------------------------------------------------- */

function RunsSection({ t, zh, runs, actions }) {
  if (runs.length === 0) return undefined
  return el(Section, { title: t('本插件的会话', 'Copilot sessions'), count: runs.length },
    el('div', { className: 'dsh-gpc-section-body' },
      runs.map((run) => el(RunRow, { key: run.sessionId, run, t, zh, actions })),
    ),
  )
}

function RunRow({ run, t, zh, actions }) {
  const [busy, setBusy] = React.useState(false)
  const [pushed, setPushed] = React.useState(undefined)
  const status = run.agentStatus === 'running'
    ? el(Chip, { tone: 'info' }, t('运行中', 'running'))
    : run.agentStatus === 'idle'
      ? el(Chip, { tone: 'success' }, t('已完成', 'finished'))
      : el(Chip, {}, t('已关闭', 'closed'))

  const pushable = run.kind === 'fix' && run.agentStatus === 'idle'
  return el('div', { className: 'dsh-gpc-run' },
    el(Chip, {}, run.kind === 'review' ? t('AI 检视', 'review') : t('AI 修复', 'fix')),
    el('span', { className: 'dsh-gpc-mono', title: run.sessionId }, run.sessionId.slice(0, 22) + '…'),
    status,
    run.agentStatus === 'running'
      ? el('span', { className: 'dsh-gpc-thread-author' }, t('可在侧栏会话中查看与干预', 'watch & steer in the sidebar session'))
      : undefined,
    el('span', { className: 'dsh-gpc-split-fill' }),
    pushable === true && pushed === undefined && el(Button, {
      small: true, kind: 'primary',
      disabled: busy === true,
      title: t('把修复分支推回 PR 分支', 'Push the fix branch back to the PR'),
      onClick: async () => {
        setBusy(true)
        try {
          const result = await actions.push(run.sessionId)
          setPushed(result)
        } finally { setBusy(false) }
      },
    }, busy === true ? el(Spinner) : t('推送修复', 'Push fix')),
    pushed !== undefined && run.target?.threadId !== '' && el(Button, {
      small: true,
      disabled: busy === true,
      onClick: async () => {
        setBusy(true)
        try { await actions.replyResolve(run.target.threadId, pushed.sha) } finally { setBusy(false) }
      },
    }, busy === true ? el(Spinner) : t('回复并 Resolve', 'Reply & resolve')),
    el(Button, { small: true, onClick: () => actions.openSession(run.sessionId) }, t('打开会话', 'Open')),
  )
}

/* ---------------------------------------------------------------------- */

function ReviewsSection({ t, zh, reviews }) {
  if (reviews.length === 0) return undefined
  return el(Section, { title: t('已提交的评审', 'Submitted reviews'), count: reviews.length },
    el('div', { className: 'dsh-gpc-section-body' },
      reviews.map((review, index) => el('div', { key: index, className: 'dsh-gpc-run' },
        el(Chip, {
          tone: review.state === 'APPROVED' ? 'success' : review.state === 'CHANGES_REQUESTED' ? 'error' : 'idle',
        }, review.state),
        el('span', { className: 'dsh-gpc-thread-author' }, `${review.author} · ${timeAgo(review.submittedAt, zh)}`),
        el('span', { className: 'dsh-gpc-thread-comment', style: { flex: 1 } },
          review.body === '' ? el('span', { className: 'dsh-gpc-thread-comment-dim' }, '—') : review.body.slice(0, 160)),
      )),
    ),
  )
}
