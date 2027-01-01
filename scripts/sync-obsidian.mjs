import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
import { sync } from "./lib/obsidian-sync.mjs";

function readLocalEnv() {
  try {
    return parseEnv(
      readFileSync(new URL("../.env.local", import.meta.url), "utf8"),
    );
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    return {};
  }
}

const localEnv = readLocalEnv();
const args = process.argv.slice(2);
const flag = args.indexOf("--source");
const source =
  flag >= 0
    ? args[flag + 1]
    : process.env.OBSIDIAN_BLOG_DIR || localEnv.OBSIDIAN_BLOG_DIR;
if (!source?.trim() || source.startsWith("--")) {
  console.error(
    "请传入 --source <公开博客目录>，或在环境变量或仓库根目录 .env.local 中配置 OBSIDIAN_BLOG_DIR。",
  );
  process.exit(1);
}
const blockedTerms =
  process.env.OBSIDIAN_BLOCKED_TERMS ?? localEnv.OBSIDIAN_BLOCKED_TERMS;
const mergedEnv = { ...localEnv, ...process.env };
const dry = process.argv.includes("--dry-run");
const { errors, events } = await sync({
  source,
  dest: fileURLToPath(new URL("../", import.meta.url)),
  dry,
  blockedTerms,
  s3: mergedEnv,
});
events.forEach((e) => console.log(e));
errors.forEach((e) => console.error("拦截", e));
console.log(dry ? "预览" : "同步", "安全错误", errors.length);
if (errors.length) process.exitCode = 1;
