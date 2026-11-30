# dsh-github-pr-copilot

DSH Web GUI 的 GitHub PR 检视闭环面板：在 Harness 里掌握每个 PR 的**未解决检视意见数**，逐条处理 review，让 AI 检视、AI 修复，最后在门槛满足后一键 **Approve**。

## 功能

- **认证优先 gh CLI** — 本机装了 `gh` 并已登录时直接复用 `gh auth token`（零配置，`gh auth login` / `gh auth switch` 即可换号）；没有 gh 才回退到面板手动配置 PAT（仅存宿主凭据，不进任何会话与日志）。
- **关联仓库** — 面板自动扫描本地工作区的 `origin` 远程，一键关联对应的 GitHub 仓库；也支持手动输入 `owner/repo + 本地路径`。
- **工作区行入口** — 已关联 GitHub 仓库的工作区，侧栏该行「…」旁会出现一个 GitHub 按钮，点击直达该仓库的 PR 列表（0.2.x 上游没有工作区菜单槽，按 open-in-editor 同款 DOM 适配实现）。
- **PR 总览** — 打开 PR 列表按「全部 / 等待我检视 / 我创建的」过滤；每行显示**未解决检视意见徽标**、review decision、±行数、草稿标记。
- **PR 详情** — 检视意见（review threads）逐条列出：文件:行、作者、正文、全部回复、已过时标记；行内操作：AI 修复 / 回复 / Resolve / 在 GitHub 打开。另附已提交评审列表与 CI 状态。
- **AI 检视（你是 reviewer）** — 点击「让 AI 检视这个 PR」：宿主在仓库本地 workspace 创建一个**可见、可干预**的 DSH 会话，AI 在本地 fetch PR 分支并检视 diff，最后通过 `github_review_submit` 工具提交结构化结论。面板逐条列出意见（文件、行号、严重级别、正文、建议），你可以**编辑每一条、勾选采纳**，再以 COMMENT / REQUEST_CHANGES 提交为真正的 GitHub Review。
- **AI 修复（你是作者）** — 单条意见点「AI 修复」：AI 在本地 clone 上修复并 commit（明确禁止 push）。会话完成后在「会话」区点「推送修复」，宿主用 gh/Token 把分支推回 PR 分支；还可以一键「回复并 Resolve」对应 thread。凭据全程不出宿主进程。
- **Approve 收尾** — 所有 thread 已 resolve、非草稿、（可配置的）CI 门槛通过后，Approve 按钮解锁；服务端同样强制校验，附确认弹窗与可选总结。

> 改宿主代码（`index.js`、`host/`）后需要重启 DSH 才生效——HMR 的模块比较会保留旧宿主代码；客户端半边（`src/client/` → `lib/client.js`）重建后会自动热替换。

## 架构

```
github-pr-copilot/
├── index.js            # 宿主半边：路由（/github-pr/*）、github_review_submit 工具、approve 门槛
├── host/
│   ├── ghcli.js        # gh CLI 探测与 gh auth token（优先认证源）
│   ├── github.js       # GitHub REST + GraphQL 客户端（单查询取 PR 列表与未解决计数）
│   ├── domain.js       # storageDomain：repos / runs / reviews 三张表
│   ├── git.js          # 本地 git：remote 解析、推送（token 走 http header，不进 argv 日志）
│   ├── prompts.js      # 检视 / 修复提示词
│   └── sessions.js     # 可见会话创建（仿 webhook-runtime 官方配方）
├── src/client/         # 浏览器半边：main 面板（key: github-pr）+ 侧栏图标
├── scripts/build.mjs   # esbuild → lib/client.js（__ModuleLoader__ 信封）
└── test/smoke.mjs      # 纯逻辑冒烟测试（node test/smoke.mjs）
```

- 客户端通过 `slots` 注册整个面板（`sidebar.panellist` 图标 + `main` keyed 面板，同官方 plugin-manager 的模式），数据用同源 fetch 走宿主路由，页面鉴权自动生效。
- AI 会话即普通 DSH 会话：侧栏可见、可干预、可深链（面板「打开会话」按钮）。

## 配置

默认值已内置于包内 bundle 声明（`cordis.patch.yml`），开箱即用。如需覆盖，在
profile 的 `cordis.patch.yml` 里写 `- id:` 覆盖条目（不要重复 insert）：```yaml
- id: github-pr-copilot
  name: dsh-github-pr-copilot
  config:
    pollIntervalSec: 60   # 面板轮询间隔（10–3600）
    maxPulls: 50          # 每仓库最多列出的 open PR 数（5–100）
    ciGate: true          # Approve 是否要求 CI 全绿
    reviewPreset: ''      # 可选：AI 检视会话使用的 agent preset
    fixPreset: ''         # 可选：AI 修复会话使用的 agent preset
```

Token 与仓库关联在面板内配置，属于数据而非配置。

## 开发与安装

```bash
pnpm install
pnpm --filter dsh-github-pr-copilot build        # 构建 lib/client.js
node test/smoke.mjs                              # 冒烟测试
pnpm --filter dsh-github-pr-copilot watch        # 改源码即时重建
```

安装到 `web` profile —— `dsh plugin add` 一步完成（安装 link 依赖并自动把
`dsh-github-pr-copilot` 追加进 `dsh.profile.bundles`）：

```bash
dsh plugin --profile web add link:$PWD/packages/github-pr-copilot
```

v0.3.0 起包内置自声明 bundle（`dsh.bundle.patch`，见 `cordis.patch.yml`），
**不需要**再手动往 profile 的 `cordis.patch.yml` 里写 insert 条目；旧的手动
insert 行可以删掉（留着也会被加载器去重，不影响启动）。

`dsh-hmr` 会在保存 patch 后自动重组；客户端插件经 HMR 通道进入已打开的页面。
注意：**宿主侧代码（`index.js`、`host/`）改动不会热替换**，需要重启对应
profile（如 `npx -y @deepseek-ai/dsh web` 或重启 Desktop 应用）后生效。

## 边界与注意事项

- 仅支持 github.com；v1 单 token。意见正文建议中文，可自行改 `host/prompts.js`。
- AI 修复会在本地 clone 上切换到 `fix/pr-<n>` 分支（prompt 要求先 `git stash` 保护现场）。
- 跨 fork PR 推送到 fork 仓库需要 token 有对应推送权限；失败时面板给出降级提示。
- 未解决计数来自 GraphQL `reviewThreads`，单仓库一次 GraphQL 查询取得全部 PR 的计数。

## 许可

MIT。
