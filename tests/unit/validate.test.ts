import { describe, expect, it } from "vitest";

import {
  asObject,
  isUuid,
  keyDateArray,
  milestoneArray,
  oneOf,
  optDateKey,
  optHexColor,
  isRealDateKey,
  optIsoDate,
  optNum,
  optStr,
  optTime,
  reqStr,
  strArray,
  ValidationError,
} from "@/lib/validate";

describe("asObject", () => {
  it("accepts plain objects", () => {
    expect(asObject({ a: 1 })).toEqual({ a: 1 });
  });
  it("rejects null, arrays, and primitives", () => {
    expect(() => asObject(null)).toThrow(ValidationError);
    expect(() => asObject([1])).toThrow(ValidationError);
    expect(() => asObject("x")).toThrow(ValidationError);
  });
});

describe("reqStr / optStr", () => {
  it("trims and enforces caps", () => {
    expect(reqStr("  hi  ", "f", 10)).toBe("hi");
    expect(() => reqStr("x".repeat(11), "f", 10)).toThrow(/exceeds/);
    expect(() => reqStr("", "f", 10)).toThrow(/required/);
    expect(() => reqStr(42, "f", 10)).toThrow(/required/);
  });
  it("optStr maps empty to null and rejects non-strings", () => {
    expect(optStr(undefined, "f", 5)).toBeNull();
    expect(optStr("", "f", 5)).toBeNull();
    expect(optStr(" a ", "f", 5)).toBe("a");
    expect(() => optStr(3, "f", 5)).toThrow(ValidationError);
  });
});

describe("oneOf / optNum", () => {
  it("enforces enums", () => {
    expect(oneOf("a", "f", ["a", "b"])).toBe("a");
    expect(() => oneOf("c", "f", ["a", "b"])).toThrow(/one of/);
    expect(oneOf(null, "f", ["a"], true)).toBeNull();
  });
  it("clamps numbers to range", () => {
    expect(optNum("42", "f", 0, 100)).toBe(42);
    expect(optNum(null, "f", 0, 1)).toBeNull();
    expect(() => optNum(101, "f", 0, 100)).toThrow(/range/);
    expect(() => optNum("nope", "f", 0, 100)).toThrow(/number/);
  });
});

describe("isUuid / dates / colors", () => {
  it("validates uuids", () => {
    expect(isUuid("fa6523b3-c8e2-4354-ae91-b598bd1f5f2f")).toBe(true);
    expect(isUuid("not-a-uuid")).toBe(false);
    expect(isUuid(42)).toBe(false);
  });
  it("validates date keys", () => {
    expect(optDateKey("2027-01-15", "f")).toBe("2027-01-15");
    expect(optDateKey("2027-01-15T10:00:00Z", "f")).toBe("2027-01-15");
    expect(optDateKey(null, "f")).toBeNull();
    expect(() => optDateKey("15/01/2027", "f")).toThrow(ValidationError);
  });
  it("validates iso datetimes", () => {
    expect(optIsoDate("2026-07-01T12:00:00.000Z", "f")).toBe("2026-07-01T12:00:00.000Z");
    expect(() => optIsoDate("garbage", "f")).toThrow(ValidationError);
  });
  it("validates hex colors", () => {
    expect(optHexColor("#41d4c2", "f")).toBe("#41d4c2");
    expect(() => optHexColor("red", "f")).toThrow(ValidationError);
    expect(() => optHexColor("#fff", "f")).toThrow(ValidationError);
  });
});

describe("shape validators", () => {
  it("strArray dedupes, trims, and caps", () => {
    expect(strArray(["a", " a ", "b"], "f", 10, 5)).toEqual(["a", "b"]);
    expect(() => strArray("x", "f", 10, 5)).toThrow(ValidationError);
    expect(() => strArray(Array(11).fill("x"), "f", 10, 5)).toThrow(/exceeds/);
  });
  it("milestoneArray normalizes and preserves optional dates", () => {
    const out = milestoneArray(
      [
        { label: "Exam prep", done: false, date: "2026-12-01" },
        { text: "goal-item shape", done: 1 },
        { label: "", done: false },
        { label: "no date", done: true, date: "junk" },
      ],
      "f",
    );
    expect(out).toEqual([
      { label: "Exam prep", done: false, date: "2026-12-01" },
      { label: "goal-item shape", done: true },
      { label: "no date", done: true },
    ]);
  });
  it("keyDateArray validates dates and drops empties", () => {
    const out = keyDateArray(
      [{ label: "Graduate", date: "2027-05-15" }, { label: "", date: "" }, "junk"],
      "f",
    );
    expect(out).toEqual([{ label: "Graduate", date: "2027-05-15" }]);
  });
});

