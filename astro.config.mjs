import fs from "node:fs";
import path from "node:path";

function hasRealContent(rootDir) {
  for (const group of ["posts", "trips", "projects", "takes"]) {
    const dir = path.join(rootDir, "src/content", group);
    if (!fs.existsSync(dir)) continue;
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".md"));
    if (files.length > 0) return true;
  }
  return false;
}

export const DEFAULT_SITE_URL = "https://liziro.com";

export function resolveSiteUrl(raw = process.env.SITE_URL) {
  const value = String(raw ?? "").trim();
  if (!value) return DEFAULT_SITE_URL;
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw Error(`无效的 SITE_URL：${value}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw Error(`SITE_URL 仅支持 http/https 协议：${value}`);
  }
  if (parsed.username || parsed.password) {
    throw Error(`SITE_URL 不允许包含凭据：${value}`);
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, "");
}

export default {
  site: resolveSiteUrl(),
  output: "static",
  integrations: [
    {
      name: "public-scope",
      hooks: {
        "astro:build:done": ({ dir, pages }) => {
          const isPreview =
            process.env.PUBLIC_PREVIEW_ALL === "true" ||
            process.env.PUBLIC_PREVIEW_SECTIONS === "true";
          if (isPreview) return;

          const outDir = dir.pathname;
          const htmlFiles = [];
          function collectHtml(current) {
            for (const entry of fs.readdirSync(current, {
              withFileTypes: true,
            })) {
              const full = path.join(current, entry.name);
              if (entry.isDirectory()) collectHtml(full);
              else if (entry.name.endsWith(".html")) htmlFiles.push(full);
            }
          }
          collectHtml(outDir);
          const html = htmlFiles
            .map((file) => fs.readFileSync(file, "utf8"))
            .join("\n");

          if (/本地预览样例|PREVIEW SAMPLE/.test(html)) {
            throw Error("生产页面包含预览样例标记");
          }

          if (!hasRealContent(process.cwd())) {
            if (
              pages.length !== 2 ||
              /href=["']\/(posts|trips|projects|takes)\b/.test(html)
            ) {
              throw Error("生产页面包含未发布的扩展栏目路由");
            }
          }

          const assets = new URL("blog-assets/", dir);
          if (fs.existsSync(assets)) {
            for (const name of fs.readdirSync(assets)) {
              if (!html.includes("/blog-assets/" + name)) {
                fs.unlinkSync(new URL(name, assets));
              }
            }
          }
        },
      },
    },
  ],
};
