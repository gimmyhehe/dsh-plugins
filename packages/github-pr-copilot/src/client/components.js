/**
 * Shared UI atoms for the `dsh-github-pr-copilot` panel (browser half).
 *
 * Everything renders through one `el()` wrapper over `React.createElement`,
 * with `dsh-gpc-` class names styled by `styles.js` on the panel's own
 * stylesheet, built on the theme's CSS custom properties so light and dark
 * both work without plugin-level overrides.
 */

import React from 'react'

export const el = (tag, props, ...children) => React.createElement(tag, props ?? {}, ...children)

/** Fragment without keys. */
export const frag = (...children) => el(React.Fragment, undefined, ...children)

/** One <button> with the panel's standard class. */
export function Button({ kind = 'default', small = false, disabled = false, title, onClick, children }) {
  return el('button', {
    className: `dsh-gpc-btn dsh-gpc-btn-${kind}${small ? ' dsh-gpc-btn-small' : ''}`,
    type: 'button',
    disabled,
    title,
    onClick,
  }, children)
}

/** Small colored count pill. */
export function Badge({ tone = 'idle', title, children }) {
  return el('span', { className: `dsh-gpc-badge dsh-gpc-badge-${tone}`, title }, children)
}

/** Status chip for CI / review decision / agent state. */
export function Chip({ tone = 'idle', title, children }) {
  return el('span', { className: `dsh-gpc-chip dsh-gpc-chip-${tone}`, title }, children)
}

/** Full-width dismissible notice. */
export function Banner({ tone = 'error', onClose, children }) {
  return el('div', { className: `dsh-gpc-banner dsh-gpc-banner-${tone}` },
    el('span', { className: 'dsh-gpc-banner-text' }, children),
    onClose === undefined ? undefined : el('button', {
      className: 'dsh-gpc-banner-close',
      type: 'button',
      'aria-label': 'close',
      onClick: onClose,
    }, '×'),
  )
}

/** Inline loading state. */
export function Spinner({ label }) {
  return el('span', { className: 'dsh-gpc-spinner-wrap' },
    el('span', { className: 'dsh-gpc-spinner' }),
    label === undefined ? undefined : el('span', { className: 'dsh-gpc-spinner-label' }, label),
  )
}

/** Centered placeholder for empty lists. */
export function EmptyState({ title, hint, action }) {
  return el('div', { className: 'dsh-gpc-empty' },
    el('div', { className: 'dsh-gpc-empty-title' }, title),
    hint === undefined ? undefined : el('div', { className: 'dsh-gpc-empty-hint' }, hint),
    action,
  )
}

/** One titled section of the detail page. */
export function Section({ title, count, actions, children }) {
  return el('section', { className: 'dsh-gpc-section' },
    el('header', { className: 'dsh-gpc-section-head' },
      el('h3', { className: 'dsh-gpc-section-title' }, title),
      count === undefined ? undefined : el('span', { className: 'dsh-gpc-section-count' }, count),
      el('span', { className: 'dsh-gpc-section-actions' }, actions),
    ),
    children,
  )
}

/** GitHub mark glyph, currentColor-friendly. */
export function GithubMark({ size = 16 }) {
  // Official GitHub mark (primer/octicons mark-github-16), verbatim.
  const path = 'M6.766 11.328c-2.063-.25-3.516-1.734-3.516-3.656 0-.781.281-1.625.75-2.188-.203-.515-.172-1.609.063-2.062.625-.078 1.468.25 1.968.703.594-.187 1.219-.281 1.985-.281.765 0 1.39.094 1.953.265.484-.437 1.344-.765 1.969-.687.218.422.25 1.515.046 2.047.5.593.766 1.39.766 2.203 0 1.922-1.453 3.375-3.547 3.64.531.344.89 1.094.89 1.954v1.625c0 .468.391.734.86.547C13.781 14.359 16 11.53 16 8.03 16 3.61 12.406 0 7.984 0 3.563 0 0 3.61 0 8.031a7.88 7.88 0 0 0 5.172 7.422c.422.156.828-.125.828-.547v-1.25c-.219.094-.5.156-.75.156-1.031 0-1.64-.562-2.078-1.609-.172-.422-.36-.672-.719-.719-.187-.015-.25-.093-.25-.187 0-.188.313-.328.625-.328.453 0 .844.281 1.25.86.313.452.64.655 1.031.655s.641-.14 1-.5c.266-.265.47-.5.657-.656'

  return el('svg', {
    className: 'dsh-gpc-ghmark',
    viewBox: '0 0 16 16',
    width: size,
    height: size,
    'aria-hidden': 'true',
  }, el('path', { d: path, fill: 'currentColor' }))
}

/** Severity chip used by the findings list. */
export function SeverityChip({ severity }) {
  const tone = severity === 'blocker' ? 'error' : severity === 'major' ? 'warn' : severity === 'minor' ? 'info' : 'idle'
  const labels = { blocker: '阻断', major: '重要', minor: '一般', nit: '微小' }
  const labelsEn = { blocker: 'blocker', major: 'major', minor: 'minor', nit: 'nit' }
  return el(Chip, { tone }, labels[severity] ?? severity, ' · ', labelsEn[severity] ?? '')
}

/** Human relative time in the current locale. */
export function timeAgo(iso, zh) {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const seconds = Math.max(1, Math.floor((Date.now() - date.getTime()) / 1000))
  const steps = [
    [60, (n) => (zh ? `${n} 秒前` : `${n}s ago`)],
    [60, (n) => (zh ? `${n} 分钟前` : `${n}m ago`)],
    [24, (n) => (zh ? `${n} 小时前` : `${n}h ago`)],
    [30, (n) => (zh ? `${n} 天前` : `${n}d ago`)],
    [12, (n) => (zh ? `${n} 个月前` : `${n}mo ago`)],
  ]
  let value = seconds
  for (const [step, label] of steps) {
    if (value < step) return label(Math.max(1, Math.floor(value)))
    value = value / step
  }
  return date.toLocaleDateString()
}

/** Is the UI currently Chinese? (locale snapshot: `.active` on dsh >=0.2.2, `.id` on 0.2.1) */
export function isZh(ctx) {
  const snapshot = ctx?.locale?.getSnapshot?.()
  const id = snapshot?.active ?? snapshot?.id ?? ''
  return typeof id === 'string' && id.startsWith('zh')
}

/** Modal dialog with one card; onDismiss fires on backdrop click. */
export function Dialog({ title, onClose, children, footer }) {
  return el('div', {
    className: 'dsh-gpc-dialog',
    onClick: (event) => {
      if (event.target === event.currentTarget && onClose !== undefined) onClose()
    },
  },
  el('div', { className: 'dsh-gpc-dialog-card' },
    el('div', { className: 'dsh-gpc-dialog-head' },
      title,
      el('span', { className: 'dsh-gpc-split-fill' }),
      onClose === undefined ? undefined : el('button', {
        className: 'dsh-gpc-btn dsh-gpc-btn-small',
        type: 'button',
        onClick: onClose,
      }, '×'),
    ),
    el('div', { className: 'dsh-gpc-dialog-body' }, children),
    footer === undefined ? undefined : el('div', {
      style: { display: 'flex', gap: 8, padding: '10px 16px', borderTop: '1px solid var(--gpc-border)' },
    }, footer),
  ))
}

/** Labelled text input. */
export function Field({ label, ...input }) {
  return el('div', { className: 'dsh-gpc-field' },
    label === undefined ? undefined : el('span', { className: 'dsh-gpc-field-label' }, label),
    el('input', { className: 'dsh-gpc-input', ...input }),
  )
}
