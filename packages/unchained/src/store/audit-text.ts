/**
 * Keeps long values out of the indexes, which refuse them. Someone could otherwise make an entry
 * fail by choosing a long enough record id. The full value is always in `body`.
 */
export const key = (value: string) =>
  `CASE WHEN length(${value}) <= 200 THEN ${value} ELSE left(${value}, 100) || md5(${value}) END`;

/**
 * Postgres can't store NUL or half of a surrogate pair in JSON. Replacing them keeps a strange
 * value typed by one person from failing the entry, and everyone else's in the same batch.
 */
export const storable = (json: string) =>
  json.replace(/\\(?:u(0000|d[89a-f][0-9a-f]{2})|(.))/gi, (all, bad) => (bad ? "\\ufffd" : all));
