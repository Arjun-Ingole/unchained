import type { Db, Tx } from "../db/types.ts";
import { AccessRequests, accessRequestsSchema } from "./access-requests.ts";
import { Agents, agentsSchema } from "./agents.ts";
import { AuditLog, auditSchema } from "./audit.ts";
import { Calls, callsSchema } from "./calls.ts";
import { Grants, grantsSchema } from "./grants.ts";
import { Imports, importsSchema } from "./imports.ts";
import { Mfa, mfaSchema } from "./mfa.ts";
import { Notifications, notificationsSchema } from "./notifications.ts";
import { OAuthStore, oauthSchema } from "./oauth.ts";
import { People, peopleSchema } from "./people.ts";
import { Proposals, proposalsSchema } from "./proposals.ts";
import { Sessions, sessionsSchema } from "./sessions.ts";
import { SignIns, signInsSchema } from "./signins.ts";
import { Views, viewsSchema } from "./views.ts";

/** Created in order on every start, so each statement must be safe to repeat. */
const SCHEMA = [
  "CREATE SCHEMA IF NOT EXISTS unchained",
  ...peopleSchema,
  ...grantsSchema,
  ...accessRequestsSchema,
  ...mfaSchema,
  ...sessionsSchema,
  ...signInsSchema,
  ...agentsSchema,
  ...proposalsSchema,
  ...callsSchema,
  ...importsSchema,
  ...auditSchema,
  ...notificationsSchema,
  ...oauthSchema,
  ...viewsSchema,
];

/** Unchained's own records. Kept apart from your databases, whose schema is never changed. */
export class Store {
  readonly audit: AuditLog;
  readonly people: People;
  readonly grants: Grants;
  readonly accessRequests: AccessRequests;
  readonly mfa: Mfa;
  readonly sessions: Sessions;
  readonly signIns: SignIns;
  readonly agents: Agents;
  readonly proposals: Proposals;
  readonly calls: Calls;
  readonly imports: Imports;
  readonly notifications: Notifications;
  readonly oauth: OAuthStore;
  readonly views: Views;

  private readonly db: Db;

  private constructor(system: Db, secret: string) {
    this.audit = new AuditLog(system, secret);
    // Entries saved through this connection reach the audit log's listeners once committed.
    const db = this.audit.observe(system);
    this.db = db;
    this.grants = new Grants(db);
    this.people = new People(db, this.grants, this.audit);
    this.accessRequests = new AccessRequests(db);
    this.mfa = new Mfa(db, this.audit, secret);
    this.sessions = new Sessions(db);
    this.signIns = new SignIns(db);
    this.agents = new Agents(db, this.audit, this.people);
    this.proposals = new Proposals(db, this.audit, secret);
    this.calls = new Calls(db, secret);
    this.imports = new Imports(db, secret);
    this.notifications = new Notifications(db);
    this.views = new Views(db);
    this.oauth = new OAuthStore(db, this.agents, this.people);
  }

  /** For changes that span several kinds of records, or a change and its audit entry. */
  transaction<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
    return this.db.write(fn);
  }

  static async open(db: Db, secret: string): Promise<Store> {
    if (secret.length < 32) throw new Error("The audit secret must be at least 32 characters.");
    if (db.dialect.name !== "postgres") {
      throw new Error(
        "Unchained keeps its own records in Postgres. Use postgres(), or pglite() to run without a server. Your own data can be in any supported database.",
      );
    }
    await db.write(async (tx) => {
      for (const statement of SCHEMA) await tx.query(statement);
    });
    return new Store(db, secret);
  }
}
