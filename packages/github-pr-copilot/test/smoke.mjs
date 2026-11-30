/**
 * Node smoke test for the pure host modules (no @deepseek-ai imports):
 * GraphQL projections, remote-URL parsing, and the prompt builders.
 *
 * Usage: node test/smoke.mjs
 */

import assert from 'node:assert/strict'
import { createGitHubClient, GitHubError } from '../host/github.js'
import { parseGithubRepo } from '../host/git.js'
import { reviewPrompt, fixPrompt } from '../host/prompts.js'
import { detectGhCli, ghAuthToken, ghStatus } from '../host/ghcli.js'

const tests = []
const check = (name, fn) => tests.push([name, fn])

/* ---------------- git remote URL parsing ---------------- */

check('https remote', () => {
  assert.deepEqual(parseGithubRepo('https://github.com/gimmy/foo.git'), { owner: 'gimmy', name: 'foo' })
  assert.deepEqual(parseGithubRepo('https://github.com/gimmy/foo'), { owner: 'gimmy', name: 'foo' })
  assert.deepEqual(parseGithubRepo('https://user@github.com/Gimmy/Foo.git'), { owner: 'Gimmy', name: 'Foo' })
})

check('ssh remotes', () => {
  assert.deepEqual(parseGithubRepo('git@github.com:gimmy/foo.git'), { owner: 'gimmy', name: 'foo' })
  assert.deepEqual(parseGithubRepo('ssh://git@github.com/gimmy/foo'), { owner: 'gimmy', name: 'foo' })
})

check('non-github remote', () => {
  assert.equal(parseGithubRepo('https://gitlab.com/a/b.git'), undefined)
  assert.equal(parseGithubRepo('https://github.com/a/b/c.git'), undefined)
  assert.equal(parseGithubRepo('not a url'), undefined)
})

/* ---------------- github client with mocked fetch ---------------- */

const fixtures = {
  viewer: { data: { viewer: { login: 'octo', name: 'Octo Cat' } } },
  pulls: {
    data: {
      repository: {
        pullRequests: {
          nodes: [
            {
              number: 7, title: 'Add feature', isDraft: false,
              createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-02T00:00:00Z',
              author: { login: 'alice' }, headRefName: 'feat', baseRefName: 'main', headRefOid: 'abc123',
              additions: 10, deletions: 2, changedFiles: 3,
              reviewRequests: { nodes: [{ requestedReviewer: { __typename: 'User', login: 'octo' } }] },
              latestReviews: { nodes: [{ state: 'CHANGES_REQUESTED', author: { login: 'bob' } }] },
              reviewThreads: {
                nodes: [
                  { isResolved: true, isOutdated: false },
                  { isResolved: false, isOutdated: true },
                  { isResolved: false, isOutdated: false },
                ],
              },
            },
          ],
        },
      },
    },
  },
  detail: {
    data: {
      repository: {
        pullRequest: {
          number: 7, title: 'Add feature', body: 'body', isDraft: true,
          createdAt: '2026-11-01T00:00:00Z', updatedAt: '2026-11-02T00:00:00Z',
          author: { login: 'alice' }, headRefName: 'feat', baseRefName: 'main', headRefOid: 'abc123',
          additions: 10, deletions: 2, changedFiles: 3, mergeable: 'MERGEABLE',
          headRepository: { name: 'foo', url: 'https://github.com/gimmy/foo', owner: { login: 'gimmy' } },
          reviewThreads: {
            nodes: [
              {
                id: 'THREAD_1', isResolved: false, isOutdated: true, path: 'src/a.ts', line: 12,
                comments: {
                  nodes: [
                    {
                      databaseId: 101, body: 'use const', createdAt: '2026-11-01T01:00:00Z',
                      url: 'https://github.com/gimmy/foo/pull/7#discussion_r101',
                      path: 'src/a.ts', line: 12, originalLine: 10, commit: { abbreviatedOid: 'abc1234' },
                      author: { login: 'bob' }, pullRequestReview: { state: 'CHANGES_REQUESTED' },
                    },
                    {
                      databaseId: 102, body: 'fixed', createdAt: '2026-11-01T02:00:00Z',
                      url: 'https://github.com/gimmy/foo/pull/7#discussion_r102',
                      path: 'src/a.ts', line: 12, originalLine: 10, commit: { abbreviatedOid: 'abc1234' },
                      author: { login: 'alice' }, pullRequestReview: null,
                    },
                  ],
                },
              },
            ],
          },
          reviews: { nodes: [{ databaseId: 1, state: 'CHANGES_REQUESTED', body: 'please fix', submittedAt: '2026-11-01T03:00:00Z', author: { login: 'bob' } }] },
        },
      },
    },
  },
}

