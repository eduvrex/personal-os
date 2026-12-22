import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { e2eSkipReason, envLocalOptional, parseEnv } from "../e2e/env";

const dir = mkdtempSync(path.join(os.tmpdir(), "e2e-env-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function envFile(text: string): string {
  const file = path.join(dir, `env-${Math.random().toString(36).slice(2)}`);
  writeFileSync(file, text);
  return file;
}

describe("parseEnv", () => {
  it("reads plain values, skipping comments and blank lines", () => {
    const vars = parseEnv("# comment\n\nA=1\nB = two \r\nnot a pair\n=orphan\n");
    expect(vars.get("A")).toBe("1");
    expect(vars.get("B")).toBe("two");
    expect(vars.size).toBe(2);
  });

  it("strips surrounding quotes and inline comments the way Next does", () => {
    const vars = parseEnv(`Q1="a b"\nQ2='c'\nC=plain # note\nH=a#b\nE=`);
    expect(vars.get("Q1")).toBe("a b");
    expect(vars.get("Q2")).toBe("c");
    expect(vars.get("C")).toBe("plain");
    expect(vars.get("H")).toBe("a#b");
    expect(vars.get("E")).toBe("");
  });

  it("keeps '=' characters inside the value", () => {
    expect(parseEnv("URL=postgres://u:p@h/db?x=1").get("URL")).toBe("postgres://u:p@h/db?x=1");
  });
});

describe("e2eSkipReason", () => {
  it("skips with a clear message when .env.local is absent", () => {
    const reason = e2eSkipReason(["DASHBOARD_PASSWORD"], path.join(dir, "missing"));
    expect(reason).toMatch(/\.env\.local not found/);
  });

  it("skips when DASHBOARD_PASSWORD is absent or empty", () => {
    expect(e2eSkipReason(["DASHBOARD_PASSWORD"], envFile("AUTH_SECRET=x\n"))).toMatch(
      /DASHBOARD_PASSWORD missing/,
    );
    expect(e2eSkipReason(["DASHBOARD_PASSWORD"], envFile("DASHBOARD_PASSWORD=\n"))).toMatch(
      /DASHBOARD_PASSWORD missing/,
    );
  });

  it("names every missing variable", () => {
    const reason = e2eSkipReason(["A", "B", "C"], envFile("B=1\n"));
    expect(reason).toMatch(/A, C missing/);
  });

  it("runs (returns null) when everything required is present", () => {
    const file = envFile("DASHBOARD_PASSWORD=pw\nAUTH_SECRET=s\n");
    expect(e2eSkipReason(["DASHBOARD_PASSWORD", "AUTH_SECRET"], file)).toBeNull();
    expect(envLocalOptional("AUTH_SECRET", file)).toBe("s");
    expect(envLocalOptional("NOPE", file)).toBeUndefined();
  });
});
