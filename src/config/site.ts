export const PREVIEW_ALL =
  import.meta.env.PUBLIC_PREVIEW_ALL === "true" ||
  import.meta.env.PUBLIC_PREVIEW_SECTIONS === "true";

export const SHOW_EXTENDED_SECTIONS = PREVIEW_ALL;

/**
 * 生产模式开关：当真实同步文章为空时展示 home.md 中的单行瑞士排印提示。
 */
export const SHOW_WRITING_EMPTY_STATE = true;
export const WRITING_EMPTY_MESSAGE =
  "聚焦电商行业、AI 趋势与理财规划，首篇长文正在 Obsidian 中整理。";

export const sections = {
  posts: "洞察",
  trips: "旅途",
  projects: "作品",
  takes: "碎片",
} as const;

export type SectionKey = keyof typeof sections;

export const STAGE_LABEL_MAP: Record<string, string> = {
  后来: "LATER",
  近来: "RECENT",
  此刻: "NOW",
};

export interface ArchivePhoto {
  src: string;
  alt: string;
  title: string;
  code: string;
  desc: string;
  position?: string;
  href?: string;
}

export const DEFAULT_SITE_URL = "https://liziro.com";
export const DEFAULT_SITE_HOST = "liziro.com";

export const SITE = {
  brand: "Boxi",
  url: DEFAULT_SITE_URL,
  host: DEFAULT_SITE_HOST,
  eyebrow: "Boxi, build with AI.",
  heroTitle: "所见、所思，和一些小作品",
  heroSub: "工程实践、个人随笔与 35mm 影像。",
  defaultTitle: "Boxi · Build with AI",
  defaultDescription:
    "Boxi 的个人主页：所见、所思，和一些小作品。沉淀工程实践、小作品与旅途足迹。",
};
