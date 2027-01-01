import { createHash, createHmac } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const DEFAULT_S3_PREFIX = "blog-assets";
export const IMMUTABLE_CACHE_CONTROL = "public, max-age=31536000, immutable";
export const EMPTY_SHA256_HEX =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

const MIME_BY_EXT = {
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
};

export function contentTypeForPath(filePathOrExt) {
  const ext = String(filePathOrExt || "").startsWith(".")
    ? String(filePathOrExt).toLowerCase()
    : path.extname(String(filePathOrExt || "")).toLowerCase();
  return MIME_BY_EXT[ext] ?? "application/octet-stream";
}

function sha256Hex(data) {
  return createHash("sha256").update(data).digest("hex");
}

function hmac(key, data) {
  return createHmac("sha256", key).update(data, "utf8").digest();
}

function hmacHex(key, data) {
  return createHmac("sha256", key).update(data, "utf8").digest("hex");
}

// Strict RFC 3986 encoding required by AWS Signature Version 4.
export function encodeRfc3986(value) {
  return encodeURIComponent(String(value)).replace(
    /[!'()*]/g,
    (ch) => "%" + ch.charCodeAt(0).toString(16).toUpperCase(),
  );
}

export function encodeS3Key(key) {
  return String(key)
    .split("/")
    .filter((seg) => seg.length > 0)
    .map(encodeRfc3986)
    .join("/");
}

function parseOptionalBool(value) {
  if (value === undefined || value === null || value === "") return undefined;
  if (typeof value === "boolean") return value;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  return undefined;
}

function normalizeUrl(raw, fieldName, { httpsOnly = false } = {}) {
  const value = String(raw ?? "").trim();
  if (!value) return null;
  if (/[\u0000-\u001f\u007f\\]/.test(value)) {
    throw Error(`S3 配置项 ${fieldName} 包含非法字符`);
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw Error(`S3 配置项 ${fieldName} 不是合法的 URL`);
  }
  if (httpsOnly) {
    if (parsed.protocol !== "https:") {
      throw Error(`S3 配置项 ${fieldName} 仅支持 https:// 协议`);
    }
  } else if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw Error(`S3 配置项 ${fieldName} 仅支持 http/https 协议`);
  }
  if (parsed.username || parsed.password) {
    throw Error(`S3 配置项 ${fieldName} 不允许包含用户信息凭据`);
  }
  return parsed;
}

function normalizePrefix(raw) {
  if (raw === undefined || raw === null) return DEFAULT_S3_PREFIX;
  const trimmed = String(raw).trim().replace(/^\/+|\/+$/g, "");
  if (!trimmed) return DEFAULT_S3_PREFIX;
  if (trimmed.includes("\\") || trimmed.split("/").some((p) => p === "..")) {
    throw Error("S3 配置项 MEDIA_S3_PREFIX 包含非法路径片段");
  }
  return trimmed;
}

function pickField(input, camelKey, envKey) {
  if (input && Object.prototype.hasOwnProperty.call(input, camelKey)) {
    return input[camelKey];
  }
  if (input && Object.prototype.hasOwnProperty.call(input, envKey)) {
    return input[envKey];
  }
  return undefined;
}

/**
 * Resolve & validate S3/COS/R2/TOS/OSS media upload configuration.
 * Returns `null` when S3 mode is disabled (MEDIA_S3_BUCKET not configured).
 * Throws a sanitized Error (never containing secrets) when partially/invalidly configured.
 */
