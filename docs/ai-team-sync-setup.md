# AI 团队 10 分钟定时同步配置指南（3 分钟接通 GitHub Gist）

本机制采用「**构建期静态快照 + 本机每 10 分钟 4 层 Fail-Closed 脱敏推送（GitHub Gist）+ 前端首屏单次轻量只读拉取**」架构：

- **前端零后台轮询**：浏览器仅在页面加载时（且 `liveStatusUrl` 通过严格白名单校验时）执行 **1 次** `fetch(..., { cache: "no-store", redirect: "manual" })`，不做 60 秒高频轮询。
- **默认零外网请求**：当 `liveStatusUrl: ""` 时不发起任何网络请求，直接展示 `pages/team.md` 中的静态快照与近期事项。
- **自动降级待机态**：超过 `staleAfterMinutes`（默认 `30` 分钟）未更新时，页面自动静默切回「待命中」，避免过期状态误导。

---

## 3 分钟接通本机 10 分钟定时同步到 GitHub Gist

### 第 1 步：创建公开 Gist 与最小权限 Token（约 1 分钟）

1. 打开 `https://gist.github.com`，新建一个 **Public（公开）Gist**：
   - 文件名填写：`ai-team-status.json`
   - 初始内容填写：`{}`
2. 创建完成后复制两项信息：
   - **Gist ID**：浏览器地址栏最后一段 32 位十六进制字符（如 `0123456789abcdef0123456789abcdef`）
   - **稳定 Raw URL**：点击文件右上角 **Raw**，删掉中间的 commit hash 段，保留始终指向最新版的地址：
     `https://gist.githubusercontent.com/<your-github-username>/<gist-id>/raw/ai-team-status.json`
3. 打开 GitHub Settings → Developer settings → Personal access tokens → Tokens (classic)，生成一个**仅勾选 `gist` 权限**的 Token。

---

### 第 2 步：在仓库根目录 `.env.local` 写入参数并干跑自检（约 1 分钟）

在仓库根目录 `.env.local`（已被 `.gitignore` 忽略，**绝不入库**）中追加 3 行：

```dotenv
AI_TEAM_ALLOWED_CHATS=你的白名单会话标题
AI_TEAM_GIST_ID=你的32位GistID
AI_TEAM_GIST_TOKEN=你的仅含gist权限的Token
```

先执行只读干跑，确认脱敏后的角色状态与最多 3 条 `recentItems` 完全不含隐私词，再推一次到 Gist：

```bash
pnpm status:dry
pnpm status:sync
```

> **4 层安全门禁说明**：
> 1. **Fail-Closed 白名单**：未配置 `AI_TEAM_ALLOWED_CHATS` 时强制拒绝采集；仅精确匹配白名单会话与 6 位核心角色（领队 `PMO · 工作统筹` / 兼容旧称 `CTO · 工作总控` 映射为 `cto`，以及 `ux / arch / dev / doc / qa`），自动丢弃外部或非白名单角色。
> 2. **近期事项双层 Fail-Closed 脱敏**：自动复用 `.env.local` 中的 `OBSIDIAN_BLOCKED_TERMS`（无需重复配置 `PRIVACY_BLOCKLIST`）；当两者均未配置时自动关闭动态近期事项提取（前端回退 Obsidian SSR 事项，绝不透传原始标题）；启用后若原标题或关联字段命中阻断词、具体金额/持仓/余额/薪酬/账号等金融隐私、邮箱、路径、URL、密钥/Token、高熵串、非白名单 Bot/称谓、手机号/证件号或工作会话，直接整条丢弃，随后剥离内部前缀/版本号/过程后缀并智能断句至 `<= 28` 字（不劈裂英文词、不留未闭合书名号/括号）。
> 3. **整包复扫拦截**：序列化 JSON 前再次执行全量敏感词与内置阻断规则门禁，命中即中止本地写入与 Gist 推送。
> 4. **节流与心跳**：`StartInterval = 600`（每 10 分钟执行一次）；状态或近期事项有变化时立即推送，无变化时跳过请求，满 `20` 分钟（每 2 个 10 分钟周期）自动发一次保活心跳，相对前端 `30` 分钟过期降级阈值留出完整 `10` 分钟安全余量。

---

### 第 3 步：写入 Raw URL 并开启 macOS 10 分钟定时任务（约 1 分钟）

1. 在 Obsidian 公开博客目录的 `pages/team.md` 中填入第 1 步得到的稳定 Raw URL，并同步构建发布：

   ```yaml
   liveStatusUrl: "https://gist.githubusercontent.com/<your-github-username>/<gist-id>/raw/ai-team-status.json"
   ```

   ```bash
   pnpm sync && pnpm build
   ```

2. 一键生成并加载本机 `launchd` 定时任务（每 **10 分钟 / 600 秒**静默运行，Mac 休眠自动暂停、唤醒自动恢复）：

   ```bash
   NODE_BIN="$(which node)"
   REPO_DIR="$(pwd)"
   PLIST_DST="$HOME/Library/LaunchAgents/com.boxi.ai-team-sync.plist"
   mkdir -p "$HOME/Library/Logs" "$HOME/Library/LaunchAgents"

   sed \
     -e "s|/path/to/node|${NODE_BIN}|g" \
     -e "s|/path/to/boxizen.github.io|${REPO_DIR}|g" \
     -e "s|/path/to/home|${HOME}|g" \
     scripts/launchd/com.boxi.ai-team-sync.plist.example > "${PLIST_DST}"

   launchctl unload "${PLIST_DST}" 2>/dev/null || true
   launchctl load -w "${PLIST_DST}"
   ```

3. 常用运维与排障命令：

   ```bash
   # 查看定时任务是否已加载
   launchctl list | grep com.boxi.ai-team-sync

   # 查看最近运行日志
   tail -n 20 ~/Library/Logs/ai-team-sync.log ~/Library/Logs/ai-team-sync.err.log

   # 临时停止定时任务
   launchctl unload ~/Library/LaunchAgents/com.boxi.ai-team-sync.plist
   ```

> 模板 `PATH` 默认已包含 `/Applications/Orca.app/Contents/Resources/bin`、`$HOME/.local/bin` 与 `/opt/homebrew/bin`。若你的 `orca` 或 `node` 安装在其他自定义目录，请将 `PLIST_DST` 中 `EnvironmentVariables.PATH` 补上该目录后再 `unload && load`。

---

## 未来一键切换为腾讯云同源 COS / EdgeOne

前端已原生放行**同源相对路径**（如 `/data/ai-team-status.json`）。未来迁移至腾讯云同源静态托管或 EdgeOne 时，仅需将 `scripts/sync-agent-status.mjs` 产出的 `public/data/ai-team-status.json` 上传至同源 COS 桶对应路径，并把 Obsidian `pages/team.md` 中的 `liveStatusUrl` 改为一行同源路径即可，前端代码零改动：

```yaml
liveStatusUrl: "/data/ai-team-status.json"
```
