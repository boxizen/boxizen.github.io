import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { check, parseBlockedTerms } from "./obsidian-sync.mjs";

export const SCHEMA_VERSION = 1;
export const DEFAULT_STALE_AFTER_MINUTES = 30;
export const DEFAULT_HEARTBEAT_MINUTES = 25;
export const GIST_FILENAME = "ai-team-status.json";
export const GIST_ID_RE = /^[a-f0-9]{16,64}$/i;
export const LEAD_ROLE_ID = "cto";
export const MEMBER_ROLE_IDS = Object.freeze(["ux", "arch", "dev", "doc", "qa"]);
export const ROLE_IDS = Object.freeze([LEAD_ROLE_ID, ...MEMBER_ROLE_IDS]);

export const ACTIVITY_PHRASES = Object.freeze({
  cto: Object.freeze({
    working: "节奏统筹",
    waiting: "方案待确认",
    idle: "节奏统筹",
  }),
  ux: Object.freeze({
    working: "交互细节打磨中",
    waiting: "视觉方案待确认",
    idle: "体验细节更新",
  }),
  arch: Object.freeze({
    working: "系统架构设计中",
    waiting: "架构方案待确认",
    idle: "工程链路优化",
  }),
  dev: Object.freeze({
    working: "前端模块构建",
    waiting: "工程方案待确认",
    idle: "前端模块构建",
  }),
  doc: Object.freeze({
    working: "内容编排润色",
    waiting: "内容细节待确认",
    idle: "内容编排润色",
  }),
  qa: Object.freeze({
    working: "全站回归质检",
    waiting: "验收结论待确认",
    idle: "全站回归质检",
  }),
});

export const RECENT_UPDATE_PHRASES = Object.freeze({
  cto: "体验细节更新",
  ux: "交互与视觉体验打磨",
  arch: "工程链路优化",
  dev: "前端模块构建与优化",
  doc: "内容编排润色",
  qa: "全站回归质检",
});

const ACTIVE_WORK_STATES = new Set([
  "running",
  "active",
  "working",
  "in_progress",
  "starting",
  "queued",
]);

const WAITING_WORK_STATES = new Set([
  "waiting",
  "needs_you",
  "blocked",
  "paused_for_input",
]);

const BUILTIN_FORBIDDEN_PATTERNS = [
  /\/Users\//i,
  new RegExp("\x65\x64\x77\x69\x69\x6e", "i"),
  /工作\s*\|/,
  new RegExp("\u4e1a\u52a1\u8bed\u4e49"),
  new RegExp("\u53cd\u9988\\s*loop", "i"),
  /晋升/,
  /个人项目/,
  /https?:\/\//i,
  /[A-Za-z]:\\/,
  /\/home\//i,
  /file:\/\//i,
  /\bbyte-/i,
  /\bcfo\b/i,
];

