import type { Tx } from "./types.ts";

/**
 * Postgres refuses everything after a statement that failed. Other databases carry on, or have
 * already undone the transaction, so code that catches the error could save half a change. This
 * gives them the same rule. Call `check` before committing.
 */
export function failOnce(tx: Tx): { tx: Tx; check: () => void } {
  let failed: unknown;
  const check = () => {
    if (failed) throw failed;
  };
  return {
    check,
    tx: {
      dialect: tx.dialect,
      query: async (text, params) => {
        check();
        try {
          return await tx.query(text, params);
        } catch (e) {
          failed = e;
          throw e;
        }
      },
    },
  };
}
