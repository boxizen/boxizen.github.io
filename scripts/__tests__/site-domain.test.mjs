import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import astroConfig, {
  DEFAULT_SITE_URL,
  resolveSiteUrl,
} from "../../astro.config.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

test("public/CNAME 存在且严格为单行 liziro.com", () => {
  const cnamePath = path.join(ROOT, "public/CNAME");
  assert.equal(fs.existsSync(cnamePath), true, "public/CNAME must exist");

  const raw = fs.readFileSync(cnamePath, "utf8");
  assert.match(
    raw,
    /^liziro\.com\n?$/,
    "public/CNAME must be a single line 'liziro.com' without protocol, path, or extra whitespace",
  );
  assert.equal(raw.trim(), "liziro.com");
});

test("astro.config.mjs 默认站点为 https://liziro.com 且保留 SITE_URL 覆盖与校验", () => {
  assert.equal(DEFAULT_SITE_URL, "https://liziro.com");
  assert.equal(resolveSiteUrl(""), "https://liziro.com");
  assert.equal(resolveSiteUrl(undefined), "https://liziro.com");
  assert.equal(resolveSiteUrl("   "), "https://liziro.com");
  assert.equal(
    resolveSiteUrl("https://preview.liziro.com/"),
    "https://preview.liziro.com",
  );
  assert.equal(
    resolveSiteUrl("https://preview.liziro.com/blog///"),
    "https://preview.liziro.com/blog",
  );

  if (!process.env.SITE_URL) {
    assert.equal(astroConfig.site, "https://liziro.com");
  }

  assert.throws(() => resolveSiteUrl("not-a-url"), /无效的 SITE_URL/);
  assert.throws(() => resolveSiteUrl("ftp://liziro.com"), /仅支持 http\/https/);
  assert.throws(
    () => resolveSiteUrl("https://user:pass@liziro.com"),
    /不允许包含凭据/,
  );
});
