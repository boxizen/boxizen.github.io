export const VALID_AVATARS = new Set([
  "kino",
  "milo",
  "vega",
  "koda",
  "sora",
  "vera",
]);

export const VALID_STATUSES = new Set(["working", "waiting", "idle"]);

const FORBIDDEN_PROTO_KEYS = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);

export const DEFAULT_STALE_MINUTES = 30;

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
  return clean.length > maxLen ? clean.slice(0, maxLen) : clean;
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

  return {
    lead,
    members,
    recentUpdate,
    isStale,
    isAllIdle,
    barMode,
    barCountText,
    barSubText,
    syncMetaText,
    relText: rel,
    trioAvatars: pickMiniTrioAvatars(lead, members),
  };
}
