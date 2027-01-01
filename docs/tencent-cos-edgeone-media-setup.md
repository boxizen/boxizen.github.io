# 静态媒体外置实操手册（腾讯云 COS 中国香港 + EdgeOne 境外加速区 · 方案 A）

本手册面向已锁定的 **方案 A（免 ICP 备案）**：主站 HTML/CSS/JS 继续托管在 GitHub Pages（`https://liziro.com`），所有由 Obsidian 同步的图片与视频外置至腾讯云 COS 中国香港桶，并通过 `https://media.liziro.com` 边缘分发。

> **架构与兼容说明**
> - **同步链路**：本地 `pnpm sync` 自动在系统临时目录完成去 EXIF/XMP、HEIC 转正、Logo 128×128 WebP 压缩与超大视频 faststart 去元数据转码（S3 模式视频上限 `200 MiB`）→ AWS SigV4 直传 COS（携带 `Cache-Control: public, max-age=31536000, immutable`）→ 全部确认上传成功后自动清理 `public/blog-assets/`。
> - **首屏优化**：开启外置媒体后，`StudioLayout.astro` 会自动为 `https://media.liziro.com` 输出 `<link rel="preconnect" href="https://media.liziro.com" crossorigin>`；未启用时零输出。
> - **100% 向下兼容**：注释或清空 `.env.local` 中的 `MEDIA_S3_BUCKET` 后重跑 `pnpm sync`，即可一键切回本地 `public/blog-assets/` 模式。

---

## 一、创建腾讯云 COS 存储桶（中国香港 `ap-hongkong`）

1. 登录腾讯云控制台 → **对象存储 COS** → **存储桶列表** → **创建存储桶**：
   - **地域**：选择 **中国香港（`ap-hongkong`）**（免 ICP 备案，兼顾中国大陆与海外访问延迟）。
   - **名称**：例如 `liziro-media-<APPID>`（创建后完整桶名含 10 位 `APPID` 后缀）。
   - **访问权限**：
     - **推荐（配合 EdgeOne 回源）**：选择 **私有读写**，并在 EdgeOne 添加源站时开启「COS 私有存储桶回源授权」，彻底避免绕过 CDN 直刷源站；
     - **直出备选（不经 EdgeOne）**：若直接绑定香港 COS 自定义源站域名，则设为 **公有读私有写**。
2. **按需配置 CORS（跨域访问）**：
   - 进入存储桶 → **安全管理** → **跨域访问 CORS 设置** → 新增规则：
     - **来源 Origin**：`https://liziro.com`
     - **操作 Methods**：`GET`、`HEAD`
     - **Allow-Headers**：`*`
     - **Expose-Headers**：`ETag`、`Content-Length`、`Content-Range`、`Accept-Ranges`
     - **超时 Max-Age**：`86400`

---

## 二、域名接入与边缘加速（`media.liziro.com`）

### 方式 1：腾讯云 EdgeOne 全球可用区（不含中国大陆，推荐）

1. 登录腾讯云 **EdgeOne** 控制台，添加站点 `liziro.com`（或选择 CNAME 接入模式），**加速区域务必选择「全球可用区（不含中国大陆）」**（免 ICP 备案）。
2. 进入 **域名服务** → **域名管理** → **添加域名**：
   - **加速域名**：`media.liziro.com`
   - **源站类型**：腾讯云 COS 源（选择刚创建的中国香港存储桶；私有桶勾选「私有存储桶访问授权」）。
   - **HTTPS 与协议**：申请/绑定免费 SSL 证书，开启 **强制 HTTPS**、**HTTP/2** 与 **HTTP/3（QUIC）**。
   - **缓存规则**：保留源站 `Cache-Control` 响应头（同步脚本已为内容哈希文件名写入 `public, max-age=31536000, immutable`）。
3. 进入 **DNSPod** 解析控制台，为 `liziro.com` 添加 **1 条 CNAME 记录**：
   - 主机记录：`media`
   - 记录类型：`CNAME`
   - 记录值：填写 EdgeOne 分配的 CNAME 域名
   - **注意**：切勿修改根域 `@` 指向 GitHub Pages 的 `A` / `AAAA` 记录。

> **费用提示**
> - EdgeOne 免费版为 **0 元/月**（按当时活动与配额发放），个人版约 **¥30/月**（以腾讯云最新公示价格为准）。
> - 若希望 **0 月租**，可直接采用下方的香港 COS 自定义域直出，或改为按量计费的境外 CDN（注意开启 HTTPS 与防刷封顶）。

### 方式 2：0 月租备选（香港 COS 自定义源站域名直出）

1. 在 COS 存储桶 → **域名与传输管理** → **自定义源站域名** 中添加 `media.liziro.com`，上传或托管免费 SSL 证书并开启强制 HTTPS；
2. 在 DNSPod 将 `media` 以 CNAME 指向 COS 给出的源站域名（`<bucket>.cos.ap-hongkong.myqcloud.com`）。

