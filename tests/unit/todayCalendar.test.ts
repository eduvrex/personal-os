import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeDb, type FakeCall } from "./helpers/fakeDb";

const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("@/lib/db", () => ({ db: () => state.db, USER_ID: "test-user" }));
vi.mock("@/lib/calendarFeeds", () => ({
  listFeeds: async () => [],
  visibleFeedTexts: async () => [],
}));
vi.mock("@/lib/profile", () => ({ getProfile: async () => ({ key_dates: [] }) }));

/** Load a fresh calendar module with USER_TIMEZONE fixed before localDate reads it. */
async function loadCalendar(timeZone: string) {
  vi.resetModules();
  vi.stubEnv("USER_TIMEZONE", timeZone);
  return import("@/lib/calendar");
}

/** The [from, to) bounds todayCalendarEvents asked the database for. */
async function queriedRange(timeZone: string, nowIso: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(nowIso));
  const rows: FakeCall[] = [];
  const fake = fakeDb((call) => {
    if (call.table === "calendar_events") rows.push(call);
    return undefined;
  });
  state.db = fake.db;
  const { todayCalendarEvents } = await loadCalendar(timeZone);
  await todayCalendarEvents();
  const filters = rows[0].filters;
  return {
    from: filters.find((f) => f[0] === "gte")?.[2],
    toExclusive: filters.find((f) => f[0] === "lt")?.[2],
  };
}

beforeEach(() => vi.clearAllMocks());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("todayCalendarEvents — the query window must cover the local day in every zone", () => {
  it("Madrid (UTC+1/+2): yesterday through tomorrow", async () => {
    expect(await queriedRange("Europe/Madrid", "2026-12-21T09:00:00Z")).toEqual({
      from: "2026-12-20",
      toExclusive: "2026-12-23",
    });
  });

  it("Auckland in summer (UTC+13): the day before still starts a full day back", async () => {
    // Local Dec 21 22:00. A morning event today (08:00 NZDT) is Dec 20 19:00Z,
    // so the window must start at Dec 20, not Dec 21.
    const range = await queriedRange("Pacific/Auckland", "2026-12-21T09:00:00Z");
    expect(range.from).toBe("2026-12-20");
    expect(range.toExclusive).toBe("2026-12-23");
  });

  it("Samoa (UTC-11): the day after still reaches a full day ahead", async () => {
    // Local Dec 21 02:00. An evening event today (22:00 SST) is Dec 22 09:00Z.
    const range = await queriedRange("Pacific/Pago_Pago", "2026-12-21T13:00:00Z");
    expect(range.from).toBe("2026-12-20");
    expect(range.toExclusive).toBe("2026-12-23");
  });

  it("crosses a year boundary", async () => {
    expect(await queriedRange("Europe/Madrid", "2027-01-01T08:00:00Z")).toEqual({
      from: "2026-12-31",
      toExclusive: "2027-01-03",
    });
  });
});
