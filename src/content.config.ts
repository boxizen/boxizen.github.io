import { defineCollection, z } from "astro:content";
import { glob } from "astro/loaders";

const s = z.string(),
  b = z.boolean(),
  date = z.coerce.date(),
  title = s.min(1),
  summary = s.optional(),
  tags = s.array().optional(),
  featured = b.optional(),
  period = z.union([s, z.number()]).transform(String).optional();
const url = s.regex(/^(?:$|https?:\/\/|mailto:)/);

const article = {
  title,
  date,
  slug: s.regex(/^[\p{L}\p{N}_-]+$/u).optional(),
  summary,
  tags,
  cover: s.optional(),
};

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
    tagline: s.optional(),
    status: s.optional(),
    breadcrumb: s.optional(),
    calloutIcon: s.optional(),
    signoff: s.optional(),
    sideQuestTitle: s.optional(),
    sideQuestBody: s.optional(),
    quests: z.array(z.object({ time: s, done: b.optional(), text: s })),
    socials: z.array(
      z.object({ label: s, handle: s, url, placeholder: b.optional() }),
    ),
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
