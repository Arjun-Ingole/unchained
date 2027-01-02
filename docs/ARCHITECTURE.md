# Architecture

For people who work on Unchained itself. To use it, start at [the documentation](README.md).

```
packages/unchained/src
  core/      The kernel: definitions, permissions, reading, changing, approvals
  db/        Connections to your databases, and everything that differs between them
  store/     Unchained's own records, one file per kind
  server/    HTTP: handler (security), routes/ (one file per feature), UI build
  mcp/       The same kernel, offered to AI agents
  cli/       The command that makes a project over an existing database
  ui/
    components/  Shared building blocks. No data fetching.
    features/    One folder per feature: its pages, dialogs and hooks
    app/         Shell, menu and command palette
    lib/         API client, router, formatting, types
packages/unchained/test/fixtures/ops
                 The app the tests run against
examples/        Complete apps to copy from
deploy/          Files people copy into their project to run it for real. See deploying.md
```

Imports point one way: `ui → server types → core → store → db`. `core` never imports `server`, `mcp` or `ui`. The only thing `store` takes from `core` is types. `cli` only uses `db`, and nothing imports it.

## Rules that keep it safe

1. **Your data is only reached through the kernel.** Routes, MCP tools and the UI never query it. A new capability is a method on a kernel service.
2. **Deny by default.** Permission decisions live in `core/access.ts`. A missing role, scope or setting means no.
3. **"Missing" and "no access" look the same** to the caller (`notFound()`).
4. **Every change has a reason and an audit entry:** "started" before, the outcome after. Refused attempts are logged too. If nobody can know the outcome, it says so.
5. **Agents only propose.** No agent code path may execute a change, see a sensitive column or widen its owner's access.
6. **Values are bound parameters.** Identifiers come from the compiled definition and go through the dialect's `ident()`.
7. **Secrets are stored hashed**, or encrypted if they must be read back. They never appear in logs, audit entries or errors.
8. **Errors people see are `AppError`s.** Anything else becomes a generic message with a reference.
9. **SQL for your databases is built from their `Dialect`.** `core` never writes syntax that only one database has. What every dialect promises is written in `db/dialect.ts` and tested in `test/conformance`. Only `store` and the made-up data in `cli/templates` may write Postgres, because they always run on it.
10. **The content security policy stays strict:** no inline scripts or styles, and nothing from third-party hosts. The one exception is pictures from the servers an app names in full in `imageHosts`. Everywhere else, an address in a record is only ever a link.

## Row scopes

- **One definition, one meaning.** `core/scope.ts` turns a scope into checked conditions, and `core/conditions.ts` turns those into SQL, with the same function as filters. Lists, records, links, search, counts and exports all add that SQL.
- **What is saved is read back** through the same SQL, in the same transaction. If the record isn't there, the change is undone. Nothing else decides.
- **`judge()` answers without a database,** only to refuse early and for records that don't exist yet. It may say that it isn't sure, and then the answer is no. It must never contradict the database.
- **A file that waits shows many records at once,** so `core/import-viewers.ts` decides who may look: each record has to be one they can find now, and new ones go by the scope its author had when they asked. That scope is kept with the request.
- **Two scopes are compared at one moment.** One that moves with time would otherwise never be inside itself.
- **Mistakes never widen a scope.** A missing value matches nothing, and anything else that isn't understood is an error.
- `test/conformance/scope.test.ts` compares all of this with a description in plain code, for the same rows and made-up scopes on every database. A new operator has to be added there.

## Files and views

- **An import is many creates and edits, not a way around them.** `core/import-plan.ts` reads the file under the rules of `create` and `edit`. Saving goes through `Changes.apply()`, in one transaction, and a row that changed since it was checked stops all of them. Only the browser reads the file itself; the kernel gets rows of text and trusts none of it.
- **What a check may say.** A row that matches a record outside someone's scope looks like a new one, and a column they can't see is never compared.
- **A saved view is an address with a name.** It is checked when it is saved, and reading it is an ordinary list. Nothing else may be stored in one.

## Locks

Checks that must still be true when something is saved run in the same transaction, in the system database. Every transaction takes its locks in this order, so two can't wait for each other:

