/**
 * Cross-module constants shared by the panel and the workspace-row entry
 * (browser half): both live in the same client bundle but register through
 * different mechanisms (slot vs DOM adaptation), so they coordinate through
 * sessionStorage plus one window event instead of module wiring.
 */

/** sessionStorage key holding the panel's last view (restored on remount). */
export const VIEW_KEY = 'dsh.github-pr-copilot.view'

/**
 * Window event asking an already-mounted panel to switch to one repo's PR
 * list. `detail.repoId` is the linked-repo id; unmount/remount uses the
 * sessionStorage key instead.
 */
export const OPEN_REPO_EVENT = 'dsh-github-pr-copilot:open-repo'

/**
 * Window event the panel dispatches whenever its state refreshes, so the
 * workspace-row buttons can follow link/unlink changes immediately.
 * `detail.repos` is the linked-repo list from the state route.
 */
export const REPOS_CHANGED_EVENT = 'dsh-github-pr-copilot:repos-changed'
