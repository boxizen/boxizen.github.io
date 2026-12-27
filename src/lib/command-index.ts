import { getEntry } from "astro:content";
import {
  PREVIEW_ALL,
  SHOW_REPRESENTATIVE_WORKS_FALLBACK,
  SHOW_STUDIO_ARCHIVE_FALLBACK,
  SITE,
  STAGE_LABEL_MAP,
  sections,
} from "../config/site";
import { entries, formatFullDate, formatYearMonth } from "../entries";

export interface CommandItem {
  label: string;
  hint: string;
  kind: "ask" | "theme" | "scroll" | "nav" | "copy";
  value: string;
  keywords?: string;
}

export interface SiteDoc {
  id: string;
  section: string;
  title: string;
  excerpt: string;
  keywords: string;
  href?: string;
}

export interface CommandIndexPayload {
  commands: CommandItem[];
  docs: SiteDoc[];
  fallbackAnswer: string;
}

function cleanMarkdown(body: string | undefined, max = 220): string {
  if (!body) return "";
  const clean = body
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[#>*`|]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > max ? clean.slice(0, max) + "…" : clean;
}

export async function buildCommandIndex(): Promise<CommandIndexPayload> {
  const about = await getEntry("pages", "about");
  const posts = await entries("posts");
  const trips = await entries("trips");
  const projects = await entries("projects");
  const takes = await entries("takes");

  const socials = about?.data.socials ?? [];
  const email = socials.find((s) => s.url.startsWith("mailto:"))?.handle;
  const wechat = socials.find((s) => !s.url && !s.placeholder)?.handle;

  const commands: CommandItem[] = [
    {
      label: "问问 AI：介绍一下 Edwiin",
      hint: "ASK AI",
      kind: "ask",
      value: "介绍一下 Edwiin 的背景与个人简介",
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

  // Build full-site grounded document index from currently visible content
  const docs: SiteDoc[] = [];

  const aboutProse =
    cleanMarkdown(about?.body, 260) ||
    `${SITE.heroTitleLines.join("")}。${SITE.heroSubtitle}`;

  docs.push({
    id: "profile-about",
    section: "PROFILE",
    title: "个人简介 · Edwiin",
    excerpt: aboutProse,
    keywords: `edwiin 个人简介 介绍 自述 背景 代码 小团队 obsidian ai 理财 旅途 生活 ${about?.data.tagline ?? ""}`,
    href: "#v7-profile",
  });

  for (const [idx, q] of (about?.data.quests ?? []).entries()) {
    const label = STAGE_LABEL_MAP[q.time] ?? q.time;
    docs.push({
      id: `timeline-${idx}`,
      section: "TIMELINE",
      title: `阶段历程 · ${label}`,
      excerpt: q.text,
      keywords: `${label} ${q.time} 经历 时间线 成长`,
      href: "#v7-profile",
    });
  }

  if (projects.length > 0) {
    for (const project of projects) {
      const bodySnippet = cleanMarkdown(project.body, 140);
      const highlights = (project.data.highlights ?? []).join("；");
      const excerpt = [project.data.summary, bodySnippet, highlights]
        .filter(Boolean)
        .join(" ")
        .slice(0, 220);
      docs.push({
        id: `work-${project.path}`,
        section: "WORKS",
        title: project.data.title,
        excerpt,
        keywords: [
          project.data.category ?? "",
          project.data.period ?? "",
          project.data.role ?? "",
          project.data.ask ?? "",
          "项目 works",
        ]
          .filter(Boolean)
          .join(" "),
        href: project.data.link || "#v7-works",
      });
    }
  } else if (SHOW_REPRESENTATIVE_WORKS_FALLBACK) {
    for (const [idx, w] of SITE.representativeWorks.entries()) {
      docs.push({
        id: `work-rep-${idx}`,
        section: "WORKS",
        title: w.title,
        excerpt: w.summary,
        keywords: `${w.meta} ${w.ask} 项目 works`,
        href: w.link || "#v7-works",
      });
    }
  }

  for (const post of posts) {
    const bodySnippet = cleanMarkdown(post.body, 180);
    const excerpt = post.data.summary
      ? `${post.data.summary}${bodySnippet ? " " + bodySnippet.slice(0, 120) : ""}`
      : bodySnippet;
    docs.push({
      id: `post-${post.path}`,
      section: "WRITING",
      title: post.data.title,
      excerpt,
      keywords: [
        post.data.category,
        ...(post.data.tags ?? []),
        formatYearMonth(post.data.date),
        post.path,
        "文章 洞察 writing",
      ]
        .filter(Boolean)
        .join(" "),
      href: `/posts/${encodeURIComponent(post.path)}/`,
    });
  }

  const realTripsWithCover = trips.filter(
    (t) => !t.sample && Boolean(t.data.cover),
  );
  if (trips.length > 0) {
    for (const trip of trips) {
      const bodySnippet = cleanMarkdown(trip.body, 140);
      const excerpt = [trip.data.summary, bodySnippet]
        .filter(Boolean)
        .join(" ")
        .slice(0, 200);
      docs.push({
        id: `trip-${trip.path}`,
        section: "ARCHIVE",
        title: trip.data.title,
        excerpt,
        keywords: [
          trip.data.location ?? "",
          trip.data.period ?? "",
          ...(trip.data.tags ?? []),
          "旅途 游记 影像 archive",
        ]
          .filter(Boolean)
          .join(" "),
        href: `/trips/${encodeURIComponent(trip.path)}/`,
      });
    }
  }
  if (realTripsWithCover.length === 0 && SHOW_STUDIO_ARCHIVE_FALLBACK) {
    for (const [idx, photo] of SITE.studioArchivePhotos.entries()) {
      const dup = docs.some((d) => d.title === photo.title);
      if (dup) continue;
      docs.push({
        id: `archive-plate-${idx}`,
        section: "ARCHIVE",
        title: photo.title,
        excerpt: photo.desc,
        keywords: `${photo.code} ${photo.alt} 胶片 影像 旅途 亲子 archive`,
        href: "#v7-archive",
      });
    }
  }

  for (const take of takes) {
    const bodySnippet = cleanMarkdown(take.body, 160);
    docs.push({
      id: `take-${take.path}`,
      section: "TAKES",
      title: take.data.title || formatFullDate(take.data.date),
      excerpt: bodySnippet,
      keywords: [...(take.data.tags ?? []), "碎片 随笔 takes"].join(" "),
      href: "/takes/",
    });
  }

  for (const [idx, row] of SITE.systemRows.entries()) {
    docs.push({
      id: `system-${idx}`,
      section: "SYSTEM",
      title: `${row.value}（${row.key}）`,
      excerpt: row.detail,
      keywords: `${row.key} ${row.value} 工作台 系统 system`,
      href: "#v7-system",
    });
  }

  return {
    commands,
    docs,
    fallbackAnswer: aboutProse,
  };
}
