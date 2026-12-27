import { beforeEach, describe, expect, it, vi } from "vitest";

import { eqValue, fakeDb, type FakeCall } from "./helpers/fakeDb";

/**
 * What may leave the app, or appear outside the journal's own tabs.
 * Every record here is invented. Text that must stay private contains "HIDDEN";
 * text that may be shared contains "OPEN".
 */

const state: { db: unknown } = { db: null };
vi.mock("@/lib/db", () => ({ db: () => state.db, USER_ID: "test-user" }));

const addMemory = vi.fn(async (input: { text: string }) => ({ id: input.text }));
const removeMemory = vi.fn(async (ids: string[]) => ids.length);
vi.mock("@/lib/memory", () => ({
  addMemory: (input: { text: string }) => addMemory(input),
  removeMemoryByCustomIds: (ids: string[]) => removeMemory(ids),
}));

vi.mock("@/lib/opsToken", () => ({
  verifyOpsKey: () => true,
  opsResponse: (body: unknown) => Response.json(body),
}));

vi.mock("@/lib/academicContext", () => ({
  ACADEMIC_CONTEXT_RULES: "",
  getPrivateAcademicContext: async () => null,
}));
vi.mock("@/lib/knowledgeBase", () => ({ publicKnowledgeContext: async () => null }));
vi.mock("@/lib/profile", () => ({ getProfile: async () => ({}) }));
vi.mock("@/lib/resume", () => ({ getResume: async () => ({}) }));
vi.mock("@/lib/plans", () => ({ listPlans: async () => [], currentSavings: async () => 0 }));
vi.mock("@/lib/applications", () => ({ listApplications: async () => [] }));
vi.mock("@/lib/financeOverview", () => ({
  buildFinanceOverview: async () => ({ netWorth: 0, cardDebt: 0, cards: [] }),
}));
vi.mock("@/lib/tasks", () => ({ queryTasks: async () => [] }));

const entry = (id: string, text: string, personal: boolean, isPrivate: boolean) => ({
  id, text, personal, private: isPrivate,
});

function capture(
  id: string,
  rawText: string,
  routes: [string, string | null][],
  status = "processed",
) {
  const items = routes.map(([route]) => ({ route, text: rawText }));
  return {
    id,
    raw_text: rawText,
    status,
    routed_to: routes[0][0],
    routed_id: routes[0][1],
    classification: { items },
  };
}

const artifacts = (captureId: string, routes: [string, string | null][]) =>
  routes.map(([route, routedId], index) => ({
    id: `${captureId}-a${index}`,
    capture_id: captureId,
    item_index: index,
    route,
    routed_id: routedId,
    extraction: { route },
  }));

/** One capture and its artifact rows, the way runCapture stores them. */
function routed(id: string, rawText: string, routes: [string, string | null][], status?: string) {
  return { capture: capture(id, rawText, routes, status), artifacts: artifacts(id, routes) };
}

const ROUTED = [
  routed("c-public", "OPEN walked to the library", [["journal", "j-public"]]),
  routed("c-task", "OPEN buy stamps", [["task", "t-public"]]),
  routed("c-personal", "HIDDEN personal check-in", [["personal", "j-personal"]]),
  routed("c-private", "HIDDEN entry marked private later", [["journal", "j-private"]]),
  // One message, two items: the private part is NOT the capture's first route.
  routed("c-mixed", "call the plumber; HIDDEN I feel low", [["task", "t-mixed"], ["personal", "j-mixed"]]),
  routed("c-mixed2", "email Sam; HIDDEN second entry", [["task", "t-mixed2"], ["journal", "j-private2"]]),
  // Low confidence, waiting for a tap, classified as personal.
  { capture: capture("c-pending", "HIDDEN unsure feeling", [["personal", null]], "pending"), artifacts: [] },
  // The entry it points to no longer exists, so nothing shows it was public.
  routed("c-dangling", "HIDDEN entry of unknown status", [["journal", "j-gone"]]),
  // A re-route replaced the artifact rows: only the text still links the entry.
  routed("c-orphan", "water plants; HIDDEN orphaned feeling", [["task", "t-orphan"]]),
];

const ROWS: Record<string, unknown[]> = {
  journal_entries: [
    entry("j-public", "OPEN walked to the library", false, false),
    entry("j-personal", "HIDDEN personal check-in", true, false),
    entry("j-private", "HIDDEN entry marked private later", false, true),
    entry("j-mixed", "HIDDEN I feel low", true, false),
    entry("j-private2", "HIDDEN second entry", false, true),
    entry("j-orphan", "HIDDEN orphaned feeling", true, false),
    { id: "j-noflags", text: "HIDDEN row with no flags" },
  ],
  raw_captures: ROUTED.map((r) => r.capture),
  capture_artifacts: ROUTED.flatMap((r) => r.artifacts),
  tasks: [
    { id: "t-public", title: "OPEN buy stamps" },
    // A model reply without a clause stores the whole message as the title.
    { id: "t-mixed", title: "call the plumber; HIDDEN I feel low" },
  ],
  memory_chunks: [{ id: "m1", text: "HIDDEN mirrored text" }],
  nudges: [{ id: "n1", text: "HIDDEN paraphrase of a capture" }],
  telegram_updates: [{ update_id: 1, status: "failed", error: "HIDDEN text quoted in an error" }],
  knowledge_base: [
    { id: "k1", tier: "public", content: "OPEN fact" },
    { id: "k2", tier: "private", content: "HIDDEN fact" },
    { id: "k3", content: "HIDDEN untiered fact" },
  ],
};

