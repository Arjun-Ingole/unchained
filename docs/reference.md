# Every option

A test compares these tables with the code, so none is missing. **Needed** in the second column means there is no default.

## App

In `defineApp({ … })`, in `app.ts`.

<!-- options: AppDef -->
| Option | Default | What it does |
| --- | --- | --- |
| `name` | needed | The app's name, in the menu and on the sign-in page |
| `databases` | needed | [Your databases](databases.md#connect) by name. Resources use `main` unless they say otherwise. Each can be `{ primary, replica }` |
| `resources` | needed | The [tables people can use](resources.md), in the order of the menu |
| `auditors` | needed | Roles that may read the whole audit log. Can be empty |
| `admins` | nobody | Roles that may [manage people](sign-in.md#people-and-roles) |
| `requireMfa` | nobody | Roles that can only be used [with two-factor](permissions.md#two-factor) |
| `imageHosts` | none | Servers that [pictures](tables.md#names-and-formats) may come from, each written in full |
| `dashboards` | none | [Dashboards](dashboards.md) by name |
| `pages` | none | [Your own pages](pages.md) by name |
| `endpoints` | none | [Server functions](pages.md#the-endpoints) for those pages, by name |
| `notify` | none | `{ webhooks: [ … ] }`. See [webhooks](#webhooks) |

Names are written in `lower_snake_case`. They appear in addresses and in the audit log, so changing one later breaks links and leaves older entries under the old name.

## Resource

In `resource({ … })`. Explained in [define a resource](resources.md), [fit your tables](tables.md) and [permissions](permissions.md).

<!-- options: ResourceDef -->
| Option | Default | What it does |
| --- | --- | --- |
| `label` | needed | Its name in the menu |
| `singular` | made from `label` | What one record is called: `"person"` |
| `description` | none | Explains it, also to agents |
| `group` | none | A heading in the menu that it shares with others |
| `db` | `"main"` | Which of the app's databases it is in |
| `table` | needed | The table, with its schema if needed: `"billing.invoices"` |
| `primaryKey` | the table's own | The column, or a list of them, that tells records apart. Needed for views |
| `title` | needed | The column that names a record, which must be in `columns`. Or [several, or a function](resources.md#titles) |
| `columns` | needed | The columns to show, in order. The key is always included |
| `display` | made from the name and type | [A label, help and a format](tables.md#names-and-formats) for each column |
| `choices` | from the database | [What can be chosen](tables.md#choices) in a column |
| `computed` | none | [Read-only columns](tables.md#computed-columns) that aren't in the table |
| `search` | none | Columns the search box looks in |
| `sort` | the key, ascending | `{ column, direction: "asc" }` or `"desc"` |
| `read` | needed | Roles that may see it |
| `sensitive` | none | Columns to hide, each with the roles that may see it |
| `scope` | every record | A function that [limits which records](permissions.md#rows) a person sees |
| `links` | none | Columns that hold another resource's key |
| `related` | what links here | [Lists of records further away](resources.md#links-to-other-tables) on a record's page |
| `defaults` | none | What new records get in columns [nobody typed in](tables.md#keys-and-times-your-app-fills-in) |
| `touch` | none | What every change sets, such as `{ updated_at: now }` |
| `create` | nobody | `{ fields, access }`, and `approval`, `agents`, `mfa` |
| `edit` | nobody | The same, and `bulk`, [`only` and `available`](resources.md#adding-and-editing) |
| `archive` | nobody | `{ set, access }`, and `approval`, `agents`, `mfa`, `bulk` |
| `export` | nobody | `{ access }`, and `mfa` |
| `import` | nobody | `{ access }`, and `approval`, `mfa`. See [importing](resources.md#importing) |
| `actions` | none | [Your own actions](actions.md) by name |

**Related**

<!-- options: RelatedDef -->
| Option | Default | What it does |
| --- | --- | --- |
| `path` | needed | The steps from this record: link columns, and resources that link to where you are |
| `label` | the last resource's | The heading |
| `columns` | a status, and an amount or date | Up to 3 columns next to each title |

## Action

In `action({ … })`. Explained in [actions and approvals](actions.md).

<!-- options: ActionDef -->
| Option | Default | What it does |
| --- | --- | --- |
| `label` | needed | The button's text |
| `description` | needed | Says what it does, to people and agents |
| `access` | needed | Roles that may run it |
| `run` | needed without `call` | Your code. Changes your database |
| `call` | none | Works in [another service](service-calls.md) first. See [call](#call) |
| `input` | none | The form, as a `z.object` |
| `start` | empty | Returns what [the form](actions.md#the-form) starts with, from the record |
| `links` | none | Fields of the form that [pick a record](actions.md#the-form) of another resource |
| `available` | always | Returns whether a record can have this done to it now |
| `approval` | none | Who has to agree, and when |
| `agents` | `"never"` | `"propose"` lets agents ask for it |
| `bulk` | `false` | Offers it for up to 100 selected records |
| `danger` | `false` | Shows it in red |
| `mfa` | `false` | Needs two-factor to run or approve |
| `masked` | none | Fields of the form to hide in the log and in requests. Agents can't fill them in |

**Approval**

<!-- options: Approval -->
| Option | Default | What it does |
| --- | --- | --- |
| `by` | needed | Roles that may approve. Never the person who asked |
| `when` | always | Returns whether this case needs approval, from `{ record, input }` |

### Call

Explained in [actions that call another service](service-calls.md). Endpoints that change something take the same options.

<!-- options: ServiceCall<unknown, unknown, unknown> -->
| Option | Default | What it does |
| --- | --- | --- |
| `check` | none | Runs just before, only reading. Throw an `AppError` to stop |
| `send` | needed | Does the work in the other service |
| `seconds` | `20` | How long to wait, 60 at most |
| `retryHours` | none | How long the service remembers a key. Within it, people can safely try again |

**`service()`** makes a small client for `send`:

<!-- options: ServiceOptions -->
| Option | Default | What it does |
| --- | --- | --- |
| `name` | needed | What people see in messages |
| `url` | needed | The address everything is below. Nothing else is called |
| `headers` | none | Sent every time, such as the access key. An object, or a function that returns one |
| `keyHeader` | `"Idempotency-Key"` | The header for the key |
| `problem` | none | Finds the service's own explanation when it refuses |

## Dashboard

Explained in [dashboards](dashboards.md).

<!-- options: DashboardDef -->
| Option | Default | What it does |
| --- | --- | --- |
| `label` | needed | Its name in the menu |
| `description` | none | Explains it, also to agents |
| `read` | needed | Roles that may open it |
| `widgets` | needed | What it shows, in order |

**Widget**

<!-- options: Widget -->
| Option | Default | What it does |
| --- | --- | --- |
| `kind` | needed | `"number"`, `"line"`, `"bar"` or `"table"` |
| `label` | needed | Its title |
| `resource` | needed | Where the records come from |
| `filters` | all records | [Which records](dashboards.md#filters) count |
| `measure` | needed, except for a table | `"count"`, `"sum"`, `"avg"`, `"min"` or `"max"` |
| `column` | none | The number column to measure |
| `groupBy` | needed for a line or bar | The column to group by |
| `interval` | needed for a line | `"day"`, `"week"` or `"month"` |
| `columns` | all but sensitive ones | For a table: what to show |
| `sort` | the resource's own | For a table: the column to sort by |
| `dir` | `"asc"` | For a table with `sort`: `"asc"` or `"desc"` |
| `limit` | `10` | For a table: how many records, 50 at most |

## Page

Explained in [custom pages](pages.md).

<!-- options: PageDef -->
| Option | Default | What it does |
| --- | --- | --- |
| `label` | needed | Its name in the menu |
| `description` | none | Explains it |
| `read` | needed | Roles that get it |
| `component` | needed | Its file: `import.meta.resolve("./pages/trials.tsx")` |

## Endpoint

In `endpoint({ … })`. Explained in [the endpoints](pages.md#the-endpoints).

<!-- options: AnyEndpoint -->
| Option | Default | What it does |
| --- | --- | --- |
| `label` | needed | Its name in requests and the audit log |
| `description` | needed | Says what it does, also to agents |
| `access` | needed | Roles that may call it |
| `uses` | needed | The resources it works with. Callers must be able to read them all |
| `run` | needed without `call` | Your code |
| `call` | none | With `change`: works in [another service](service-calls.md#custom-pages) first |
| `db` | `"main"` | The database that `sql` uses |
| `input` | none | What it takes, as a `z.object` |
| `masked` | none | Input to hide in the log and in requests |
| `change` | only reads | Lets it change data. An object with the options below, or `{}` |
| `agents` | `"never"` | `"read"` without `change`, `"propose"` with it |
| `output` | none | What agents get. Needed for `agents: "read"` |

**Change**

<!-- options: NonNullable<AnyEndpoint["change"]> -->
| Option | Default | What it does |
| --- | --- | --- |
| `danger` | `false` | Tells your page that this is hard to undo |
| `mfa` | `false` | Needs two-factor to run or approve |
| `approval` | none | `{ by, when }`, where `when` gets `{ input }` |
| `basis` | none | The data the change relies on. Needed with `approval` or `agents: "propose"` |

## Running the app

The second argument of `serve()`.

<!-- options: ServeOptions -->
| Option | Default | What it does |
| --- | --- | --- |
| `system` | needed | The [system database](deploying.md#the-system-database): `postgres(…)`, or `pglite(…)` from `unchained/pglite` for a folder |
| `secret` | needed | At least 32 characters. See [the secret](deploying.md#the-secret) |
| `auth` | needed | How people [sign in](sign-in.md) |
| `origin` | `http://localhost:<port>` | The address people use. Other hosts are refused |
| `port` | `3000` | |
| `hostname` | `"127.0.0.1"` | `"0.0.0.0"` lets other machines connect, as a container needs |
| `trustedProxies` | `0` | How many of your proxies add to `X-Forwarded-For` |
| `session` | see below | How long a sign-in lasts |
| `limits` | see below | Requests per minute |
| `anchor` | none | Keeps [checkpoints of the audit log](deploying.md#proof-that-the-audit-log-is-complete) |

Unchained reads no environment variables except `NODE_ENV`. Your `main.ts` or `server.ts` reads them and passes them on.

**Session**

<!-- options: NonNullable<ServeOptions["session"]> -->
| Option | Default | What it does |
| --- | --- | --- |
| `idleMinutes` | `120` | Ends a sign-in that wasn't used for this long |
| `hours` | `12` | Ends it after this long in any case |

### Limits

Requests per minute. Each copy of the app counts for itself.

<!-- options: NonNullable<ServeOptions["limits"]> -->
| Option | Default | Counted per |
| --- | --- | --- |
| `signIn` | `30` | Address, before sign-in |
| `agentSignIn` | `30` | Address, for wrong agent tokens |
| `mfa` | `10` | Person, for two-factor codes and settings |
| `api` | `600` | Person |
| `mcp` | `120` | Agent |
| `expensive` | `10` | Person, for slow work such as verifying the audit log |

**Checkpoints**

<!-- options: Anchor -->
| Option | Default | What it does |
| --- | --- | --- |
| `save` | needed | Stores a checkpoint |
| `latest` | needed | Returns the last one, or null |
| `minutes` | `5` | Time between checkpoints while there are new entries |

## Sign-in

`auth` is `{ mode: "dev" }`, `google({ … })`, `{ mode: "custom", authenticate }` or this. `google()` takes `clientId`, `clientSecret`, `allowedDomains` and `join`.

<!-- options: Extract<Auth, { mode: "oidc" }> -->
| Option | Default | What it does |
| --- | --- | --- |
| `mode` | needed | `"oidc"` |
| `issuer` | needed | The provider's address, exactly as it writes it |
| `clientId` | needed | From the provider |
| `clientSecret` | needed | From the provider |
| `name` | none | Shown on the button |
| `allowedDomains` | any | Email domains that may sign in. An empty list lets nobody in |
| `domainClaim` | the email address | Reads the domain from this claim instead. `google()` uses `hd` |
| `assumeEmailVerified` | `false` | Accepts accounts whose provider [doesn't say whether the address is verified](sign-in.md#okta-entra-auth0-and-others) |
| `join` | `"deny"` | `{ roles }` adds people at their first sign-in, with those roles |

## Databases

`database(address, { max })`, `postgres(address, { max })` and `mysql(address, { max })` connect with up to `max` connections, 10 by default. `sqlite(path, { create })` opens a file, and only makes a new one if `create` is true. See [databases](databases.md).

## Webhooks

Tell another system when a request is made or decided, when access changes, and when an agent is connected.

<!-- in: app -->
```ts
notify: {
  webhooks: [
    { url: "https://hooks.slack.com/services/your/own/address", format: "slack" },
    {
      url: "https://example.com/hooks/tools",
      secret: process.env.WEBHOOK_SECRET ?? "only-for-development-only-for-development",
    },
  ],
},
```

<!-- options: WebhookDef -->
| Option | Default | What it does |
| --- | --- | --- |
| `url` | needed | Where to send it, with `https://` |
| `format` | `"json"` | `"slack"` for a Slack incoming webhook |
| `secret` | needed for `"json"` | At least 32 characters. Signs the message as [Standard Webhooks](https://www.standardwebhooks.com) describes |

Messages say who, what kind of change and a link, but hold no record titles, values or reasons. If one can't be delivered, it is tried six more times over about nine hours.

## Fixed limits

| What | Limit |
| --- | --- |
| Records per page of a list | 50 |
| Records in one bulk change | 100 |
| Records in one export | 10,000 |
| Rows in one import | 5,000, from a file of 20 MB at most |
| A file waiting for approval | 30 days, then it is deleted and its request ends |
| Saved views of one person for one resource | 50 |
| Groups in a chart | 100, or 400 days, weeks or months |
| A statement on a database server | 10 seconds |
| Waiting for a record someone else is changing | 3 seconds, 5 on SQLite |
| Size of a request to the app | 1 MB, and 8 MB for an import |
| An agent's access | 90 days |
| Waiting requests | 100 per agent, 500 per person |
