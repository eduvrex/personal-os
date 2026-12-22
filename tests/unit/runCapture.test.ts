import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeDb, type FakeCall } from "./helpers/fakeDb";

const state = vi.hoisted(() => ({ db: null as unknown, extract: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: () => state.db, USER_ID: "test-user" }));
vi.mock("@/lib/applications", () => ({ createApplication: vi.fn(async () => ({ id: "app1" })) }));
vi.mock("@/lib/calendar", () => ({ createEvent: vi.fn(), deleteEvent: vi.fn(async () => undefined) }));
vi.mock("@/lib/courses", () => ({ listCourses: vi.fn(async () => []) }));
vi.mock("@/lib/journal", () => ({ addJournal: vi.fn(async () => ({ id: "j1" })) }));
vi.mock("@/lib/memory", () => ({ addMemory: vi.fn(), removeMemoryByCustomIds: vi.fn() }));
vi.mock("@/lib/plans", () => ({ createPlan: vi.fn(async () => ({ id: "p1" })) }));
vi.mock("@/lib/reading", () => ({ addBook: vi.fn(async () => ({ id: "b1" })) }));
vi.mock("@/lib/tasks", () => ({ createTask: vi.fn(async () => ({ id: "t1" })) }));
vi.mock("@/lib/router/classifyCapture", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/router/classifyCapture")>()),
  extractCaptures: state.extract,
}));

import { createEvent, deleteEvent } from "@/lib/calendar";
import { addJournal } from "@/lib/journal";
import { addMemory } from "@/lib/memory";
import { createTask } from "@/lib/tasks";
import { runCapture, urgencyFor } from "@/lib/capture";
import type { CaptureExtraction } from "@/lib/router/classifyCapture";

const item = (p: Partial<CaptureExtraction>): CaptureExtraction => ({
  route: "task",
  title: "Thing",
  date: null,
  time: null,
  llm: "claude",
  confidence: 0.9,
  ...p,
});

