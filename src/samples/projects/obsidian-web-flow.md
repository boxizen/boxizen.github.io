---
publish: true
title: Obsidian → Web 自动化写作流
summary: 本地知识库隐私白名单同步、脱敏校验与静态站点自动部署链路
category: SYSTEM
period: "2026"
order: 1
ask: 拆解 Obsidian → Web 自动化写作流的设计思路
highlights:
  - "仅同步显式 publish: true 且非草稿的公开文稿"
  - 拒绝符号链接、越界图片与本机敏感路径
  - 同步附件与工作室静态视觉资产目录彻底隔离
---

以本地 Obsidian 公开目录为单一写作源，通过只读扫描、内容哈希去重与本地预览门禁，将长文与图片安全发布至静态站点。