---

## 三、安全防刷与费用熔断（必配）

1. **Referer 防盗链白名单**：
   - 在 EdgeOne（安全/规则引擎）或 COS **安全管理 → 防盗链设置** 中开启 **白名单模式**：
     - 允许域名：`liziro.com`、`*.liziro.com`
     - **空 Referer 策略**：若只允许站内 `<img>` / `<video>` 加载且可接受地址栏直接打开受限，建议 **关闭允许空 Referer**；如需允许直接分享单图/视频链接，再按需放开。
2. **单日 / 单月流量封顶告警与自动熔断**：
   - **EdgeOne 侧**：在控制台开启 **用量封顶（单日 / 单月流量阈值）**，配置超额后自动熔断/暂停服务或切换严格防护，并绑定微信/短信告警。
   - **COS 侧**：在 **云监控** 为该存储桶配置 **外网下行流量阈值告警** 与 **读请求 QPS 异常告警**，双层兜底防止恶意刷流量。

---

## 四、创建最小权限 CAM 子账号（禁止使用主账号密钥）

1. 进入腾讯云 **访问管理 CAM** → **用户** → **新建用户** → **自定义创建**，仅勾选 **编程访问**（不勾选控制台登录），妥善保存生成的 `SecretId` 与 `SecretKey`。
2. 为该子账号新建并绑定 **自定义策略（按策略语法创建）**，仅授予 **单一目标存储桶** 的 `HeadObject`、`PutObject`、`GetObject` 权限（将 `<APPID>` 与 `<BUCKET_NAME>` 替换为实际值，例如 `1250000000` 与 `liziro-media-1250000000`）：

```json
{
  "version": "2.0",
  "statement": [
    {
      "effect": "allow",
      "action": [
        "name/cos:HeadObject",
        "name/cos:PutObject",
        "name/cos:GetObject"
      ],
      "resource": [
        "qcs::cos:ap-hongkong:uid/<APPID>:<BUCKET_NAME>/blog-assets/*"
      ]
    }
  ]
}
```

> **安全边界**：该子账号无法删除对象、无法删除存储桶、无法修改桶 ACL/策略，也无法访问账号下其他任何云资源。若自定义了 `MEDIA_S3_PREFIX`，同步调整上述 `resource` 前缀即可。

---

## 五、配置 `.env.local` 与一键迁移

1. 在仓库根目录 `.env.local`（已被 `.gitignore` 忽略，**切勿提交到 Git**）中追加以下配置：

```env
# 静态媒体外置：腾讯云 COS 中国香港 + EdgeOne 境外加速区
MEDIA_PUBLIC_BASE_URL=https://media.liziro.com
MEDIA_S3_ENDPOINT=https://cos.ap-hongkong.myqcloud.com
MEDIA_S3_REGION=ap-hongkong
MEDIA_S3_BUCKET=liziro-media-1250000000
MEDIA_S3_PREFIX=blog-assets
MEDIA_S3_ACCESS_KEY_ID=AKID_REPLACE_WITH_CAM_SUBACCOUNT_SECRET_ID
MEDIA_S3_SECRET_ACCESS_KEY=REPLACE_WITH_CAM_SUBACCOUNT_SECRET_KEY
MEDIA_S3_FORCE_PATH_STYLE=false
```

> 校验约束：`MEDIA_PUBLIC_BASE_URL` 严格仅接受 `https://` 且不允许包含用户信息凭据；同步引擎对 `HEAD` / `PUT` 均强制 `redirect: "manual"`，若 `MEDIA_S3_ENDPOINT` 与 `MEDIA_S3_REGION` 不匹配导致 3xx 跳转会立即 fail-closed 中止且不删除本地文件。

2. 按顺序执行预演、迁移、构建与状态核验：

```bash
# 1) 只读预演：仅执行 HEAD 探测，不转码、不上传、不删本地文件
pnpm sync:dry

# 2) 正式迁移：脱敏转码 → SigV4 上传至香港 COS → 全部成功后清理 public/blog-assets/
pnpm sync

# 3) 生产构建：验证全站页面、preconnect 标签与外置 URL 渲染无误
pnpm build

# 4) 检查仓库变更：确认 public/blog-assets/ 已清空、.env.local 未被追踪
git status
```

3. **上线核验清单**：
   - `git status` 显示 `public/blog-assets/` 下已迁移的图片与视频均已删除，且 `.env.local` 未出现在未追踪/暂存列表中；
   - `dist/index.html` 中已自动包含 `<link rel="preconnect" href="https://media.liziro.com" crossorigin>`，且首屏图、画册、作品 Logo、海报与视频 `src` 均指向 `https://media.liziro.com/blog-assets/...`；
   - 本地 `pnpm preview` 或部署上线后，确认图片秒开、视频支持进度条拖拽（faststart + `Range` 请求正常）、浏览器 Console 0 报错。
