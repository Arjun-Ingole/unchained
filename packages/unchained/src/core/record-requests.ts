import type { Row } from "../db/types.ts";
import type { Proposal } from "../store/proposals.ts";
import type { Access } from "./access.ts";
import { hasRole } from "./access.ts";
import { type App, CREATE, type Resource, type Rule } from "./compile.ts";
import type { Human } from "./define.ts";
import { isHidden, maskInput, needsPeer } from "./input.ts";
import { keyOf } from "./keys.ts";
import { inputLinks, type LinkMap, type Links } from "./links.ts";
import type { Rows } from "./rows.ts";
import { plainTitle, titleOf } from "./titles.ts";

/** A request together with what it is about, as the person looking at it may see it. */
export interface Loaded {
  p: Proposal;
  r: Resource;
  a: Rule;
  /** The record today. Null for a request to create one. */
  row: Row | null;
  /** Whether someone with an approver role has to decide. */
  peer: boolean;
}

/** Requests about records: who may see, decide and reveal them, and how they look. */
export class RecordRequests {
  constructor(
    private app: App,
    private access: Access,
    private rows: Rows,
    private links: Links,
  ) {}

  /** Who may decide: an approver other than the requester, or the owner of an agent's request. */
  canDecide(h: Human, { p, r, a, peer }: Loaded): boolean {
    if (p.status !== "pending" || !this.access.canRead(h, r)) return false;
    if (this.access.isOwnRequest(h, p, peer)) return false;
    // Without a second role, whoever agrees to what an agent asks could also do it themselves.
    if (!peer && this.access.notTheirs(h, r, a, p.input ?? {}).length) return false;
    return hasRole(h, this.access.deciders(a, peer));
  }

  /** People keep seeing what they decided, because they have to know how it ended. */
  isShown(h: Human, x: Loaded): boolean {
    const own = [x.p.requester.id, x.p.decidedById].includes(h.id);
    return own || this.canDecide(h, x) || this.access.isAuditor(h);
  }

  /** The hidden input fields this person may ask to see. */
  revealable(h: Human, x: Loaded): string[] {
    return Object.keys(x.p.input ?? {}).filter((name) => {
      if (!isHidden(x.r, x.a, name)) return false;
      const column = x.r.all.get(name);
      return column?.sensitive ? this.access.canSee(h, x.r, column) : this.canDecide(h, x);
    });
  }

  /** Leaves out requests about records the person can't see. One query per resource. */
  async load(h: Human, proposals: Proposal[]): Promise<Loaded[]> {
    const groups = Map.groupBy(proposals, (p) => p.resource);
    const loaded = await Promise.all(
      [...groups].map(async ([name, group]) => {
        const r = this.app.resources.get(name);
        if (!r || !this.access.canRead(h, r)) return [];
        const ids = group.flatMap((p) => (p.action === CREATE ? [] : (p.record ?? [])));
        const found = ids.length
          ? await this.rows.guard(() =>
              r.conn.read((tx) => this.rows.findMany(tx, h, r, [...new Set(ids)])),
            )
          : [];
        const rows = new Map(found.map((row) => [keyOf(r, row), row]));
        return group.flatMap((p) => this.about(h, r, p, rows.get(p.record ?? "")) ?? []);
      }),
    );
    const byId = new Map(loaded.flat().map((x) => [x.p.id, x]));
    return proposals.flatMap((p) => byId.get(p.id) ?? []);
  }

  private about(h: Human, r: Resource, p: Proposal, row: Row | undefined): Loaded | null {
    if (p.action === CREATE) {
      const values = { ...this.rows.scopeValues(p.requester, r), ...p.input };
      if (!r.creation || !this.covers(h, r, values)) return null;
      // Without the input a condition can't be judged, so assume the stricter answer.
      const now = p.input ? needsPeer(r.creation, values, p.input) : !!r.creation.approval;
      const peer = p.peer || now;
      return { p, r, a: r.creation, row: null, peer };
    }
    const a = Object.hasOwn(r.allActions, p.action) ? r.allActions[p.action] : undefined;
    if (!a || !row) return null;
    return { p, r, a, row, peer: p.peer || (p.input ? needsPeer(a, row, p.input) : !!a.approval) };
  }

  /** Whether a record that doesn't exist yet would be inside the person's row scope. */
  private covers(h: Human, r: Resource, values: Row): boolean {
    const scope = this.rows.scopeValues(h, r);
    return (
      !!scope && Object.keys(scope).every((k) => k in values) && !this.rows.outside(h, r, values)
    );
  }

  async views(h: Human, all: Proposal[]) {
    const shown = (await this.load(h, all)).filter((x) => this.isShown(h, x));
    const links = await this.linksOf(h, shown);
    return shown.map((x) => {
      const { p, r, a, row, peer } = x;
      const { roles: _, ...requester } = p.requester;
      return {
        ...p,
        ...(row && plainTitle(r) === null
          ? { title: titleOf(r, row, links.get(p.id)?.current ?? {}) ?? p.title }
          : {}),
        requester,
        input: maskInput(r, a, p.input ?? {}),
        /** Whether reveal() would show this person any of the hidden values. */
        canReveal: this.revealable(h, x).length > 0,
        /** False if the input can't be decrypted. Such a request can only be rejected. */
        readable: p.input !== null,
        current: row ? this.rows.view(h, r, row, false).values : {},
        links: links.get(p.id) ?? { current: {}, input: {} },
        actionLabel: a.label,
        resourceLabel: r.label,
        creates: p.action === CREATE,
        danger: !!a.danger,
        mfa: !!a.mfa,
        stale: p.status === "pending" && !!row && row.$version !== p.version,
        canDecide: this.canDecide(h, x),
        needs: peer ? this.access.deciders(a, peer) : [],
      };
    });
  }

  /** Titles of the records that the current values and the proposed ones point to. */
  private async linksOf(h: Human, loaded: Loaded[]) {
    const groups = await Promise.all(
      [...Map.groupBy(loaded, (x) => x.a)].map(async ([a, group]) => {
        const { r } = group[0] as Loaded;
        const [current, input] = await Promise.all([
          this.links.of(
            h,
            r,
            group.map((x) => x.row ?? {}),
          ),
          this.links.of(
            h,
            r,
            group.map((x) => x.p.input ?? {}),
            "conn",
            inputLinks(r, a),
          ),
        ]);
        return group.map((x, i) => {
          const pair: Record<"current" | "input", LinkMap> = {
            current: current[i] ?? {},
            input: input[i] ?? {},
          };
          return [x.p.id, pair] as const;
        });
      }),
    );
    return new Map(groups.flat());
  }
}
