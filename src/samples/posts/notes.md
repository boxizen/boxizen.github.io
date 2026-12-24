---
publish: true
title: 从一篇笔记开始，给公开写作留一道门
category: 工程
date: 2026-12-01
---
## 默认留在本地

随手写下的草稿，只有在我明确点头后才会离开笔记库。

```js
const ready = note.publish === true && note.draft !== true
```

## 发布前的检查

| 内容 | 检查 |
| --- | --- |
| 插图 | 仅引用公开附件 |
| 双链 | 去掉私人目录 |

![窗边的小书桌](/images/desk-ink.png)
