import type { Resource } from "../../lib/types.ts";

/** "Vendor ID" shows vendors by name, so it is called "Vendor". */
const named = <T extends { label: string; link?: string | undefined }>(x: T): T =>
  x.link ? { ...x, label: x.label.replace(/ ID$/, "") } : x;

/** A resource as the screens show it. */
export const prepare = (r: Resource): Resource => ({
  ...r,
  columns: r.columns.map(named),
  actions: r.actions.map((a) => ({
    ...a,
    fields: a.fields.map(named),
  })),
  create: r.create && {
    ...r.create,
    fields: r.create.fields.map(named),
  },
  import: r.import && { ...r.import, fields: r.import.fields.map(named) },
  related: r.related.map((x) => ({
    ...x,
    ...(x.columnLabel ? { columnLabel: x.columnLabel.replace(/ ID$/, "") } : {}),
  })),
});
