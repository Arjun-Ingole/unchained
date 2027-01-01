import type { Tx } from "../db/types.ts";

/**
 * Closes what an agent asked for and nobody decided on yet, as part of ending that agent. Returns
 * how many there were. Requests that are running are left alone: their outcome still counts.
 */
export async function withdrawRequests(tx: Tx, agentId: string): Promise<number> {
  const rows = await tx.query(
    `UPDATE unchained.proposals SET status = 'withdrawn', note = $2
     WHERE agent_id = $1 AND status = 'pending' RETURNING id`,
    [agentId, WITHDRAWN],
  );
  return rows.length;
}

export const WITHDRAWN = "The agent that asked for this was disconnected before anyone decided.";
