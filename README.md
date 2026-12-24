# Edwiin 的主页

Astro 5 静态站点，使用 Node 22 和 pnpm 8.15.9。首次运行 `pnpm install --frozen-lockfile`。

## 写作与同步

1. 在 Obsidian 的 `03 输出/公开博客` 里编辑。首次复制 `.env.local.example` 为 `.env.local`，填写公开目录。路径优先级依次为 `pnpm sync:dry --source <目录>` 的参数、环境变量 `OBSIDIAN_BLOG_DIR`、仓库根目录 `.env.local` 中的同名配置。只同步 pages、posts、trips、projects、takes 下标明 `publish: true` 且没有 `draft: true` 的 Markdown。字段见 `src/content.config.ts`，示例见 `src/samples/`。
2. 编辑 `pages/about.md` 的 socials，填写 label、handle 和完整 https 或 mailto 地址，将 placeholder 改为 false。保留已发布的 about，否则首页构建会中止。
3. 图片放在公开目录的 assets 下，使用 `![[图.png]]` 或 `![图注](../assets/图.png)`。cover 也使用 assets 相对路径。支持 PNG、JPEG、WebP、GIF 和 AVIF。请自行去除照片定位等元数据。文章建议指定唯一英文 slug。
4. 先用 `pnpm sync:dry` 检查变更，再用 `pnpm sync` 写入。源目录只读。目标集合中的 Markdown 和 `public/blog-assets/` 由脚本独占，无错误时清理撤稿和孤立附件。有错误时返回非零，仍同步合规文件，但保留全部旧文章与附件。请修复后重新同步再发布。
5. 用 `git diff` 和 `git status` 核对正文、附件和删除项。**公开仓库里的源码也可被访问**，隐藏栏目只限制网页输出。不要提交任何不愿公开的内容。

## 预览与发布

- `pnpm dev` 和 `pnpm build` 默认仅开放首页和 404。
- `pnpm dev:full` 或 `pnpm build:full` 开启所有栏目。各栏目有真实内容时自动替换样例。用 `PUBLIC_SAMPLES=false pnpm dev:full` 关闭样例。
- `pnpm test` 在临时目录验证同步。每次构建都会覆盖 dist，发布前重新运行默认构建。
- GitHub Pages 选择 GitHub Actions 后，main 推送或手动触发 deploy 工作流，云端只构建仓库内容。正式开放全部栏目时，将工作流构建步骤的 PUBLIC_PREVIEW_SECTIONS 改为 'true'，同时设 PUBLIC_SAMPLES 为 'false'。本地完整预览命令不要用于部署。
