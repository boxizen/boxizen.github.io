import { defineCollection, z } from "astro:content";
import { glob } from "astro/loaders";
import { OBJECT_POSITION_RE } from "./lib/object-position";
import {
  MAX_WORK_META_LEN,
  MAX_WORK_SUMMARY_LEN,
  isSafeWorkId,
  isSafeWorkText,
  normalizeWorkCategory,
} from "./lib/works";

const s = z.string(),
  b = z.boolean(),
  date = z.coerce.date(),
  title = s.min(1),
  summary = s.optional(),
  tags = s.array().optional(),
  featured = b.optional(),
  period = z.union([s, z.number()]).transform(String).optional();
const url = s.regex(/^(?:$|https?:\/\/|mailto:)/);
const httpUrl = s
  .trim()
  .refine((v) => {
    try {
      const parsed = new URL(v);
      return (
        (parsed.protocol === "https:" || parsed.protocol === "http:") &&
        !parsed.username &&
        !parsed.password
      );
    } catch {
      return false;
    }
  }, "仅允许 https:// 或 http:// 协议链接");
const objectPosition = s
  .trim()
  .refine(
    (v) => v === "" || OBJECT_POSITION_RE.test(v),
    "position 仅允许安全的 CSS object-position 关键字、百分比或像素值",
  )
  .transform((v) => (v === "" ? undefined : v.replace(/\s+/g, " ")))
  .optional();

const article = {
  title,
  date,
  slug: s.regex(/^[\p{L}\p{N}_-]+$/u).optional(),
  summary,
  tags,
  cover: s.optional(),
};

const travelPlace = z.union([
  s,
  z.object({
    name: s,
    coords: z.tuple([z.number(), z.number()]).optional(),
  }),
]);

const travelGroup = z.object({
  region: s,
  places: z.array(travelPlace),
});

const travelTrip = z.object({
  year: z.coerce.number().int(),
  periodLabel: s.optional(),
  countryCode: s.min(2),
  country: s.min(1),
  places: z.array(travelPlace).optional(),
  groups: z.array(travelGroup).optional(),
});

const travelWishlistItem = z.union([
  s,
  z.object({
    status: z.enum(["scheduled", "wishlist"]).optional(),
    region: s.optional(),
    year: z.coerce.number().int().optional(),
    month: z.union([s, z.number()]).transform(String).optional(),
    countryCode: s.min(2),
    country: s.min(1),
    note: s.optional(),
  }),
]);

const careerItem = z.object({
  id: s.min(1),
  period: z.union([s, z.number()]).transform(String),
  shortLabel: s.min(1),
  badge: s.min(1),
  current: b.optional().default(false),
  weight: z.coerce.number().positive().default(1),
  product: s.min(1),
  productLogo: s.min(1),
  company: s.min(1),
  companyLogo: s.min(1),
  summary: s.min(1),
});

const heroSlideItem = z.object({
  image: s.min(1),
  caption: s.optional().default(""),
  alt: s.optional().default(""),
  position: objectPosition,
});

const galleryPhotoItem = z.object({
  image: s.min(1),
  caption: s.optional().default(""),
  meta: s.optional().default(""),
  alt: s.optional().default(""),
  desc: s.optional().default(""),
  position: objectPosition,
});

const workCategoryItem = z.object({
  key: s.min(1),
  label: s.min(1),
  code: s.min(1),
});

const aiTeamMember = z.object({
  id: s.min(1),
  nickname: s.min(1),
  role: s.min(1),
  avatar: z.enum(["kino", "milo", "vega", "koda", "sora", "vera"]),
  status: z.enum(["working", "waiting", "idle"]),
  activity: s.optional(),
});

const aiTeamRecentItem = z.object({
  date: s,
  title: s,
  status: z.enum(["working", "waiting", "done"]),
  statusLabel: s.optional(),
  roles: z.array(z.enum(["cto", "ux", "arch", "dev", "doc", "qa"])).optional(),
});

const workProjectItem = z.object({
  id: s.min(1),
  title: s.min(1),
  year: z.union([s, z.number()]).transform(String).optional(),
  meta: s.optional(),
  summary: s.optional(),
  logo: s.optional(),
  url: httpUrl.optional(),
  linkLabel: s.optional(),
});