export function resolveS3MediaConfig(input) {
  if (input === null || input === false) return null;
  if (!input || typeof input !== "object") return null;

  const bucket = String(
    pickField(input, "bucket", "MEDIA_S3_BUCKET") ?? "",
  ).trim();
  if (!bucket) return null;

  if (/[\\/\s]/.test(bucket)) {
    throw Error("S3 配置项 MEDIA_S3_BUCKET 格式非法");
  }

  const endpointRaw = String(
    pickField(input, "endpoint", "MEDIA_S3_ENDPOINT") ?? "",
  ).trim();
  const region = String(
    pickField(input, "region", "MEDIA_S3_REGION") ?? "",
  ).trim();
  const accessKeyId = String(
    pickField(input, "accessKeyId", "MEDIA_S3_ACCESS_KEY_ID") ?? "",
  ).trim();
  const secretAccessKey = String(
    pickField(input, "secretAccessKey", "MEDIA_S3_SECRET_ACCESS_KEY") ?? "",
  ).trim();
  const publicBaseUrlRaw = String(
    pickField(input, "publicBaseUrl", "MEDIA_PUBLIC_BASE_URL") ?? "",
  ).trim();

  const missing = [];
  if (!publicBaseUrlRaw) missing.push("MEDIA_PUBLIC_BASE_URL");
  if (!endpointRaw) missing.push("MEDIA_S3_ENDPOINT");
  if (!region) missing.push("MEDIA_S3_REGION");
  if (!accessKeyId) missing.push("MEDIA_S3_ACCESS_KEY_ID");
  if (!secretAccessKey) missing.push("MEDIA_S3_SECRET_ACCESS_KEY");

  if (missing.length > 0) {
    throw Error(`S3 媒体上传配置不完整，缺少：${missing.join(", ")}`);
  }

  const endpointUrl = normalizeUrl(endpointRaw, "MEDIA_S3_ENDPOINT", {
    httpsOnly: false,
  });
  const publicUrl = normalizeUrl(publicBaseUrlRaw, "MEDIA_PUBLIC_BASE_URL", {
    httpsOnly: true,
  });
  const prefix = normalizePrefix(pickField(input, "prefix", "MEDIA_S3_PREFIX"));
  const forcePathStyle = parseOptionalBool(
    pickField(input, "forcePathStyle", "MEDIA_S3_FORCE_PATH_STYLE"),
  );

  const publicBaseUrl =
    publicUrl.origin + publicUrl.pathname.replace(/\/+$/, "");

  return {
    bucket,
    endpoint: endpointUrl.origin + endpointUrl.pathname.replace(/\/+$/, ""),
    region,
    accessKeyId,
    secretAccessKey,
    publicBaseUrl,
    prefix,
    forcePathStyle,
  };
}

export function buildObjectUrl(config, objectKey) {
  const base = new URL(config.endpoint);
  const basePath = base.pathname.replace(/\/+$/, "");
  const encodedKey = encodeS3Key(objectKey);
  const hostHasBucket = base.hostname
    .toLowerCase()
    .startsWith(config.bucket.toLowerCase() + ".");

  if (config.forcePathStyle === true) {
    const pathPrefix = hostHasBucket
      ? basePath
      : `${basePath}/${encodeRfc3986(config.bucket)}`;
    base.pathname = `${pathPrefix}/${encodedKey}`;
    return base;
  }

  if (hostHasBucket) {
    base.pathname = `${basePath}/${encodedKey}`;
    return base;
  }

  base.hostname = `${config.bucket}.${base.hostname}`;
  base.pathname = `${basePath}/${encodedKey}`;
  return base;
}

export function buildPublicMediaUrl(config, objectKey) {
  const encodedKey = encodeS3Key(objectKey);
  return `${config.publicBaseUrl}/${encodedKey}`;
}

function formatAmzDate(date) {
  const iso = date.toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
  const dateStamp = iso.slice(0, 10).replace(/-/g, "");
  const timeStamp = iso.slice(11, 19).replace(/:/g, "");
  return {
    dateStamp,
    amzDate: `${dateStamp}T${timeStamp}Z`,
  };
}

function buildCanonicalUri(url) {
  const raw = url.pathname || "/";
  const parts = raw.split("/").map((seg) => {
    if (!seg) return "";
    let decoded;
    try {
      decoded = decodeURIComponent(seg);
    } catch {
      decoded = seg;
    }
    return encodeRfc3986(decoded);
  });
  const joined = parts.join("/");
  return joined.startsWith("/") ? joined : "/" + joined;
}

