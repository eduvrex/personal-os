import { afterEach, describe, expect, it, vi } from "vitest";

/** localDate reads USER_TIMEZONE once at import, so load a fresh copy per zone. */
async function inZone(timeZone: string) {
  vi.resetModules();
  vi.stubEnv("USER_TIMEZONE", timeZone);
  return import("@/lib/localDate");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("localDateKey — the operator's day, not the server's", () => {
  it("rolls over at local midnight, not UTC midnight", async () => {
    const { localDateKey } = await inZone("Europe/Madrid");
    // 23:30Z on Jan 1 is already 00:30 on Jan 2 in Madrid (UTC+1).
    expect(localDateKey(new Date("2026-01-01T23:30:00Z"))).toBe("2026-01-02");
    expect(localDateKey(new Date("2026-01-01T22:59:00Z"))).toBe("2026-01-01");
  });

  it("stays on the previous day west of UTC", async () => {
    const { localDateKey } = await inZone("America/Denver");
    // 03:00Z on Jul 1 is 21:00 on Jun 30 in Denver (UTC-6 in summer).
    expect(localDateKey(new Date("2026-07-01T03:00:00Z"))).toBe("2026-06-30");
  });

  it("defaults to the current instant", async () => {
    const { localDateKey } = await inZone("Europe/Madrid");
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-31T23:30:00Z"));
    expect(localDateKey()).toBe("2027-01-01");
  });
});

describe("shiftDateKey / prevDayKey — pure calendar arithmetic", () => {
  it("crosses month, year and leap-day boundaries", async () => {
    const { shiftDateKey, prevDayKey } = await inZone("Europe/Madrid");
    expect(shiftDateKey("2026-01-31", 1)).toBe("2026-02-01");
    expect(shiftDateKey("2026-12-31", 1)).toBe("2027-01-01");
    expect(shiftDateKey("2027-01-01", -1)).toBe("2026-12-31");
    expect(shiftDateKey("2028-02-28", 1)).toBe("2028-02-29");
    expect(shiftDateKey("2027-02-28", 1)).toBe("2027-03-01");
    expect(shiftDateKey("2026-03-01", -1)).toBe("2026-02-28");
    expect(shiftDateKey("2026-07-10", 0)).toBe("2026-07-10");
    expect(prevDayKey("2026-03-29")).toBe("2026-03-28"); // Madrid spring-forward day
    expect(prevDayKey("2026-10-26")).toBe("2026-10-25"); // Madrid fall-back day
  });

  it("is unaffected by the runtime's own timezone around DST", async () => {
    const { shiftDateKey } = await inZone("America/Denver");
    expect(shiftDateKey("2026-03-07", 1)).toBe("2026-03-08"); // US spring forward
    expect(shiftDateKey("2026-03-08", 1)).toBe("2026-03-09");
    expect(shiftDateKey("2026-11-01", -1)).toBe("2026-10-31"); // US fall back
  });
});

describe("localToUtcIso — wall-clock time in the operator's zone", () => {
  it("applies the winter and summer offsets", async () => {
    const { localToUtcIso } = await inZone("Europe/Madrid");
    expect(localToUtcIso("2026-01-15", "09:00")).toBe("2026-01-15T08:00:00.000Z"); // CET
    expect(localToUtcIso("2026-07-15", "09:00")).toBe("2026-07-15T07:00:00.000Z"); // CEST
  });

  it("is right on either side of the spring-forward change (Madrid, 29 Mar 2026)", async () => {
    const { localToUtcIso } = await inZone("Europe/Madrid");
    expect(localToUtcIso("2026-03-29", "01:30")).toBe("2026-03-29T00:30:00.000Z"); // still CET
    expect(localToUtcIso("2026-03-29", "03:30")).toBe("2026-03-29T01:30:00.000Z"); // already CEST
  });

  it("maps the skipped hour to a real instant after the gap", async () => {
    const { localToUtcIso } = await inZone("Europe/Madrid");
    // 02:30 never happens on 29 Mar; it must still be a valid instant, not NaN.
    const iso = localToUtcIso("2026-03-29", "02:30");
    expect(Number.isNaN(Date.parse(iso))).toBe(false);
    expect(Date.parse(iso)).toBe(Date.parse("2026-03-29T01:30:00Z"));
  });

  it("handles the repeated hour after fall-back deterministically (Madrid, 25 Oct 2026)", async () => {
    const { localToUtcIso } = await inZone("Europe/Madrid");
    expect(localToUtcIso("2026-10-25", "01:30")).toBe("2026-10-24T23:30:00.000Z"); // CEST
    expect(localToUtcIso("2026-10-25", "03:30")).toBe("2026-10-25T02:30:00.000Z"); // CET
    const ambiguous = Date.parse(localToUtcIso("2026-10-25", "02:30"));
    expect([Date.parse("2026-10-25T00:30:00Z"), Date.parse("2026-10-25T01:30:00Z")]).toContain(ambiguous);
  });

  it("works west of UTC and across the date line of the UTC day", async () => {
    const { localToUtcIso } = await inZone("America/Denver");
    expect(localToUtcIso("2026-07-01", "20:00")).toBe("2026-07-02T02:00:00.000Z"); // MDT, UTC-6
    expect(localToUtcIso("2026-12-31", "23:30")).toBe("2027-01-01T06:30:00.000Z"); // MST, UTC-7
  });

  it("round-trips through localDateKey", async () => {
    const { localToUtcIso, localDateKey } = await inZone("Europe/Madrid");
    for (const [day, time] of [["2026-12-31", "23:59"], ["2026-01-01", "00:00"], ["2026-06-30", "00:30"]]) {
      expect(localDateKey(new Date(localToUtcIso(day, time)))).toBe(day);
    }
  });
});

describe("consecutiveDayStreak", () => {
  it("counts back from today, or yesterday when today is not logged yet", async () => {
    const { consecutiveDayStreak } = await inZone("Europe/Madrid");
    const days = new Set(["2026-07-08", "2026-07-09", "2026-07-10"]);
    expect(consecutiveDayStreak(days, "2026-07-10")).toBe(3);
    expect(consecutiveDayStreak(days, "2026-07-11")).toBe(3); // today not logged yet
    expect(consecutiveDayStreak(days, "2026-07-12")).toBe(0); // missed a whole day
  });

  it("stops at the first gap and ignores older runs", async () => {
    const { consecutiveDayStreak } = await inZone("Europe/Madrid");
    const days = new Set(["2026-07-01", "2026-07-02", "2026-07-04", "2026-07-05"]);
    expect(consecutiveDayStreak(days, "2026-07-05")).toBe(2);
  });

  it("runs across month, year and leap-day boundaries", async () => {
    const { consecutiveDayStreak } = await inZone("Europe/Madrid");
    expect(
      consecutiveDayStreak(new Set(["2026-12-30", "2026-12-31", "2027-01-01"]), "2027-01-01"),
    ).toBe(3);
    expect(
      consecutiveDayStreak(new Set(["2028-02-28", "2028-02-29", "2028-03-01"]), "2028-03-01"),
    ).toBe(3);
  });

  it("is zero for an empty set", async () => {
    const { consecutiveDayStreak } = await inZone("Europe/Madrid");
    expect(consecutiveDayStreak(new Set(), "2026-07-10")).toBe(0);
  });
});
