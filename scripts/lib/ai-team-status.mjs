import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { check, parseBlockedTerms } from "./obsidian-sync.mjs";

export const SCHEMA_VERSION = 1;
export const DEFAULT_STALE_AFTER_MINUTES = 30;
export const DEFAULT_HEARTBEAT_MINUTES = 20;
export const MAX_RECENT_ITEMS = 3;
export const MAX_RECENT_ITEM_TITLE_LEN = 28;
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

const SENSITIVE_CONTENT_PATTERNS = [
  // Email addresses
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i,
  // URLs, www domains, and local filesystem paths
  /https?:\/\//i,
  /file:\/\//i,
  /(?:^|[^a-z0-9])www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+/i,
  /(?:^|[\s(（【\[])(?:~\/|\/(?:Users|home|var|etc|tmp|opt|Library|Volumes)\/|[A-Za-z]:\\)/,
  /\/Users\//i,
  /\/home\//i,
  /[A-Za-z]:\\/,
  // Git paths / worktrees
  /(?:^|[\s/])\.git(?:\/|\b)|git@[\w.-]+:|[\w.-]+\.git\b|\/worktrees?\//i,
  // API keys, tokens, credentials, hex hashes & high-entropy mixed tokens (>= 18 chars)
  /(?:^|[^a-z0-9])(?:sk|pk|rk|ghp|gho|ghu|ghs|ghr|glpat|xox[baprs]|akid|akia)[-_]?[a-z0-9_-]{6,}/i,
  /github_pat_[a-z0-9_]+/i,
  /\b(?:bearer|token|secret|apikey|api[_-]?key|passwd|password)\b/i,
  /\b[a-f0-9]{24,}\b/i,
  /(?<![A-Za-z0-9._+/=-])(?=[A-Za-z0-9._+/=-]{18,}(?![A-Za-z0-9._+/=-]))(?=[A-Za-z0-9._+/=-]*[A-Za-z])(?=[A-Za-z0-9._+/=-]*[0-9_+/=-])[A-Za-z0-9._+/=-]{18,}/,
  // Excluded internal bots, mirror teams & non-public roles (matches even when adjacent to CJK)
  /(?:^|[^a-z0-9])(?:byte-[a-z0-9_-]*|b-[a-z0-9_-]+|cfo|coo)(?=$|[^a-z0-9])/i,
  /财务管家|生活总管|镜像团队/,
  // Phone numbers (11-digit mobile) & 18-digit ID numbers
  /(?<!\d)1[3-9]\d{9}(?!\d)/,
  /(?<!\d)\d{17}[\dXx](?!\d)/,
  // Financial amounts & personal asset/income/account privacy (fail-closed)
  /(?:\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:万|亿|千|百|[kmb])?\s*(?:元|块|(?:rmb|cny|usd|hkd|eur|gbp|jpy)(?![a-z])|\$|¥|￥|€|£)/i,
  /(?:¥|￥|\$|€|£|(?<![a-z])(?:hk\$|us\$|rmb|cny|usd|hkd|eur|gbp|jpy))\s*\d+(?:,\d{3})*(?:\.\d+)?(?:\s*[万亿千百kKmMbB])?/i,
  /(?:\d+(?:,\d{3})*(?:\.\d+)?)\s*[万亿]/,
  /持仓|净值明细|账户余额|余额明细|资产余额|总资产|净资产|工资|薪资|薪酬|年终奖|月薪|年薪|房贷|车贷|负债|还贷|贷款余额|银行卡|储蓄卡|信用卡|身份证|护照号|券商账号|证券账号|资金账号|交易密码|实盘明细|盈亏明细/,
  // Internal/private indicators
  new RegExp("\x65\x64\x77\x69\x69\x6e", "i"),
  /工作\s*\|/,
  new RegExp("\u4e1a\u52a1\u8bed\u4e49"),
  new RegExp("\u53cd\u9988\\s*loop", "i"),
  /晋升/,
];

const BUILTIN_FORBIDDEN_PATTERNS = [
  ...SENSITIVE_CONTENT_PATTERNS,
  /个人项目/,
];

const ITEM_PREFIX_PATTERNS = [
  /^[\[【][^\]】]{1,24}[\]】]\s*/,
  /^(?:item\s*#?\d+|#\d+)\s*[:：\-—·.]*\s*/i,
  /^(?:开启)?(?:个人主页|个人博客|个人站点|个人项目|个人网站|主站)\s*(?:v\d+(?:\.\d+)*(?:-[a-z0-9]+)?)?\s*[:：\-—·|/]*\s*/i,
  /^个人\s*(?:v\d+(?:\.\d+)*(?:-[a-z0-9]+)?\s*[:：\-—·|/]*|[:：\-—·|/]+)\s*/i,
  /^v\d+(?:\.\d+)+(?:-[a-z0-9]+)?\s*[:：\-—·|/]*\s*/i,
  /^(?:P[0-3]|T\d+)\s*[:：\-—·.]\s*/i,
];

const OPEN_TO_CLOSE_BRACKET = Object.freeze({
  "《": "》",
  "（": "）",
  "(": ")",
  "「": "」",
  "【": "】",
});

const CLOSE_TO_OPEN_BRACKET = Object.freeze({
  "》": "《",
  "）": "（",
  ")": "(",
  "」": "「",
  "】": "【",
});

const CLAUSE_SEP_RE = /^[、，,；;：—–]$/;
const ASCII_TOKEN_CHAR_RE = /^[A-Za-z0-9._-]$/;
const TRAILING_CONNECTOR_RE = /[\s:：\-—–·|/、，,;；与及和]+$/g;

function getUnclosedBrackets(chars, endIdx) {
  const stack = [];
  for (let i = 0; i < endIdx && i < chars.length; i++) {
    const ch = chars[i];
    if (Object.hasOwn(OPEN_TO_CLOSE_BRACKET, ch)) {
      stack.push({ ch, idx: i });
    } else if (Object.hasOwn(CLOSE_TO_OPEN_BRACKET, ch)) {
      const expectedOpen = CLOSE_TO_OPEN_BRACKET[ch];
      for (let j = stack.length - 1; j >= 0; j--) {
        if (stack[j].ch === expectedOpen) {
          stack.splice(j, 1);
          break;
        }
      }
    }
  }
  return stack;
}

function smartTruncateTitle(text, maxLen = MAX_RECENT_ITEM_TITLE_LEN) {
  const chars = Array.from(text);

  // Guard all title lengths (including <= maxLen) against unclosed brackets/book-title marks
  if (chars.length <= maxLen) {
    const shortUnclosed = getUnclosedBrackets(chars, chars.length);
    if (shortUnclosed.length === 0) return text;
    return chars
      .slice(0, shortUnclosed[0].idx)
      .join("")
      .replace(TRAILING_CONNECTOR_RE, "")
      .trim();
  }

  // 1. Prefer cutting cleanly at the last top-level clause separator within [10..maxLen]
  let depth = 0;
  let lastClauseSep = -1;
  const searchEnd = Math.min(maxLen, chars.length - 1);
  for (let i = 0; i <= searchEnd; i++) {
    const ch = chars[i];
    if (Object.hasOwn(OPEN_TO_CLOSE_BRACKET, ch)) {
      depth += 1;
      continue;
    }
    if (Object.hasOwn(CLOSE_TO_OPEN_BRACKET, ch)) {
      depth = Math.max(0, depth - 1);
      continue;
    }
    if (depth === 0 && i >= 10 && i <= maxLen) {
      const isColonSep = ch === ":" && i + 1 < chars.length && /\s/.test(chars[i + 1]);
      if (CLAUSE_SEP_RE.test(ch) || isColonSep) {
        lastClauseSep = i;
      }
    }
  }

  let cut = maxLen;
  if (lastClauseSep >= 10) {
    cut = lastClauseSep;
  } else if (
    cut < chars.length &&
    ASCII_TOKEN_CHAR_RE.test(chars[cut - 1]) &&
    ASCII_TOKEN_CHAR_RE.test(chars[cut])
  ) {
    // 2. Avoid splitting contiguous ASCII word/number tokens
    let back = cut;
    while (back > 0 && ASCII_TOKEN_CHAR_RE.test(chars[back - 1])) {
      back -= 1;
    }
    if (back >= 2) {
      cut = back;
    }
  }

  // 3. Never leave unclosed brackets/book-title marks, and never exceed maxLen
  const unclosed = getUnclosedBrackets(chars, cut);
  if (unclosed.length > 0) {
    const top = unclosed[unclosed.length - 1];
    if (
      unclosed.length === 1 &&
      cut + 1 <= maxLen &&
      cut < chars.length &&
      chars[cut] === OPEN_TO_CLOSE_BRACKET[top.ch]
    ) {
      cut += 1;
    } else {
      cut = unclosed[0].idx;
    }
  }

  let result = chars.slice(0, cut).join("").replace(TRAILING_CONNECTOR_RE, "").trim();

  // Final guard against any trailing unclosed bracket after connector cleanup
  const finalChars = Array.from(result);
  const residual = getUnclosedBrackets(finalChars, finalChars.length);
  if (residual.length > 0) {
    result = finalChars
      .slice(0, residual[0].idx)
      .join("")
      .replace(TRAILING_CONNECTOR_RE, "")
      .trim();
  }

  return result;
}

const ITEM_SUFFIX_PATTERNS = [
  /\s*[（(][^）)]*(?:UX|UI|QA|CTO|PMO|Arch|Dev|Doc|设计稿|交互设计|视觉设计|方案评审|研发实施|工程实现|独立验收|回归测试|验收|单测|开发|联调)[^）)]*[）)]\s*$/i,
  /(?:[\s\-—·/+|、与及和]+(?:UX\s*设计|UI\s*设计|视觉设计|交互设计|技术方案|架构设计|方案评审|工程实现|研发实现|编码实现|研发与验收|独立验收|QA\s*验收|回归质检|联调测试|联调))+\s*$/i,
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
  ["pmo", "cto"],
  ["bot:pmo", "cto"],
  ["pmo · 工作统筹", "cto"],
  ["bot:pmo · 工作统筹", "cto"],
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

export function resolveBlockedTermsFromEnv(env = process.env, localEnv = {}) {
  const merged = [];
  for (const src of [
    env?.OBSIDIAN_BLOCKED_TERMS,
    localEnv?.OBSIDIAN_BLOCKED_TERMS,
    env?.PRIVACY_BLOCKLIST,
    localEnv?.PRIVACY_BLOCKLIST,
  ]) {
    for (const term of parseBlockedTerms(src)) {
      merged.push(term);
    }
  }
  return parseBlockedTerms(merged);
}

function resolveExplicitBlocklist(blockedTerms, privacyBlocklist) {
  return parseBlockedTerms([
    ...parseBlockedTerms(blockedTerms),
    ...parseBlockedTerms(privacyBlocklist),
  ]);
}

function containsSensitiveText(text, terms, allowedChats = []) {
  if (typeof text !== "string" || !text) return false;
  const lower = text.toLowerCase();
  for (const term of terms) {
    if (lower.includes(term.toLowerCase())) return true;
  }
  for (const re of SENSITIVE_CONTENT_PATTERNS) {
    if (re.test(text)) return true;
  }
  for (const chat of allowedChats) {
    if (chat && lower.includes(chat.toLowerCase())) return true;
  }
  return false;
}

function itemRecordHasSensitiveContent(item, terms, allowedChats) {
  const fields = [
    item?.title,
    item?.summary,
    item?.description,
    item?.note,
    item?.notes,
    ...(Array.isArray(item?.tags) ? item.tags : []),
  ];
  for (const val of fields) {
    if (typeof val === "string" && containsSensitiveText(val, terms, allowedChats)) {
      return true;
    }
  }
  return false;
}

export function sanitizePublicItemTitle(
  rawTitle,
  blockedTerms,
  { allowedChats = [], fallback = "站点体验与能力更新", privacyBlocklist } = {},
) {
  // Dual-layer fail-closed: require explicit non-empty privacy blocklist before emitting any dynamic title
  const terms = resolveExplicitBlocklist(blockedTerms, privacyBlocklist);
  if (terms.length === 0) return null;

  if (typeof rawTitle !== "string") return null;
  const normalized = rawTitle
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!normalized) return null;

  const chats = parseAllowedChats(allowedChats);

  // Layer A: Drop immediately if raw title hits any blocked term, chat name, or structured sensitive pattern
  if (containsSensitiveText(normalized, terms, chats)) {
    return null;
  }

  // Layer B: Strip internal prefixes, version noise, defensive labels & internal process suffixes
  let cleaned = normalized.replace(/[<>]/g, "").trim();
  for (let pass = 0; pass < 4; pass++) {
    const before = cleaned;
    for (const re of ITEM_PREFIX_PATTERNS) {
      cleaned = cleaned.replace(re, "");
    }
    for (const re of ITEM_SUFFIX_PATTERNS) {
      cleaned = cleaned.replace(re, "");
    }
    cleaned = cleaned
      .replace(/个人项目/g, "")
      .replace(/^[\s:：\-—·|/、，,]+|[\s:：\-—·|/、，,]+$/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (cleaned === before) break;
  }

  cleaned = smartTruncateTitle(cleaned, MAX_RECENT_ITEM_TITLE_LEN);

  if (Array.from(cleaned).length < 2) {
    cleaned = String(fallback || "站点体验与能力更新").trim();
  }

  // Layer C: Final safety check on sanitized output (fail-closed)
  if (
    !cleaned ||
    containsSensitiveText(cleaned, terms, chats) ||
    /个人项目/.test(cleaned)
  ) {
    return null;
  }

  return cleaned;
}

function mapPublicItemStatus(normalizedStatus) {
  if (
    normalizedStatus === "in_progress" ||
    normalizedStatus === "working" ||
    normalizedStatus === "active"
  ) {
    return { status: "working", statusLabel: "推进中" };
  }
  if (normalizedStatus === "needs_you") {
    return { status: "waiting", statusLabel: "待确认" };
  }
  if (normalizedStatus === "waiting" || normalizedStatus === "blocked") {
    return { status: "waiting", statusLabel: "等待中" };
  }
  if (normalizedStatus === "done" || normalizedStatus === "completed") {
    return { status: "done", statusLabel: "已上线" };
  }
  return null;
}

function formatMonthDayCST(epochMs) {
  const safeMs = Number.isFinite(epochMs) ? epochMs : Date.now();
  const shifted = new Date(safeMs + 8 * 60 * 60_000);
  const mm = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(shifted.getUTCDate()).padStart(2, "0");
  return `${mm}.${dd}`;
}

function orderRoles(roleSet) {
  return ROLE_IDS.filter((id) => roleSet.has(id));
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
  const involved = new Set();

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
      involved.add(role);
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
      involved.add(role);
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
    involved.add(role);
    if (!topRole) topRole = role;
  }

  // Optional explicit roles array: strictly whitelist-only (reject unknown/excluded bot names)
  if (Array.isArray(item?.roles)) {
    for (const val of item.roles) {
      if (typeof val !== "string" || !val.trim()) continue;
      const role = detectRoleId(val);
      if (!role) return null;
      involved.add(role);
    }
  }

  if (sawExplicit) {
    const primaryRole = assigneeRole || ownerRole || topRole;
    return primaryRole
      ? { primaryRole, ownerRole, roles: orderRoles(involved) }
      : null;
  }

  const queriedRole = detectRoleId(item?._queriedRole);
  if (!queriedRole) return null;
  involved.add(queriedRole);
  return {
    primaryRole: queriedRole,
    ownerRole: null,
    roles: orderRoles(involved),
  };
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

export function extractRecentItems({
  items = [],
  allowedChats,
  blockedTerms,
  privacyBlocklist,
  now = Date.now(),
  maxItems = MAX_RECENT_ITEMS,
} = {}) {
  const chats = parseAllowedChats(allowedChats);
  const terms = resolveExplicitBlocklist(blockedTerms, privacyBlocklist);
  // Strict Fail-Closed: without explicit non-empty chat whitelist AND privacy blocklist, emit zero dynamic items
  if (chats.length === 0 || terms.length === 0) {
    return [];
  }
  const allowedSet = new Set(chats);
  const candidates = [];

  for (const item of Array.isArray(items) ? items : []) {
    const chatTitle = String(item?.chat?.title ?? "").trim();
    if (!chatTitle || !allowedSet.has(chatTitle)) continue;

    const resolved = resolveStrictItemRoles(item);
    if (!resolved) continue;
    const { primaryRole, roles } = resolved;

    const st = normalizeItemStatus(item?.status);
    const publicStatus = mapPublicItemStatus(st);
    if (
      !publicStatus ||
      typeof item?.title !== "string" ||
      !item.title.trim() ||
      itemRecordHasSensitiveContent(item, terms, chats)
    ) {
      continue;
    }

    const safeTitle = sanitizePublicItemTitle(item.title, terms, {
      allowedChats: chats,
      fallback: getRecentPhrase(primaryRole),
    });
    if (!safeTitle) continue;

    const ts =
      st === "done" || st === "completed"
        ? toEpochMs(
            item?.closedAt ??
              item?.updatedAt ??
              item?.lastActivityAt ??
              item?.createdAt,
          ) || now
        : toEpochMs(
            item?.lastActivityAt ??
              item?.updatedAt ??
              item?.closedAt ??
              item?.createdAt,
          ) || now;

    candidates.push({
      ts,
      date: formatMonthDayCST(ts),
      title: safeTitle,
      status: publicStatus.status,
      statusLabel: publicStatus.statusLabel,
      roles,
    });
  }

  candidates.sort((a, b) => b.ts - a.ts);
  const cap = Math.max(0, Number(maxItems) || MAX_RECENT_ITEMS);
  const recentItems = [];
  const byTitle = new Map();

  for (const cand of candidates) {
    const existing = byTitle.get(cand.title);
    if (existing) {
      existing.roles = orderRoles(new Set([...existing.roles, ...cand.roles]));
      continue;
    }
    if (recentItems.length >= cap) continue;
    const entry = {
      date: cand.date,
      title: cand.title,
      status: cand.status,
      statusLabel: cand.statusLabel,
      roles: cand.roles,
    };
    byTitle.set(cand.title, entry);
    recentItems.push(entry);
  }

  return recentItems;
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
  { blockedTerms, privacyBlocklist, allowedChats = [] } = {},
) {
  if (typeof jsonText !== "string" || !jsonText.trim()) {
    throw Error("输出快照为空，已拒绝写入与上传");
  }
  if (Buffer.byteLength(jsonText, "utf8") > 4096) {
    throw Error("输出快照体积超限，已拒绝写入与上传");
  }

  const terms = parseBlockedTerms(
    blockedTerms ??
      privacyBlocklist ??
      process.env.OBSIDIAN_BLOCKED_TERMS ??
      process.env.PRIVACY_BLOCKLIST,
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
  privacyBlocklist,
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
  const terms = resolveExplicitBlocklist(blockedTerms, privacyBlocklist);
  const recentItemsEnabled = terms.length > 0;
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
      toEpochMs(
        item?.lastActivityAt ??
          item?.updatedAt ??
          item?.closedAt ??
          item?.createdAt,
      ) || now;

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

  // Dual-layer fail-closed dynamic recentItems extraction (only when privacy blocklist is non-empty)
  const recentItems = recentItemsEnabled
    ? extractRecentItems({
        items,
        allowedChats: chats,
        blockedTerms: terms,
        now,
      })
    : [];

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
    recentItems,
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
  assertSanitizedJson(jsonText, { blockedTerms: terms, allowedChats: chats });

  return { snapshot, jsonText, recentItemsEnabled };
}

export const buildSanitizedStatus = buildSanitizedSnapshot;

export function computeSnapshotFingerprint(snapshot) {
  const canonical = {
    schemaVersion: snapshot.schemaVersion,
    staleAfterMinutes: snapshot.staleAfterMinutes,
    activeCount: snapshot.activeCount,
    headline: snapshot.headline,
    recentUpdate: snapshot.recentUpdate,
    recentItems: snapshot.recentItems ?? [],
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
  privacyBlocklist,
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
  const { snapshot, jsonText, recentItemsEnabled } = buildSanitizedSnapshot({
    items: raw?.items ?? [],
    works: raw?.works ?? [],
    allowedChats: chats,
    blockedTerms,
    privacyBlocklist,
    now,
    staleAfterMinutes,
  });

  const fingerprint = computeSnapshotFingerprint(snapshot);
  const result = {
    snapshot,
    jsonText,
    fingerprint,
    recentItemsEnabled,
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
