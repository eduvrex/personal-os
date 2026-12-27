import "server-only";

import { db, USER_ID } from "@/lib/db";

/**
 * Two separate journal flags keep text out of sight: `personal` (the personal
 * space) and `private` (an ordinary entry marked private). A capture keeps its
 * own copy of the message, so it has to be checked too.
 */

type Row = Record<string, unknown>;

/** True only when both flags are explicitly false. A missing flag hides the row. */
export function isPublicEntry(entry: Row): boolean {
  return entry.personal === false && entry.private === false;
}

/**
 * Ids of captures that can't be shown to be free of private or personal text.
 * A capture passes only if it finished routing, no part of it went to the
 * personal space, every journal part points to a public entry, and its text
 * does not contain the text of a hidden entry. Pure.
 */
export function hiddenCaptureIds(captures: Row[], artifacts: Row[], journal: Row[]): Set<string> {
  const publicIds = new Set(journal.filter(isPublicEntry).map((e) => String(e.id)));
  const hidden = journal.filter((e) => !isPublicEntry(e));
  const hiddenEntryIds = new Set(hidden.map((e) => String(e.id)));
  // Catches an entry whose link to the capture was lost, e.g. after a re-route.
  const hiddenTexts = hidden
    .map((e) => String(e.text ?? "").trim().toLowerCase())
    .filter(Boolean);

  const passes = (capture: Row): boolean => {
    if (capture.status !== "processed" || typeof capture.routed_to !== "string") return false;
    const items = (capture.classification as { items?: Row[] } | null)?.items ?? [];
    if (items.some((item) => item.route === "personal")) return false;
    const links = [
      { route: capture.routed_to, id: capture.routed_id },
      ...artifacts
        .filter((a) => a.capture_id === capture.id)
        .map((a) => ({ route: a.route, id: a.routed_id })),
    ];
    const badLink = links.some(
      (l) =>
        l.route === "personal" ||
        (l.route === "journal" && !publicIds.has(String(l.id))) ||
        hiddenEntryIds.has(String(l.id)),
    );
    if (badLink) return false;
    const text = String(capture.raw_text ?? "").toLowerCase();
    return !hiddenTexts.some((t) => text.includes(t));
  };

  return new Set(captures.filter((c) => !passes(c)).map((c) => String(c.id)));
}

/**
 * {@link hiddenCaptureIds} with the linked rows loaded. `captures` needs id,
 * raw_text, status, routed_to, routed_id and classification. Throws on a read
 * error, so a caller never treats "could not check" as "public".
 */
export async function loadHiddenCaptureIds(captures: Row[]): Promise<Set<string>> {
  const [artifacts, journal] = await Promise.all([
    db()
      .from("capture_artifacts")
      .select("capture_id,route,routed_id")
      .eq("user_id", USER_ID)
      .in("capture_id", captures.map((c) => String(c.id))),
    db()
      .from("journal_entries")
      .select("id,text,personal,private")
      .eq("user_id", USER_ID)
      .order("created_at", { ascending: false }),
  ]);
  const error = artifacts.error ?? journal.error;
  if (error) throw new Error(error.message);
  return hiddenCaptureIds(captures, artifacts.data ?? [], journal.data ?? []);
}
