import { z } from "zod";
import type { Column } from "./schema.ts";

const NUMBER = z.string().regex(/^-?\d+(\.\d+)?$/, "Enter a number");

function itemSchema(c: Column): z.ZodType {
  if (c.options) return z.enum(c.options as [string, ...string[]]);
  return c.items === "number" ? NUMBER : z.string().max(10_000);
}

/** What the form for these columns accepts. Creating a record asks for what it can't do without. */
export function formSchema(cols: Column[], creating: boolean): z.ZodObject {
  const shape: Record<string, z.ZodType> = {};
  for (const c of cols) {
    let t: z.ZodType;
    if (c.kind === "enum") t = z.enum(c.options as [string, ...string[]]);
    else if (c.kind === "boolean") t = z.boolean();
    else if (c.kind === "date") t = z.iso.date();
    else if (c.kind === "datetime") t = z.iso.datetime({ offset: true, local: true });
    // Numbers stay strings so bigint and numeric keep their full precision.
    else if (c.kind === "number") t = NUMBER;
    else if (c.kind === "json") t = z.json();
    else if (c.kind === "list") t = z.array(itemSchema(c)).max(1000);
    else {
      // A binary column counts bytes, which are typed as two characters each.
      const most = c.length && !/binary/.test(c.type) ? c.length : 10_000;
      t = z
        .string()
        .min(creating && c.required ? 1 : 0, "Required")
        .max(most);
    }
    if (c.nullable) t = t.nullable();
    shape[c.name] = (creating && c.required ? t : t.optional()).describe(c.label);
  }
  const schema = z.strictObject(shape);
  if (creating) return schema;
  return schema.refine(
    (v) => Object.keys(v).length > 0,
    "Change at least one field",
  ) as z.ZodObject;
}
