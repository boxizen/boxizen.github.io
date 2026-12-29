import { readFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
import {
  resolveBlockedTermsFromEnv,
  runStatusSync,
} from "./lib/ai-team-status.mjs";

function readLocalEnv(envPath) {
  try {
    return parseEnv(readFileSync(envPath, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return {};
  }
}

function getArgValue(args, flag) {
  const idx = args.indexOf(flag);
  if (idx < 0) return undefined;
  const val = args[idx + 1];
  if (!val || val.startsWith("--")) return undefined;
  return val;
}

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const force = args.includes("--force");
const repoRoot = fileURLToPath(new URL("../", import.meta.url));
const envFlag = getArgValue(args, "--env-file");
const envPath = envFlag
  ? path.resolve(repoRoot, envFlag)
  : path.join(repoRoot, ".env.local");
const localEnv = readLocalEnv(envPath);
const outFlag = getArgValue(args, "--out");
const outPath = outFlag
  ? path.resolve(repoRoot, outFlag)
  : path.join(repoRoot, "public", "data", "ai-team-status.json");

const allowedChats =
  process.env.AI_TEAM_ALLOWED_CHATS ?? localEnv.AI_TEAM_ALLOWED_CHATS;
const blockedTerms = resolveBlockedTermsFromEnv(process.env, localEnv);
const gistId = process.env.AI_TEAM_GIST_ID ?? localEnv.AI_TEAM_GIST_ID;
const gistToken = process.env.AI_TEAM_GIST_TOKEN ?? localEnv.AI_TEAM_GIST_TOKEN;

try {
  const res = await runStatusSync({
    allowedChats,
    blockedTerms,
    gistId,
    gistToken,
    outPath,
    dryRun,
    force,
  });

  if (!res.recentItemsEnabled) {
    console.warn(
      "[ai-team-sync] 提示：未配置隐私阻断词（OBSIDIAN_BLOCKED_TERMS / PRIVACY_BLOCKLIST），已自动关闭动态近期事项提取（fail-closed，前端回退 Obsidian SSR 事项）。",
    );
  }

  if (dryRun) {
    console.log(res.jsonText.trim());
    console.log(
      `[dry-run] 指纹 ${res.fingerprint.slice(0, 12)} · 近期事项 ${res.snapshot.recentItems?.length ?? 0} 条 · Gist 策略: ${res.pushReason}`,
    );
  } else {
    const parts = [
      `活跃 ${res.snapshot.activeCount}`,
      `摘要「${res.snapshot.headline}」`,
      `近期事项 ${res.snapshot.recentItems?.length ?? 0} 条`,
      res.wroteLocal ? `本地快照已更新` : `跳过本地写入`,
      res.pushedGist
        ? `Gist 已推送（${res.pushReason}）`
        : `Gist 未推送（${res.pushReason}）`,
    ];
    console.log(`[ai-team-sync] ${parts.join(" · ")}`);
  }
} catch (err) {
  const safeMsg = String(err?.message || "SYNC_FAILED");
  console.error(`[ai-team-sync] 失败：${safeMsg}`);
  process.exit(1);
}
