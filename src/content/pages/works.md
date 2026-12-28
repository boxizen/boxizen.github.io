---
publish: true
title: 一些小作品
updated: 2026-12-28
categories:
  - key: video
    label: 视频
    code: VIDEO
  - key: project
    label: 项目
    code: PROJECT
  - key: music
    label: 音乐
    code: MUSIC
  - key: game
    label: 游戏
    code: GAME
projects:
  - id: onepoint
    title: OnePoint
    year: "2023"
    meta: MIT 开源
    summary: 2023 年的早期 AI 应用实践，探索桌面个人助手与 Computer Use 的雏形
    logo: /blog-assets/2fa7cf575ca5bf263ecc.webp
    url: https://github.com/onepointAI/onepoint
    linkLabel: GitHub
upcoming:
  - title: 独立小游戏
    summary: 轻量交互与玩法实验
    status: 筹备中
  - title: AI 视频
    summary: 生成式影像与短片创作
    status: 筹备中
items:
  - title: Ebon Coast
    displayLines:
      - EBON
      - COAST.
    category: video
    year: "2022"
    subtitle: 吉他演奏
    sessionLabel: GUITAR SESSION
    tag: ACOUSTIC
    duration: 03:47
    poster: /blog-assets/eca0b5e6b71c0f993915.webp
    video: /blog-assets/f54c09337a463a2a340a.mp4
  - title: Slow Dancing in a Burning Room
    displayLines:
      - SLOW
      - DANCING.
    category: video
    year: "2021"
    subtitle: 吉他演奏 · Slow Dancing in a Burning Room
    sessionLabel: GUITAR SESSION
    tag: ACOUSTIC
    duration: 01:40
    poster: /blog-assets/956c13d6444f6e29b667.webp
    video: /blog-assets/b7e5218d7bf6916ecd55.mp4
  - title: Time Capsule
    displayLines:
      - TIME
      - CAPSULE.
    category: video
    year: "2016"
    subtitle: 吉他演奏
    sessionLabel: GUITAR SESSION
    tag: ACOUSTIC
    duration: 02:11
    poster: /blog-assets/88ea23e7bf5c8be92935.webp
    video: /blog-assets/019475e7992a18901a6f.mp4
---

本文件用于管理首页「02 一些小作品」，按 `category` 自动分类展示（空分类自动隐藏；仅 1 个分类时不显示多余切换栏；≥ 2 个分类时自动出现分类切换）：

- **删除作品**：直接删掉 `items` 中对应条目并跑 `pnpm sync`，首页与旧视频/封面副本会自动清理。
- **新增视频**：把 `.mp4` 与封面 `.webp` 放到 `assets/works/`，照上面格式新增一条 `category: "video"`（`displayLines`、`subtitle`、`sessionLabel`、`tag` 均为可选，不填会自动降级使用 `title` 与默认值）。
- **新增项目 / 音乐 / 游戏示例**：
  - 项目（`category: "project"`）：`title`、`year`、可选 `url`
  - 音乐（`category: "music"`）：`title`、`year`、`duration`、`audio: "../assets/works/xxx.mp3"`
  - 游戏（`category: "game"`）：`title`、`year`、`poster: "../assets/works/xxx.webp"`、`url`
