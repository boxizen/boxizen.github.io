export const DEFAULT_OBJECT_POSITION = "center 50%";

const OBJECT_POSITION_TOKEN =
  "(?:center|top|bottom|left|right|-?(?:\\d+(?:\\.\\d+)?|\\.\\d+)(?:%|px)|0)";

export const OBJECT_POSITION_RE = new RegExp(
  `^${OBJECT_POSITION_TOKEN}(?:\\s+${OBJECT_POSITION_TOKEN}){0,3}$`,
  "i",
);

export function sanitizeObjectPosition(value?: string | null): string {
  const trimmed = String(value ?? "")
    .trim()
    .replace(/\s+/g, " ");
  if (!trimmed) return DEFAULT_OBJECT_POSITION;
  return OBJECT_POSITION_RE.test(trimmed) ? trimmed : DEFAULT_OBJECT_POSITION;
}