export function parseAllowedChats(raw) {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : String(raw).split(/[,，\r\n]+/);
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const clean = String(item ?? "").trim();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

const EXACT_ROLE_IDENTITY_MAP = new Map([
  ["cto", "cto"],
  ["bot:cto", "cto"],
  ["cto · 工作总控", "cto"],
  ["bot:cto · 工作总控", "cto"],
  ["ux", "ux"],
  ["bot:ux", "ux"],
  ["ux · 产品设计", "ux"],
  ["bot:ux · 产品设计", "ux"],
  ["arch", "arch"],
  ["bot:arch", "arch"],
  ["arch · 技术架构", "arch"],
  ["bot:arch · 技术架构", "arch"],
  ["dev", "dev"],
  ["bot:dev", "dev"],
  ["dev · 编码实现", "dev"],
  ["bot:dev · 编码实现", "dev"],
  ["doc", "doc"],
  ["bot:doc", "doc"],
  ["doc · 文档写作", "doc"],
  ["bot:doc · 文档写作", "doc"],
  ["qa", "qa"],
  ["bot:qa", "qa"],
  ["qa · 验收评审", "qa"],
  ["bot:qa · 验收评审", "qa"],
]);

const hasOwn = (obj, key) =>
  Boolean(obj) &&
  typeof key === "string" &&
  Object.prototype.hasOwnProperty.call(obj, key);

export function normalizeRoleIdentity(raw) {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(/\s+/g, " ").toLowerCase();
}

export function isExcludedBotName(name) {
  const s = normalizeRoleIdentity(name);
  if (!s) return false;
  return !EXACT_ROLE_IDENTITY_MAP.has(s);
}

export function detectRoleId(nameOrId) {
  const normalized = normalizeRoleIdentity(nameOrId);
  if (!normalized) return null;
  return EXACT_ROLE_IDENTITY_MAP.get(normalized) ?? null;
}

function getPhrase(roleId, status) {
  if (!hasOwn(ACTIVITY_PHRASES, roleId)) return "";
  const map = ACTIVITY_PHRASES[roleId];
  return hasOwn(map, status) ? map[status] : map.idle;
}

function getRecentPhrase(roleId) {
  return hasOwn(RECENT_UPDATE_PHRASES, roleId)
    ? RECENT_UPDATE_PHRASES[roleId]
    : "体验细节更新";
}

function resolveStrictWorkRole(work) {
  const explicitFields = [
    work?.role,
    work?.botName,
    work?.agentName,
    work?.source?.botName,
    work?.owner?.botName,
    work?.owner?.kind === "owner" ? null : work?.owner?.name,
    work?.owner?.role,
    work?.assignee?.botName,
    work?.assignee?.kind === "owner" ? null : work?.assignee?.name,
    work?.assignee?.role,
  ];
  let matchedRole = null;
  let sawExplicit = false;
  for (const val of explicitFields) {
    if (typeof val !== "string" || !val.trim()) continue;
    sawExplicit = true;
    const role = detectRoleId(val);
    if (!role) return null;
    if (!matchedRole) matchedRole = role;
  }
  if (sawExplicit) return matchedRole;

  return detectRoleId(work?._queriedRole);
}

function resolveStrictItemRoles(item) {
  // Validate explicit assignee fields strictly (skip human owner name only when kind === "owner")
  let assigneeRole = null;
  let sawExplicit = false;
  if (item?.assignee) {
    const assigneeFields = [
      item.assignee.botName,
      item.assignee.kind === "owner" ? null : item.assignee.name,
      item.assignee.role,
    ];
    for (const val of assigneeFields) {
      if (typeof val !== "string" || !val.trim()) continue;
      sawExplicit = true;
      const role = detectRoleId(val);
      if (!role) return null;
      if (!assigneeRole) assigneeRole = role;
    }
  }

  // Validate explicit owner fields strictly
  let ownerRole = null;
  if (item?.owner) {
    const ownerFields = [
      item.owner.botName,
      item.owner.kind === "owner" ? null : item.owner.name,
      item.owner.role,
    ];
    for (const val of ownerFields) {
      if (typeof val !== "string" || !val.trim()) continue;
      sawExplicit = true;
      const role = detectRoleId(val);
      if (!role) return null;
      if (!ownerRole) ownerRole = role;
    }
  }

  // Validate top-level explicit bot identity fields strictly
  let topRole = null;
  for (const val of [
    item?.role,
    item?.botName,
    item?.agentName,
    item?.source?.botName,
  ]) {
    if (typeof val !== "string" || !val.trim()) continue;
    sawExplicit = true;
    const role = detectRoleId(val);
    if (!role) return null;
    if (!topRole) topRole = role;
  }

  if (sawExplicit) {
    const primaryRole = assigneeRole || ownerRole || topRole;
    return primaryRole ? { primaryRole, ownerRole } : null;
  }

  const queriedRole = detectRoleId(item?._queriedRole);
  return queriedRole ? { primaryRole: queriedRole, ownerRole: null } : null;
}

function toEpochMs(value) {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value > 1e12 ? value : value > 1e9 ? value * 1000 : NaN;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return NaN;
}

function normalizeItemStatus(raw) {
  return String(raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");
}

export function collectRawFromOrca({ execFileSyncFn = execFileSync } = {}) {
  const botListRaw = execFileSyncFn("orca", ["bot", "list", "--json"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  const botListJson = JSON.parse(botListRaw);
  if (!botListJson?.ok) {
    throw Error("ORCA_BOT_LIST_FAILED");
  }
  const allBots = botListJson.result?.bots ?? [];
  const roleBots = [];
  for (const bot of allBots) {
    const roleId = detectRoleId(bot?.name || bot?.id);
    if (!roleId) continue;
    roleBots.push({ id: bot.id, name: bot.name, roleId });
  }

  const itemMap = new Map();
  const workMap = new Map();

  for (const bot of roleBots) {
    const itemsRaw = execFileSyncFn(
      "orca",
      [
        "bot",
        "item",
        "list",
        "--bot",
        String(bot.id),
        "--all",
        "--everyone",
        "--limit",
        "100",
        "--json",
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    const itemsJson = JSON.parse(itemsRaw);
    if (itemsJson?.ok && Array.isArray(itemsJson.result?.items)) {
      for (const item of itemsJson.result.items) {
        const key =
          item.uid ||
          `${bot.roleId}:${item.number ?? ""}:${item.updatedAt ?? ""}:${item.status ?? ""}`;
        if (!itemMap.has(key)) {
          itemMap.set(key, { ...item, _queriedRole: bot.roleId });
        }
      }
    }

    const worksRaw = execFileSyncFn(
      "orca",
      ["bot", "work", "list", "--bot", String(bot.id), "--json"],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    const worksJson = JSON.parse(worksRaw);
    if (worksJson?.ok && Array.isArray(worksJson.result?.items)) {
      for (const work of worksJson.result.items) {
        const key = work.id || `${bot.roleId}:${work.startedAt ?? ""}`;
        if (!workMap.has(key)) {
          workMap.set(key, { ...work, _queriedRole: bot.roleId });
        }
      }
    }
  }

  return {
    items: Array.from(itemMap.values()),
    works: Array.from(workMap.values()),
  };
}

export function assertSanitizedJson(
  jsonText,
  { blockedTerms, allowedChats = [] } = {},
) {
  if (typeof jsonText !== "string" || !jsonText.trim()) {
    throw Error("输出快照为空，已拒绝写入与上传");
  }
  if (Buffer.byteLength(jsonText, "utf8") > 4096) {
    throw Error("输出快照体积超限，已拒绝写入与上传");
  }

  const terms = parseBlockedTerms(
    blockedTerms ?? process.env.OBSIDIAN_BLOCKED_TERMS,
  );
  check(jsonText, terms);

  for (const re of BUILTIN_FORBIDDEN_PATTERNS) {
    if (re.test(jsonText)) {
      throw Error("命中内置隐私脱敏阻断规则，已中止写入与上传");
    }
  }

  const lower = jsonText.toLowerCase();
  for (const chat of parseAllowedChats(allowedChats)) {
    if (lower.includes(chat.toLowerCase())) {
      throw Error("输出快照包含群名信息，已中止写入与上传");
    }
  }
}

export function buildSanitizedSnapshot({
  items = [],
  works = [],
  allowedChats,
  blockedTerms,
  now = Date.now(),
  staleAfterMinutes = DEFAULT_STALE_AFTER_MINUTES,
} = {}) {
  // Layer 1: Fail-closed explicit chat whitelist gate
  const chats = parseAllowedChats(allowedChats);
  if (chats.length === 0) {
    throw Error(
      "未配置 AI_TEAM_ALLOWED_CHATS 白名单群名，出于隐私隔离已拒绝采集（fail-closed）",
    );
  }
  const allowedSet = new Set(chats);
  const staleWindowMs = Math.max(1, Number(staleAfterMinutes) || 30) * 60_000;

  const stateByRole = new Map(
    ROLE_IDS.map((id) => [
      id,
      {
        id,
        hasActiveWork: false,
        hasInProgressItem: false,
        hasWaitingItem: false,
        latestActivityMs: 0,
        latestDoneMs: 0,
      },
    ]),
  );

  // Process works (strict source.title exact whitelist + strict identity filter)
  for (const work of Array.isArray(works) ? works : []) {
    const sourceTitle = String(work?.source?.title ?? "").trim();
    if (!sourceTitle || !allowedSet.has(sourceTitle)) continue;

    const roleId = resolveStrictWorkRole(work);
    const roleState = roleId ? stateByRole.get(roleId) : null;
    if (!roleState) continue;

    const st = normalizeItemStatus(work?.state);
    const ts = toEpochMs(work?.updatedAt ?? work?.startedAt) || now;
    if (ACTIVE_WORK_STATES.has(st)) {
      roleState.hasActiveWork = true;
      roleState.latestActivityMs = Math.max(roleState.latestActivityMs, ts);
    } else if (WAITING_WORK_STATES.has(st)) {
      roleState.hasWaitingItem = true;
      roleState.latestActivityMs = Math.max(roleState.latestActivityMs, ts);
    }
  }

  // Process items (strict chat.title exact whitelist + strict identity filter)
  for (const item of Array.isArray(items) ? items : []) {
    const chatTitle = String(item?.chat?.title ?? "").trim();
    if (!chatTitle || !allowedSet.has(chatTitle)) continue;

    const resolved = resolveStrictItemRoles(item);
    if (!resolved) continue;
    const { primaryRole, ownerRole } = resolved;
    const primaryState = stateByRole.get(primaryRole);
    if (!primaryState) continue;

    const st = normalizeItemStatus(item?.status);
    const ts =
      toEpochMs(item?.lastActivityAt ?? item?.updatedAt ?? item?.createdAt) ||
      now;

    if (st === "in_progress" || st === "working" || st === "active") {
      primaryState.hasInProgressItem = true;
      primaryState.latestActivityMs = Math.max(
        primaryState.latestActivityMs,
        ts,
      );
      if (ownerRole === LEAD_ROLE_ID && primaryRole !== LEAD_ROLE_ID) {
        const leadState = stateByRole.get(LEAD_ROLE_ID);
        if (leadState) {
          leadState.hasInProgressItem = true;
          leadState.latestActivityMs = Math.max(leadState.latestActivityMs, ts);
        }
      }
    } else if (st === "needs_you" || st === "waiting" || st === "blocked") {
      primaryState.hasWaitingItem = true;
      primaryState.latestActivityMs = Math.max(
        primaryState.latestActivityMs,
        ts,
      );
    } else if (st === "done" || st === "completed") {
      const doneMs = toEpochMs(
        item?.closedAt ?? item?.updatedAt ?? item?.lastActivityAt,
      );
      if (Number.isFinite(doneMs) && now - doneMs <= staleWindowMs) {
        primaryState.latestDoneMs = Math.max(primaryState.latestDoneMs, doneMs);
      }
    }
  }

  // Layer 2: Pure whitelisted status & public phrase mapping (zero raw passthrough)
  const resolvedRoles = ROLE_IDS.map((id) => {
    const s = stateByRole.get(id);
    const status =
      s.hasActiveWork || s.hasInProgressItem
        ? "working"
        : s.hasWaitingItem
          ? "waiting"
          : "idle";
    return {
      id,
      status,
      activity: getPhrase(id, status),
      latestActivityMs: s.latestActivityMs,
      latestDoneMs: s.latestDoneMs,
    };
  });

  const leadEntry = resolvedRoles[0];
  const memberEntries = resolvedRoles.slice(1);

  const workingCount = resolvedRoles.filter((r) => r.status === "working").length;
  const waitingCount = resolvedRoles.filter((r) => r.status === "waiting").length;
  const activeCount = workingCount > 0 ? workingCount : waitingCount;

  const firstWorkingMember = memberEntries.find((m) => m.status === "working");
  const firstWaitingMember = memberEntries.find((m) => m.status === "waiting");
  const headline = firstWorkingMember
    ? firstWorkingMember.activity
    : firstWaitingMember
      ? firstWaitingMember.activity
      : leadEntry.status !== "idle"
        ? leadEntry.activity
        : "待机快照";

  // Derive recentUpdate purely from the most recently active/completed whitelisted role
  let recentRoleId = null;
  let recentTs = 0;
  for (const r of [...memberEntries, leadEntry]) {
    const candidateTs = Math.max(r.latestActivityMs, r.latestDoneMs);
    if (candidateTs > recentTs) {
      recentTs = candidateTs;
      recentRoleId = r.id;
    }
  }
  const recentUpdate = recentRoleId ? getRecentPhrase(recentRoleId) : "体验细节更新";

  const snapshot = {
    schemaVersion: SCHEMA_VERSION,
    updatedAt: new Date(now).toISOString(),
    staleAfterMinutes: Math.max(1, Number(staleAfterMinutes) || 30),
    activeCount,
    headline,
    recentUpdate,
    lead: {
      id: leadEntry.id,
      status: leadEntry.status,
      activity: leadEntry.activity,
    },
    members: memberEntries.map(({ id, status, activity }) => ({
      id,
      status,
      activity,
    })),
  };

  // Layer 3: Privacy & blocked-terms fail-closed verification
  const jsonText = JSON.stringify(snapshot, null, 2) + "\n";
  assertSanitizedJson(jsonText, { blockedTerms, allowedChats: chats });

  return { snapshot, jsonText };
}

export function computeSnapshotFingerprint(snapshot) {
  const canonical = {
    schemaVersion: snapshot.schemaVersion,
    staleAfterMinutes: snapshot.staleAfterMinutes,
    activeCount: snapshot.activeCount,
    headline: snapshot.headline,
    recentUpdate: snapshot.recentUpdate,
    lead: snapshot.lead,
    members: snapshot.members,
  };
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

export function shouldPushGist({
  fingerprint,
  prevState,
  now = Date.now(),
  heartbeatMinutes = DEFAULT_HEARTBEAT_MINUTES,
  force = false,
} = {}) {
  if (force) return { shouldPush: true, reason: "force" };
  if (!prevState || !prevState.fingerprint || !prevState.pushedAt) {
    return { shouldPush: true, reason: "initial" };
  }
  if (prevState.fingerprint !== fingerprint) {
    return { shouldPush: true, reason: "changed" };
  }
  const elapsedMs = now - Number(prevState.pushedAt);
  if (!Number.isFinite(elapsedMs) || elapsedMs >= heartbeatMinutes * 60_000) {
    return { shouldPush: true, reason: "heartbeat" };
  }
  return { shouldPush: false, reason: "unchanged_within_heartbeat" };
}

export function validateGistId(gistId) {
  const clean = String(gistId ?? "").trim();
  if (!GIST_ID_RE.test(clean)) {
    throw Error("AI_TEAM_GIST_ID 格式非法（仅允许 16-64 位十六进制字符）");
  }
  return clean;
}

function mapHttpErrorCode(status) {
  if (status === 401) return "GIST_HTTP_401";
  if (status === 403) return "GIST_HTTP_403";
  if (status === 404) return "GIST_HTTP_404";
  if (status === 422) return "GIST_HTTP_422";
  if (status === 429) return "GIST_HTTP_429";
  if (status >= 500 && status < 600) return "GIST_HTTP_5XX";
  return "GIST_HTTP_ERROR";
}

export async function pushSnapshotToGist({
  gistId,
  token,
  jsonText,
  fetchFn = globalThis.fetch,
  timeoutMs = 8000,
} = {}) {
  const validId = validateGistId(gistId);
  const cleanToken = String(token ?? "").trim();
  if (!cleanToken) {
    throw Error("GIST_TOKEN_MISSING");
  }
  if (typeof fetchFn !== "function") {
    throw Error("GIST_FETCH_UNAVAILABLE");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response;
  try {
    response = await fetchFn(`https://api.github.com/gists/${validId}`, {
      method: "PATCH",
      redirect: "manual",
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        "User-Agent": "boxi-ai-team-sync/1.0",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({
        files: {
          [GIST_FILENAME]: {
            content: jsonText,
          },
        },
      }),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    const code =
      err?.name === "AbortError" ? "GIST_TIMEOUT" : "GIST_NETWORK_ERROR";
    throw Error(`Gist 推送失败：${code}`);
  } finally {
    clearTimeout(timer);
  }

  if (
    response.type === "opaqueredirect" ||
    (response.status >= 300 && response.status < 400)
  ) {
    throw Error("Gist 推送失败：GIST_REDIRECT_BLOCKED");
  }
  if (!response.ok) {
    throw Error(`Gist 推送失败：${mapHttpErrorCode(response.status)}`);
  }

  return { ok: true, status: response.status };
}

function readStateFile(stateFile) {
  try {
    return JSON.parse(fs.readFileSync(stateFile, "utf8"));
  } catch {
    return null;
  }
}

function writeStateFile(stateFile, state) {
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify(state) + "\n", { mode: 0o600 });
}

export async function runStatusSync({
  allowedChats,
  blockedTerms,
  gistId,
  gistToken,
  outPath,
  stateFile = path.join(os.tmpdir(), "boxi-ai-team-sync-state.json"),
  dryRun = false,
  force = false,
  now = Date.now(),
  staleAfterMinutes = DEFAULT_STALE_AFTER_MINUTES,
  heartbeatMinutes = DEFAULT_HEARTBEAT_MINUTES,
  collectFn = collectRawFromOrca,
  fetchFn = globalThis.fetch,
} = {}) {
  // Check Layer 1 before even invoking Orca CLI
  const chats = parseAllowedChats(allowedChats);
  if (chats.length === 0) {
    throw Error(
      "未配置 AI_TEAM_ALLOWED_CHATS 白名单群名，出于隐私隔离已拒绝采集（fail-closed）",
    );
  }

  const raw = await collectFn();
  const { snapshot, jsonText } = buildSanitizedSnapshot({
    items: raw?.items ?? [],
    works: raw?.works ?? [],
    allowedChats: chats,
    blockedTerms,
    now,
    staleAfterMinutes,
  });

  const fingerprint = computeSnapshotFingerprint(snapshot);
  const result = {
    snapshot,
    jsonText,
    fingerprint,
    wroteLocal: false,
    pushedGist: false,
    pushReason: "not_configured",
  };

  if (!dryRun && outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const tmp = `${outPath}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, jsonText, "utf8");
    fs.renameSync(tmp, outPath);
    result.wroteLocal = true;
  }

  const hasGistConfig =
    Boolean(String(gistId ?? "").trim()) &&
    Boolean(String(gistToken ?? "").trim());

  if (hasGistConfig) {
    validateGistId(gistId);
    const prevState = readStateFile(stateFile);
    const decision = shouldPushGist({
      fingerprint,
      prevState,
      now,
      heartbeatMinutes,
      force,
    });
    result.pushReason = decision.reason;

    if (!dryRun && decision.shouldPush) {
      await pushSnapshotToGist({
        gistId,
        token: gistToken,
        jsonText,
        fetchFn,
      });
      writeStateFile(stateFile, { fingerprint, pushedAt: now });
      result.pushedGist = true;
    }
  }

  return result;
}
