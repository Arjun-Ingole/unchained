# Databases

Unchained works on the databases you already have. It reads their tables as they are and never changes a schema. [Fit your tables](tables.md) has what you can add to a definition: keys, times, choices and views.

| Database | Versions | Tested on |
| --- | --- | --- |
| Postgres | 14 and later | Postgres 18.7 and embedded Postgres |
| MySQL | 8.0.19 and later | MySQL 8.4 and 9.5 |
| MariaDB | 10.6 and later | MariaDB 13.1 |
| SQLite | the version inside Bun | the same |

Older MySQL and MariaDB versions are refused when the app starts.

## Connect

`bun run new` takes the address of any of these and [makes a project over it](start.md). In code:

```ts
import { database, mysql, postgres, sqlite } from "unchained";

const shop = postgres("postgres://unchained:…@db.example.com/shop?sslmode=verify-full");
const stock = mysql("mysql://unchained:…@db.example.com/stock?sslmode=verify-full");
const local = sqlite("./tickets.db");

const main = database(process.env.DATABASE_URL ?? ""); // picks one by how the address starts
```

`database()` takes `postgres://`, `mysql://`, `mariadb://` and `sqlite:path/to/file.db`. Write special characters as codes, for example `%40` for `@` in a password or `%25` for `%` in a file's name. An app can use several databases at once, and links work between them.

Connections aren't encrypted unless the address asks for it. Use `sslmode=verify-full` for any server that isn't on the same machine. MySQL 8 accounts usually can't sign in without encryption at all.

`sqlite()` refuses a path where there is no file, so a typo doesn't become an empty database. Pass `{ create: true }` to start a new one.

## Rights for the database user

Make a user for Unchained with only the rights it needs. Actions and endpoints can run any SQL this user can, so this is your last line of defence. Leave out `INSERT` if nobody adds records, and `UPDATE` if nobody changes them. Unchained itself never deletes.

**Postgres**

```sql
CREATE ROLE unchained LOGIN PASSWORD '…';
GRANT USAGE ON SCHEMA public TO unchained;
GRANT SELECT, INSERT, UPDATE ON customers, orders TO unchained;
```

A `serial` key also needs `GRANT USAGE ON SEQUENCE orders_id_seq TO unchained`. An identity column doesn't.

**MySQL and MariaDB**

```sql
CREATE USER unchained IDENTIFIED BY '…';
GRANT SELECT, INSERT, UPDATE ON shop.customers TO unchained;
GRANT SELECT, INSERT, UPDATE ON shop.orders TO unchained;
```

Never give it `FILE` or `SUPER`: `SELECT … INTO OUTFILE` writes a file even in a read-only transaction.

**SQLite** has no users. Whoever can open the file can do everything, so use the file's permissions. Unchained needs to write to the folder as well, because SQLite keeps its journal next to the file.

## The same everywhere

The same tests run on every database in the table above. These hold on all of them:

- Values are bound parameters, also in the `sql` tag of actions and endpoints.
- A date and time is stored in UTC, and shown and entered in the time zone of whoever looks at it. A column whose type has no time zone counts as UTC. A date without a time is the same day for everyone.
- Reads run in a transaction in which the database itself refuses to write.
- A change locks the record, checks that it is still the version the person saw, and is saved as a whole or not at all.
- Two texts are equal only if they are identical. A scope of `north` doesn't match `North`, `nörth` or `north` with a space behind it, even if the column's collation, or a type such as `citext`, says they are equal. The same goes for keys, filters and groups. Comparing times is exact too, but on SQLite only to the millisecond.
- A value that doesn't fit its column is refused, not cut off or moved to the nearest one that fits. Decimals are the exception: servers round them to the column's scale, as standard SQL does.
- 64-bit and decimal numbers keep every digit.
- If a statement in an action fails, the whole action is undone, even if the code catches the error.
- Errors shown or logged by Unchained don't contain the values of a statement. A message from the database is only repeated when it is about the statement itself. What a trigger or function says is replaced, because it can quote a value: you see the error's code, and running the statement by hand shows the text.
- Columns can have any name, except that `$version` and `__proto__` can't be listed in `columns`.

## Large tables

A list reads 50 rows and is as fast as its indexes. Measured on tables of 500,000 rows, on one computer:

| What | Time | What helps |
| --- | --- | --- |
| A page in the order of an indexed column, either way, also if values are missing | 1 to 3 ms | An ordinary index on that column. No `DESC` or `NULLS LAST` needed |
| A page in the order of a column without an index | 20 to 180 ms, and grows with the table | An index. Otherwise set `sort` to a column that has one |
| The number of records | 1 ms | Counting stops at 1,000 |
| Search or "contains" that finds a lot | 1 to 2 ms | |
| Search or "contains" that finds little or nothing | 60 to 760 ms, and grows with the table | On Postgres, a trigram index: `CREATE EXTENSION pg_trgm; CREATE INDEX ON orders USING gin (number gin_trgm_ops)`. Elsewhere there is nothing like it, so keep `search` to short columns |
| "Is", "before" and "after" on an indexed column | 1 to 2 ms | An index |
| Filters on a column without an index | 45 to 190 ms, and grows with the table | An index |
| The 10,000th page | up to 550 ms | Filter instead: every row before the page is read |

Statements stop after 10 seconds, except on SQLite. Lists, counts and exports can use a read `replica`.

