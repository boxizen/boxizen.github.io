---
publish: true
title: 一些小作品
updated: 2027-01-01
categories:
  - key: film
    label: 视频作品
    code: AI FILM
  - key: guitar
    label: 吉他演奏
    code: GUITAR SESSIONS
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
    logo: https://media.liziro.com/blog-assets/2fa7cf575ca5bf263ecc.webp
    url: https://github.com/onepointAI/onepoint
    linkLabel: GitHub
upcoming:
  - title: 独立小游戏
    summary: 轻量交互与玩法实验
    status: 筹备中
items:
  - id: that-strange-dream
    category: film
    title: 那个奇怪的梦
    year: "2026"
    meta: 2026 · AI 叙事短片
    duration: 03:32
    summary: 用 AI 影像重构的一段梦境片段，记录关于日常与潜意识的短暂回响。
    sessionLabel: SHORT FILM
    tag: AI FILM
    poster: https://media.liziro.com/blog-assets/0133eec369004cd532c4.webp
    video: https://media.liziro.com/blog-assets/c86b999dd3462034cfbc.mp4
  - id: ebon-coast
    title: Ebon Coast
    displayLines:
      - EBON
      - COAST.
    category: guitar
    year: "2022"
    subtitle: 吉他演奏
    sessionLabel: GUITAR SESSION
    tag: ACOUSTIC
    duration: 03:47
    poster: https://media.liziro.com/blog-assets/eca0b5e6b71c0f993915.webp
    video: https://media.liziro.com/blog-assets/f54c09337a463a2a340a.mp4
  - id: slow-dancing-in-a-burning-room
    title: Slow Dancing in a Burning Room
    displayLines:
      - SLOW
      - DANCING.
    category: guitar
    year: "2021"
    subtitle: 吉他演奏 · Slow Dancing in a Burning Room
    sessionLabel: GUITAR SESSION
    tag: ACOUSTIC
    duration: 01:40
    poster: https://media.liziro.com/blog-assets/956c13d6444f6e29b667.webp
    video: https://media.liziro.com/blog-assets/b7e5218d7bf6916ecd55.mp4
  - id: time-capsule
    title: Time Capsule
    displayLines:
      - TIME
      - CAPSULE.
    category: guitar
    year: "2016"
    subtitle: 吉他演奏
    sessionLabel: GUITAR SESSION
    tag: ACOUSTIC
    duration: 02:11
    poster: https://media.liziro.com/blog-assets/88ea23e7bf5c8be92935.webp
    video: https://media.liziro.com/blog-assets/019475e7992a18901a6f.mp4
---

本文件用于管理首页「02 一些小作品」，按 `projects`（01 开源项目）、`items[].category: "film"`（02 视频作品）、`items[].category: "guitar"`（03 吉他演奏，兼容旧值 `video`）与 `upcoming`（底部近期构思附注）自动组织展示：

- **删除作品**：直接删掉 `items` 中对应条目并跑 `pnpm sync`，首页与旧视频/封面副本会自动清理。
- **新增视频作品**：把 `.mp4` 与 16:9 封面放到 `assets/works/`，新增一条 `category: "film"`，填写 `id`、`title`、`year`、`meta`、`duration`、`summary`、`poster`、`video`。
- **新增吉他演奏**：新增一条 `category: "guitar"`（`displayLines`、`subtitle`、`sessionLabel`、`tag` 均为可选）。
