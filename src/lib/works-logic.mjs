export const ALLOWED_WORK_CATEGORIES = new Set([
  "film",
  "guitar",
  "video",
  "project",
  "music",
  "game",
]);

export const VIDEO_WORK_GROUPS = new Set(["film", "guitar"]);

export const WORK_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/i;
export const MAX_WORK_META_LEN = 80;
export const MAX_WORK_SUMMARY_LEN = 240;

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const CONTROL_CHAR_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const HTML_TAG_RE = /<[^>]*>/;
const DANGEROUS_SCHEME_RE = /(?:javascript|vbscript):|data:\s*text\/html/i;

export function normalizeWorkCategory(raw) {
  const value = String(raw ?? "")
    .trim()
    .toLowerCase();
  if (value === "video") return "guitar";
  return value;
}

export function isSafeWorkId(raw) {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || FORBIDDEN_KEYS.has(trimmed.toLowerCase())) return false;
  return WORK_ID_RE.test(trimmed);
}

export function isSafeWorkText(raw, maxLen) {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (trimmed.length > maxLen) return false;
  if (CONTROL_CHAR_RE.test(trimmed)) return false;
  if (HTML_TAG_RE.test(trimmed)) return false;
  if (DANGEROUS_SCHEME_RE.test(trimmed)) return false;
  return true;
}

export function validateWorkItem(item) {
  if (!item || typeof item !== "object") {
    throw Error("作品条目格式无效");
  }
  if (item.category !== undefined && item.category !== null) {
    const cat = String(item.category).trim().toLowerCase();
    if (!ALLOWED_WORK_CATEGORIES.has(cat)) {
      throw Error("作品分类不支持：" + String(item.category));
    }
  }
  if (item.id !== undefined && item.id !== null && String(item.id).trim() !== "") {
    if (!isSafeWorkId(String(item.id))) {
      throw Error("作品 id 格式不合法：" + String(item.id));
    }
  }
  if (item.meta !== undefined && item.meta !== null) {
    if (typeof item.meta !== "string" || !isSafeWorkText(item.meta, MAX_WORK_META_LEN)) {
      throw Error("作品 meta 超长或包含不安全内容");
    }
  }
  if (item.summary !== undefined && item.summary !== null) {
    if (
      typeof item.summary !== "string" ||
      !isSafeWorkText(item.summary, MAX_WORK_SUMMARY_LEN)
    ) {
      throw Error("作品 summary 超长或包含不安全内容");
    }
  }
}

export function resolveWorkId(item, fallbackIdx = 0) {
  if (item && typeof item.id === "string" && isSafeWorkId(item.id)) {
    return item.id.trim();
  }
  const title = String(item?.title ?? "").trim().toLowerCase();
  const slug = title
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);
  if (slug && isSafeWorkId(slug)) return slug;
  return `item-${fallbackIdx + 1}`;
}

export function resolveDisplayLines(item) {
  if (Array.isArray(item?.displayLines) && item.displayLines.length > 0) {
    return item.displayLines;
  }
  const upper = String(item?.title ?? "").toUpperCase();
  const words = upper.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return [words[0], `${words[1]}.`];
  }
  return [`${upper}.`];
}

export function formatWorkSubtitle(item) {
  return [item?.year, item?.subtitle].filter(Boolean).join(" · ");
}

export function formatFilmMeta(item) {
  const base =
    (typeof item?.meta === "string" && item.meta.trim()) ||
    [item?.year, item?.subtitle].filter(Boolean).join(" · ");
  const duration =
    typeof item?.duration === "string" ? item.duration.trim() : "";
  if (base && duration) {
    return base.includes(duration) ? base : `${base} · ${duration}`;
  }
  return base || duration;
}

