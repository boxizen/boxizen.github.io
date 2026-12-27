# Edwiin 的个人主页

Astro 5 静态站点（极简黑白工作室美学 · 温润米白 / 哑光碳黑双态），使用 Node 22+ 与 pnpm 8.15.9。首次运行 `pnpm install --frozen-lockfile`。

## 写作与同步

1. 在本地 Obsidian 公开博客目录编辑内容。首次复制 `.env.local.example` 为 `.env.local` 并填写 `OBSIDIAN_BLOG_DIR` 与可选的本地私密屏蔽词 `OBSIDIAN_BLOCKED_TERMS`（逗号或换行分隔，`.env.local` 已在 `.gitignore` 忽略，绝不入库）。路径优先级依次为 `--source <目录>`、环境变量 `OBSIDIAN_BLOG_DIR`、仓库根目录 `.env.local`。
2. 仅同步 `pages`、`posts`、`trips`、`projects`、`takes` 下显式声明 `publish: true` 且非草稿的 Markdown（`draft` 采用 fail-closed：除省略、`null`、`false` 或 `"false"` 外一律按草稿拒绝）。字段见 `src/content.config.ts`，预览样例见 `src/samples/`。
3. 同步图片统一输出至 `public/blog-assets/`；工作室静态影像位于 `public/images/studio/`，与同步清理目录彻底隔离，绝不被 `pnpm sync` 误删。
4. 先运行 `pnpm sync:dry` 确认变更，再运行 `pnpm sync` 写入。源目录只读；若触发敏感路径、符号链接或越界附件拦截，同步脚本返回非零并保留上一次有效内容与附件。
5. 提交前用 `git diff` 和 `git status` 核对变更，切勿提交任何不愿公开的信息。

## 预览与发布

- `pnpm dev` / `pnpm build`：生产模式。仅渲染真实已同步公开内容；无真实文章时在写作板块展示克制的单行状态，不生成未发布扩展路由。相关展示开关位于 `src/config/site.ts`。
- `pnpm dev:full` / `pnpm build:full`（`PUBLIC_PREVIEW_ALL=true`）：完整预览模式，渲染精选样例文章、游记与全部内页（`/posts`、`/trips`、`/projects`、`/takes`）。
- `pnpm test`：在临时目录运行同步链路与隔离保护单测。
- `.github/workflows/deploy.yml` 仅在推送 `main` 或手动触发时构建 `./dist` 并部署至 GitHub Pages，CI 不执行 Obsidian 同步。
