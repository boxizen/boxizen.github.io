import { getCollection } from "astro:content";
import { SHOW_EXTENDED_SECTIONS } from "./config/site";
export async function entries(
  section: "posts" | "trips" | "projects" | "takes",
) {
  if (!SHOW_EXTENDED_SECTIONS) return [];
  const all = await getCollection(
    section,
    (e) => e.data.publish && !e.data.draft,
  );
  const real = all.filter((e) => !e.id.startsWith("samples/"));
  const list =
    real.length || import.meta.env.PUBLIC_SAMPLES === "false" ? real : all;
  return list
    .map((e) => ({
      ...e,
      sample: e.id.startsWith("samples/"),
      path: e.data.slug || e.id.split("/").pop(),
    }))
    .sort((a, b) =>
      section === "projects"
        ? (a.data.order ?? 999) - (b.data.order ?? 999)
        : +b.data.date - +a.data.date,
    );
}