1. **People**, advisory lock 7283911. `people.change()` holds it alone. `people.hold()` shares it, to keep access as it is while a change starts or a request is saved.
2. **Agent** row. `agents.hold()` shares it; ending an agent holds it alone.
3. **Requests of one person**, advisory lock 7283912, while saving a request.
4. **Request** rows, then **call** rows.
5. **Audit log**, advisory lock 7283910. Always last, because everyone needs it.

`begin()` in `core/run.ts` is the only way to start a change. It checks access, claims the request and logs "started" in one transaction. `run()` then changes your database, and `core/service-calls.ts` calls another service first. No lock in the system database is held while your own databases are being changed.

Migrations hold advisory lock 7283913 before any of these, and only while a server starts.

## Changing Unchained's own tables

A change to the system database is a migration. To add one:

1. Write its statements in `store/migrations/<feature>.ts`. They run once, in one transaction, so no `IF NOT EXISTS`:

   ```text
   export const comments = [
     `CREATE TABLE unchained.comments (id text PRIMARY KEY, body text NOT NULL)`,
   ];
   ```

2. Add one line at the end of the list in `store/migrations/index.ts`:

   ```text
   { name: "comments", statements: comments },
   ```

- **Its number is its place in the list,** so two people can't choose the same one. If git reports a conflict there, keep both lines, with the one that is on `main` first.
- **Never change one that is on `main`,** not even its name: it has already run somewhere. Add another.
- **Only add.** While a new version is rolled out, servers of the version before it still use the same tables. A new column needs a default or must allow null. Take something away, or change what it means, in a later release than the one that stopped using it.
- **Keep it quick.** Nobody can use a table while it is rewritten or gets an index, and the audit log can be long.
- `store/migrate.ts` runs them when a server starts. A server that finds one it doesn't know refuses to start.

## Calls to other services

[service-calls.md](service-calls.md) has the steps. What keeps them safe:

- **No transaction is open during a call,** in any database.
- **A call takes its slot before anything is checked,** in a unique index of `unchained.calls`. It names the row by database, table and the table's own key, so two resources can't both have it. Only a known outcome frees it, and only people who may run or approve it can say what that was, for as long as there are any.
- **Each try has a number.** An answer to an earlier try can't be saved after a later one started, and each try asks whether it is still the current one right before it sends.
- **"Failed" means certainly not done.** When in doubt, the outcome is unknown.
- **Errors from `send` are never logged as they are.** They can hold access keys.

## Code you trust

- **Custom pages** run in the same page as the rest of the app, with the full access of whoever is signed in: they can call any API that person can. Review them like server code, and never load one from somewhere else.
- **Actions and endpoints** can run any SQL their database user can, and `call.send` can reach any address. `service()` stays at one.

## The setup command

- **Names, comments and choices in a database are untrusted.** In generated files they are only written by `cli/print.ts`, as string literals and comments. In the terminal they only appear through `` say`` ``, which takes out control characters.
- **It only reads**, and never prints or repeats the database's address. What differs between databases, such as what their user may do, comes from their `Dialect`.
- **It never replaces a file.** Everything is written with a flag that fails if the file exists.
- **Guesses fail on the careful side.** What looks like a secret is left out, and what isn't known is said in a comment.
- Publishing under another name only takes a change to `package.json`: generated projects use the name, version and command from there.

## Adding a feature

- **Stored records:** a class in `store/<feature>.ts`, registered in `store/index.ts`, and [a migration](#changing-unchaineds-own-tables) for its tables.
- **API:** `server/routes/<feature>.ts`, registered in `server/routes/index.ts`. Use `route()`; `publicRoute()` is only for signing in.
- **Screen:** `ui/features/<feature>/`, added to `ui/app/pages.tsx`.
- **Server function for a custom page:** an `endpoint()` in the app's definition. Its `sql` isn't limited by roles or row scope, so it may return only what everyone in `access` may see. `agent` says which agent called it, or is null for a person. To let agents read it, set `agents: "read"` and list what they get in `output`: anything else is left out, and a sensitive column's name stops the app from starting. A column renamed in SQL can't be recognised.
- **Tests:** `test/<feature>.test.ts`, including what must be refused. Get an embedded database with `pglite(await emptyDatabase())`: a bare `pglite()` is slow to start, takes 1 GB and isn't closed for you.

## Style

- Small files with one purpose, about 250 lines at most. Split before that.
- Comments explain why, not what. No dead code or unused options.
- Prefer the platform and what is installed. A new dependency needs a strong reason.
- Interface text is short, in sentence case, and names things the way the people using it would.
