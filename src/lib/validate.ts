/**
 * Small input-validation helpers for API route bodies.
 *
 * Philosophy: reject absurd payloads (multi-MB strings, wrong shapes) with a
 * 400 before they reach the DB or an LLM; clamp/normalize everything else.
 * Client-safe (no server imports) so tests can exercise it directly.
 */

export class ValidationError extends Error {}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const NUMERIC_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i;

/**
 * True for a `YYYY-MM-DD` key that names a real calendar day. `Date.parse`
 * alone is not enough: it rolls "2026-02-31" over to March 3rd instead of
 * rejecting it, so the key is round-tripped through the date it produces.
 */
export function isRealDateKey(key: string): boolean {
  if (!DATE_KEY_RE.test(key)) return false;
  const d = new Date(`${key}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === key;
}

/** The request body must be a plain object. */
export function asObject(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new ValidationError("Body must be a JSON object.");
  }
  return body as Record<string, unknown>;
}

/** Required trimmed string with a length cap. */
export function reqStr(v: unknown, field: string, max: number): string {
  if (typeof v !== "string" || !v.trim()) {
    throw new ValidationError(`${field} is required.`);
  }
  const s = v.trim();
  if (s.length > max) throw new ValidationError(`${field} exceeds ${max} characters.`);
  return s;
}

/** Optional string (null/undefined/"" → null), trimmed, capped. */
export function optStr(v: unknown, field: string, max: number): string | null {
  if (v == null || v === "") return null;
  if (typeof v !== "string") throw new ValidationError(`${field} must be a string.`);
  const s = v.trim();
  if (s.length > max) throw new ValidationError(`${field} exceeds ${max} characters.`);
  return s || null;
}

/** Value must be one of the allowed literals (or null when optional=true). */
export function oneOf<T extends string>(
  v: unknown,
  field: string,
  allowed: readonly T[],
  optional = false,
): T | null {
  if (v == null && optional) return null;
  if (typeof v === "string" && (allowed as readonly string[]).includes(v)) return v as T;
  throw new ValidationError(`${field} must be one of: ${allowed.join(", ")}.`);
}

/** Optional finite number within [min, max]. */
export function optNum(
  v: unknown,
  field: string,
  min: number,
  max: number,
): number | null {
  if (v == null || v === "") return null;
  let n: unknown = v;
  if (typeof v === "string") {
    // Number(), not parseFloat(): "12abc" must not quietly become 12.
    const trimmed = v.trim();
    if (!trimmed) return null;
    n = NUMERIC_RE.test(trimmed) ? Number(trimmed) : NaN;
  }
  if (typeof n !== "number" || !Number.isFinite(n)) {
    throw new ValidationError(`${field} must be a number.`);
  }
  if (n < min || n > max) throw new ValidationError(`${field} out of range.`);
  return n;
}

/** UUID path/route parameter. */
export function reqUuid(v: unknown, field = "id"): string {
  if (typeof v !== "string" || !UUID_RE.test(v)) {
    throw new ValidationError(`${field} must be a UUID.`);
  }
  return v;
}

export function isUuid(v: unknown): boolean {
  return typeof v === "string" && UUID_RE.test(v);
}

/** Optional YYYY-MM-DD date key (also accepts a leading date in an ISO string). */
export function optDateKey(v: unknown, field: string): string | null {
  if (v == null || v === "") return null;
  if (typeof v !== "string") throw new ValidationError(`${field} must be a date string.`);
  const key = v.slice(0, 10);
  if (!isRealDateKey(key)) {
    throw new ValidationError(`${field} must be YYYY-MM-DD.`);
  }
  return key;
}

/** Optional 24-hour HH:MM time (empty → null). Invalid input is rejected, not dropped. */
export function optTime(v: unknown, field: string): string | null {
  if (v == null || v === "") return null;
  const t = typeof v === "string" ? v.trim() : "";
  if (!TIME_RE.test(t)) throw new ValidationError(`${field} must be an HH:MM time.`);
  return t;
}

/** Optional ISO datetime (or date key); returns the original string. */
export function optIsoDate(v: unknown, field: string): string | null {
  if (v == null || v === "") return null;
  // Must lead with a real YYYY-MM-DD: Date.parse also accepts "1" or "March 5".
  if (
    typeof v !== "string" ||
    v.length > 40 ||
    !isRealDateKey(v.slice(0, 10)) ||
    Number.isNaN(Date.parse(v))
  ) {
    throw new ValidationError(`${field} must be a valid date/datetime.`);
  }
  return v;
}

/** Optional #rrggbb color. */
export function optHexColor(v: unknown, field: string): string | null {
  if (v == null || v === "") return null;
  if (typeof v !== "string" || !HEX_COLOR_RE.test(v)) {
    throw new ValidationError(`${field} must be a #rrggbb color.`);
  }
  return v;
}

/** Array of short strings (tags, languages), deduped and capped. */
export function strArray(
  v: unknown,
  field: string,
  maxItems: number,
  maxLen: number,
): string[] {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new ValidationError(`${field} must be an array.`);
  if (v.length > maxItems) throw new ValidationError(`${field} exceeds ${maxItems} items.`);
  const out: string[] = [];
  for (const item of v) {
    if (typeof item !== "string") throw new ValidationError(`${field} items must be strings.`);
    const s = item.trim().slice(0, maxLen);
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

/** Array of { label, done } milestones / goal items. */
export function milestoneArray(
  v: unknown,
  field: string,
  maxItems = 200,
): { label: string; done: boolean }[] {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new ValidationError(`${field} must be an array.`);
  if (v.length > maxItems) throw new ValidationError(`${field} exceeds ${maxItems} items.`);
  return v
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .map((x) => {
      const m: { label: string; done: boolean; date?: string } = {
        label: String((x.label ?? x.text) ?? "").trim().slice(0, 500),
        done: Boolean(x.done),
      };
      if (typeof x.date === "string" && isRealDateKey(x.date.slice(0, 10))) {
        m.date = x.date.slice(0, 10);
      }
      return m;
    })
    .filter((x) => x.label.length > 0);
}

/** Array of { label, date } key dates. */
export function keyDateArray(v: unknown, field: string): { label: string; date: string }[] {
  if (v == null) return [];
  if (!Array.isArray(v)) throw new ValidationError(`${field} must be an array.`);
  if (v.length > 100) throw new ValidationError(`${field} exceeds 100 items.`);
  return v
    .filter((x): x is Record<string, unknown> => !!x && typeof x === "object")
    .map((x) => ({
      label: String(x.label ?? "").trim().slice(0, 300),
      date: typeof x.date === "string" && isRealDateKey(x.date.slice(0, 10)) ? x.date.slice(0, 10) : "",
    }))
    .filter((x) => x.label.length > 0 || x.date.length > 0);
}
