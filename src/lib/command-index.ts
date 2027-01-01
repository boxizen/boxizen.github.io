import { getEntry } from "astro:content";
import {
  PREVIEW_ALL,
  SITE,
  STAGE_LABEL_MAP,
  WRITING_EMPTY_MESSAGE,
  sections,
} from "../config/site";
import { entries, formatFullDate, formatYearMonth } from "../entries";
import { buildTravelMapData, extractTripPlaces } from "./travel-map";
import { buildVideoGroups, normalizeWorkCategory } from "./works";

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
  const home = await getEntry("pages", "home");
  const about = await getEntry("pages", "about");
  const team = await getEntry("pages", "team");
  const works = await getEntry("pages", "works");
  const travel = await getEntry("pages", "travel");
  const gallery = await getEntry("pages", "gallery");
  const posts = await entries("posts");
  const trips = await entries("trips");
  const projects = await entries("projects");
  const takes = await entries("takes");

  const homeData = home?.data.publish && !home.data.draft ? home.data : null;
  const teamData =
    team?.data.publish &&
    !team.data.draft &&
    team.data.enabled !== false &&
    team.data.lead
      ? team.data
      : null;
  const teamAllRoles = teamData?.lead
    ? [teamData.lead, ...(teamData.members ?? [])]
    : [];
  const teamKeywords = teamAllRoles
    .map((m) => `${m.nickname} ${m.role} ${m.id} ${m.activity ?? ""}`)
    .join(" ");
  const worksData = works?.data.publish && !works.data.draft ? works.data : null;
  const galleryData =
    gallery?.data.publish && !gallery.data.draft ? gallery.data : null;
  const worksProjects = worksData?.projects ?? [];
  const worksItems = worksData?.items ?? [];
  const worksUpcoming = worksData?.upcoming ?? [];
  const worksVideoGroups = buildVideoGroups(worksItems);
  const hasWorks =
    worksProjects.length > 0 ||
    worksItems.length > 0 ||
    worksUpcoming.length > 0;

  const socials = about?.data.socials ?? [];
  const email = socials.find((s) => s.url.startsWith("mailto:"))?.handle;
  const wechat = socials.find((s) => !s.url && !s.placeholder)?.handle;

  const workKeywords = worksItems
    .map(
      (w) =>
        `${w.id ?? ""} ${w.title} ${w.category} ${w.meta ?? ""} ${w.summary ?? ""} ${w.year ?? ""}`,
    )
    .join(" ");
  const projectKeywords = worksProjects
    .map(
      (p) =>
        `${p.id} ${p.title} ${p.year ?? ""} ${p.meta ?? ""} ${p.summary ?? ""} ${p.linkLabel ?? ""}`,
    )
    .join(" ");

  const allTravelPlaces =
    travel?.data.publish && !travel.data.draft && travel.data.trips?.length
      ? [
          ...new Set(
            travel.data.trips.flatMap((t) =>
              extractTripPlaces(t).map((p) => p.name),
            ),
          ),
        ]
      : [];

  const allWishlistTerms =
    travel?.data.publish && !travel.data.draft && travel.data.wishlist?.length
      ? [
          ...new Set(
            travel.data.wishlist.flatMap((w) =>
              typeof w === "string"
                ? [w]
                : [w.country, w.countryCode, w.region ?? "", w.month ?? ""].filter(
                    Boolean,
                  ),
            ),
          ),
        ]
      : [];

  const commands: CommandItem[] = [
    {
      label: "问问 AI：介绍一下 Boxi",
      hint: "ASK AI",
      kind: "ask",
      value: "介绍一下 Boxi 的背景、职场经历与个人简介",
      keywords:
        "about profile career 简介 介绍 职场 经历 履历 boxi tiktok capcut 剪映 全民k歌 qq音乐 uc浏览器 字节跳动 腾讯音乐 腾讯 阿里巴巴 tme",
    },
    ...(hasWorks
      ? [
          {
            label: "问问 AI：Boxi 分享了哪些作品与视频",
            hint: "ASK AI",
            kind: "ask" as const,
            value: "Boxi 分享了哪些小作品和视频",
            keywords: `works video film guitar 作品 视频 视频作品 ai短片 短片 吉他 ${workKeywords}`,
          },
        ]
      : []),
    {
      label: "问问 AI：文章洞察会写哪些方向",
      hint: "ASK AI",
      kind: "ask",
      value: "Boxi 的文章洞察聚焦哪些方向",
      keywords: "writing posts 文章 洞察 电商 电商行业 ai 趋势 理财 规划 obsidian",
    },
    {
      label: "问问 AI：Boxi 去过哪些国家和城市",
      hint: "ASK AI",
      kind: "ask",
      value: "Boxi 的旅行足迹去过哪些国家和城市，以及未来有哪些心愿清单和计划行程",
      keywords: `footprints travel map wishlist 足迹 国家 城市 世界地图 心愿清单 计划 2027 2017年前 ${allTravelPlaces.join(" ")} ${allWishlistTerms.join(" ")}`,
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
      keywords: "profile 简介 经历 职场 腾讯音乐 字节跳动 腾讯 阿里",
    },
    ...(teamData
      ? [
          {
            label: "跳转：AI 团队架构",
            hint: "AI TEAM",
            kind: "scroll" as const,
            value: "#v7-ai-team:expand",
            keywords: `ai team ai团队 团队 架构 协作 机器人 ${teamKeywords}`,
          },
        ]
      : []),
    ...(hasWorks
      ? [
          ...worksProjects.map((proj) => ({
            label: `查看开源项目：${proj.title}${proj.year ? `（${proj.year}）` : ""}`,
            hint: "PROJECT",
            kind: "scroll" as const,
            value: "#v7-works",
            keywords: `${proj.id} ${proj.title} ${proj.year ?? ""} ${proj.meta ?? ""} ${proj.summary ?? ""} ${proj.linkLabel ?? ""} 开源 开源项目 项目 作品 github works project`,
          })),
          {
            label: "跳转：02 一些小作品",
            hint: "SECTION",
            kind: "scroll" as const,
            value: "#v7-works",
            keywords: `works 作品 开源 视频 视频作品 ai短片 短片 音乐 项目 游戏 吉他 film guitar ${projectKeywords} ${workKeywords}`,
          },
        ]
      : []),
    {
      label: "跳转：03 文章洞察",
      hint: "SECTION",
      kind: "scroll",
      value: "#v7-writing",
      keywords: "writing posts 文章 洞察 电商 ai 趋势 理财 规划",
    },
    {
      label: "跳转：04 我的足迹",
      hint: "FOOTPRINTS",
      kind: "scroll",
      value: "#v7-footprints",
      keywords: `footprints travel map archive trips family wishlist 足迹 地图 世界地图 心愿清单 旅途 亲子 胶片 影像 ${allWishlistTerms.join(" ")}`,
    },
  ];

  // Add direct grouped video jump commands (#v7-works:<group>:<id>)
  for (const item of worksVideoGroups.film) {
    commands.push({
      label: `查看视频作品：${item.title}${item.year ? `（${item.year}）` : ""}`,
      hint: "AI FILM",
      kind: "scroll",
      value: `#v7-works:film:${item.id}`,
      keywords: `${item.id} ${item.title} ${item.resolvedMeta} ${item.summary ?? ""} ${item.resolvedSession} ${item.resolvedTag} ${item.year ?? ""} ${item.duration ?? ""} 视频作品 ai短片 ai 短片 叙事短片 梦境 视频 电影 film video works`,
    });
  }
  for (const item of worksVideoGroups.guitar) {
    const displayStr = (item.displayLines ?? []).join(" ");
    commands.push({
      label: `查看吉他演奏：${item.title}${item.year ? `（${item.year}）` : ""}`,
      hint: "GUITAR",
      kind: "scroll",
      value: `#v7-works:guitar:${item.id}`,
      keywords: `${item.id} ${item.title} ${displayStr} ${item.subtitle ?? ""} ${item.resolvedSession} ${item.resolvedTag} ${item.year ?? ""} 吉他 演奏 视频 guitar video works`,
    });
  }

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

  // Build full-site grounded document index from Obsidian-synced pages & content
  const docs: SiteDoc[] = [];

  const aboutProse =
    cleanMarkdown(about?.body, 260) ||
    `${SITE.heroTitle}。${SITE.defaultDescription}`;

  docs.push({
    id: "profile-about",
    section: "PROFILE",
    title: "个人简介 · Boxi",
    excerpt: aboutProse,
    keywords: `boxi 个人简介 介绍 自述 背景 阿里 腾讯 字节跳动 资深工程师 系统 思考 动手 记录 ${homeData?.heroSubtitle ?? ""} ${about?.data.tagline ?? ""}`,
    href: "#v7-profile",
  });

  for (const [idx, c] of (about?.data.career ?? []).entries()) {
    const prodCompact = c.product.replace(/\s+/g, "");
    const coCompact = c.company.replace(/\s+/g, "");
    docs.push({
      id: `career-${c.id || idx}`,
      section: "CAREER",
      title: `职场经历 · ${c.company} · ${c.product}（${c.period}）`,
      excerpt: c.summary,
      keywords: `${c.product} ${prodCompact} ${c.company} ${coCompact} ${c.shortLabel} ${c.period} ${c.badge} ${c.id} 职场 经历 履历 工作 career profile`,
      href: "#v7-profile",
    });
  }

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

  // 01b / AI TEAM from pages/team.md
  if (teamData && teamAllRoles.length > 0) {
    const rosterText = teamAllRoles
      .map((m) => `${m.nickname}（${m.role}）`)
      .join("、");
    docs.push({
      id: "ai-team-overview",
      section: "AI TEAM",
      title: "AI 团队 · 协作架构",
      excerpt: `由 ${teamAllRoles.length} 位 AI 成员组成的两层协作架构：${rosterText}。近期更新：${teamData.recentUpdate ?? "交互与视觉体验打磨"}。`,
      keywords: `ai team 团队 架构 机器人 协作 ${teamKeywords} ${teamData.recentUpdate ?? ""}`,
      href: "#v7-ai-team",
    });
    for (const member of teamAllRoles) {
      docs.push({
        id: `ai-team-${member.id}`,
        section: "AI TEAM",
        title: `AI 团队成员 · ${member.nickname}（${member.role}）`,
        excerpt: `${member.nickname} 负责「${member.role}」${member.activity ? `，当前关注：${member.activity}` : ""}。`,
        keywords: `ai team 团队 成员 架构 机器人 ${member.nickname} ${member.role} ${member.id} ${member.activity ?? ""}`,
        href: "#v7-ai-team",
      });
    }
  }

  // 02 / WORKS: index open-source projects, real items & upcoming directions from pages/works.md
  for (const [idx, proj] of worksProjects.entries()) {
    const metaParts = [proj.year, proj.meta].filter(Boolean).join(" · ");
    docs.push({
      id: `work-project-${proj.id || idx}`,
      section: "WORKS",
      title: `${proj.title}${metaParts ? `（${metaParts}）` : ""}`,
      excerpt:
        proj.summary ||
        `${proj.title}${metaParts ? `（${metaParts}）` : ""}，收录于「一些小作品 · 开源项目」。`,
      keywords: `${proj.id} ${proj.title} ${proj.year ?? ""} ${proj.meta ?? ""} ${proj.summary ?? ""} ${proj.linkLabel ?? ""} 开源 开源项目 项目 作品 github works project`,
      href: "#v7-works",
    });
  }

  const catLabelMap = new Map(
    (worksData?.categories ?? []).map((c) => [
      normalizeWorkCategory(c.key),
      `${c.label} ${c.code}`,
    ]),
  );
  const videoWorkLookup = new Map<
    string,
    { group: "film" | "guitar"; id: string; resolvedMeta: string }
  >();
  for (const v of [...worksVideoGroups.film, ...worksVideoGroups.guitar]) {
    videoWorkLookup.set(`${v.group}::${v.title}::${v.video}`, {
      group: v.group,
      id: v.id,
      resolvedMeta: v.resolvedMeta,
    });
  }
  for (const [idx, item] of worksItems.entries()) {
    const normCat = normalizeWorkCategory(item.category);
    const defaultCatInfo =
      normCat === "film"
        ? "视频作品 AI短片 AI FILM"
        : normCat === "guitar"
          ? "吉他演奏 GUITAR SESSIONS"
          : normCat;
    const catInfo = catLabelMap.get(normCat) ?? defaultCatInfo;
    const metaParts = [item.year, item.duration].filter(Boolean).join(" · ");
    const displayStr = (item.displayLines ?? []).join(" ");
    const matchedVideo = item.video
      ? videoWorkLookup.get(`${normCat}::${item.title}::${item.video}`)
      : undefined;
    const extraCatKeywords =
      normCat === "film"
        ? "视频作品 ai短片 ai 短片 叙事短片 film video"
        : normCat === "guitar"
          ? "吉他 演奏 guitar video"
          : normCat;
    docs.push({
      id: matchedVideo ? `work-${matchedVideo.group}-${matchedVideo.id}` : `work-item-${idx}`,
      section: "WORKS",
      title: `${item.title}${metaParts ? `（${metaParts}）` : ""}`,
      excerpt:
        item.summary ||
        `${item.title}${item.subtitle ? `（${item.subtitle}）` : ""}，收录于「一些小作品」（${catInfo}${metaParts ? ` · ${metaParts}` : ""}）。`,
      keywords: `${item.id ?? ""} ${item.title} ${displayStr} ${item.meta ?? ""} ${item.summary ?? ""} ${item.subtitle ?? ""} ${item.sessionLabel ?? ""} ${item.tag ?? ""} ${normCat} ${catInfo} ${extraCatKeywords} ${item.year ?? ""} ${item.duration ?? ""} 作品 视频 works`,
      href:
        item.url ||
        (matchedVideo
          ? `#v7-works:${matchedVideo.group}:${matchedVideo.id}`
          : "#v7-works"),
    });
  }

  for (const [idx, up] of worksUpcoming.entries()) {
    docs.push({
      id: `work-upcoming-${idx}`,
      section: "WORKS",
      title: `近期构思 · ${up.title}${up.status ? `（${up.status}）` : ""}`,
      excerpt: up.summary || `${up.title}（${up.status || "筹备中"}）`,
      keywords: `${up.title} ${up.summary ?? ""} ${up.status ?? ""} 近期构思 筹备中 作品 works`,
      href: "#v7-works",
    });
  }

  if (PREVIEW_ALL && projects.length > 0) {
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
          "作品 项目 works",
        ]
          .filter(Boolean)
          .join(" "),
        href: project.data.link || "#v7-works",
      });
    }
  }

  // 03 / WRITING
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

  const writingNote = homeData?.writingEmptyNote || WRITING_EMPTY_MESSAGE;
  docs.push({
    id: "writing-direction",
    section: "WRITING",
    title: "文章洞察 · 写作方向",
    excerpt: writingNote,
    keywords: `${writingNote} 文章 洞察 电商 电商行业 AI 趋势 理财 理财规划 Obsidian 长文 writing posts`,
    href: "#v7-writing",
  });

  // 04 / FOOTPRINTS from pages/travel.md
  if (travel?.data.publish && !travel.data.draft && travel.data.trips?.length) {
    const travelData = buildTravelMapData(
      travel.data.trips,
      travel.data.wishlist ?? [],
    );
    const visitedCountries = Object.values(travelData.countries).filter(
      (c) => c.status === "visited",
    );
    const scheduledCountries = Object.values(travelData.countries).filter(
      (c) => c.status === "scheduled",
    );
    const openWishlistCountries = Object.values(travelData.countries).filter(
      (c) => c.status === "wishlist",
    );
    const allWishlistCountries = [...scheduledCountries, ...openWishlistCountries];
    const allCountryNames = visitedCountries.map((c) => c.name).join(" · ");
    const wishlistNames = allWishlistCountries.map((c) => c.name).join(" · ");
    const startLabel =
      travelData.stats.timelineStart ||
      (travelData.stats.yearMin ? String(travelData.stats.yearMin) : "");
    const yearRange =
      startLabel && travelData.stats.yearMax
        ? `${startLabel} — ${travelData.stats.yearMax}`
        : "";
    const scheduledSummary =
      scheduledCountries.length > 0
        ? ` 已排期 ${scheduledCountries.length} 处：${scheduledCountries
            .map(
              (c) => `${c.name}（${c.wishlistMonth || c.wishlistYear || "计划"}）`,
            )
            .join(" · ")}。`
        : "";
    const openWishlistSummary =
      openWishlistCountries.length > 0
        ? ` 心愿清单待启程 ${openWishlistCountries.length} 处：${openWishlistCountries
            .map((c) => c.name)
            .join(" · ")}。`
        : "";

    docs.push({
      id: "footprints-overview",
      section: "FOOTPRINTS",
      title: `我的足迹 · ${travelData.stats.countryCount} / ${travelData.stats.totalDestinations} 目的地已达${allWishlistCountries.length > 0 ? `（${travelData.stats.visitedPercent}%）` : ""}`,
      excerpt: `${yearRange ? `${yearRange} 期间` : ""}共走过 ${travelData.stats.countryCount} 个国家（${allCountryNames}），累计 ${travelData.stats.placeCount} 处地点。${scheduledSummary}${openWishlistSummary}`,
      keywords: `足迹 旅行 地图 世界地图 国家 城市 时间轴 计划 行程 心愿清单 travel footprints map wishlist ${startLabel} ${allCountryNames} ${wishlistNames} ${allTravelPlaces.join(" ")}`,
      href: "#v7-footprints",
    });

    for (const country of visitedCountries) {
      const yearLabels = country.yearDetails.map((yd) => yd.label);
      const yearStr = yearLabels.join(" / ");
      const detailSummary = country.yearDetails
        .map((yd) =>
          yd.label === String(yd.year)
            ? `${yd.year} 年（${yd.text}）`
            : `${yd.label}（${yd.text}）`,
        )
        .join("；");
      const countryPlaces = [
        ...new Set(
          travel.data.trips
            .filter((t) => t.countryCode.toUpperCase() === country.code)
            .flatMap((t) => [
              ...(t.groups ?? []).map((g) => g.region),
              ...extractTripPlaces(t).map((p) => p.name),
            ]),
        ),
      ];
      docs.push({
        id: `footprints-${country.code}`,
        section: "FOOTPRINTS",
        title: `足迹 · ${country.name}（${yearStr}）`,
        excerpt: `共到访${country.name} ${country.tripCount} 次：${detailSummary}。`,
        keywords: `${country.name} ${country.code} ${yearLabels.join(" ")} ${countryPlaces.join(" ")} 足迹 旅行 地图 footprints travel`,
        href: "#v7-footprints",
      });
    }

    for (const country of scheduledCountries) {
      const slot =
        country.wishlistMonth ||
        (country.wishlistYear ? String(country.wishlistYear) : "计划");
      const region = country.region || "其他";
      const note = country.wishlistNote || `${slot} 计划行程`;
      docs.push({
        id: `footprints-plan-${country.code}`,
        section: "FOOTPRINTS",
        title: `计划行程 · ${country.name}（${slot}）`,
        excerpt: `${country.name}（${region}）：${note}。`,
        keywords: `${country.name} ${country.code} ${region} ${slot} ${country.wishlistYear ?? ""} ${note} 计划 行程 心愿清单 足迹 旅行 地图 wishlist plan travel footprints`,
        href: "#v7-footprints",
      });
    }

    for (const country of openWishlistCountries) {
      const region = country.region || "其他";
      const note = country.wishlistNote || "心愿目的地";
      docs.push({
        id: `footprints-wish-${country.code}`,
        section: "FOOTPRINTS",
        title: `心愿清单 · ${country.name}（${region}）`,
        excerpt: `${country.name}（${region}）：${note}。`,
        keywords: `${country.name} ${country.code} ${region} ${note} 心愿清单 心愿 目的地 足迹 旅行 地图 wishlist travel footprints`,
        href: "#v7-footprints",
      });
    }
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
  if (realTripsWithCover.length === 0 && galleryData?.photos?.length) {
    for (const [idx, photo] of galleryData.photos.entries()) {
      const title = photo.caption || photo.alt || `影像 ${idx + 1}`;
      const dup = docs.some((d) => d.title === title);
      if (dup) continue;
      docs.push({
        id: `archive-plate-${idx}`,
        section: "ARCHIVE",
        title,
        excerpt: photo.desc || photo.alt || title,
        keywords: `${photo.meta ?? ""} ${photo.alt ?? ""} ${title} 胶片 影像 旅途 亲子 足迹 footprints archive`,
        href: "#v7-footprints",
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

  return {
    commands,
    docs,
    fallbackAnswer: aboutProse,
  };
}