function buildCanonicalQueryString(url) {
  const pairs = [];
  for (const [k, v] of url.searchParams.entries()) {
    pairs.push([encodeRfc3986(k), encodeRfc3986(v)]);
  }
  pairs.sort((a, b) =>
    a[0] === b[0]
      ? a[1] < b[1]
        ? -1
        : a[1] > b[1]
          ? 1
          : 0
      : a[0] < b[0]
        ? -1
        : 1,
  );
  return pairs.map(([k, v]) => `${k}=${v}`).join("&");
}

/**
 * Create AWS Signature Version 4 signed headers for an S3/COS/R2/TOS/OSS HTTP request.
 */
export function signS3Request({
  method,
  url,
  region,
  service = "s3",
  accessKeyId,
  secretAccessKey,
  headers = {},
  payloadHash = EMPTY_SHA256_HEX,
  now = new Date(),
}) {
  const parsedUrl = url instanceof URL ? url : new URL(url);
  const upperMethod = String(method).toUpperCase();
  const { dateStamp, amzDate } = formatAmzDate(now);

  const normalized = new Map();
  for (const [rawKey, rawVal] of Object.entries(headers)) {
    if (rawVal === undefined || rawVal === null) continue;
    const key = rawKey.trim().toLowerCase();
    const val = String(rawVal).trim().replace(/\s+/g, " ");
    normalized.set(key, val);
  }
  normalized.set("host", parsedUrl.host);
  normalized.set("x-amz-content-sha256", payloadHash);
  normalized.set("x-amz-date", amzDate);

  const sortedKeys = Array.from(normalized.keys()).sort();
  const canonicalHeaders = sortedKeys
    .map((k) => `${k}:${normalized.get(k)}\n`)
    .join("");
  const signedHeaders = sortedKeys.join(";");

  const canonicalRequest = [
    upperMethod,
    buildCanonicalUri(parsedUrl),
    buildCanonicalQueryString(parsedUrl),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const credentialScope = `${dateStamp}/${region}/${service}/aws4_request`;
  const stringToSign = [
    "AWS4-HMAC-SHA256",
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join("\n");

  const kDate = hmac("AWS4" + secretAccessKey, dateStamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, service);
  const kSigning = hmac(kService, "aws4_request");
  const signature = hmacHex(kSigning, stringToSign);

  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const outHeaders = {};
  for (const [k, v] of normalized.entries()) {
    if (k === "host") continue; // fetch derives Host from URL
    outHeaders[k] = v;
  }
  outHeaders.authorization = authorization;

  return {
    headers: outHeaders,
    signedHeaders,
    amzDate,
    credentialScope,
    signature,
  };
}

export const KNOWN_S3_ERROR_CODES = new Set([
  "AccessDenied",
  "SignatureDoesNotMatch",
  "InvalidAccessKeyId",
  "NoSuchBucket",
  "NoSuchKey",
  "RequestTimeTooSkewed",
  "AuthorizationHeaderMalformed",
  "PermanentRedirect",
  "TemporaryRedirect",
  "MethodNotAllowed",
  "EntityTooLarge",
  "SlowDown",
  "ServiceUnavailable",
  "InternalError",
  "BadDigest",
  "ExpiredToken",
  "InvalidToken",
  "InvalidBucketName",
]);

const SAFE_NETWORK_ERROR_CODE_RE = /^(?:E[A-Z0-9_]{2,24}|AbortError|TypeError)$/;

export function extractSafeS3ErrorCode(bodyText) {
  if (!bodyText) return "";
  const codeMatch = /<Code>([^<]+)<\/Code>/i.exec(String(bodyText));
  if (!codeMatch) return "";
  const code = codeMatch[1].trim();
  if (!code) return "";
  return KNOWN_S3_ERROR_CODES.has(code) ? code : "UnknownS3Error";
}

function extractSafeNetworkErrorCode(err, config, signature) {
  const candidates = [err?.cause?.code, err?.code, err?.name];
  const forbidden = [
    config?.secretAccessKey,
    config?.accessKeyId,
    signature,
  ]
    .filter((s) => typeof s === "string" && s.length > 0)
    .map((s) => s.toLowerCase());
  for (const raw of candidates) {
    if (typeof raw !== "string") continue;
    const val = raw.trim();
    if (!SAFE_NETWORK_ERROR_CODE_RE.test(val)) continue;
    const lower = val.toLowerCase();
    if (forbidden.some((s) => lower.includes(s))) continue;
    return val;
  }
  return "NetworkError";
}

export function createS3MediaClient(rawConfig, { fetchImpl = fetch } = {}) {
  const config = resolveS3MediaConfig(rawConfig);
  if (!config) {
    throw Error("S3 媒体客户端缺少有效配置");
  }

  return {
    config,
    getPublicUrl(objectKey) {
      return buildPublicMediaUrl(config, objectKey);
    },
    getObjectUrl(objectKey) {
      return buildObjectUrl(config, objectKey);
    },
    async headObject(objectKey) {
      const url = buildObjectUrl(config, objectKey);
      const { headers, signature } = signS3Request({
        method: "HEAD",
        url,
        region: config.region,
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
        payloadHash: EMPTY_SHA256_HEX,
      });
      let res;
      try {
        res = await fetchImpl(url, {
          method: "HEAD",
          headers,
          redirect: "manual",
        });
      } catch (err) {
        const netCode = extractSafeNetworkErrorCode(err, config, signature);
        throw Error(`S3 HEAD 网络异常（${objectKey}）：${netCode}`);
      }
      if (res.status >= 300 && res.status < 400) {
        throw Error(
          `S3 HEAD 被重定向（HTTP ${res.status}），已拒绝自动跳转，请检查 MEDIA_S3_ENDPOINT 与 MEDIA_S3_REGION 配置：${objectKey}`,
        );
      }
      if (res.status === 404) {
        return { exists: false, contentLength: null };
      }
      if (res.status >= 200 && res.status < 300) {
        const lenHeader = res.headers.get("content-length");
        const parsedLen =
          lenHeader !== null && lenHeader.trim() !== ""
            ? Number(lenHeader)
            : NaN;
        return {
          exists: true,
          contentLength: Number.isFinite(parsedLen) ? parsedLen : null,
        };
      }
      throw Error(`S3 HEAD 失败（HTTP ${res.status}）：${objectKey}`);
    },
    async putObjectFile(objectKey, filePath, options = {}) {
      const body = fs.readFileSync(filePath);
      const payloadHash = sha256Hex(body);
      const contentType = options.contentType ?? contentTypeForPath(objectKey);
      const cacheControl = options.cacheControl ?? IMMUTABLE_CACHE_CONTROL;
      const url = buildObjectUrl(config, objectKey);
      const { headers, signature } = signS3Request({
        method: "PUT",
        url,
        region: config.region,
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
        headers: {
          "content-type": contentType,
          "cache-control": cacheControl,
        },
        payloadHash,
      });
      let res;
      try {
        res = await fetchImpl(url, {
          method: "PUT",
          headers,
          body,
          redirect: "manual",
        });
      } catch (err) {
        const netCode = extractSafeNetworkErrorCode(err, config, signature);
        throw Error(`S3 上传网络异常（${objectKey}）：${netCode}`);
      }
      if (res.status >= 300 && res.status < 400) {
        throw Error(
          `S3 上传被重定向（HTTP ${res.status}），已拒绝自动跳转，请检查 MEDIA_S3_ENDPOINT 与 MEDIA_S3_REGION 配置：${objectKey}`,
        );
      }
      if (res.status >= 200 && res.status < 300) {
        return {
          objectKey,
          bytes: body.length,
          contentType,
          cacheControl,
          publicUrl: buildPublicMediaUrl(config, objectKey),
        };
      }
      let errCode = "";
      try {
        const errBody = await res.text();
        errCode = extractSafeS3ErrorCode(errBody);
      } catch {}
      const detail = errCode ? ` ${errCode}` : "";
      throw Error(`S3 上传失败（HTTP ${res.status}${detail}）：${objectKey}`);
    },
  };
}