const responses = []
const mockFetch = async (url) => {
  const entry = responses.shift()
  assert.notEqual(entry, undefined, `unexpected fetch: ${url}`)
  return { ok: entry.ok ?? true, status: entry.status ?? 200, headers: new Map(entry.headers ?? []), text: async () => JSON.stringify(entry.json) }
}

check('viewer()', async () => {
  responses.push({ json: fixtures.viewer })
  const gh = createGitHubClient(async () => 'tok', mockFetch)
  const viewer = await gh.viewer()
  assert.deepEqual(viewer, { login: 'octo', name: 'Octo Cat' })
})

check('listPulls projection', async () => {
  responses.push({ json: fixtures.pulls })
  const gh = createGitHubClient(async () => 'tok', mockFetch)
  const pulls = await gh.listPulls('gimmy', 'foo', 50)
  assert.equal(pulls.length, 1)
  const pr = pulls[0]
  assert.equal(pr.number, 7)
  assert.equal(pr.unresolvedCount, 2, 'two unresolved threads')
  assert.equal(pr.threadCount, 3)
  assert.deepEqual(pr.requestedReviewers, ['octo'])
  assert.equal(pr.latestReviews[0].state, 'CHANGES_REQUESTED')
})

check('pullDetail projection', async () => {
  responses.push({ json: fixtures.detail })
  const gh = createGitHubClient(async () => 'tok', mockFetch)
  const pr = await gh.pullDetail('gimmy', 'foo', 7)
  assert.equal(pr.isDraft, true)
  assert.equal(pr.mergeable, 'MERGEABLE')
  assert.equal(pr.headRepo.owner, 'gimmy')
  assert.equal(pr.threads.length, 1)
  const thread = pr.threads[0]
  assert.equal(thread.id, 'THREAD_1')
  assert.equal(thread.isOutdated, true)
  assert.equal(thread.comments.length, 2)
  assert.equal(thread.comments[1].author, 'alice')
  assert.equal(thread.comments[0].reviewState, 'CHANGES_REQUESTED')
  assert.equal(pr.reviews.length, 1)
})

check('404 mapping', async () => {
  responses.push({ ok: false, status: 404, json: { message: 'Not Found' } })
  const gh = createGitHubClient(async () => 'tok', mockFetch)
  await assert.rejects(() => gh.getRepo('gimmy', 'nope'), (error) => error instanceof GitHubError && error.status === 404)
})

check('token missing', async () => {
  const gh = createGitHubClient(async () => undefined, mockFetch)
  await assert.rejects(() => gh.viewer(), (error) => error instanceof GitHubError && error.status === 401)
})

/* ---------------- prompts ---------------- */

check('review prompt contains the recipe', () => {
  const prompt = reviewPrompt({
    repoName: 'gimmy/foo',
    localPath: '/Users/x/foo',
    unresolvedSummary: '- src/a.ts:12（bob）：use const',
    pr: {
      number: 7, title: 'Add feature', author: 'alice', isDraft: false,
      headBranch: 'feat', baseBranch: 'main', headSha: 'abc',
      additions: 1, deletions: 1, changedFiles: 1,
    },
  })
  assert.match(prompt, /gimmy\/foo/)
  assert.match(prompt, /pull\/7\/head/)
  assert.match(prompt, /github_review_submit/)
  assert.match(prompt, /use const/)
  assert.doesNotMatch(prompt, /undefined/)
})

check('fix prompt forbids push', () => {
  const prompt = fixPrompt({
    repoName: 'gimmy/foo', localPath: '/Users/x/foo', source: 'github',
    body: 'use const', file: 'src/a.ts', line: 12,
    pr: {
      number: 7, title: 'Add feature', author: 'alice', isDraft: false,
      headBranch: 'feat', baseBranch: 'main', headSha: 'abc',
      additions: 1, deletions: 1, changedFiles: 1,
    },
  })
  assert.match(prompt, /不要 push/)
  assert.match(prompt, /git stash/)
})


check('gh CLI detection + token (machine-dependent)', async () => {
  const exe = await detectGhCli()
  if (exe === undefined) return // machine without gh: nothing to assert
  assert.match(exe, /gh$/)
  const status = await ghStatus()
  assert.equal(status.installed, true)
  const token = await ghAuthToken()
  if (status.loggedIn === true) {
    assert.match(token, /^[A-Za-z0-9_]{20,}$/)
  } else {
    assert.equal(token, '')
  }
})

/* ---------------- runner (keep last) ---------------- */

for (const [name, fn] of tests) {
  try {
    await fn()
    console.log(`✓ ${name}`)
  } catch (error) {
    console.error(`✗ ${name}: ${error.message}`)
    process.exitCode = 1
    continue
  }
}

console.log(`\n${tests.filter((_, index) => true).length - (process.exitCode ? 1 : 0)} checks passed`)
