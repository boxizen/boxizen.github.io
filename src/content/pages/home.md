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
  - image: /blog-assets/125c547cb92029691ef3.webp
    caption: 01 / SOUTH ISLAND
    alt: 新西兰南岛雪山与金黄旷野公路
  - image: /blog-assets/4897573cf5701b93a83d.webp
    caption: 02 / STUDIO LIGHT
    alt: 自然窗光下的黑白木桌与笔记本
---

本文件用于直接配置首页首屏文案、首屏右侧切换图与文章板块空态提示：
- **换图 / 删图**：把新图放进 `assets/hero/`（支持 `.webp` / `.jpg` / `.png` / iPhone `.heic` 自动转 WebP 并去 EXIF 定位），修改上面的 `heroSlides` 列表即可；删除某一条就会从首屏隐藏，全部删空则不显示切换图。
- **改文案**：直接修改 `eyebrow`、`heroTitleLines`、`heroSubtitle`、`writingEmptyNote`。
- 改完在网站仓库运行 `pnpm sync` 即可同步生效。
