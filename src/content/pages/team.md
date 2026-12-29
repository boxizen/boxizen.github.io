---
publish: true
title: AI 团队
enabled: true
defaultExpanded: false
staleAfterMinutes: 30
liveStatusUrl: https://gist.githubusercontent.com/boxizen/ee3328b178a8ef31c5a1989ca36e25ae/raw/ai-team-status.json
recentUpdate: AI 团队点阵状态架构已上线
updatedAt: 2026-12-28T20:45:00+08:00
recentItems:
  - date: "12.28"
    title: AI 团队 7×7 点阵状态架构
    status: done
    statusLabel: 已上线
    roles:
      - cto
      - ux
      - dev
      - qa
  - date: "12.28"
    title: 世界足迹与 12 国心愿地图
    status: done
    statusLabel: 已上线
    roles:
      - cto
      - ux
      - dev
      - qa
  - date: "12.28"
    title: 独立域名与海内外访问加速
    status: waiting
    statusLabel: 审核中
    roles:
      - cto
      - arch
lead:
  id: cto
  nickname: Kino
  role: 总控统筹
  avatar: kino
  status: working
  activity: 节奏统筹
members:
  - id: ux
    nickname: Milo
    role: 体验设计
    avatar: milo
    status: working
    activity: 交互细节打磨中
  - id: arch
    nickname: Vega
    role: 系统架构
    avatar: vega
    status: waiting
    activity: 架构方案待确认
  - id: dev
    nickname: Koda
    role: 工程实现
    avatar: koda
    status: idle
    activity: 前端模块构建
  - id: doc
    nickname: Sora
    role: 内容写作
    avatar: sora
    status: idle
    activity: 内容编排润色
  - id: qa
    nickname: Vera
    role: 独立验收
    avatar: vera
    status: idle
    activity: 全站回归质检
---

AI 团队成员配置与构建期默认快照。修改成员昵称、职能、机器人造型（`kino / milo / vega / koda / sora / vera`）、是否展示（`enabled`）或配置只读准实时状态端点（`liveStatusUrl`）后，执行 `pnpm sync` 即可同步生效。
