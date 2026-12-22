import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/db", () => ({ db: vi.fn(), USER_ID: "test-user" }));
vi.mock("@/lib/tasks", () => ({
  createTask: vi.fn(async (input: Record<string, unknown>) => ({
    id: "t1",
    title: input.title,
    urgency: input.urgency,
    key: false,
    priority_score: null,
    time_estimate_min: input.time_estimate_min ?? null,
    domain: input.domain,
    completed_at: null,
    entity_id: null,
    due_date: input.due_date ?? null,
    due_time: input.due_time ?? null,
    created_at: "2026-01-01T00:00:00Z",
  })),
  queryTasks: vi.fn(),
  toTaskDTO: (row: Record<string, unknown>) => row,
}));
vi.mock("@/lib/courses", () => ({ ensureCourse: vi.fn(async () => null) }));
vi.mock("@/lib/calendar", () => ({
  buildCalendar: vi.fn(async () => ({ events: [], categories: [], hasGoogle: false })),
}));
vi.mock("@/lib/rhythm", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rhythm")>()),
  createBlock: vi.fn(async (input: Record<string, unknown>) => ({ id: "b1", ...input })),
  updateBlock: vi.fn(async (_id: string, patch: Record<string, unknown>) => ({ id: "b1", ...patch })),
}));

import { GET as calendarGET } from "@/app/api/calendar/route";
import { PATCH as rhythmPATCH } from "@/app/api/rhythm/[id]/route";
import { POST as rhythmPOST } from "@/app/api/rhythm/route";
import { POST as tasksPOST } from "@/app/api/tasks/route";
import { buildCalendar } from "@/lib/calendar";
import { createTask } from "@/lib/tasks";
import { updateBlock } from "@/lib/rhythm";

function post(url: string, body: unknown): NextRequest {
  return new NextRequest(`http://localhost${url}`, {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "content-type": "application/json" },
  });
}

beforeEach(() => vi.clearAllMocks());

describe("POST /api/tasks validation", () => {
  it("rejects a due_date that does not exist instead of failing in Postgres", async () => {
    const res = await tasksPOST(post("/api/tasks", { title: "x", due_date: "2026-02-31" }));
    expect(res.status).toBe(400);
    expect(createTask).not.toHaveBeenCalled();
  });

  it("accepts a real date and an HH:MM time", async () => {
    const res = await tasksPOST(
      post("/api/tasks", { title: "x", due_date: "2026-02-28", due_time: "17:30" }),
    );
    expect(res.status).toBe(201);
    expect(createTask).toHaveBeenCalledWith(
      expect.objectContaining({ due_date: "2026-02-28", due_time: "17:30" }),
    );
  });

  it("rejects a malformed due_time", async () => {
    const res = await tasksPOST(post("/api/tasks", { title: "x", due_time: "25:00" }));
    expect(res.status).toBe(400);
  });

  it("rejects tags that are not short strings, and cleans the ones that are", async () => {
    const bad = await tasksPOST(post("/api/tasks", { title: "x", tags: [1, { a: 1 }] }));
    expect(bad.status).toBe(400);
    const ok = await tasksPOST(post("/api/tasks", { title: "x", tags: [" a ", "a", "b"] }));
    expect(ok.status).toBe(201);
    expect(createTask).toHaveBeenLastCalledWith(expect.objectContaining({ tags: ["a", "b"] }));
  });

  it("rejects an absurd time estimate", async () => {
    const res = await tasksPOST(post("/api/tasks", { title: "x", time_estimate_min: 1e12 }));
    expect(res.status).toBe(400);
  });
});

describe("GET /api/calendar validation", () => {
  const get = (qs: string) => calendarGET(new NextRequest(`http://localhost/api/calendar${qs}`));

  it("rejects a malformed range with 400", async () => {
    expect((await get("?from=garbage&to=2026-08-31")).status).toBe(400);
    expect((await get("?from=2026-08-01&to=2026-02-31")).status).toBe(400);
    expect(buildCalendar).not.toHaveBeenCalled();
  });

  it("passes dates and datetimes through untouched, and allows no range at all", async () => {
    expect((await get("?from=2026-08-01&to=2026-08-31T00:00:00%2B02:00")).status).toBe(200);
    expect(buildCalendar).toHaveBeenLastCalledWith("2026-08-01", "2026-08-31T00:00:00+02:00");
    expect((await get("")).status).toBe(200);
    expect(buildCalendar).toHaveBeenLastCalledWith(undefined, undefined);
  });
});

describe("rhythm block times", () => {
  const id = "fa6523b3-c8e2-4354-ae91-b598bd1f5f2f";
  const patch = (body: unknown) =>
    rhythmPATCH(
      new NextRequest(`http://localhost/api/rhythm/${id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
        headers: { "content-type": "application/json" },
      }),
      { params: Promise.resolve({ id }) },
    );

  it("POST rejects an unparseable at_time instead of saving an untimed block", async () => {
    expect((await rhythmPOST(post("/api/rhythm", { label: "Run", at_time: "7:30" }))).status).toBe(400);
    expect((await rhythmPOST(post("/api/rhythm", { label: "Run", at_time: "07:30" }))).status).toBe(201);
    expect((await rhythmPOST(post("/api/rhythm", { label: "Run" }))).status).toBe(201);
  });

  it("PATCH rejects an unparseable at_time instead of clearing the stored one", async () => {
    expect((await patch({ at_time: "7:30" })).status).toBe(400);
    expect(updateBlock).not.toHaveBeenCalled();
  });

  it("PATCH still clears the time on an explicit empty value", async () => {
    expect((await patch({ at_time: "" })).status).toBe(200);
    expect(updateBlock).toHaveBeenCalledWith(id, { at_time: null });
    expect((await patch({ at_time: "09:15" })).status).toBe(200);
    expect(updateBlock).toHaveBeenLastCalledWith(id, { at_time: "09:15" });
  });
});
