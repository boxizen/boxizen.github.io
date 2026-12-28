# AI 团队准实时状态同步配置指南

本机制采用「**构建期 Obsidian 静态快照 + 本地 4 层 Fail-Closed 脱敏采集 + GitHub Gist 准实时只读拉取**」架构：

- 默认情况下（`liveStatusUrl: ""`），站点零外网请求，直接展示 `pages/team.md` 中的静态快照。
- 配置好 GitHub Gist 后，本地脚本每 10 分钟静默采集白名单会话状态，经 4 层脱敏过滤后生成约 0.8 KB 的纯公开 JSON 并更新 Gist；前端自动拉取，超过 `staleAfterMinutes`（默认 30 分钟）未更新时自动降级为「待命中」。

---

## 三步启用 GitHub Gist 准实时同步

### 第 1 步：创建一个公开 Gist 与最小权限 Token

1. 打开 GitHub Gist，新建一个公开（Public）Gist：
   - 文件名填写：`ai-team-status.json`
   - 初始内容填写：`{}`
2. 创建完成后记录两项信息：
   - **Gist ID**：浏览器地址栏最后一段 32 位十六进制字符串（如 `0123456789abcdef0123456789abcdef`）
   - **Raw URL**：点击文件右上角 **Raw** 按钮，去掉中间的 commit hash 段，保留稳定最新地址：
     `https://gist.githubusercontent.com/<your-github-username>/<gist-id>/raw/ai-team-status.json`
3. 在 GitHub Settings → Developer settings → Personal access tokens → Tokens (classic) 中生成一个仅勾选 `gist` 权限的 Token。

### 第 2 步：在仓库根目录 `.env.local` 配置采集参数

在本地 `.env.local`（已被 `.gitignore` 忽略，绝不会提交到仓库）中补充：

```dotenv
AI_TEAM_ALLOWED_CHATS=你的白名单会话标题
AI_TEAM_GIST_ID=你的32位GistID
AI_TEAM_GIST_TOKEN=你的仅含gist权限的Token
```

> **安全门禁说明**：
> - 未配置 `AI_TEAM_ALLOWED_CHATS` 时脚本强制 **fail-closed** 拒绝采集，绝不会回退采集全部会话。
> - 所有输出文案严格映射自内置公开短语白名单，绝不透传原始任务标题、路径、URL、群名或任何 `OBSIDIAN_BLOCKED_TERMS` 命中项。
> - 状态未变化且距上次推送不足 25 分钟时自动跳过网络请求，避免无效写入。

先用干跑模式验证脱敏输出，再执行一次真实推送：

```bash
pnpm status:dry
pnpm status:sync
```

### 第 3 步：将 Raw URL 写入 Obsidian 并开启定时任务

1. 在 Obsidian 公开博客目录的 `pages/team.md` 中，将 `liveStatusUrl` 改为第 1 步的稳定 Raw URL：

   ```yaml
   liveStatusUrl: "https://gist.githubusercontent.com/<your-github-username>/<gist-id>/raw/ai-team-status.json"
   ```

2. 执行 `pnpm sync && pnpm build` 重新发布即可。
3. （可选）配置 macOS `launchd` 每 10 分钟静默运行（Mac 休眠自动暂停）：

   ```bash
   cp scripts/launchd/com.boxi.ai-team-sync.plist.example ~/Library/LaunchAgents/com.boxi.ai-team-sync.plist
   # 将 plist 中的 /path/to/node 与 /path/to/boxizen.github.io 替换为本机实际路径（可用 `which node` 查看）
   launchctl load ~/Library/LaunchAgents/com.boxi.ai-team-sync.plist
   ```

---

## 未来一键切换为腾讯云同源 COS / EdgeOne

前端已原生放行**同源相对路径**（如 `/data/ai-team-status.json`）。未来迁移至腾讯云同源静态托管或 EdgeOne 时，仅需将 `scripts/sync-agent-status.mjs` 产出的 `public/data/ai-team-status.json` 上传至同源 COS 桶对应路径，并把 Obsidian `pages/team.md` 中的 `liveStatusUrl` 改为一行同源路径即可，前端代码零改动：

```yaml
liveStatusUrl: "/data/ai-team-status.json"
```