function use(rows: Record<string, unknown[]> = ROWS) {
  const fake = fakeDb((call: FakeCall) => {
    const all = rows[call.table] ?? [];
    const single = call.filters.some((f) => f[0] === "maybeSingle");
    return { data: single ? (all[0] ?? null) : all };
  });
  state.db = fake.db;
  return fake;
}

import { buildSharingSnapshot, buildSnapshot } from "@/lib/backup";
import { setJournalPrivate } from "@/lib/journal";
import { buildNudgeContext } from "@/lib/nudges";

beforeEach(() => {
  addMemory.mockClear();
  removeMemory.mockClear();
  use();
});

describe("buildSharingSnapshot", () => {
  it("carries no private or personal text in any table", async () => {
    const { tables } = await buildSharingSnapshot();
    const leaks = Object.entries(tables)
      .filter(([, rows]) => JSON.stringify(rows).includes("HIDDEN"))
      .map(([name]) => name);
    expect(leaks).toEqual([]);
  });

  it("keeps the public records", async () => {
    const { tables } = await buildSharingSnapshot();
    const ids = (t: string) => (tables[t] as { id: string }[]).map((r) => r.id);
    expect(ids("journal_entries")).toEqual(["j-public"]);
    expect(ids("raw_captures")).toEqual(["c-public", "c-task"]);
    expect(ids("capture_artifacts")).toEqual(["c-public-a0", "c-task-a0"]);
    expect(ids("tasks")).toEqual(["t-public"]);
    expect(ids("knowledge_base")).toEqual(["k1"]);
    expect(tables.telegram_updates).toEqual([{ update_id: 1, status: "failed" }]);
  });

  it("leaves the full backup's journal and captures complete", async () => {
    const { tables } = await buildSnapshot();
    expect(tables.journal_entries).toHaveLength(ROWS.journal_entries.length);
    expect(tables.raw_captures).toHaveLength(ROWS.raw_captures.length);
  });
});

describe("other places that read captures and journal entries", () => {
  it("the nudge prompt gets no private text", async () => {
    // The nudge engine reads the newest 25 captures and uses the first 5 that pass.
    const { context } = await buildNudgeContext({ includePrivateAcademic: false });
    expect(context).toContain("OPEN buy stamps");
    expect(context).not.toContain("HIDDEN");
  });

  it("the Home card's recent captures get no private text", async () => {
    const { GET } = await import("@/app/api/captures/route");
    const { NextRequest } = await import("next/server");
    const res = await GET(new NextRequest("http://localhost/api/captures?limit=20"));
    const body = await res.json();
    expect(body.items.map((i: { id: string }) => i.id)).toEqual(["c-public", "c-task"]);
    expect(JSON.stringify(body)).not.toContain("HIDDEN");
  });

  it("the capture audit redacts the text of hidden captures", async () => {
    use({ ...ROWS, tasks: [], journal_entries: ROWS.journal_entries });
    const { GET } = await import("@/app/api/admin/capture-audit/route");
    const { NextRequest } = await import("next/server");
    const res = await GET(new NextRequest("http://localhost/api/admin/capture-audit?key=x"));
    const body = await res.json();
    expect(JSON.stringify(body.captures)).toContain("OPEN buy stamps");
    expect(JSON.stringify(body.captures)).not.toContain("HIDDEN");
  });

  it("the memory backfill indexes no private text", async () => {
    vi.stubEnv("SUPERMEMORY_API_KEY", "test-key");
    use({ ...ROWS, tasks: [] });
    const { POST } = await import("@/app/api/memory/backfill/route");
    await POST();
    const indexed = addMemory.mock.calls.map(([input]) => input.text);
    expect(indexed).toContain("OPEN walked to the library");
    expect(indexed.filter((t) => t.includes("HIDDEN"))).toEqual([]);
    vi.unstubAllEnvs();
  });

  it("marking a second item private removes its memory entry", async () => {
    const fake = fakeDb((call) => {
      if (call.table !== "capture_artifacts") return { data: [] };
      return eqValue(call, "routed_id") === "j-mixed2"
        ? { data: [{ capture_id: "c9", item_index: 1 }] }
        : { data: [] };
    });
    state.db = fake.db;
    await setJournalPrivate("j-mixed2", true);
    expect(removeMemory.mock.calls[0][0]).toEqual(
      expect.arrayContaining(["journal:c9:1", "capture:c9:1"]),
    );
  });
});
