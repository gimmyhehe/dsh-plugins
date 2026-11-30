/**
 * Render-level test: copies src/client to a scratch dir with the real React
 * (from the extracted app modules) resolvable, then server-renders every view
 * with fixture data — Overview, PR list, and the full PR detail tree. Catches
 * reference errors and bad prop wiring at render time, not just load time.
 *
 * Usage: node test/client-render.mjs
 */

import assert from 'node:assert/strict'
import { cpSync, mkdirSync, rmSync, symlinkSync, existsSync } from 'node:fs'
import { createRequire } from 'node:module'

const REACT_HOME = '/tmp/dsh-asar-extract/node_modules'
assert.ok(existsSync(`${REACT_HOME}/react`), 'extracted app modules with react not found')

const scratch = '/tmp/gpc-render-test'
rmSync(scratch, { recursive: true, force: true })
mkdirSync(`${scratch}/node_modules`, { recursive: true })
cpSync(new URL('../src/client/', import.meta.url), `${scratch}/src`, { recursive: true })
symlinkSync(`${REACT_HOME}/react`, `${scratch}/node_modules/react`)
symlinkSync(`${REACT_HOME}/react-dom`, `${scratch}/node_modules/react-dom`)

const require = createRequire(import.meta.url)
const { renderToString } = await import(`${scratch}/node_modules/react-dom/server.js`)
const React = require(`${scratch}/node_modules/react`)

const render = (component, props) => renderToString(React.createElement(component, props))

const { OverviewView } = await import(`${scratch}/src/settings.js`)
const { PullsView } = await import(`${scratch}/src/pr-list.js`)
const { PullDetailView } = await import(`${scratch}/src/pr-detail.js`)

const t = (zh) => zh
const zh = true
const noop = () => {}
const actions = new Proxy({}, { get: () => noop })

/* ---------- Overview with gh-CLI auth + one repo ---------- */
let html = render(OverviewView, {
  t, zh,
  state: {
    auth: { hasToken: true, login: 'gimmyhehe', source: 'gh', gh: { installed: true, loggedIn: true } },
    repos: [{ id: 'octocat/hello', owner: 'octocat', name: 'hello', path: '/tmp/hello' }],
  },
  repoStats: { 'octocat/hello': { pulls: 3, unresolved: 5 } },
  loadingStats: false,
  actions,
})
assert.match(html, /octocat/)
assert.match(html, /gh CLI · gimmyhehe/)
assert.match(html, /octocat\/hello/)
assert.match(html, /5/) // unresolved badge
assert.match(html, /3 PR/)

/* ---------- Overview with PAT auth (gh installed but logged out) ---------- */
html = render(OverviewView, {
  t, zh,
  state: {
    auth: { hasToken: true, login: 'octocat', source: 'pat', gh: { installed: true, loggedIn: false } },
    repos: [],
  },
  repoStats: {}, loadingStats: false, actions,
})
assert.match(html, /Token · octocat/)
assert.match(html, /检测到 gh CLI 已安装但未登录/)
assert.match(html, /更换 Token/)

/* ---------- Overview without anything ---------- */
html = render(OverviewView, {
  t, zh,
  state: { auth: { hasToken: false, login: '', source: 'none', gh: { installed: false, loggedIn: false } }, repos: [] },
  repoStats: {}, loadingStats: false, actions,
})
assert.match(html, /未连接 GitHub/)
assert.match(html, /未检测到 gh CLI/)
assert.match(html, /还没有关联仓库/)

