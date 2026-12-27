---
publish: true
title: 为什么现在重开个人主页：用 Obsidian 和 AI 把拖了很久的想法落地
slug: reopen-home
category: 工程
date: 2026-12-18
summary: 从本地私有知识库到静态站点自动化同步，用最小摩擦把长期写作跑起来。
---

## 为什么一直拖着没写

建一个属于自己的主页，这个念头在待办清单里躺了好几年。每次打开编辑器，总会被三件事打断：主题样式不够克制、写作和发布之间隔着太多搬运步骤、担心本地笔记里的私密内容不小心被一并带到公网。

与其追求一步到位的宏大架构，不如先定下一条底线：**本地 Obsidian 是唯一写作源，只有显式点头公开的文件才会进入站点仓库。**

## 最小摩擦的同步契约

整个同步链路只有不到两百行 Node 脚本，却承担了最核心的边界检查：

```js
export function parseNote(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  if (!match) return;
  const data = parse(match[1]);
  if (data?.publish === true && data.draft !== true) {
    return { data, body: text.slice(match[0].length) };
  }
}
```

| 环节 | 约束规则 | 目标 |
| --- | --- | --- |
| 源目录 | 只读扫描指定公开目录 | 零侵入本地知识库 |
| 附件图片 | SHA-256 去重写入独立目录 | 与工作室视觉资产彻底隔离 |
| 隐私门禁 | 拦截本机路径、符号链接与私密引用 | 任何异常立刻中止清理 |

![自然侧光下的极简黑白工作室书桌与安静侧影](/images/studio/mono-portrait.webp)

## 留一个经得起时间检验的角落

把页面做得足够安静、克制，去掉花哨的装饰和噪音，反而让人更愿意坐下来认真写几段真话。
