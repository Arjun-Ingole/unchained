# Start with your database

You need [Bun](https://bun.com) 1.4, which also runs the app. Unchained isn't on npm yet, so work from a copy of the repository:

```sh
git clone https://github.com/Arjun-Ingole/unchained.git
cd unchained
bun install
bun run new ../my-tools
```

The last command asks for three things:

1. **The database's address,** such as `postgres://user:password@localhost:5432/shop`. Press Enter to use made-up data instead. For MySQL, MariaDB and SQLite, see [Databases](databases.md#connect).
2. **Which tables** to show. The ones that matter most are already chosen.
3. **Whether some people may add and change records.** No is a fine answer; you can allow it later.

Then it installs the packages, starts the app and shows its address.

Your project doesn't need the repository after that. Until Unchained is on npm, it brings a packed copy in `vendor/`, so you can move it, share it and [deploy](deploying.md) it.

## Use a user that can only read

The command only reads, and warns you if the database user could do more. For a first look, make a user that can't. On Postgres:

```sql
CREATE ROLE tools LOGIN PASSWORD 'a long random password';
GRANT USAGE ON SCHEMA public TO tools;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO tools;
```

[Databases](databases.md#rights-for-the-database-user) has the same for MySQL, and the rights you need once people change data.

Don't put the address in the command itself: your shell would keep it, with the password. It goes into the project's `.env`, which git ignores, and nowhere else.

## What you have now

| File | What it is for |
| --- | --- |
| `resources/` | One file per table. What isn't listed there never reaches the app |
| `app.ts` | The app's name, its menu, and the people for development |
| `main.ts` | The databases and sign-in |
| `.env` | Addresses and secrets. Never commit it |
| `vendor/` | Unchained itself, until it is on npm. Commit it |
| `.data/` | People, requests and the audit log, until you [deploy](deploying.md) |

The app shows a list of people to choose from, because there is no sign-in yet. So it refuses to run anywhere but on your own computer.

## Check what it guessed

The command reads names and types, not your data, so look through `resources/` once:

- **Secrets** such as passwords and tokens are left out. A comment names them.
- **Personal data** such as dates of birth is for admins only.
- **The title, search and sort order** may not be the ones your team would choose.
- **Keys and times** that Prisma, Drizzle and others fill in from your app are recognised. Check that [`defaults` and `touch`](tables.md#keys-and-times-your-app-fills-in) do what your app does.

## Next

- **Another table:** in your project, run `bun run unchained add <table>`. It writes a new file and prints two lines to add to `app.ts`. It never touches your files.
- **Let people change something:** add `edit` to a [resource](resources.md#adding-and-editing).
- **Add a button that does something:** write an [action](actions.md).
- **See a whole app:** the [support example](../examples/support/README.md) has actions, an approval and a dashboard.
- **Let others use it:** set up [sign-in](sign-in.md) and [deploy](deploying.md) it.

## Without questions

For scripts, give the address in `DATABASE_URL` or through standard input:

```sh
DATABASE_URL="$(cat address.txt)" bun run new ../my-tools --yes --tables customers,orders
bun run new ../my-tools --yes --sample    # made-up data, no database needed
```

| Option | What it does |
| --- | --- |
| `--sample` | Uses made-up data |
| `--url-stdin` | Reads the address from standard input |
| `--tables a,b` | Takes only these tables |
| `--schema name` | Takes only tables in this schema (Postgres) |
| `--write` | Lets people with the role `editor` add and change records |
| `--yes` | Asks nothing and chooses what is usual |
| `--no-install` | Only writes the files |
| `--no-start` | Doesn't start the app |

## Which tables work

A table needs a primary key, of one or [several columns](tables.md#keys-of-several-columns). [Views](tables.md#views) can only be read. The command offers those with a column called `id`; add others by hand.
