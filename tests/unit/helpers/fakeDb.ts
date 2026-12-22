/**
 * A tiny stand-in for the Supabase query builder, for testing lib modules that
 * talk to the database. Every chained call is recorded; awaiting the chain
 * hands the recorded `Call` to a test-supplied handler that returns the result.
 *
 *   const { db, calls } = fakeDb((call) => ({ data: rows[call.table] }));
 *   vi.mock("@/lib/db", () => ({ db: () => current.db, USER_ID: "test-user" }));
 *
 * Only the shape matters (select/insert/update/upsert/delete + filters), so a
 * handler can inspect `call.op`, `call.payload` and `call.filters` and answer
 * with `{ data }` or `{ error: { message } }`.
 */
export interface FakeCall {
  table: string;
  op: "select" | "insert" | "update" | "upsert" | "delete";
  payload?: unknown;
  /** Chained filter/modifier calls in order, e.g. ["eq", "id", "x"]. */
  filters: unknown[][];
}

export interface FakeResult {
  data?: unknown;
  error?: { message: string } | null;
}

export type FakeHandler = (call: FakeCall) => FakeResult | undefined;

const WRITES = new Set(["insert", "update", "upsert", "delete"]);

/** The value of the first `.eq(column, value)` filter on a call, if any. */
export function eqValue(call: FakeCall, column: string): unknown {
  return call.filters.find((f) => f[0] === "eq" && f[1] === column)?.[2];
}

export function fakeDb(handler: FakeHandler) {
  const calls: FakeCall[] = [];

  function from(table: string) {
    const call: FakeCall = { table, op: "select", filters: [] };
    const builder: unknown = new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === "then") {
            return (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
              calls.push(call);
              const result = handler(call) ?? {};
              return Promise.resolve({ data: null, error: null, ...result }).then(resolve, reject);
            };
          }
          if (typeof prop === "string" && WRITES.has(prop)) {
            return (payload?: unknown) => {
              call.op = prop as FakeCall["op"];
              call.payload = payload;
              return builder;
            };
          }
          return (...args: unknown[]) => {
            call.filters.push([prop, ...args]);
            return builder;
          };
        },
      },
    );
    return builder;
  }

  return { db: { from }, calls };
}
