/**
 * Agent-session creation for `dsh-github-pr-copilot` (host half).
 *
 * The panel's AI review and AI fix both start as ordinary, visible DSH
 * sessions the user can watch and steer in the sidebar. The flow mirrors the
 * trusted webhook-runtime recipe (`dsh-webhook`): resolve or create the repo's
 * workspace, create an agent bound to that cwd, attach the session so it
 * shows in the sidebar, then deliver the prompt with `followup` so the turn
 * starts immediately.
 */

import { randomUUID } from 'node:crypto'
import { createUserMessage } from '@deepseek-ai/dsh-llm'

/**
 * Start one PR task session.
 *
 * @param {import('@deepseek-ai/cordis').Context} ctx - host plugin context
 *   (`agents` and `workspaceRegistry` injected).
 * @param {object} input - task description.
 * @param {string} input.path - the repo's local clone path (session cwd).
 * @param {string} input.title - sidebar title of the new session.
 * @param {string} input.prompt - the user-role task message.
 * @param {string} input.preset - optional agent preset id.
 * @returns {Promise<{sessionId: string, workspaceId: string}>}
 */
export async function startPrSession(ctx, { path, title, prompt, preset }) {
  const presets = ctx.get('agentPresets')
  let resolvedPreset
  if (typeof preset === 'string' && preset.trim() !== '' && presets !== undefined) {
    try {
      resolvedPreset = await presets.resolve(preset)
    } catch {
      resolvedPreset = undefined
    }
  }

  const workspace =
    (await ctx.workspaceRegistry.resolveByPath(path)) ?? (await ctx.workspaceRegistry.create(path))
  const sessionId = `github-pr-copilot-${randomUUID()}`

  const handle = await ctx.agents.create({
    sessionId,
    meta: {
      cwd: workspace.path,
      ...(resolvedPreset === undefined ? {} : { agentPreset: resolvedPreset.id }),
    },
    ...(resolvedPreset === undefined || presets === undefined
      ? {}
      : {
          setup: async (agentCtx) => {
            try {
              await presets.mount(agentCtx, resolvedPreset.id)
            } catch {
              /* A preset that cannot mount must not take the session down. */
            }
          },
        }),
  })

  let attached = false
  try {
    await workspace.attachSession(sessionId)
    attached = true

    const sessionTitle = ctx.get('sessionTitle')
    if (sessionTitle !== undefined) {
      try {
        sessionTitle.rename(handle.agent.session, title)
      } catch {
        /* Title is cosmetic; the session stays usable without it. */
      }
    }

    handle.agent.followup(
      createUserMessage({
        content: [{ type: 'text', text: prompt }],
        source: {
          kind: 'github-pr-copilot',
          form: 'pr-task',
          summary: title,
        },
      }),
    )
    return { sessionId, workspaceId: workspace.id }
  } catch (error) {
    if (attached) {
      try {
        await workspace.detachSession(sessionId)
      } catch {
        /* Rollback failure is secondary to the original error. */
      }
    }
    try {
      await handle.dispose()
    } catch {
      /* Same as above. */
    }
    throw error
  }
}

/** Sidebar title for a review session. */
export function reviewTitle(repoName, prNumber, prTitle) {
  return `检视 ${repoName} #${prNumber} ${prTitle}`
}

/** Sidebar title for a fix session. */
export function fixTitle(repoName, prNumber, subject) {
  const head = subject === '' ? '' : `：${subject}`
  return `修复 ${repoName} #${prNumber}${head}`
}