describe("impossible calendar dates are rejected, not rolled over", () => {
  // Date.parse("2026-02-31T00:00:00Z") quietly becomes March 3rd, so a bare
  // "does it parse" check lets a date Postgres will refuse through to a 500.
  it("isRealDateKey checks the calendar, including leap years", () => {
    expect(isRealDateKey("2024-02-29")).toBe(true);
    expect(isRealDateKey("2026-02-29")).toBe(false);
    expect(isRealDateKey("2026-02-31")).toBe(false);
    expect(isRealDateKey("2026-04-31")).toBe(false);
    expect(isRealDateKey("2026-00-10")).toBe(false);
    expect(isRealDateKey("2026-13-01")).toBe(false);
    expect(isRealDateKey("2026-1-1")).toBe(false);
  });

  it("optDateKey rejects a day that does not exist", () => {
    expect(() => optDateKey("2026-02-31", "f")).toThrow(ValidationError);
    expect(() => optDateKey("2026-04-31T09:00:00Z", "f")).toThrow(ValidationError);
    expect(optDateKey("2028-02-29", "f")).toBe("2028-02-29");
  });

  it("optIsoDate rejects impossible days and non-ISO strings Date.parse tolerates", () => {
    expect(() => optIsoDate("2026-02-31T10:00:00Z", "f")).toThrow(ValidationError);
    expect(() => optIsoDate("1", "f")).toThrow(ValidationError);
    expect(() => optIsoDate("March 5, 2026", "f")).toThrow(ValidationError);
    expect(optIsoDate("2026-07-01", "f")).toBe("2026-07-01");
    expect(optIsoDate("2026-07-01T12:00:00+02:00", "f")).toBe("2026-07-01T12:00:00+02:00");
  });

  it("milestone and key-date arrays drop dates that do not exist", () => {
    expect(milestoneArray([{ label: "x", date: "2026-02-31" }], "f")).toEqual([
      { label: "x", done: false },
    ]);
    expect(keyDateArray([{ label: "x", date: "2026-13-45" }], "f")).toEqual([
      { label: "x", date: "" },
    ]);
  });
});

describe("optNum is strict about numeric strings", () => {
  it("rejects trailing garbage that parseFloat would swallow", () => {
    expect(() => optNum("12abc", "f", 0, 100)).toThrow(/number/);
    expect(() => optNum("1,5", "f", 0, 100)).toThrow(/number/);
    expect(() => optNum("0x10", "f", 0, 100)).toThrow(/number/);
  });
  it("treats blank strings as absent and trims padding", () => {
    expect(optNum("   ", "f", 0, 100)).toBeNull();
    expect(optNum(" 5 ", "f", 0, 100)).toBe(5);
    expect(optNum("2.5", "f", 0, 100)).toBe(2.5);
    expect(optNum("-3", "f", -10, 10)).toBe(-3);
    expect(optNum(".5", "f", 0, 1)).toBe(0.5);
  });
  it("still rejects non-finite and non-numeric types", () => {
    expect(() => optNum(NaN, "f", 0, 1)).toThrow(/number/);
    expect(() => optNum(true, "f", 0, 1)).toThrow(/number/);
    expect(() => optNum("Infinity", "f", 0, 1)).toThrow(/number/);
  });
});

describe("optTime", () => {
  it("accepts HH:MM and maps empty to null", () => {
    expect(optTime("07:30", "f")).toBe("07:30");
    expect(optTime(" 23:59 ", "f")).toBe("23:59");
    expect(optTime("", "f")).toBeNull();
    expect(optTime(null, "f")).toBeNull();
    expect(optTime(undefined, "f")).toBeNull();
  });
  it("rejects anything else instead of silently dropping it", () => {
    for (const bad of ["7:30", "24:00", "12:60", "noon", "07:30:00", 730]) {
      expect(() => optTime(bad, "at_time")).toThrow(ValidationError);
    }
  });
});