/* ---------- PR list ---------- */
const pulls = [
  {
    number: 7, title: 'Add feature', isDraft: false, author: 'alice',
    headBranch: 'feat', baseBranch: 'main', updatedAt: new Date().toISOString(),
    additions: 10, deletions: 2, changedFiles: 3, unresolvedCount: 2, threadCount: 4,
    requestedReviewers: ['octocat'], latestReviews: [{ author: 'bob', state: 'CHANGES_REQUESTED' }],
  },
  {
    number: 8, title: 'Fix bug', isDraft: true, author: 'octocat',
    headBranch: 'fix', baseBranch: 'main', updatedAt: new Date().toISOString(),
    additions: 1, deletions: 1, changedFiles: 1, unresolvedCount: 0, threadCount: 0,
    requestedReviewers: [], latestReviews: [],
  },
]
html = render(PullsView, {
  t, zh, repoId: 'octocat/hello', viewerLogin: 'octocat',
  pulls, loading: false, actions,
})
assert.match(html, /全部（2）/)
assert.match(html, /#7.*Add feature|Add feature/)
assert.match(html, /需要修改/)
assert.match(html, /草稿/)
assert.match(html, /等待我检视/)
assert.match(html, /我创建的/)

/* ---------- PR detail, the whole tree ---------- */
const detail = {
  repoId: 'octocat/hello',
  pr: {
    number: 7, title: 'Add feature', author: 'alice', isDraft: false,
    headBranch: 'feat', baseBranch: 'main', headSha: 'abc', body: 'x',
    additions: 10, deletions: 2, changedFiles: 3, updatedAt: new Date().toISOString(),
    mergeable: 'MERGEABLE',
    headRepo: { owner: 'octocat', name: 'hello', url: 'https://github.com/octocat/hello' },
    threads: [
      {
        id: 'T1', isResolved: false, isOutdated: true, path: 'src/a.ts', line: 12,
        comments: [
          { id: 101, body: 'use const', author: 'bob', createdAt: new Date().toISOString(), url: 'https://github.com/x', path: 'src/a.ts', line: 12, commit: 'abc', reviewState: 'CHANGES_REQUESTED' },
          { id: 102, body: 'done', author: 'alice', createdAt: new Date().toISOString(), url: 'https://github.com/y', path: 'src/a.ts', line: 12, commit: 'abd', reviewState: 'COMMENTED' },
        ],
      },
      { id: 'T2', isResolved: true, isOutdated: false, path: 'src/b.ts', line: 3, comments: [{ id: 103, body: 'nit', author: 'carol', createdAt: new Date().toISOString(), url: 'https://github.com/z', path: 'src/b.ts', line: 3, commit: 'abe', reviewState: 'COMMENTED' }] },
    ],
  },
  approve: { eligible: false, reasons: [{ message: '还有 1 条未解决检视意见' }] },
  ci: { state: 'failed', total: 3, failing: ['build'] },
  aiReview: {
    sessionId: 'github-pr-copilot-abc', reportedAt: new Date().toISOString(), summary: '总体不错，有几个问题',
    agentStatus: 'idle',
    findings: [
      { id: 'f1', file: 'src/a.ts', line: 12, severity: 'blocker', comment: '这里会空指针', suggestion: '加个判空', state: 'reported' },
      { id: 'f2', file: 'src/b.ts', line: 3, severity: 'nit', comment: '命名', suggestion: '', state: 'dismissed' },
    ],
  },
  runs: [
    { sessionId: 'github-pr-copilot-abc', kind: 'review', agentStatus: 'idle', target: {} },
    { sessionId: 'github-pr-copilot-def', kind: 'fix', agentStatus: 'idle', target: { threadId: 'T1', commentId: 101, body: 'use const', path: 'src/a.ts', line: 12 } },
  ],
  reviews: [{ state: 'CHANGES_REQUESTED', author: 'bob', submittedAt: new Date().toISOString(), body: '请修改' }],
}
html = render(PullDetailView, { t, zh, detail, loading: false, actions, banner: undefined })
assert.match(html, /Add feature/)
assert.match(html, /#7/)
assert.match(html, /可合并/) // mergeable chip
assert.match(html, /CI 未通过/)
assert.match(html, /条未解决检视意见/)
assert.match(html, /src\/a\.ts:12/)
assert.match(html, /use const/)
assert.match(html, /已过时/)
assert.match(html, /已解决/)
assert.match(html, /展开 1 条回复/)
assert.match(html, /AI 检视结论/)
assert.match(html, /总体不错/)
assert.match(html, /这里会空指针/)
assert.match(html, /提交为 GitHub Review/)
assert.match(html, /推送修复/)
assert.match(html, /已提交的评审/)
assert.match(html, /请修改/)

/* ---------- PR detail with no AI review yet ---------- */
html = render(PullDetailView, {
  t, zh,
  detail: { ...detail, aiReview: undefined, runs: [], reviews: [] },
  loading: false, actions, banner: undefined,
})
assert.match(html, /还没有 AI 检视结论/)
assert.match(html, /让 AI 检视这个 PR/)

console.log('✓ client render: overview, PR list, and full PR detail all render clean with real React (18.3.1 SSR)')