const workUpcomingItem = z.object({
  title: s.min(1),
  summary: s.optional(),
  status: s.optional(),
});

const workId = s
  .trim()
  .refine((v) => isSafeWorkId(v), "id 仅允许字母、数字、连字符和下划线")
  .optional();

const workMeta = s
  .trim()
  .refine(
    (v) => isSafeWorkText(v, MAX_WORK_META_LEN),
    `meta 超长或包含不安全内容（最多 ${MAX_WORK_META_LEN} 字）`,
  )
  .optional();

const workSummary = s
  .trim()
  .refine(
    (v) => isSafeWorkText(v, MAX_WORK_SUMMARY_LEN),
    `summary 超长或包含不安全内容（最多 ${MAX_WORK_SUMMARY_LEN} 字）`,
  )
  .optional();

const workCategory = z
  .enum(["film", "guitar", "video", "project", "music", "game"])
  .transform((value) => normalizeWorkCategory(value));

const workEntryItem = z.object({
  id: workId,
  title: s.min(1),
  displayLines: z.array(s).optional(),
  category: workCategory,
  year: z.union([s, z.number()]).transform(String).optional(),
  meta: workMeta,
  subtitle: s.optional(),
  sessionLabel: s.optional(),
  tag: s.optional(),
  duration: s.optional(),
  poster: s.optional(),
  video: s.optional(),
  audio: s.optional(),
  url: url.optional(),
  summary: workSummary,
});

function collection<T extends z.ZodRawShape>(name: string, fields: T) {
  return defineCollection({
    loader: glob({
      base: "src",
      pattern: ["content/" + name + "/**/*.md", "samples/" + name + "/**/*.md"],
      generateId: ({ entry }) =>
        entry.replace("content/" + name + "/", "").slice(0, -3),
    }),
    schema: z.object({ publish: b, draft: b.optional(), ...fields }),
  });
}

export const collections = {
  pages: collection("pages", {
    title,
    subtitle: s.optional(),
    tagline: s.optional(),
    status: s.optional(),
    breadcrumb: s.optional(),
    calloutIcon: s.optional(),
    signoff: s.optional(),
    sideQuestTitle: s.optional(),
    sideQuestBody: s.optional(),
    eyebrow: s.optional(),
    heroTitleLines: z.array(s).optional(),
    heroSubtitle: s.optional(),
    writingEmptyNote: s.optional(),
    heroSlides: z.array(heroSlideItem).optional(),
    categories: z.array(workCategoryItem).optional(),
    projects: z.array(workProjectItem).optional(),
    upcoming: z.array(workUpcomingItem).optional(),
    items: z.array(workEntryItem).optional(),
    photos: z.array(galleryPhotoItem).optional(),
    quests: z
      .array(z.object({ time: s, done: b.optional(), text: s }))
      .optional(),
    career: z.array(careerItem).optional(),
    socials: z
      .array(
        z.object({ label: s, handle: s, url, placeholder: b.optional() }),
      )
      .optional(),
    trips: z.array(travelTrip).optional(),
    wishlist: z.array(travelWishlistItem).optional().default([]),
    enabled: b.optional(),
    defaultExpanded: b.optional(),
    staleAfterMinutes: z.coerce.number().positive().optional(),
    liveStatusUrl: s.optional(),
    recentUpdate: s.optional(),
    recentItems: z.array(aiTeamRecentItem).optional(),
    updatedAt: z
      .union([s, z.date()])
      .transform((v) => (v instanceof Date ? v.toISOString() : v))
      .optional(),
    lead: aiTeamMember.optional(),
    members: z.array(aiTeamMember).optional(),
    updated: date.optional(),
  }),
  posts: collection("posts", {
    ...article,
    category: s,
    featured,
    updated: date.optional(),
  }),
  trips: collection("trips", { ...article, location: s.optional(), period }),
  projects: collection("projects", {
    title,
    summary: s,
    period,
    role: s.optional(),
    status: s.optional(),
    category: s.optional(),
    ask: s.optional(),
    link: url.optional(),
    highlights: s.array().optional(),
    order: z.number().optional(),
    featured,
  }),
  takes: collection("takes", { date, title: s.optional(), tags, featured }),
};
