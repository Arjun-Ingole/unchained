# Fixing a problem

Look for the message below. `…` stands for a name from your app. If yours isn't here, please open an issue.

## When you make a project

| Message | What to do |
| --- | --- |
| `Don't put the address in the command` | Your shell keeps commands, and with them the password. Run it without the address, and clear it from your shell's history |
| `That doesn't look like the address of a database.` | Write it as `postgres://user:password@host:5432/database`. Special characters in the password become codes: `@` is `%40`, `#` is `%23` |
| `The database refused this user name or password.` | Check both, and the codes for special characters |
| `Nothing answers at …` | Is the database running? A hosted one may only accept some networks |
| `There is no server called …` | Check the spelling of the host |
| `The database's certificate isn't one this computer trusts.` | On a network you trust, add `?sslmode=require` to the address |
| `The database couldn't set up an encrypted connection.` | For a database on your own computer, add `?sslmode=disable` |
| `The database only takes this password over an encrypted connection.` | Usual for MySQL 8. Add `?sslmode=verify-full` or `?sslmode=require` |
| `There is no file at …` | The path to the SQLite file is wrong. It is read from the folder you run the command in |
| `There are no tables here that this database user can read.` | Is it the right database? Then the user needs `SELECT` on its tables |
| `The project is ready, but its packages couldn't be installed.` | Run `bun install` in the new folder |
| `There is no DATABASE_URL in this project's .env.` | `add` needs the address of a real database. A project with made-up data has none |

## When the app starts

The app checks its definition and settings first and stops at the first mistake.

**Settings**

| Message | What to do |
| --- | --- |
| `Copy .env.example to .env and fill it in.` | `.env` isn't in git, so everyone who works on the project needs their own. Get a secret from `openssl rand -hex 32` |
| `Development sign-in has no passwords.` | `mode: "dev"` only works at `localhost` and without `NODE_ENV=production`. Set up [sign-in](sign-in.md) |
| `The audit secret must be at least 32 characters.` | Use `openssl rand -hex 32` |
| `This secret is a placeholder.` | The same |
| `… must use https.` | `origin` and the sign-in provider's address have to start with `https://`, except on `localhost` |
| `Sign-in needs a clientId and a clientSecret.` | One of them is empty. Is the variable set where the app runs? |
| `Unchained keeps its own records in Postgres.` | `system` must be `postgres(…)` or `pglite(…)`. Your own data can be anywhere |
| `join: there is no role "…"` | No part of the definition uses that role. Check the spelling |
| `requireMfa: no part of the app uses role "…"` | The same |
| `There is no database at …` | The path to the SQLite file is wrong. It is read from the folder you start the app in |

These come from the database or Bun itself:

