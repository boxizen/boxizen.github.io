---
publish: true
title: 首页配置
updated: 2026-12-28
eyebrow: Boxi, build with AI.
heroTitleLines:
  - 所见、所思
  - 和一些小作品
heroSubtitle: 工程实践、个人随笔与 35mm 影像。
writingEmptyNote: 聚焦电商行业、AI 趋势与理财规划，首篇长文正在 Obsidian 中整理。
heroSlides:
  - image: https://media.liziro.com/blog-assets/b0a9d484f7ecfecdbc57.webp
    caption: 01 / SOUTH ISLAND
    alt: 新西兰南岛雪山与金黄旷野公路
    position: center 65%
---

本文件用于直接配置首页首屏文案、首屏右侧切换图与文章板块空态提示：
- **换图 / 删图 / 调构图**：把新图放进 `assets/hero/`（支持 `.webp` / `.jpg` / `.png` / iPhone `.heic`，同步时自动转正、压缩并剥离 GPS/EXIF 定位），修改上面的 `heroSlides` 列表即可；可为单张图选填 `position`（如 `"center 65%"`、`"center 30%"`）微调裁切重心，删除某一条就会从首屏隐藏，全部删空则不显示切换图。
- **改文案**：直接修改 `eyebrow`、`heroTitleLines`、`heroSubtitle`、`writingEmptyNote`。
- 改完在网站仓库运行 `pnpm sync` 即可同步生效。
