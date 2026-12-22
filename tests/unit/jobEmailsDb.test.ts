import { beforeEach, describe, expect, it, vi } from "vitest";

import { eqValue, fakeDb, type FakeCall } from "./helpers/fakeDb";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db", () => ({ db: () => state.db, USER_ID: "test-user" }));
vi.mock("@/lib/tasks", () => ({ createTask: vi.fn() }));
vi.mock("@/lib/telegram", () => ({ tgSendMessage: vi.fn(async () => undefined) }));

import { ingestJobEmails, matchApplication, parseSender, triageJobEmails } from "@/lib/jobEmails";
import { tgSendMessage } from "@/lib/telegram";

interface Row {
  id: string;
  name: string;
  metadata: Record<string, unknown>;
}

/** An in-memory `entities` + `applications` store behind the fake query builder. */
function store(entities: Row[], applications: { id: string; org: string; status: string }[]) {
  const appUpdates: { id: string; patch: Record<string, unknown> }[] = [];
  const inserted: Record<string, unknown>[] = [];
  const control = { failAppUpdate: false };
  const handler = (call: FakeCall) => {
    if (call.table === "entities") {
      if (call.op === "insert") {
        inserted.push(...(call.payload as Record<string, unknown>[]));
        return {};
      }
      const id = eqValue(call, "id");
      if (call.op === "update") {
        const row = entities.find((r) => r.id === id);
        if (row) row.metadata = (call.payload as { metadata: Row["metadata"] }).metadata;
        return {};
      }
      if (id) return { data: entities.find((r) => r.id === id) ?? null };
      return { data: entities };
    }
    if (call.table === "applications") {
      if (call.op === "update") {
        if (control.failAppUpdate) return { error: { message: "boom" } };
        const id = eqValue(call, "id") as string;
        const patch = call.payload as Record<string, unknown>;
        appUpdates.push({ id, patch });
        const app = applications.find((a) => a.id === id);
        if (app && typeof patch.status === "string") app.status = patch.status;
        return {};
      }
      return { data: applications };
    }
    return {};
  };
  const fake = fakeDb(handler);
  state.db = fake.db;
  return { appUpdates, inserted, control, calls: fake.calls };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "test-token");
  vi.stubEnv("TELEGRAM_USER_ID", "42");
});

describe("triageJobEmails — daily sweep must be idempotent", () => {
  const interviewMail = (): Row => ({
    id: "e1",
    name: "Invitación a una entrevista",
    metadata: {
      msg_id: "m1",
      from: "Acme Talent <hr@acmerobotics.com>",
      date: "2026-07-01T09:00:00Z",
      snippet: null,
      status: "new",
      application_id: "a1",
      matched_org: "Acme Robotics",
    },
  });

  it("applies an interview outcome once, not again on every daily run", async () => {
    const apps = [{ id: "a1", org: "Acme Robotics", status: "applied" }];
    const s = store([interviewMail()], apps);

    const first = await triageJobEmails();
    expect(first.applicationsUpdated).toBe(1);
    expect(first.alerts).toEqual(["Interview step: Acme Robotics"]);
    expect(apps[0].status).toBe("interview");

    // Day two: the email is still in the lane (status "new"), nothing changed.
    const second = await triageJobEmails();
    expect(second.applicationsUpdated).toBe(0);
    expect(second.alerts).toEqual([]);
    expect(s.appUpdates).toHaveLength(1);
    expect(tgSendMessage).toHaveBeenCalledTimes(1);
  });

  it("does not overwrite a next_action the owner edited after the first run", async () => {
    const apps = [{ id: "a1", org: "Acme Robotics", status: "applied" }];
    const s = store([interviewMail()], apps);
    await triageJobEmails();
    s.appUpdates.length = 0;
    await triageJobEmails();
    expect(s.appUpdates).toEqual([]);
  });

  it("still acts on a different outcome that arrives later for the same email", async () => {
    const mail = interviewMail();
    const apps = [{ id: "a1", org: "Acme Robotics", status: "interview" }];
    mail.metadata.outcome = "interview";
    mail.name = "We regret to inform you: not moving forward";
    const s = store([mail], apps);
    const out = await triageJobEmails();
    expect(out.alerts).toEqual(["Rejected: Acme Robotics"]);
    expect(s.appUpdates).toHaveLength(1);
    expect(apps[0].status).toBe("decision");
  });

  it("retries tomorrow when the application update itself failed", async () => {
    const apps = [{ id: "a1", org: "Acme Robotics", status: "applied" }];
    const row = interviewMail();
    const s = store([row], apps);

    s.control.failAppUpdate = true;
    const first = await triageJobEmails();
    expect(first.applicationsUpdated).toBe(0);
    expect(row.metadata.outcome).toBeUndefined(); // not marked as handled

    s.control.failAppUpdate = false;
    const second = await triageJobEmails();
    expect(second.applicationsUpdated).toBe(1);
    expect(apps[0].status).toBe("interview");
  });
});

describe("ingestJobEmails", () => {
  it("dedupes ids repeated inside one batch", async () => {
    const s = store([], []);
    const item = { id: "m1", subject: "Hello", from: null, date: null, snippet: null };
    const out = await ingestJobEmails([item, { ...item }, { ...item, id: "m2" }]);
    expect(out.received).toBe(3);
    expect(out.inserted).toBe(2);
    expect(s.inserted.map((r) => (r.metadata as { msg_id: string }).msg_id)).toEqual(["m1", "m2"]);
  });
});

describe("sender → application matching, short domains", () => {
  it("keeps the registrable label when a subdomain precedes a short domain", () => {
    expect(parseSender("Support <help@my.ibm.com>").core).toBe("ibm");
    expect(parseSender("alerts@notifications.ing.es").core).toBe("ing");
    expect(parseSender("jobs@careers.bbc.co.uk").core).toBe("bbc");
  });

  it("a short sender domain does not match any org that merely contains it", () => {
    // "ey.com" must not claim "Disney Studios" ("disneystudios" contains "ey").
    const apps = [{ id: "d1", org: "Disney Studios" }];
    expect(matchApplication("Careers <jobs@ey.com>", "Your application", apps)).toBeNull();
    expect(matchApplication("jobs@my.hp.com", "Hello", [{ id: "x", org: "Academy Partners" }])).toBeNull();
  });

  it("still matches a real domain of four or more characters", () => {
    expect(matchApplication("hr@disney.com", "Hello", [{ id: "d1", org: "Disney Studios" }])?.id).toBe("d1");
  });
});
