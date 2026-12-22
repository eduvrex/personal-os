import { beforeEach, describe, expect, it, vi } from "vitest";

import { eqValue, fakeDb, type FakeCall, type FakeResult } from "./helpers/fakeDb";

const state = vi.hoisted(() => ({ db: null as unknown, sync: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: () => state.db, USER_ID: "test-user" }));
vi.mock("@/lib/crypto", () => ({
  decryptSecret: (v: string) => `plain:${v}`,
  encryptSecret: (v: string) => `enc:${v}`,
  isEncrypted: () => true,
}));
vi.mock("@/lib/plaid", () => ({
  plaidClient: () => ({
    accountsBalanceGet: async () => ({
      data: {
        accounts: [
          {
            account_id: "acc1",
            name: "Checking",
            type: "depository",
            subtype: "checking",
            mask: "0000",
            balances: { current: 100, available: 100, limit: null },
          },
        ],
      },
    }),
    liabilitiesGet: async () => {
      throw new Error("PRODUCTS_NOT_SUPPORTED");
    },
    transactionsSync: state.sync,
  }),
}));

import { runSync } from "@/lib/financeSync";

const txn = (id: string, name = "Coffee Shop") => ({
  account_id: "acc1",
  transaction_id: id,
  date: "2026-03-01",
  name,
  merchant_name: null,
  amount: 4.5,
  pending: false,
  category: ["Food and Drink"],
});

interface Setup {
  /** Stored cursor for the item (null → first sync). */
  cursor: string | null;
  removed?: string[];
  added?: ReturnType<typeof txn>[];
  modified?: ReturnType<typeof txn>[];
  /** Make one kind of statement fail: "transactions:delete", "entities:update", … */
  fail?: string;
  /** Local transactions already stored for the item's accounts. */
  local?: { id: string; plaid_transaction_id: string }[];
}

function setup(cfg: Setup) {
  state.sync.mockReset();
  state.sync.mockResolvedValue({
    data: {
      added: cfg.added ?? [],
      modified: cfg.modified ?? [],
      removed: (cfg.removed ?? []).map((transaction_id) => ({ transaction_id })),
      next_cursor: "cursor-2",
      has_more: false,
    },
  });
  const handler = (call: FakeCall): FakeResult | undefined => {
    const key = `${call.table}:${call.op}`;
    if (cfg.fail === key) return { error: { message: `${key} failed` } };
    if (cfg.fail === "entities:select" && key === "entities:select") {
      return { error: { message: "entities:select failed" } };
    }
    switch (key) {
      case "plaid_items:select":
        return { data: [{ id: "item1", access_token: "tok", institution_name: "Test Bank" }] };
      case "finance_accounts:upsert":
        return { data: { id: "fa1" } };
      case "entities:select":
        return {
          data: eqValue(call, "kind") === "plaid_cursor" && cfg.cursor
            ? { id: "cur1", metadata: { cursor: cfg.cursor } }
            : null,
        };
      case "transactions:select":
        return { data: cfg.local ?? [] };
      default:
        return {};
    }
  };
  const fake = fakeDb(handler);
  state.db = fake.db;
  const cursorWrites = () =>
    fake.calls.filter(
      (c) =>
        c.table === "entities" &&
        (c.op === "update" || c.op === "insert") &&
        JSON.stringify(c.payload).includes("cursor-2"),
    );
  return { ...fake, cursorWrites };
}

beforeEach(() => vi.clearAllMocks());

describe("runSync — transaction sync bookkeeping", () => {
  it("advances the cursor after a clean sync", async () => {
    const s = setup({ cursor: "cursor-1", added: [txn("t1")] });
    const res = await runSync();
    expect(res.errors).toEqual({});
    expect(res.transactions).toBe(1);
    expect(s.cursorWrites()).toHaveLength(1);
  });

  it("does not advance the cursor when deleting removed transactions fails", async () => {
    // Plaid reports a pending transaction as removed once the posted one arrives.
    // If that delete silently fails and the cursor still moves on, the pending
    // row is never retried and spending is double-counted for good.
    const s = setup({ cursor: "cursor-1", removed: ["pending-1"], fail: "transactions:delete" });
    const res = await runSync();
    expect(res.errors["Test Bank"]).toMatch(/transactions/);
    expect(s.cursorWrites()).toHaveLength(0);
  });

  it("does not advance the cursor when purging stale rows fails on a first sync", async () => {
    const s = setup({
      cursor: null,
      added: [txn("t1")],
      local: [{ id: "row-9", plaid_transaction_id: "legacy-9" }],
      fail: "transactions:delete",
    });
    const res = await runSync();
    expect(res.errors["Test Bank"]).toMatch(/transactions/);
    expect(s.cursorWrites()).toHaveLength(0);
  });

  it("reports a failed cursor read instead of treating it as a first sync", async () => {
    // A swallowed read error looks like 'no cursor', which triggers a full
    // re-import that purges every local row Plaid did not just return.
    const s = setup({ cursor: "cursor-1", fail: "entities:select" });
    const res = await runSync();
    expect(res.errors["Test Bank"]).toMatch(/transactions/);
    expect(state.sync).not.toHaveBeenCalled();
    expect(s.calls.some((c) => c.table === "transactions" && c.op === "delete")).toBe(false);
  });

  it("reports a failed cursor write", async () => {
    setup({ cursor: "cursor-1", added: [txn("t1")], fail: "entities:update" });
    const res = await runSync();
    expect(res.errors["Test Bank"]).toMatch(/transactions/);
  });

  it("upserts a transaction once when it is both added and modified in one sync", async () => {
    // Two rows with one conflict key in a single INSERT ... ON CONFLICT make
    // Postgres reject the whole statement, which would wedge this item's sync.
    const s = setup({
      cursor: "cursor-1",
      added: [txn("t1", "Coffee"), txn("t2")],
      modified: [txn("t1", "Coffee Roasters")],
    });
    const res = await runSync();
    expect(res.errors).toEqual({});
    const upsert = s.calls.find((c) => c.table === "transactions" && c.op === "upsert");
    const rows = upsert?.payload as { plaid_transaction_id: string; name: string }[];
    expect(rows.map((r) => r.plaid_transaction_id)).toEqual(["t1", "t2"]);
    expect(rows[0].name).toBe("Coffee Roasters");
    expect(res.transactions).toBe(2);
  });
});
