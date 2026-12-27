import { getEntry } from "astro:content";
import { PREVIEW_ALL, SITE, sections } from "../config/site";
import { entries } from "../entries";

export interface CommandItem {
  label: string;
  hint: string;
  kind: "ask" | "theme" | "scroll" | "nav" | "copy";
  value: string;
  keywords?: string;
}

export interface KnowledgeEntry {
  id: string;
  keywords: string[];
  answer: string;
}

export interface CommandIndexPayload {
  commands: CommandItem[];
  kb: KnowledgeEntry[];
  fallbackAnswer: string;
}

function summarizeBody(body: string | undefined, max = 140): string {
  if (!body) return "";
  const clean = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*`|_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? clean.slice(0, max) + "…" : clean;
}

export async function buildCommandIndex(): Promise<CommandIndexPayload> {
  const about = await getEntry("pages", "about");
  const posts = await entries("posts");
  const trips = await entries("trips");
  const projects = await entries("projects");

  const socials = about?.data.socials ?? [];
  const email = socials.find((s) => s.url.startsWith("mailto:"))?.handle;
  const wechat = socials.find((s) => !s.url && !s.placeholder)?.handle;

  const commands: CommandItem[] = [
    {
      label: "问问 AI：介绍一下 Edwiin",
      hint: "ASK AI",
      kind: "ask",
      value: "介绍一下 Edwiin",
      keywords: "about profile 简介 介绍 edwiin",
    },
    {
      label: "问问 AI：Obsidian + AI 工作流是怎么搭的",
      hint: "ASK AI",
      kind: "ask",
      value: "Obsidian + AI 工作流是怎么搭的",
      keywords: "obsidian astro agent workflow 工作流 同步 写作",
    },
    {
      label: "问问 AI：聊聊长期理财与持仓原则",
      hint: "ASK AI",
      kind: "ask",
      value: "聊聊长期理财与持仓原则",
      keywords: "finance 理财 资产 配置 复盘 持仓",
    },
    {
      label: "切换工作室明暗主题（Light / Dark）",
      hint: "THEME",
      kind: "theme",
      value: "toggle",
      keywords: "theme dark light 主题 夜间 暗黑 明亮",
    },
    {
      label: "跳转：01 个人简介",
      hint: "SECTION",
      kind: "scroll",
      value: "#v7-profile",
      keywords: "profile 简介 经历 2017",
    },
    {
      label: "跳转：02 做过的项目",
      hint: "SECTION",
      kind: "scroll",
      value: "#v7-works",
      keywords: "works projects 项目",
    },
    {
      label: "跳转：03 文章洞察",
      hint: "SECTION",
      kind: "scroll",
      value: "#v7-writing",
      keywords: "writing posts 文章 洞察",
    },
    {
      label: "跳转：04–05 旅途与亲子胶片",
      hint: "ARCHIVE",
      kind: "scroll",
      value: "#v7-archive",
      keywords: "archive trips family 旅途 亲子 胶片 影像",
    },
    {
      label: "跳转：06 个人工作台",
      hint: "SYSTEM",
      kind: "scroll",
      value: "#v7-system",
      keywords: "system workbench 工作台",
    },
  ];

  // Add visible posts/trips routes (in production mode, only real synced items exist here!)
  for (const post of posts.slice(0, 6)) {
    commands.push({
      label: `阅读洞察：${post.data.title}`,
      hint: "ESSAY",
      kind: "nav",
      value: `/posts/${encodeURIComponent(post.path)}/`,
      keywords: `${post.data.title} ${post.data.category} ${post.data.summary ?? ""}`,
    });
  }
  for (const trip of trips.slice(0, 4)) {
    commands.push({
      label: `查看游记：${trip.data.title}`,
      hint: "TRIP",
      kind: "nav",
      value: `/trips/${encodeURIComponent(trip.path)}/`,
      keywords: `${trip.data.title} ${trip.data.location ?? ""} ${trip.data.summary ?? ""}`,
    });
  }

  if (PREVIEW_ALL) {
    for (const [key, label] of Object.entries(sections)) {
      commands.push({
        label: `打开栏目：${label}`,
        hint: key.toUpperCase(),
        kind: "nav",
        value: `/${key}/`,
        keywords: `${key} ${label}`,
      });
    }
  }

  if (email) {
    commands.push({
      label: `复制邮箱 ${email}`,
      hint: "COPY",
      kind: "copy",
      value: email,
      keywords: "email mail 邮箱 联系",
    });
  }
  if (wechat) {
    commands.push({
      label: `复制微信号 ${wechat}`,
      hint: "COPY",
      kind: "copy",
      value: wechat,
      keywords: "wechat 微信 联系",
    });
  }

  const aboutProse =
    summarizeBody(about?.body, 180) ||
    "Edwiin 是一位深耕一线软件工程与小团队协作的长期主义者。白天面向复杂系统交付，工作之外搭建 Obsidian 与 AI 工作流、坚持克制低频的长期理财，并在旅途与家庭陪伴里保持生活松弛感。";

  const kb: KnowledgeEntry[] = [
    {
      id: "obsidian",
      keywords: ["obsidian", "写作", "主页", "同步", "astro", "静态"],
      answer:
        "Obsidian → Web 自动化写作流以本地公开目录为单一写作源，严格执行显式白名单与隐私脱敏校验，同步附件与工作室视觉资产完全隔离，本地预览确认后再推送构建至 GitHub Pages。",
    },
    {
      id: "agent",
      keywords: ["agent", "协作", "工作台", "ai", "智能体", "杠杆"],
      answer:
        "多角色 AI Agent 工作台将个人目标拆解为总控、设计、写作、工程与独立验收五个协作节点，用清晰契约替代零散聊天，把重复琐碎交给系统，把时间留给关键判断。",
    },
    {
      id: "finance",
      keywords: ["理财", "资产", "复盘", "配置", "持仓", "再平衡"],
      answer:
        "关于长期理财，Edwiin 坚持「少操作、重持仓体验」：先守住现金流与风险预算底线，再围绕清晰的大类配置框架低频再平衡，远离短期市场情绪噪音。",
    },
    {
      id: "engineering",
      keywords: ["团队", "工程", "语义", "指标", "工具", "代码"],
      answer:
        "一线工程与带小团队的经验可以归结为三点：先对齐问题边界与验收标准、把高频重复沉淀成可靠工具链、在关键技术权衡上保持克制与长期可维护性。",
    },
    {
      id: "profile",
      keywords: ["edwiin", "介绍", "是谁", "简介", "生活", "旅途", "亲子"],
      answer: aboutProse,
    },
  ];

  // Index visible articles & projects so questions about specific visible entries get grounded summaries
  for (const post of posts) {
    const excerpt = post.data.summary || summarizeBody(post.body, 130);
    kb.unshift({
      id: `post-${post.path}`,
      keywords: [post.data.title, post.data.category, post.path].filter(
        Boolean,
      ) as string[],
      answer: `《${post.data.title}》（${post.data.category}）：${excerpt}`,
    });
  }
  for (const project of projects) {
    const excerpt = project.data.summary || summarizeBody(project.body, 130);
    kb.unshift({
      id: `project-${project.path}`,
      keywords: [
        project.data.title,
        project.data.category ?? "",
        project.data.ask ?? "",
      ].filter(Boolean),
      answer: `${project.data.title}：${excerpt}`,
    });
  }
  for (const row of SITE.systemRows) {
    kb.push({
      id: `sys-${row.key}`,
      keywords: [row.key, row.value],
      answer: `${row.value}：${row.detail}`,
    });
  }

  return {
    commands,
    kb,
    fallbackAnswer: aboutProse,
  };
}
