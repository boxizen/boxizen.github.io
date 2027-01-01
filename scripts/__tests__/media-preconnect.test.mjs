import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  collectPageMediaUrls,
  resolveMediaPreconnectOrigins,
} from "../../src/lib/media-preconnect.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));

test("media-preconnect：本地媒体模式零输出，外置独立 HTTPS 源自动去重输出 preconnect", () => {
  // 1. Local mode (only /blog-assets/... and no MEDIA_PUBLIC_BASE_URL) -> zero preconnects
  const localUrls = collectPageMediaUrls({
    home: { heroSlides: [{ image: "/blog-assets/hero.webp" }] },
    gallery: { photos: [{ image: "/blog-assets/g1.webp" }] },
    works: {
      projects: [{ logo: "/blog-assets/logo.webp" }],
      items: [
        {
          poster: "/blog-assets/p1.webp",
          video: "/blog-assets/v1.mp4",
        },
      ],
    },
  });
  assert.deepEqual(
    resolveMediaPreconnectOrigins({
      siteUrl: "https://liziro.com",
      mediaBaseUrl: "",
      mediaUrls: localUrls,
    }),
    [],
  );

  // 2. Synced content referencing https://media.liziro.com (even without env var in CI) -> outputs preconnect
  const remoteUrls = collectPageMediaUrls({
    home: {
      heroSlides: [
        { image: "https://media.liziro.com/blog-assets/hero.webp" },
      ],
    },
    works: {
      projects: [
        { logo: "https://media.liziro.com/blog-assets/onepoint.webp" },
      ],
      items: [
        {
          poster: "https://media.liziro.com/blog-assets/p1.webp",
          video: "https://media.liziro.com/blog-assets/v1.mp4",
        },
      ],
    },
  });
  assert.deepEqual(
    resolveMediaPreconnectOrigins({
      siteUrl: "https://liziro.com",
      mediaBaseUrl: undefined,
      mediaUrls: remoteUrls,
    }),
    ["https://media.liziro.com"],
  );

  // 3. MEDIA_PUBLIC_BASE_URL configured + deduplicated with content URLs
  assert.deepEqual(
    resolveMediaPreconnectOrigins({
      siteUrl: new URL("https://liziro.com"),
      mediaBaseUrl: "https://media.liziro.com/blog-assets/",
      mediaUrls: remoteUrls,
    }),
    ["https://media.liziro.com"],
  );

  // 4. Same-origin media URLs produce zero redundant preconnects
  assert.deepEqual(
    resolveMediaPreconnectOrigins({
      siteUrl: "https://liziro.com",
      mediaBaseUrl: "https://liziro.com/media",
      mediaUrls: ["https://LIZIRO.COM/blog-assets/hero.webp"],
    }),
    [],
  );

  // 5. Rejects non-HTTPS (http://, javascript:, data:) and credentialed URLs
  assert.deepEqual(
    resolveMediaPreconnectOrigins({
      siteUrl: "https://liziro.com",
      mediaBaseUrl: "http://media.liziro.com",
      mediaUrls: [
        "javascript:alert(1)",
        "data:image/webp;base64,AAAA",
        "https://user:pass@media.liziro.com/blog-assets/a.webp",
        "http://insecure.example.com/a.webp",
      ],
    }),
    [],
  );
});

test("StudioLayout.astro 条件渲染 preconnect 标签", () => {
  const layoutSrc = fs.readFileSync(
    path.join(ROOT, "src/layouts/StudioLayout.astro"),
    "utf8",
  );
  assert.match(layoutSrc, /resolveMediaPreconnectOrigins/);
  assert.match(layoutSrc, /<link\s+rel="preconnect"\s+href=\{origin\}\s+crossorigin\s*\/>/);
});