function setup(extractions: CaptureExtraction[]) {
  state.extract.mockResolvedValue(extractions);
  const fake = fakeDb((call: FakeCall) =>
    call.table === "raw_captures" && call.op === "insert" ? { data: { id: "cap1" } } : undefined,
  );
  state.db = fake.db;
  const ops = (table: string, op: FakeCall["op"]) =>
    fake.calls.filter((c) => c.table === table && c.op === op);
  return { ...fake, ops };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-07-10T10:00:00Z"));
  vi.stubEnv("USER_TIMEZONE", "Europe/Madrid");
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("urgencyFor — task lane from the due date", () => {
  // Madrid today is 2026-07-10 (a Friday).
  it("maps day distance to lanes, with the boundaries inclusive", () => {
    expect(urgencyFor(null)).toBe("inbox");
    expect(urgencyFor("2026-07-01")).toBe("today"); // overdue stays visible
    expect(urgencyFor("2026-07-10")).toBe("today");
    expect(urgencyFor("2026-07-11")).toBe("week");
    expect(urgencyFor("2026-07-17")).toBe("week"); // exactly 7 days out
    expect(urgencyFor("2026-07-18")).toBe("later");
  });

  it("does not drift across a DST change", () => {
    vi.setSystemTime(new Date("2026-03-27T10:00:00Z")); // two days before spring-forward
    expect(urgencyFor("2026-04-03")).toBe("week");
    expect(urgencyFor("2026-04-04")).toBe("later");
  });
});

describe("runCapture — several items in one message", () => {
  it("creates every item, labels the batch and indexes memory once per item", async () => {
    const s = setup([
      item({ route: "task", title: "Email Dana", date: "2026-07-12" }),
      item({ route: "journal", title: null, text: "Long day but good", date: null }),
    ]);
    const out = await runCapture({ text: "email Dana sunday; long day but good", source: "web" });
    expect(out.itemCount).toBe(2);
    expect(out.label).toBe("2 items → Tasks, Reflect (journal)");
    expect(out.items.map((i) => i.route)).toEqual(["task", "journal"]);
    expect(s.ops("capture_artifacts", "insert")).toHaveLength(2);
    expect(vi.mocked(addMemory).mock.calls.map((c) => c[0].sourceId)).toEqual(["cap1:0", "cap1:1"]);
    expect(createTask).toHaveBeenCalledWith(
      expect.objectContaining({ due_date: "2026-07-12", urgency: "week" }),
    );
  });

  it("never indexes a 'personal' item into the memory layer", async () => {
    setup([item({ route: "personal", title: null, text: "private feelings" })]);
    await runCapture({ text: "private feelings about things", source: "web" });
    expect(addJournal).toHaveBeenCalledWith(expect.objectContaining({ personal: true }));
    expect(addMemory).not.toHaveBeenCalled();
  });

  it("rolls back earlier items and the raw capture when a later item fails", async () => {
    const s = setup([
      item({ route: "task", title: "A" }),
      item({ route: "event", title: "B", date: "2026-07-12", time: "09:00" }),
    ]);
    vi.mocked(createEvent).mockRejectedValueOnce(new Error("calendar down"));

    await expect(runCapture({ text: "do A then B", source: "web" })).rejects.toThrow("calendar down");

    // The task created for item 1 is deleted, and so is the raw capture row.
    const deletes = s.ops("tasks", "delete");
    expect(deletes).toHaveLength(1);
    expect(deletes[0].filters).toContainEqual(["eq", "id", "t1"]);
    expect(s.ops("raw_captures", "delete")).toHaveLength(1);
    expect(deleteEvent).not.toHaveBeenCalled();
    expect(addMemory).not.toHaveBeenCalled();
  });

  it("still removes the raw capture, and reports the original error, when cleanup itself fails", async () => {
    setup([
      item({ route: "task", title: "A" }),
      item({ route: "event", title: "B", date: "2026-07-12", time: "09:00" }),
    ]);
    vi.mocked(createEvent).mockRejectedValueOnce(new Error("calendar down"));
    const fake = fakeDb((call) => {
      if (call.table === "raw_captures" && call.op === "insert") return { data: { id: "cap1" } };
      if (call.table === "tasks" && call.op === "delete") return { error: { message: "locked" } };
      return undefined;
    });
    state.db = fake.db;
    await expect(runCapture({ text: "do A then B", source: "web" })).rejects.toThrow("calendar down");
    expect(fake.calls.filter((c) => c.table === "raw_captures" && c.op === "delete")).toHaveLength(1);
  });
});

describe("runCapture — confirmation and routing rules", () => {
  it("parks a single low-confidence item for confirmation instead of creating anything", async () => {
    const s = setup([item({ route: "note", title: null, confidence: 0.4 })]);
    const out = await runCapture({ text: "something vague about stuff", source: "telegram", deferLowConfidence: true });
    expect(out.pending).toBe(true);
    expect(out.routedId).toBeNull();
    expect(s.ops("capture_artifacts", "insert")).toHaveLength(0);
    expect(s.ops("raw_captures", "update")[0].payload).toMatchObject({ status: "pending" });
  });

  it("creates it anyway when confirmation is not requested", async () => {
    const s = setup([item({ route: "journal", title: null, text: "meh", confidence: 0.4 })]);
    const out = await runCapture({ text: "meh whatever happened", source: "web" });
    expect(out.pending).toBeUndefined();
    expect(s.ops("capture_artifacts", "insert")).toHaveLength(1);
  });

  it("turns an event with neither date nor time into a task and asks for confirmation", async () => {
    const s = setup([item({ route: "event", title: "Dentist", confidence: 0.95 })]);
    const out = await runCapture({ text: "dentist appointment please", source: "telegram", deferLowConfidence: true });
    expect(out.routedTo).toBe("task");
    expect(out.pending).toBe(true);
    expect(s.ops("raw_captures", "update")[0].payload).toMatchObject({ routed_to: "task", status: "pending" });
  });

  it("stores an all-day event for a date with no time, and a timed one in UTC", async () => {
    setup([
      item({ route: "event", title: "Conference", date: "2026-07-20" }),
      item({ route: "event", title: "Dinner", date: "2026-07-20", time: "21:00" }),
    ]);
    vi.mocked(createEvent).mockResolvedValue({ id: "e1" } as never);
    await runCapture({ text: "conference on july 20; dinner 9pm july 20", source: "web" });
    const calls = vi.mocked(createEvent).mock.calls.map((c) => c[0]);
    expect(calls[0]).toMatchObject({ start: "2026-07-20", all_day: true });
    expect(calls[1]).toMatchObject({ start: "2026-07-20T19:00:00.000Z", all_day: false }); // 21:00 CEST
  });
});
