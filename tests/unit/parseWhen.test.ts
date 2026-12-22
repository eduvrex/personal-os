import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/ai", () => ({
  anthropicClient: vi.fn(),
  openaiClient: vi.fn(),
  lightModel: () => "test-model",
  textFrom: () => "",
}));

import { parseWhen } from "@/lib/router/classifyCapture";

// 2026-07-10 is a Friday.
const TODAY = "2026-07-10";
const when = (text: string, today = TODAY) => parseWhen(text, today);

describe("parseWhen — month names must be real month names", () => {
  // The old pattern accepted ANY word starting with a month prefix, so ordinary
  // sentences were read as dates, and reconcileExtraction then let that
  // source-grounded "date" override the model's answer.
  it.each([
    ["Read novel 3 for class", "nov"],
    ["Buy 2 decorations for the party", "dec"],
    ["Review 3 marketing drafts", "mar"],
    ["Decide 5 options before lunch", "dec"],
    ["Email 4 separate people", "sep"],
    ["Interview 10 junior candidates", "jun"],
    ["Sort 2 octopus drawings", "oct"],
  ])("does not read %j as a date (%s)", (text) => {
    expect(when(text).date).toBeNull();
  });

  it("still reads genuine month names and abbreviations", () => {
    expect(when("dinner July 15").date).toBe("2026-07-15");
    expect(when("dinner 15 jul").date).toBe("2026-07-15");
    expect(when("deadline Sept 3").date).toBe("2026-09-03");
    expect(when("deadline sep. 3rd").date).toBe("2026-09-03");
    expect(when("exam on the 20th of december").date).toBe("2026-12-20");
    expect(when("trip 2 may").date).toBe("2027-05-02");
    expect(when("trip may 20").date).toBe("2027-05-20");
    expect(when("pay rent on 1 August").date).toBe("2026-08-01");
  });

  it("rolls a past date to next year and keeps today", () => {
    expect(when("march 5th").date).toBe("2027-03-05");
    expect(when("july 10").date).toBe("2026-07-10");
  });
});

describe("parseWhen — only real calendar days", () => {
  it("rejects days a month does not have", () => {
    expect(when("party feb 30").date).toBeNull();
    expect(when("party 31 apr").date).toBeNull();
    expect(when("due 2026-02-30").date).toBeNull();
    expect(when("due 2026-99-40").date).toBeNull();
  });

  it("finds the next real Feb 29 instead of an invalid date", () => {
    expect(when("birthday feb 29", "2027-01-05").date).toBe("2028-02-29");
    expect(when("birthday feb 29", "2028-03-10").date).toBe("2032-02-29");
  });

  it("falls through to later rules when the ISO date is not real", () => {
    expect(when("due 2026-02-30, send it tomorrow").date).toBe("2026-07-11");
  });
});

describe("parseWhen — clock times", () => {
  it("never produces an impossible time", () => {
    expect(when("call at 3:75pm").time).toBeNull();
    expect(when("call at 13pm").time).toBeNull();
    expect(when("call at 99pm").time).toBeNull();
  });

  it("handles the noon/midnight edge of the 12-hour clock", () => {
    expect(when("lunch at 12pm").time).toBe("12:00");
    expect(when("flight at 12am").time).toBe("00:00");
    expect(when("flight at 12:30 a.m.").time).toBe("00:30");
    expect(when("dinner at 7:05 p.m.").time).toBe("19:05");
    expect(when("gym 18:45").time).toBe("18:45");
  });
});