export function buildVideoGroups(items = []) {
  const film = [];
  const guitar = [];
  const seenByGroup = {
    film: new Set(),
    guitar: new Set(),
  };

  for (const raw of items) {
    if (!raw || !raw.video) continue;
    const group = normalizeWorkCategory(raw.category);
    if (!VIDEO_WORK_GROUPS.has(group)) continue;

    const bucket = group === "film" ? film : guitar;
    const idx = bucket.length;
    let id = resolveWorkId(raw, idx);
    if (seenByGroup[group].has(id)) {
      let suffix = 2;
      while (seenByGroup[group].has(`${id}-${suffix}`)) suffix += 1;
      id = `${id}-${suffix}`;
    }
    seenByGroup[group].add(id);

    const num = String(idx + 1).padStart(2, "0");
    const defaultSession = group === "film" ? "SHORT FILM" : "GUITAR SESSION";
    const defaultTag = group === "film" ? "AI FILM" : "ACOUSTIC";

    bucket.push({
      ...raw,
      id,
      group,
      category: group,
      indexInGroup: idx,
      num,
      resolvedLines: resolveDisplayLines(raw),
      resolvedSubtitle: formatWorkSubtitle(raw),
      resolvedMeta: group === "film" ? formatFilmMeta(raw) : formatWorkSubtitle(raw),
      resolvedSession: raw.sessionLabel || defaultSession,
      resolvedTag: raw.tag || defaultTag,
    });
  }

  return { film, guitar };
}

export function parseWorksDeepLink(raw) {
  const value = String(raw ?? "").trim();
  if (!value.startsWith("#v7-works")) return null;
  if (value === "#v7-works") {
    return { selector: "#v7-works", group: null, id: null, index: null };
  }
  const parts = value.split(":");
  if (parts[0] !== "#v7-works") return null;

  // New format: #v7-works:<group>:<id>
  if (parts.length >= 3) {
    const group = normalizeWorkCategory(parts[1]);
    const id = parts.slice(2).join(":").trim();
    if (!VIDEO_WORK_GROUPS.has(group) || !isSafeWorkId(id)) {
      return { selector: "#v7-works", group: null, id: null, index: null };
    }
    return { selector: "#v7-works", group, id, index: null };
  }

  // Legacy numeric format: #v7-works:<flatIndex>
  if (parts.length === 2 && /^\d+$/.test(parts[1])) {
    return {
      selector: "#v7-works",
      group: null,
      id: null,
      index: Number(parts[1]),
    };
  }

  return { selector: "#v7-works", group: null, id: null, index: null };
}

function getOwnGroupList(groups, group) {
  if (!groups || typeof groups !== "object") return null;
  const key = normalizeWorkCategory(group);
  if (!VIDEO_WORK_GROUPS.has(key)) return null;
  if (!Object.prototype.hasOwnProperty.call(groups, key)) return null;
  const list = groups[key];
  return Array.isArray(list) && list.length > 0 ? { key, list } : null;
}

export function resolveLightboxOpen(groups, detail = {}) {
  if (!groups || typeof groups !== "object") return null;
  let target = null;

  if (detail && typeof detail.group === "string" && detail.group.trim()) {
    target = getOwnGroupList(groups, detail.group);
  } else {
    // Legacy numeric call without group defaults to guitar, then film
    target = getOwnGroupList(groups, "guitar") || getOwnGroupList(groups, "film");
  }
  if (!target) return null;

  const { key, list } = target;
  let idx = 0;

  if (detail && typeof detail.id === "string" && detail.id.trim()) {
    const found = list.findIndex((item) => item.id === detail.id.trim());
    if (found < 0) return null;
    idx = found;
  } else if (
    detail &&
    typeof detail.index === "number" &&
    Number.isFinite(detail.index)
  ) {
    const n = Math.trunc(detail.index);
    idx = ((n % list.length) + list.length) % list.length;
  }

  return {
    group: key,
    index: idx,
    item: list[idx],
    list,
  };
}

export function stepLightboxInGroup(groups, group, currentIdx, delta) {
  const target = getOwnGroupList(groups, group);
  if (!target || target.list.length <= 1) return null;
  const len = target.list.length;
  const nextIdx = (((Math.trunc(currentIdx) + Math.trunc(delta)) % len) + len) % len;
  return {
    group: target.key,
    index: nextIdx,
    item: target.list[nextIdx],
    list: target.list,
  };
}
