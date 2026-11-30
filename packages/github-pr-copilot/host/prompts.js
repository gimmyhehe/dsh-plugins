/**
 * Prompt builders for the AI sessions `dsh-github-pr-copilot` starts.
 *
 * Both prompts describe the local Git recipe explicitly (fetch PR head, name
 * a local branch, never push) because the panel — not the agent — performs the
 * push after the user confirms it. The review prompt additionally requires the
 * structured `github_review_submit` tool call that feeds the findings list.
 */

/** Assemble the AI-review prompt for one PR. */
export function reviewPrompt({ repoName, pr, localPath, unresolvedSummary }) {
  const threads = unresolvedSummary === '' ? '（暂无未解决意见）' : unresolvedSummary
  return `你是资深代码检视者，现在要检视一个 GitHub PR。

仓库：${repoName}（本地克隆：${localPath}）
PR #${pr.number}：${pr.title}
作者：${pr.author}｜分支 ${pr.headBranch} → ${pr.baseBranch}｜${pr.isDraft ? '草稿' : '正式'}
变更：${pr.changedFiles} 个文件，+${pr.additions}/-${pr.deletions}
现有未解决检视意见：
${threads}

请按以下步骤工作：
1. 进入本地仓库并取得 PR 代码（工作区若有未提交修改请先 git stash push -u 保存，不要丢弃任何现有工作）：
   git -C "${localPath}" fetch origin pull/${pr.number}/head
   git -C "${localPath}" checkout -B review/pr-${pr.number} FETCH_HEAD
2. 用 git diff ${pr.baseBranch}...HEAD（配合阅读相关文件的完整上下文）检视整个变更；必要时阅读构建配置与测试。
3. 找出真正值得报告的问题：正确性缺陷、安全隐患、性能问题、并发/边界条件、缺失的错误处理或测试、与项目现有约定明显不一致。不要报告纯风格或吹毛求疵的问题。
4. 每条意见必须具体、可执行：给出准确的文件与行号（以 diff 后的最新代码为准）、严重级别、问题的解释与改进建议。
5. 检视完成后，调用工具 github_review_submit 提交结构化结论：
   repository="${repoName}"，pullNumber=${pr.number}，summary 为 2~3 句整体质量评价（zh），
   findings 数组每项 { file, line, severity, comment, suggestion }：
   - file：相对仓库根的路径
   - line：行号（整数；无法定位行时填 null）
   - severity：blocker / major / minor / nit
   - comment：意见正文（中文），说明问题与影响
   - suggestion：建议的修改方式（可为空字符串）

约束：
- 你只检视，不要修改任何文件、不要创建 PR、不要 push。
- 不要 resolve 任何 GitHub 检视会话。
- 若意见与「现有未解决检视意见」重复，跳过该条；summary 里说明即可。
- 若 PR 过大无法完整检视，优先核心业务文件，并在 summary 明确说明未覆盖的部分。`
}

/** Assemble the AI-fix prompt for one review thread (or AI finding). */
export function fixPrompt({ repoName, pr, localPath, source, body, file, line }) {
  const location = file === '' ? '（未定位到具体文件）' : `${file}${line === null ? '' : `:${line}`}`
  return `你是负责响应代码检视意见的工程师，需要在一个 GitHub PR 分支上完成修复。

仓库：${repoName}（本地克隆：${localPath}）
PR #${pr.number}：${pr.title}
分支：${pr.headBranch} → ${pr.baseBranch}

需要处理的${source === 'github' ? '检视意见（来自 GitHub）' : 'AI 检视意见'}：
"""
${body}
"""
位置：${location}（该位置可能已过时，请先核对当前代码）

请按以下步骤工作：
1. 进入本地仓库并取得 PR 代码（工作区若有未提交修改请先 git stash push -u 保存，不要丢弃任何现有工作）：
   git -C "${localPath}" fetch origin pull/${pr.number}/head
   git -C "${localPath}" checkout -B fix/pr-${pr.number} FETCH_HEAD
2. 阅读意见涉及的位置及上下文，判断意见是否仍然成立：若意见明显基于过时代码或并不成立，不要修改代码，在结论中说明理由。
3. 完成修复；如项目有可用的测试/构建/检查命令，运行相关的最小集合验证。
4. 提交：git add -A && git commit -m "fix: address review comment (PR #${pr.number})"。
5. 最后用 3~5 句话说明：意见是否成立、你改了什么、验证结果。

约束：
- 绝对不要 push —— 推送由用户在面板上确认后由宿主完成。
- 不要 resolve 任何 GitHub 检视会话，不要回复 GitHub 评论。
- 不要改动与该意见无关的代码。`
}
