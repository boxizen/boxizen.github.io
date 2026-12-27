export const PREVIEW_ALL =
  import.meta.env.PUBLIC_PREVIEW_ALL === "true" ||
  import.meta.env.PUBLIC_PREVIEW_SECTIONS === "true";

export const SHOW_EXTENDED_SECTIONS = PREVIEW_ALL;

/**
 * 生产模式开关：当真实同步内容为空时的板块展示策略。
 * - WRITING：生产模式绝不编造虚假文章，为空时展示克制的单行瑞士排印状态。
 * - WORKS：无真实同步项目时，是否展示 4 条脱敏代表方向（点击唤起 ⌘K 流式解读）。
 * - ARCHIVE：无真实同步影像/游记时，是否展示 4 张已验收脱敏 35mm 胶片。
 */
export const SHOW_WRITING_EMPTY_STATE = true;
export const WRITING_EMPTY_MESSAGE =
  "长文正在 Obsidian 写作库沉淀中，敬请期待。";
export const SHOW_REPRESENTATIVE_WORKS_FALLBACK = true;
export const SHOW_STUDIO_ARCHIVE_FALLBACK = true;

export const sections = {
  posts: "洞察",
  trips: "旅途",
  projects: "项目",
  takes: "碎片",
} as const;

export type SectionKey = keyof typeof sections;

export const STAGE_LABEL_MAP: Record<string, string> = {
  后来: "LATER",
  近来: "RECENT",
  此刻: "NOW",
};

export interface HeroSlide {
  src: string;
  alt: string;
  caption: string;
}

export interface StudioWork {
  title: string;
  summary: string;
  meta: string;
  ask: string;
  link?: string;
}

export interface ArchivePhoto {
  src: string;
  alt: string;
  title: string;
  code: string;
  desc: string;
  href?: string;
}

export interface SystemRow {
  key: string;
  value: string;
  detail: string;
}

export const SITE = {
  brand: "Edwiin",
  eyebrow: "Edwiin, build with AI.",
  heroTitleLines: ["写代码，搭 AI，", "也认真生活"] as const,
  heroSubtitle:
    "这里是 Edwiin 的个人主页，安静沉淀工程实践、长期理财思考与 35mm 旅途见闻。",
  defaultTitle: "Edwiin · Build with AI",
  defaultDescription:
    "Edwiin 的个人主页：安静沉淀软件工程实践、Obsidian 与 AI 工作流、长期理财思考与 35mm 旅途见闻。",
  heroSlides: [
    {
      src: "/images/studio/mono-portrait.webp",
      alt: "自然侧光下的极简黑白工作室书桌与安静侧影",
      caption: "01 / STUDIO LIGHT",
    },
    {
      src: "/images/studio/film-trip-1.webp",
      alt: "海岸山路蓝调黄昏 35mm 胶片摄影",
      caption: "02 / COASTAL DUSK",
    },
    {
      src: "/images/studio/film-trip-2.webp",
      alt: "夕阳斜照的旧城石板小巷 35mm 胶片摄影",
      caption: "03 / GOLDEN LANE",
    },
  ] satisfies HeroSlide[],
  representativeWorks: [
    {
      title: "Obsidian → Web 自动化写作流",
      summary: "本地知识库隐私白名单同步、脱敏校验与静态站点自动部署链路",
      meta: "SYSTEM",
      ask: "拆解 Obsidian → Web 自动化写作流的设计思路",
    },
    {
      title: "多角色 AI Agent 协作工作台",
      summary: "面向工程总控、视觉设计与长文沉淀的个人智能体协作架构",
      meta: "AI OS",
      ask: "多角色 AI Agent 协作工作台是如何分工运转的",
    },
    {
      title: "业务语义与指标工具链",
      summary: "服务复杂分析场景的数据建模规范与工程提效工具",
      meta: "ENGINEERING",
      ask: "业务语义与指标工具链解决了哪些工程问题",
    },
    {
      title: "个人长期资产复盘框架",
      summary: "低频再平衡、重视风险预算与持仓舒适度的复利纪律系统",
      meta: "FINANCE",
      ask: "Edwiin 的个人长期资产配置与复盘原则",
    },
  ] satisfies StudioWork[],
  studioArchivePhotos: [
    {
      src: "/images/studio/film-trip-1.webp",
      alt: "黄昏海岸山路与远海薄雾 35mm 胶片摄影",
      title: "海岸公路的蓝调黄昏",
      code: "01 / TRAVEL",
      desc: "云层压得很低，把车停在路边观景台，喝完一杯热咖啡再慢慢继续往前开。",
    },
    {
      src: "/images/studio/film-trip-2.webp",
      alt: "夕阳斜照的旧城石板小巷 35mm 胶片摄影",
      title: "旧城石巷与斑驳树影",
      code: "02 / TRAVEL",
      desc: "不赶打卡清单的下午，沿着安静石板小巷漫走，只看夕阳一寸寸移过木檐。",
    },
    {
      src: "/images/studio/film-family-1.webp",
      alt: "金色午后草坪父亲牵小朋友背影剪影",
      title: "午后草坪，牵手慢慢走",
      code: "03 / FAMILY",
      desc: "金色阳光把影子拉得很长，周末不需要复杂安排，只要在草坪上一起慢慢走。",
    },
    {
      src: "/images/studio/film-family-2.webp",
      alt: "暖灯木桌上摊开的水彩绘本与茶杯",
      title: "夜灯下翻开第十遍的绘本",
      code: "04 / FAMILY",
      desc: "暖黄灯下伴着一杯热茶，把同一本绘本讲到第十遍，依然会为同一页笑出声。",
    },
  ] satisfies ArchivePhoto[],
  systemRows: [
    {
      key: "WRITING SOURCE",
      value: "Obsidian → Astro",
      detail:
        "私有知识库严格隔离，仅同步显式标记公开的文稿与脱敏图片，本地预览确认后再推送构建至 GitHub Pages。",
    },
    {
      key: "AGENT MATRIX",
      value: "多角色 AI 协作流",
      detail:
        "由总控、设计、写作、工程与独立验收角色协同运转，把重复琐碎交给系统，把精力留给判断与创造。",
    },
    {
      key: "COMMAND LAYER",
      value: "⌘K 个人 AI 助手",
      detail:
        "默认隐身保持页面如画册般纯净；随时按下 ⌘K 即可呼出模糊检索、明暗切换与流式 AI 问答。",
    },
  ] satisfies SystemRow[],
};
