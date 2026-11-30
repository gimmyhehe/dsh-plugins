/**
 * Durable state of `dsh-github-pr-copilot` (host half).
 *
 * One storage domain with three tables:
 *
 * - `repos`   — the linked repositories (key: canonical `owner/name`)
 * - `runs`    — the AI sessions the panel started, review and fix alike
 *               (key: the DSH SessionId of the created agent session)
 * - `reviews` — the latest structured AI-review findings per PR
 *               (key: `owner/name#<pr number>`)
 *
 * Only plugin-owned facts live here; GitHub data is fetched live (the GitHub
 * client keeps a short-lived in-process cache). The domain is opened once per
 * Host process and every access goes through the helpers below, so a closed
 * or reopening domain is the single failure surface.
 */

import { randomUUID } from 'node:crypto'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { z } from 'zod'

const severity = z.enum(['blocker', 'major', 'minor', 'nit'])
const findingState = z.enum(['reported', 'submitted', 'dismissed'])

export const findingSchema = z.object({
  id: z.string().min(1),
  file: z.string().min(1),
  line: z.number().int().positive().nullable(),
  severity,
  comment: z.string().min(1),
  suggestion: z.string().default(''),
  state: findingState.default('reported'),
})

export const spec = defineDomain({
  // Storage-unit names must match /^[a-z][a-z0-9_]*$/ — underscores, no hyphens.
  name: 'github_pr_copilot',
  version: 1,
  layout: 'single',
  invalidRecords: 'backup-and-skip',
  tables: {
    repos: domainTable(
      z.object({
        owner: z.string().min(1),
        name: z.string().min(1),
        path: z.string().min(1),
        workspaceId: z.string().default(''),
        createdAt: z.number(),
      }).strict(),
    ),
    runs: domainTable(
      z.object({
        sessionId: z.string().min(1),
        kind: z.enum(['review', 'fix']),
        repoId: z.string().min(1),
        repoName: z.string().min(1),
        prNumber: z.number().int().positive(),
        branch: z.string().default(''),
        headRepo: z.string().default(''),
        target: z
          .object({
            threadId: z.string().default(''),
            commentId: z.number().int().default(0),
            findingId: z.string().default(''),
            body: z.string().default(''),
            path: z.string().default(''),
            line: z.number().int().nullable().default(null),
          })
          .default({}),
        createdAt: z.number(),
      }).strict(),
    ),
    reviews: domainTable(
      z.object({
        repoId: z.string().min(1),
        repoName: z.string().min(1),
        prNumber: z.number().int().positive(),
        sessionId: z.string().min(1),
        summary: z.string().default(''),
        findings: z.array(findingSchema).default([]),
        reportedAt: z.number(),
      }).strict(),
    ),
  },
})

/** Canonical storage id of a repository (`owner/name`, lowercased). */
export function repoIdOf(owner, name) {
  return `${String(owner).toLowerCase()}/${String(name).toLowerCase()}`
}

/** Display name with the original casing the user linked. */
export function repoNameOf(owner, name) {
  return `${owner}/${name}`
}

/**
 * Open the domain and hand back the typed access helpers the routes use.
 * @param {import('@deepseek-ai/cordis').Context} ctx - host plugin context.
 */
export async function openStore(ctx) {
  const domain = await ctx.storageDomain.open(spec)
  ctx.effect(() => () => void domain.close().catch(() => {}), 'github-pr-copilot: domain')

  const repos = domain.table('repos')
  const runs = domain.table('runs')
  const reviews = domain.table('reviews')

  return {
    /* ---------------- repos ---------------- */

    listRepos() {
      return [...repos.entries()].map(([id, value]) => ({ id, ...value }))
    },

    getRepo(id) {
      const value = repos.get(id)
      return value === undefined ? undefined : { id, ...value }
    },

    putRepo(owner, name, path, workspaceId = '') {
      const id = repoIdOf(owner, name)
      const existing = repos.get(id)
      repos.put(id, {
        owner,
        name,
        path,
        workspaceId,
        createdAt: existing?.createdAt ?? Date.now(),
      })
      return { id, owner, name, path, workspaceId, createdAt: existing?.createdAt ?? Date.now() }
    },

    deleteRepo(id) {
      repos.delete(id)
      for (const [key, run] of runs.entries()) if (run.repoId === id) runs.delete(key)
      for (const [key, review] of reviews.entries()) if (review.repoId === id) reviews.delete(key)
    },

    /* ---------------- runs ---------------- */

    addRun(run) {
      const record = { ...run, createdAt: run.createdAt ?? Date.now() }
      runs.put(record.sessionId, record)
      return record
    },

    getRun(sessionId) {
      return runs.get(sessionId)
    },

    listRuns(repoId, prNumber) {
      const found = []
      for (const [sessionId, run] of runs.entries()) {
        if (run.repoId === repoId && run.prNumber === prNumber) found.push({ sessionId, ...run })
      }
      found.sort((a, b) => b.createdAt - a.createdAt)
      return found
    },

    /* ---------------- reviews ---------------- */

    reviewKey(repoId, prNumber) {
      return `${repoId}#${prNumber}`
    },

    getReview(repoId, prNumber) {
      return reviews.get(`${repoId}#${prNumber}`)
    },

    putReview(record) {
      reviews.put(`${record.repoId}#${record.prNumber}`, { ...record })
    },

    markFindings(repoId, prNumber, updates) {
      const key = `${repoId}#${prNumber}`
      const record = reviews.get(key)
      if (record === undefined) return undefined
      const findings = record.findings.map((finding) => {
        const update = updates.find((entry) => entry.id === finding.id)
        return update === undefined ? finding : { ...finding, ...update }
      })
      reviews.put(key, { ...record, findings })
      return { ...record, findings }
    },
  }
}

/** Fresh finding ids so client-side edits can address each one. */
export function newFindingId() {
  return `f-${randomUUID().slice(0, 8)}`
}
