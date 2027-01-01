import { SQL } from "bun";
import { DatabaseError } from "../errors.ts";

const LIMIT = 10_000;

/**
 * Stops a statement that runs too long. MySQL only has a time limit for reading, and a change that
 * never ends would keep its rows locked. People may always stop their own connections' statements.
 */
export async function limited<T>(
  url: string,
  connection: string,
  work: () => Promise<T>,
  limit = LIMIT,
): Promise<T> {
  let stopping: Promise<unknown> | undefined;
  const timer = setTimeout(() => {
    const admin = new SQL(url, { max: 1 });
    stopping = admin
      .unsafe(`KILL QUERY ${BigInt(connection)}`)
      .catch((e) => console.error("[unchained] couldn't stop a slow statement:", e))
      .finally(() => admin.close());
  }, limit);
  try {
    const result = await work();
    if (stopping) throw new DatabaseError("timeout", "limit", "The statement took too long.");
    return result;
  } finally {
    clearTimeout(timer);
    // Otherwise it could stop whatever this connection does next.
    await stopping;
  }
}
