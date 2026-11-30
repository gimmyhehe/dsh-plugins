# dsh-plugins

DeepSeek Harness（DSH）Web GUI 插件的 monorepo。每个 `packages/*` 是一个可独立安装的插件包，遵循 DSH 的「Node 半边 + `dsh.client` 浏览器半边」结构。

## 包

| 包 | 作用 |
|---|---|
| [`dsh-workspace-open-in-editor`](packages/workspace-open-in-editor/README.md) | 在侧栏每个**工作区行**的「…」与「+」之间加一个按钮，点击直接用 VS Code / Cursor 打开该项目目录 |
| [`dsh-github-pr-copilot`](packages/github-pr-copilot/README.md) | GitHub PR 检视闭环面板：未解决检视意见计数、逐条处理、AI 检视（结构化意见可编辑后提交）、AI 修复（推送回 PR 分支）、门槛满足后一键 Approve |

## 结构

```
dsh-plugins/
├── package.json              # 私有根包；esbuild 作为共享 devDependency
├── pnpm-workspace.yaml
└── packages/
    ├── workspace-open-in-editor/
    │   ├── index.js          # Node 半边（cordis 插件入口）
    │   ├── src/client/       # 浏览器半边源码
    │   ├── scripts/build.mjs # esbuild → lib/client.js（包进 __ModuleLoader__ 信封）
    │   └── lib/client.js     # 构建产物（DSH 直接加载这个文件）
    └── github-pr-copilot/    # 同构：另有 host/ 业务模块与 test/ 冒烟测试
```

## 开发

```bash
pnpm install
pnpm build                 # 构建全部包
pnpm --filter dsh-workspace-open-in-editor watch   # 改源码即时重建
```

## 安装到某个 profile

以 `web` profile 为例（本机 DSH 装在 npx 缓存，命令里的 `dsh` 指 `@deepseek-ai/dsh` 的 `bin`）：

```bash
# 一条命令完成：链入依赖 + 自动追加 dsh.profile.bundles
dsh plugin --profile web add link:$PWD/packages/workspace-open-in-editor
```

v0.3.0 起，带自声明 bundle 的包（`package.json` 里声明 `dsh.bundle.patch`，如
`github-pr-copilot`）由 `plugin add` 直接激活，**无需**手动编辑 patch；
`dsh-hmr` 会监视 profile 的 manifest 与 patch 文件，保存后自动重组，无需重启
`dsh web`；客户端插件也会经 HMR 通道进入已打开的页面。注意宿主侧代码
（`index.js`、`host/`）改动不会热替换，需重启 profile 才生效。

仍采用手动 insert 的包（未声明 bundle），在 `~/.dsh/profiles/web/cordis.patch.yml`
追加（**必须是顶层 YAML 数组**，嵌套在 `groups:` 下会被静默忽略）：

```yaml
- insert:
    - id: workspace-open-in-editor
      name: dsh-workspace-open-in-editor
```

卸载：带 bundle 的包直接执行
`dsh plugin --profile web remove dsh-workspace-open-in-editor`；
手动 insert 的包先删掉 `cordis.patch.yml` 里的条目再 remove。

## 许可

MIT。