## What differs

### In SQL you write yourself

The `sql` tag sends your SQL as it is, so write it for the database it runs on. Lists and objects can only be bound on Postgres. Elsewhere, use `JSON.stringify()` and `json_each()` or `JSON_TABLE()`.

MySQL and SQLite return large whole numbers as text, and smaller ones as numbers. Select `CAST(id AS CHAR)` if you always want text.

### Postgres

- **A `timestamp` without a time zone counts as UTC**, because it doesn't say which zone it is in. That is what Prisma, Drizzle and Rails store. If your app stores local time in such a column, it is shown hours off: use `timestamptz` instead.
- **Every transaction runs in UTC**, whatever the server's own time zone. So `now()` fills a `timestamp` correctly, and `::date` in your own SQL gives the day in UTC.

### MySQL and MariaDB

- **Changes need InnoDB.** MyISAM and other engines without transactions can only be read. Views can't be changed either.
- **`DATETIME` counts as UTC**, like every type without a time zone. `TIMESTAMP` is always exact.
- **`TINYINT(1)` and `BIT(1)` are yes or no**, where anything but zero is yes. Use `TINYINT` for small numbers.
- **Zero dates** such as `0000-00-00` are shown as empty and can't be entered. Existing ones stay until someone changes that field.
- **Binary columns** are shown and entered as hexadecimal digits. This includes `BINARY(16)` keys.
- **New keys:** MySQL can't return a row it just added. Keys from `AUTO_INCREMENT` and `UUID()` work. For any other default, add the key to `create.fields`; the app doesn't start until you do.
- **`FLOAT` and `DOUBLE`** are approximate, so their sums are too. They are shown with 15 digits.
- **`CREATE`, `ALTER` and similar statements** in an action save everything before them at once. That is how MySQL works, and a later failure can't undo it.
- **Binary logging** has to be `ROW` or `MIXED`, which are the defaults. With `STATEMENT`, MySQL refuses changes.
- Exact comparisons use a column's index first, and then compare the result byte by byte.

### SQLite

- **Types are only a suggestion.** SQLite stores any value in any column. Unchained checks what it writes against the declared type, including the length in `VARCHAR(40)`. A wrong value that is already there is shown as it is and matches no filter.
- **Decimals have 15 digits.** SQLite stores them as floating point, so more digits are refused. Store larger amounts as a whole number of cents.
- **Dates are text in UTC**, written as `2026-01-02 03:04:05`. Other common spellings are understood. If a date column holds numbers, as some libraries do, it is shown and edited as a number. What isn't a date at all is shown as empty. Before and after compare to the millisecond.
- **Searching ignores letter case only for A to Z.** `É` doesn't find `é`.
- **There are no enums.** A check that lists the values works as one, and so does [`choices`](tables.md#choices).
- **One change at a time.** SQLite locks the whole file. Others wait, up to five seconds for another program. Keep slow work out of `run`. [Calls to another service](service-calls.md) hold no lock.
- **Queries can't be interrupted**, and the app stands still while one runs. Statements on servers stop after 10 seconds. Don't use SQLite for tables where a search takes long.
- **The whole row is read into the app's process** to compute its version, because SQLite can't. Columns you didn't list still go no further than that.
- **Foreign keys are enforced** for the changes Unchained makes, also if other programs leave them off.

## Unchained's own records

People, requests and the audit log are kept in Postgres: `postgres()` on a server, or `pglite()` from `unchained/pglite`, which keeps them in a folder and needs no server. So you can try Unchained on a SQLite file without running any database server:

```ts
import { serve, sqlite } from "unchained";
import { pglite } from "unchained/pglite";
import { app } from "./app.ts";

await serve(app(sqlite("./tickets.db")), {
  system: pglite("./.data/system"),
  secret: process.env.UNCHAINED_SECRET ?? "",
  auth: { mode: "dev" },
});
```

SQLite isn't an option here. Its single writer would be enough for the locks, but every statement that protects the audit log, approvals and sign-in would need a second version for another database, and each of those is a place where the two could come to differ. Embedded Postgres gives the same convenience and runs the very same statements.

## Not supported

**SQL Server** could work, but hasn't been tested, so it isn't included.

**MongoDB** doesn't fit without giving up something that Unchained promises:

- Columns, types and required fields come from the database, and a mistake in a definition stops the app from starting. A collection doesn't have to have any of those, and two documents can hold different types under one name.
- A MongoDB transaction can't be made read-only. Only a separate user with fewer rights would stop a read from writing, and the app can't check that it has one.
- Transactions need a replica set. On a single server, a change and the check before it can't be one step.
- Filters are objects, not SQL with parameters, so scopes, filters and the `sql` tag would all need a second implementation of the rules that keep people inside their own rows.

If you need MongoDB data, give the service that owns it an API and call it from an action.

## Testing another server

Each variable adds the tests for that server. The user must be allowed to create databases and users; every run makes its own and removes them afterwards.

```sh
TEST_POSTGRES_URL=postgres://… TEST_MYSQL_URL=mysql://… TEST_MARIADB_URL=mariadb://… bun run test
```

A new database needs a `Dialect` in `src/db`, its server in `test/servers.ts` if it has one, its tables in `test/conformance/databases.ts`, and to pass the same tests without changing what they expect.
