/**
 * Derive safe, deduplicated external HTTPS media origins for `<link rel="preconnect">`.
 * - Strictly allows `https://` URLs with no embedded username/password credentials.
 * - Excludes origins identical to the site's own origin (no redundant same-origin preconnect).
 * - Returns `[]` when only local `/blog-assets/...` paths are used and no external
 *   `MEDIA_PUBLIC_BASE_URL` is configured (zero extra third-party connections).
 */
export function resolveMediaPreconnectOrigins({
  siteUrl,
  mediaBaseUrl,
  mediaUrls = [],
} = {}) {
  let siteOrigin = "";
  if (siteUrl instanceof URL) {
    siteOrigin = siteUrl.origin.toLowerCase();
  } else if (typeof siteUrl === "string" && siteUrl.trim()) {
    try {
      siteOrigin = new URL(siteUrl.trim()).origin.toLowerCase();
    } catch {}
  }

  const origins = [];
  const seen = new Set();

  function addCandidate(raw) {
    if (typeof raw !== "string") return;
    const trimmed = raw.trim();
    if (!trimmed || !/^https:\/\//i.test(trimmed)) return;
    if (/[\u0000-\u001f\u007f\\]/.test(trimmed)) return;
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      return;
    }
    if (parsed.protocol !== "https:") return;
    if (parsed.username || parsed.password) return;
    const origin = parsed.origin;
    const lower = origin.toLowerCase();
    if (siteOrigin && lower === siteOrigin) return;
    if (seen.has(lower)) return;
    seen.add(lower);
    origins.push(origin);
  }

  addCandidate(mediaBaseUrl);
  for (const url of mediaUrls) {
    addCandidate(url);
  }

  return origins;
}

/**
 * Collect media URLs from synced page frontmatter entries (home, gallery, works, etc.).
 */
export function collectPageMediaUrls(pages = {}) {
  const urls = [];
  const push = (value) => {
    if (typeof value === "string" && value.trim()) {
      urls.push(value.trim());
    }
  };

  const home = pages.home;
  if (home) {
    push(home.cover);
    for (const slide of home.heroSlides ?? []) {
      push(slide?.image);
    }
  }

  const gallery = pages.gallery;
  if (gallery) {
    push(gallery.cover);
    for (const photo of gallery.photos ?? []) {
      push(photo?.image);
    }
  }

  const works = pages.works;
  if (works) {
    push(works.cover);
    for (const project of works.projects ?? []) {
      push(project?.logo);
    }
    for (const item of works.items ?? []) {
      push(item?.poster);
      push(item?.video);
      push(item?.audio);
    }
  }

  for (const extra of pages.extraUrls ?? []) {
    push(extra);
  }

  return urls;
}
