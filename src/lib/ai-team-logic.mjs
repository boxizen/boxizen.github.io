export const VALID_AVATARS = new Set([
  "kino",
  "milo",
  "vega",
  "koda",
  "sora",
  "vera",
]);

export const VALID_ROLE_IDS = new Set([
  "cto",
  "ux",
  "arch",
  "dev",
  "doc",
  "qa",
]);

export const VALID_STATUSES = new Set(["working", "waiting", "idle"]);

export const VALID_RECENT_ITEM_STATUSES = new Set([
  "working",
  "waiting",
  "done",
]);

const FORBIDDEN_PROTO_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export const DEFAULT_STALE_MINUTES = 30;

const DATE_TOKEN_RE = /^[0-9./-]{1,10}$/;

function defaultRecentStatusLabel(status) {
  if (status === "working") return "推进中";
  if (status === "waiting") return "待确认";
  return "已上线";
}

export function isAllowedLiveStatusUrl(raw) {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u001f\u007f\\]/.test(trimmed)) return false;

  // Allow strictly same-origin relative paths (e.g. /data/ai-team-status.json)
  if (trimmed.startsWith("/")) {
    return !trimmed.startsWith("//") && !/\s/.test(trimmed);
  }

  try {
    const parsed = new URL(trimmed);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname === "gist.githubusercontent.com" &&
      !parsed.username &&
      !parsed.password
    );
  } catch {
    return false;
  }
}

export function isAllowedLiveResponseUrl(resUrl, pageOrigin) {
  if (typeof resUrl !== "string" || !resUrl.trim()) return false;
  if (isAllowedLiveStatusUrl(resUrl)) return true;
  if (typeof pageOrigin !== "string" || !pageOrigin) return false;
  try {
    const parsed = new URL(resUrl);
    return parsed.origin === pageOrigin;
  } catch {
    return false;
  }
}

export function sanitizePublicText(raw, maxLen = 40) {
  if (typeof raw !== "string") return "";
  const clean = raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  const chars = Array.from(clean);
  return chars.length > maxLen ? chars.slice(0, maxLen).join("").trim() : clean;
}

export function sanitizeRecentItems(rawItems, maxItems = 3) {
  if (!Array.isArray(rawItems)) return [];
  const cap = Math.max(0, Number(maxItems) || 3);
  const out = [];
  for (const entry of rawItems) {
    if (out.length >= cap) break;
    if (!entry || typeof entry !== "object") continue;

    const rawStatus = Object.hasOwn(entry, "status") ? entry.status : "";
    if (
      typeof rawStatus !== "string" ||
      FORBIDDEN_PROTO_KEYS.has(rawStatus) ||
      !VALID_RECENT_ITEM_STATUSES.has(rawStatus)
    ) {
      continue;
    }

    const rawTitle = Object.hasOwn(entry, "title") ? entry.title : "";
    if (typeof rawTitle !== "string" || FORBIDDEN_PROTO_KEYS.has(rawTitle.trim())) {
      continue;
    }
    const title = sanitizePublicText(rawTitle, 32);
    if (!title) continue;

    const rawDate = Object.hasOwn(entry, "date") ? entry.date : "";
    const date = sanitizePublicText(rawDate, 10);
    if (!date || FORBIDDEN_PROTO_KEYS.has(date) || !DATE_TOKEN_RE.test(date)) {
      continue;
    }

    const rawLabel = Object.hasOwn(entry, "statusLabel")
      ? entry.statusLabel
      : "";
    const cleanLabel =
      typeof rawLabel === "string" && !FORBIDDEN_PROTO_KEYS.has(rawLabel.trim())
        ? sanitizePublicText(rawLabel, 8)
        : "";
    const statusLabel = cleanLabel || defaultRecentStatusLabel(rawStatus);

    const roles = [];
    const seenRoles = new Set();
    if (Object.hasOwn(entry, "roles") && Array.isArray(entry.roles)) {
      for (const r of entry.roles) {
        if (
          typeof r !== "string" ||
          FORBIDDEN_PROTO_KEYS.has(r) ||
          !VALID_ROLE_IDS.has(r) ||
          seenRoles.has(r)
        ) {
          continue;
        }
        seenRoles.add(r);
        roles.push(r);
        if (roles.length >= 6) break;
      }
    }

    out.push({
      date,
      title,
      status: rawStatus,
      statusLabel,
      roles,
    });
  }
  return out;
}

