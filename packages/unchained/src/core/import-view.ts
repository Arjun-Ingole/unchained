import type { Row } from "../db/types.ts";
import type { Resource } from "./compile.ts";
import type { Human } from "./define.ts";
import { changesOf } from "./import-plan.ts";
import type { LinkMap, Links } from "./links.ts";

/** A row of a file as people see it, before it is imported or while it waits for approval. */
export interface ImportedRow {
  row: number;
  /** Null for a new record. */
  record: string | null;
  title: string;
  changes: Record<string, { from: unknown; to: unknown }>;
  links: { from: LinkMap; to: LinkMap };
}

export async function showRows(
  links: Links,
  h: Human,
  r: Resource,
  rows: { row: number; record: string | null; before: Row | null; input: Row }[],
): Promise<ImportedRow[]> {
  const maps = await links.of(
    h,
    r,
    rows.flatMap((x) => [x.before ?? {}, x.input]),
  );
  return rows.map(({ row, record, before, input }, i) => {
    const [from = {}, to = {}] = [maps[i * 2], maps[i * 2 + 1]];
    const title = [from[r.title]?.title, before?.[r.title], to[r.title]?.title, input[r.title]];
    return {
      ...{ row, record, title: String(title.find((x) => x != null) ?? "") },
      changes: changesOf(r, before, input),
      links: { from, to },
    };
  });
}
