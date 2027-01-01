import { z } from "zod";
import { type Fail, failer, type Resource } from "./compile.ts";
import type { AnyAction } from "./define.ts";

/** Finds the resources that links point to, once all of them are known. */
export function connectLinks(resources: Map<string, Resource>, r: Resource): void {
  const fail = failer(r.name);
  for (const [col, to] of Object.entries(r.links ?? {})) {
    const c = r.cols.find((x) => x.name === col) ?? fail(`link "${col}" isn't in columns`);
    // A linked title would say what the masked key is.
    if (c.sensitive) fail(`sensitive column "${col}" can't be a link`);
    const target = targetOf(resources, col, to, fail);
    const [key] = target.keys;
    if (r.dialect.keyType(c) !== target.dialect.keyType(key)) {
      fail(`link "${col}" is ${c.type}, but the key of "${to}" is ${key.type}`);
    }
    r.linked.set(col, target);
  }
  for (const [name, a] of Object.entries(r.allActions)) {
    if (!a.links) continue;
    const own = (message: string) => fail(`action "${name}": ${message}`);
    r.inputLinks.set(a.links, connectInput(resources, r, a, a.links, own));
  }
}

function targetOf(resources: Map<string, Resource>, col: string, to: string, fail: Fail): Resource {
  const target = resources.get(to) ?? fail(`link "${col}" points to unknown resource "${to}"`);
  if (target.keys.length > 1) {
    fail(`link "${col}" can't point to "${to}", whose key has several columns`);
  }
  return target;
}

function connectInput(
  resources: Map<string, Resource>,
  r: Resource,
  a: AnyAction,
  links: Record<string, string>,
  fail: Fail,
): Map<string, Resource> {
  const all = new Map(r.linked);
  for (const [field, to] of Object.entries(links)) {
    const schema = a.input?.shape[field] ?? fail(`link "${field}" isn't in its input`);
    if (!isKey(schema)) fail(`link "${field}" has to be a text or a number`);
    // Its title would say what the hidden key is.
    if (a.masked?.includes(field) || r.all.get(field)?.sensitive) {
      fail(`link "${field}" is hidden, so nobody could see what was picked`);
    }
    if (r.linked.has(field) && r.links?.[field] !== to) {
      fail(`"${field}" is a link to "${r.links?.[field]}" already`);
    }
    all.set(field, targetOf(resources, field, to, fail));
  }
  return all;
}

/** One key, or none. A list of them would be checked as if it were one. */
function isKey(schema: z.ZodType): boolean {
  const json = z.toJSONSchema(schema, { io: "input", unrepresentable: "any" });
  const types = (json.anyOf ?? [json]).flatMap((x) => (typeof x === "object" ? x.type : []));
  return types.every((t) => t && ["string", "number", "integer", "null"].includes(t));
}