export function formatRelativeTimeZh(updatedAt, now = Date.now()) {
  const ts = typeof updatedAt === "number" ? updatedAt : Date.parse(updatedAt);
  if (!Number.isFinite(ts)) return "";
  const diffMs = Math.max(0, now - ts);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "刚刚";
  if (mins < 60) return `${mins} 分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  return `${days} 天前`;
}

export function pickMiniTrioAvatars(lead, members) {
  const all = [lead, ...(members || [])].filter(Boolean);
  const ranked = [
    ...all.filter((r) => r.status === "working"),
    ...all.filter((r) => r.status === "waiting"),
    ...all.filter((r) => r.status === "idle"),
  ];
  const picked = [];
  const seen = new Set();
  for (const r of ranked) {
    if (
      !r ||
      typeof r.avatar !== "string" ||
      FORBIDDEN_PROTO_KEYS.has(r.avatar) ||
      !VALID_AVATARS.has(r.avatar) ||
      seen.has(r.avatar)
    ) {
      continue;
    }
    seen.add(r.avatar);
    picked.push(r.avatar);
    if (picked.length === 3) break;
  }
  for (const fallback of ["kino", "milo", "vega"]) {
    if (picked.length >= 3) break;
    if (!seen.has(fallback)) {
      seen.add(fallback);
      picked.push(fallback);
    }
  }
  return picked;
}

export function applyLivePayload(baseConfig, payload, now = Date.now()) {
  if (!payload || typeof payload !== "object" || payload.schemaVersion !== 1) {
    return null;
  }

  const updatedAtMs = Date.parse(String(payload.updatedAt ?? ""));
  if (!Number.isFinite(updatedAtMs)) {
    return null;
  }

  const staleMinutes = Math.max(
    1,
    Number(payload.staleAfterMinutes ?? baseConfig.staleAfterMinutes) ||
      DEFAULT_STALE_MINUTES,
  );
  const isStale = now - updatedAtMs > staleMinutes * 60_000;
  const rel = formatRelativeTimeZh(updatedAtMs, now);

  const byId = new Map();
  if (
    payload.lead &&
    typeof payload.lead.id === "string" &&
    !FORBIDDEN_PROTO_KEYS.has(payload.lead.id)
  ) {
    byId.set(payload.lead.id, payload.lead);
  }
  if (Array.isArray(payload.members)) {
    for (const m of payload.members) {
      if (m && typeof m.id === "string" && !FORBIDDEN_PROTO_KEYS.has(m.id)) {
        byId.set(m.id, m);
      }
    }
  }

  function mergeRole(baseRole) {
    const incoming = byId.get(baseRole.id);
    const rawStatus =
      incoming &&
      typeof incoming.status === "string" &&
      !FORBIDDEN_PROTO_KEYS.has(incoming.status) &&
      VALID_STATUSES.has(incoming.status)
        ? incoming.status
        : "idle";
    const status = isStale ? "idle" : rawStatus;
    const activity =
      sanitizePublicText(incoming?.activity, 28) || baseRole.activity || "";
    return {
      ...baseRole,
      status,
      activity,
    };
  }

  const lead = mergeRole(baseConfig.lead);
  const members = (baseConfig.members || []).map(mergeRole);
  const allRoles = [lead, ...members];
  const workingCount = allRoles.filter((r) => r.status === "working").length;
  const waitingCount = allRoles.filter((r) => r.status === "waiting").length;
  const isAllIdle = isStale || (workingCount === 0 && waitingCount === 0);

  const recentUpdate =
    sanitizePublicText(payload.recentUpdate, 36) ||
    baseConfig.recentUpdate ||
    "体验细节更新";

  const liveRecentItems = Object.hasOwn(payload, "recentItems")
    ? sanitizeRecentItems(payload.recentItems, 3)
    : [];
  const baseRecentItems = sanitizeRecentItems(baseConfig.recentItems, 3);
  const recentItems =
    liveRecentItems.length > 0 ? liveRecentItems : baseRecentItems;

  const firstWorkingMember = members.find((m) => m.status === "working");
  const firstWaitingMember = members.find((m) => m.status === "waiting");
  const liveHeadline =
    sanitizePublicText(payload.headline, 28) ||
    firstWorkingMember?.activity ||
    firstWaitingMember?.activity ||
    lead.activity ||
    "待机快照";

  const barMode = isAllIdle
    ? "idle"
    : workingCount > 0
      ? "working"
      : "waiting";

  const barCountText =
    barMode === "working"
      ? `${workingCount} 位协作中`
      : barMode === "waiting"
        ? `${waitingCount} 位待确认`
        : "待命中";

  const barSubText = isAllIdle
    ? rel
      ? `上次同步 ${rel}`
      : "待机快照"
    : liveHeadline;

  const syncMetaText = isAllIdle
    ? rel
      ? `待机快照 · ${rel}`
      : "待机快照"
    : rel === "刚刚"
      ? "刚刚同步"
      : `${rel}同步`;

  const syncSourceText = isAllIdle
    ? rel
      ? `待机快照 · ${rel}`
      : "待机快照"
    : rel === "刚刚"
      ? "10 分钟定时同步 · 刚刚"
      : `10 分钟定时同步 · ${rel}`;

  return {
    lead,
    members,
    recentUpdate,
    recentItems,
    isStale,
    isAllIdle,
    barMode,
    barCountText,
    barSubText,
    syncMetaText,
    syncSourceText,
    relText: rel,
    trioAvatars: pickMiniTrioAvatars(lead, members),
  };
}
