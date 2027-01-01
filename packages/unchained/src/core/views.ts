import { Params } from "../db/dialect.ts";
import type { Store } from "../store/index.ts";
import type { StoredView, ViewContent } from "../store/views.ts";
import type { Access } from "./access.ts";
import type { Resource } from "./compile.ts";
import type { Human } from "./define.ts";
import { AppError, notFound } from "./errors.ts";
import { filterParams, parseFilters } from "./filters.ts";
import { open, whereSql } from "./query.ts";
import type { Rows } from "./rows.ts";

const MAX_NAME = 60;
const MAX_QUERY = 4_000;
/** Of one person's own, for one resource. */
const MAX_OWN = 50;

export interface View extends ViewContent {
  id: string;
  resource: string;
  /** Who made it. Null for one's own. */
  by: string | null;
  /** They made it, or look after the app. */
  canEdit: boolean;
  /** The list opens with it, for this person. */
  first: boolean;
}

/**
 * Named lists. A view only says what to ask for: reading it goes through the same checks as any
 * list, so it can't show anyone a record or a column that they couldn't already see.
 */
export class ViewsService {
  constructor(
    private access: Access,
    private rows: Rows,
    private store: Store,
  ) {}

  async list(h: Human): Promise<View[]> {
    const [all, choices] = await Promise.all([
      this.store.views.visible(h.id),
      this.store.views.choices(h.id),
    ]);
    const readable = new Set(this.access.readable(h).map((r) => r.name));
    const place = (v: StoredView) => {
      const at = choices.get(v.resource)?.order.indexOf(v.id) ?? -1;
      return at < 0 ? Number.MAX_SAFE_INTEGER : at;
    };
    return all
      .filter((v) => readable.has(v.resource))
      .toSorted((a, b) => place(a) - place(b))
      .map(({ owner, ...v }) => ({
        ...v,
        by: owner.id === h.id ? null : owner.name,
        canEdit: this.canEdit(h, { ...v, owner }),
        first: choices.get(v.resource)?.first === v.id,
      }));
  }

  /** Admins can tidy up what others shared, such as the views of someone who left. */
  private canEdit = (h: Human, v: StoredView) =>
    v.owner.id === h.id || (v.shared && this.access.isAdmin(h));

  async create(h: Human, resource: string, given: ViewContent): Promise<{ id: string }> {
    const r = this.access.resource(h, resource);
    const content = this.checked(h, r, given);
    const own = (await this.store.views.visible(h.id)).filter(
      (v) => v.owner.id === h.id && v.resource === resource,
    );
    if (own.length >= MAX_OWN) {
      throw new AppError("invalid", `You have ${MAX_OWN} views here already. Delete one first.`);
    }
    return { id: await this.store.views.create(resource, h.id, content) };
  }

  async update(h: Human, id: string, given: Partial<ViewContent>): Promise<void> {
    const v = await this.own(h, id);
    const r = this.access.resource(h, v.resource);
    await this.store.views.update(id, this.checked(h, r, { ...v, ...given }));
  }

  async remove(h: Human, id: string): Promise<void> {
    await this.own(h, id);
    await this.store.views.remove(id);
  }

  /** The order of someone's views in the menu, and the one a list opens with. */
  async arrange(h: Human, resource: string, order: string[], first: string | null): Promise<void> {
    this.access.resource(h, resource);
    const seen = (await this.list(h)).filter((v) => v.resource === resource).map((v) => v.id);
    if (first !== null && !seen.includes(first)) throw notFound();
    const known = [...new Set(order)].filter((id) => seen.includes(id));
    await this.store.views.choose(h.id, resource, { order: known, first });
  }

  private async own(h: Human, id: string): Promise<StoredView> {
    const v = await this.store.views.find(id);
    const r = v && this.access.readable(h).some((x) => x.name === v.resource);
    if (!v || !r || (v.owner.id !== h.id && !v.shared)) throw notFound();
    if (!this.canEdit(h, v)) {
      throw new AppError("forbidden", "Only the person who made this view can change it.");
    }
    return v;
  }

  /** Refuses what a list would refuse, so a view can't be used to name a hidden column. */
  private checked(h: Human, r: Resource, v: ViewContent): ViewContent {
    const name = v.name.trim();
    if (!name) throw new AppError("invalid", "Give the view a name.");
    if (name.length > MAX_NAME) {
      throw new AppError("invalid", `A name can have ${MAX_NAME} characters at most.`);
    }
    if (v.query.length > MAX_QUERY) throw new AppError("invalid", "There are too many filters.");
    const given = new URLSearchParams(v.query);
    const filters = parseFilters(given);
    const search = given.get("search")?.trim() ?? "";
    const sort = given.get("sort");
    const dir = given.get("dir") === "desc" ? ("desc" as const) : ("asc" as const);
    whereSql(this.rows, h, r, { search, filters }, new Params(r.dialect));
    for (const column of Object.keys(filters)) open(r, column);
    if (sort) open(r, sort);
    for (const c of v.columns ?? []) {
      if (!r.cols.some((x) => x.name === c)) throw new AppError("invalid", `No column "${c}".`);
    }
    const query = new URLSearchParams([
      ...(search ? [["search", search] as [string, string]] : []),
      ...filterParams(filters),
      ...(sort
        ? ([
            ["sort", sort],
            ["dir", dir],
          ] as [string, string][])
        : []),
    ]);
    const { shared, columns } = v;
    return { name, shared, query: query.toString(), columns: columns && [...new Set(columns)] };
  }
}
