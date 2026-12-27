import { getCollection } from "astro:content";
import { PREVIEW_ALL, type SectionKey } from "./config/site";

export async function entries(section: SectionKey) {
  const all = await getCollection(
    section,
    (e) => e.data.publish && !e.data.draft,
  );
  const real = all.filter((e) => !e.id.startsWith("samples/"));

  // Production mode strictly renders only real synced content; never fabricates samples.
  const list = !PREVIEW_ALL
    ? real
    : real.length || import.meta.env.PUBLIC_SAMPLES === "false"
      ? real
      : all;

  return list
    .map((e) => ({
      ...e,
      sample: e.id.startsWith("samples/"),
      path:
        ("slug" in e.data && e.data.slug) ||
        e.id.split("/").pop() ||
        e.id,
    }))
    .sort((a, b) => {
      if (section === "projects") {
        const oa = "order" in a.data ? (a.data.order ?? 999) : 999;
        const ob = "order" in b.data ? (b.data.order ?? 999) : 999;
        return oa - ob;
      }
      const da = "date" in a.data && a.data.date ? +a.data.date : 0;
      const db = "date" in b.data && b.data.date ? +b.data.date : 0;
      return db - da;
    });
}

export function formatYearMonth(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  return `${y}.${m}`;
}

export function formatFullDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
