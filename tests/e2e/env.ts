import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** Where the Playwright suite reads its credentials (it runs outside Next's env loading). */
export const ENV_FILE = path.resolve(__dirname, "../../.env.local");

/** Parse dotenv-style text into a map: `#` comments, blank lines and surrounding quotes are handled. */
export function parseEnv(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const name = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    const quoted = value.match(/^(["'])(.*)\1/);
    if (quoted) value = quoted[2];
    else value = value.replace(/\s+#.*$/, ""); // inline comment on an unquoted value
    out.set(name, value);
  }
  return out;
}

function load(file: string): Map<string, string> | null {
  return existsSync(file) ? parseEnv(readFileSync(file, "utf8")) : null;
}

/** Read a value from .env.local; empty or missing → undefined. */
export function envLocalOptional(name: string, file: string = ENV_FILE): string | undefined {
  return load(file)?.get(name) || undefined;
}

/** Like `envLocalOptional` but throws when the value is absent. */
export function envLocal(name: string): string {
  const value = envLocalOptional(name);
  if (!value) throw new Error(`${name} not found in .env.local`);
  return value;
}

/**
 * Why the e2e suite can't run here, or null when it can. The suite needs a
 * configured `.env.local` (it drives a real dev server and Supabase project),
 * so a fresh clone skips it instead of failing `npm test`.
 */
export function e2eSkipReason(
  required: readonly string[] = ["DASHBOARD_PASSWORD", "AUTH_SECRET"],
  file: string = ENV_FILE,
): string | null {
  const vars = load(file);
  if (!vars) {
    return "e2e skipped: .env.local not found (copy .env.example to .env.local and fill it in to run the Playwright suite)";
  }
  const missing = required.filter((name) => !vars.get(name));
  if (missing.length > 0) {
    return `e2e skipped: ${missing.join(", ")} missing or empty in .env.local`;
  }
  return null;
}