| Message contains | What to do |
| --- | --- |
| Failed to connect, `ERR_POSTGRES_CONNECTION_REFUSED` | Nothing answers at `DATABASE_URL` or `SYSTEM_DATABASE_URL`. In a container, `localhost` is the container itself |
| permission denied for database | The user in `SYSTEM_DATABASE_URL` must [own that database](deploying.md#the-system-database) or be allowed to create a schema |
| `EADDRINUSE` | Something else uses the port. Stop it, or change `PORT` |
| Duplicate package path | `bun.lock` is broken. Delete it and run `bun install` |

**A resource**

These start with `Resource "…":`.

| Message | What to do |
| --- | --- |
| `table … does not exist` | Check the spelling, and the schema if it isn't `public`. The user may also lack the right to see it |
| `column "…" does not exist` | It was misspelled, renamed or removed |
| `has no primary key; set primaryKey to what tells its records apart` | Name what differs in every row in `primaryKey`, in one or more columns. Views always need it |
| `is a view, which can only be read` | Take out `create`, `edit`, `archive`, `import` and its actions |
| `is used for the title, search or sort, so list it in columns` | Add it to `columns` |
| `can't be a title, key, search or sort` | The column is in `sensitive`. Using it there would show what it holds |
| `it is required and has no default` | Add the column to `create.fields`. If your own application fills it in, say how in [`defaults` or `touch`](tables.md#keys-and-times-your-app-fills-in) |
| `is set by the database` | Take the column out of `fields`: the database fills it in |
| `is set by touch, so it can't be in …` | Take it out of `fields`, or out of `touch` |
| `isn't one of the choices of "…"` | The value in `defaults` has to be one of the column's choices |
| `import needs create or edit, because it follows their rules` | Say which fields people may fill in |
| `points to unknown resource "…"` | The name in `links` must be a key of `resources` in `app.ts` |
| `link "…" is …, but the key of "…" is …` | The two columns have different types, so they can't match |
| `without being allowed to see it` | Someone may edit a sensitive column they can't see. Add their role to `sensitive`, or take the field out |
| `has no roles in access` | An empty list means nobody. Add a role or remove the action |

**Dashboards, pages and endpoints**

| Message | What to do |
| --- | --- |
| `Can't filter, sort or group by "…".` | The column isn't in the resource's `columns`, or it is sensitive |
| `use import.meta.resolve("./page.tsx") for component` | A plain path doesn't say which folder it starts from |
| `list the resources it works with in uses` | Add `uses` to the endpoint |
| `set change.basis to stop outdated ones` | A change that can wait for approval needs [`basis`](pages.md#changes-that-can-wait-for-approval) |

## When someone signs in

| On screen | What to do |
| --- | --- |
| `That account can't use this app.` | The log says why: under **Audit log**, look for refused sign-ins. Most often nobody [added that address](sign-in.md#people-and-roles) yet. Others: the wrong `allowedDomains`, or a provider that doesn't say the address is verified |
| `Sign-in didn't work.` | The server's log has the reason. See below |
| `That sign-in took too long or was already used.` | It has to be finished within 10 minutes, in the same browser. If it happens every time, cookies are blocked, or people open another address than `origin` |
| `This app uses your company's own sign-in.` | With `mode: "custom"`: your function returned no address, or nobody added that person |
| `Unknown host.` | People open another address than `origin`, or the proxy changes the `Host` header. It must [pass it on](deploying.md#your-own-proxy) |
| `Cross-site request refused.` | The same: `origin` must be exactly what the browser shows, with `https://` and the port if there is one |
| `Too many wrong codes.` | Wait, or ask an admin to reset two-factor |

In the server's log, after `[unchained] sign-in failed:` or `[unchained] can't reach the sign-in provider:`

| Message | What to do |
| --- | --- |
| `The provider calls itself "…", not "…"` | Copy the first address into `issuer`, with or without the slash at the end |
| `The sign-in provider answered …` | `issuer` is wrong: `<issuer>/.well-known/openid-configuration` must open |
| `The token endpoint answered …` | Usually a wrong client secret, or a callback address the provider doesn't have. It must be `<origin>/auth/callback` |
| `The account has no email address` | Make the provider include the email address in its ID token |
| `Unverified email address` | See [`assumeEmailVerified`](sign-in.md#okta-entra-auth0-and-others) |
| `Email domain not allowed` | Check `allowedDomains`. With Google, personal accounts never pass |

If the provider itself shows an error about the redirect address, add `<origin>/auth/callback` there.

## When people use it

| On screen | What to do |
| --- | --- |
| `Not found, or you don't have access to it.` | Both look the same on purpose. Check the person's roles and the resource's `scope` |
| `Give a reason of at least … characters.` | Say in a few words why |
| `This record changed since you opened it.` | Someone else or another program changed it. Look again, then repeat the change |
| `The database rejected this change because of a constraint.` | A rule in your database refused it, such as a value that must be unique |
| `Nothing was imported.` | One row was refused, so none was saved. Fix the rows it names, or leave them out |
| `It may or may not have been done.` | Another service didn't answer. Don't repeat it by hand: open **Requests** or the record, and [settle it](service-calls.md#three-outcomes) |
| `… refused this (…)` | The other service said no, so nothing was done. The rest is its explanation |
| `The database took too long.` | Sort or search by a column with an index, or use fewer `search` columns |
| `An export can have … records at most.` | Filter the list first |
| `Something went wrong (reference …).` | Look for the reference in the server's log. It is usually a mistake in an action or in `scope` |
| `Someone else has to approve your request.` | Nobody can approve their own, whatever their role |
| `The requester no longer has permission to do this.` | They lost the role since. Turn the request down |

**A button is missing.** The person's role isn't in `access`, `available` returned false, or a form needs a record from a resource they can't read.

**A time is off by some hours.** The column has [no time zone](databases.md#what-differs), and your app stores local time in it.

## When an agent connects

| Problem | What to do |
| --- | --- |
| The program can't reach the address | Programs in the cloud need an address on the internet. `localhost` only works for programs on your computer |
| `Missing, expired or revoked agent token.` | Its time was up, someone revoked it, or its owner was deactivated. Connect it again |
| It can't ask for a change | The action needs `agents: "propose"`, the owner needs a role in `access`, and the agent must have been allowed to propose when it was connected |
| The agent is shown as blocked | Its owner has a role that requires two-factor. Sign in with it and connect the agent again |
