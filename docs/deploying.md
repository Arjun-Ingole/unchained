# Deploying

You need a server that can run a container, an address for the app such as `https://tools.example.com`, and a Postgres database for Unchained's own records. The files below bring that database and a proxy with HTTPS.

## Prepare your project

Do this once, in your project's folder. `../unchained` is your copy of the repository.

```sh
# Until Unchained is on npm: put a packed copy of it in your project.
bun remove unchained
(cd ../unchained/packages/unchained && bun pm pack --destination "$OLDPWD/vendor")
bun add ./vendor/unchained-0.0.0.tgz

# The files for deploying.
cp -R ../unchained/deploy/. .
cp production.env.example .env.production
```

Remove the package before you add the new one: replacing it in one step leaves a broken `bun.lock`, at least in Bun 1.4.3.

Commit everything except `.env.production`, including `vendor/` and `bun.lock`.

| File | What it is for |
| --- | --- |
| `server.ts` | Starts the app for real use. `main.ts` stays for development |
| `Dockerfile` | Builds the image. It runs without root rights and can't change its own code |
| `compose.yaml` | The app, a Postgres for its records, and the proxy |
| `Caddyfile` | The proxy. It gets a certificate by itself |
| `production.env.example` | Every setting, with an explanation |

## Fill in the settings

| Setting | What it is |
| --- | --- |
| `ORIGIN` | The address people use, with `https://` |
| `DATABASE_URL` | The database your tools show. [Use a user with few rights](databases.md#rights-for-the-database-user) |
| `UNCHAINED_SECRET` | From `openssl rand -hex 32`. See [the secret](#the-secret) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `COMPANY_DOMAIN` | For [sign-in with Google](sign-in.md#google). For another provider, change `auth` in `server.ts` |
| `ADMIN_EMAIL` | The first admin, who adds everyone else |
| `RECORDS_PASSWORD` | A new password for the included Postgres, from `openssl rand -hex 24` |
| `SYSTEM_DATABASE_URL` | Where Unchained keeps its records. `compose.yaml` sets it; without that, set it yourself |

## Start it

```sh
docker compose --env-file .env.production up --build --detach
docker compose --env-file .env.production logs app
```

The log says `Running at https://tools.example.com`. If it shows an error instead, look it up under [fixing a problem](troubleshooting.md#when-the-app-starts).

**Without Docker,** run `bun install --frozen-lockfile --production` and then `NODE_ENV=production bun server.ts` under something that restarts it, such as systemd. Bun reads `.env.production` by itself. Set `SYSTEM_DATABASE_URL`, and change `hostname` to `127.0.0.1` if the proxy is on the same machine.

## Your own proxy

Any proxy works if it does these three things:

- It serves HTTPS. The app doesn't.
- It passes the `Host` header on unchanged. The app refuses requests for any other host than the one in `ORIGIN`.
- It adds the caller's address to `X-Forwarded-For`. `trustedProxies` in `server.ts` says how many proxies do that.

Nothing but the proxy should be able to reach the app's port. To keep the tools inside your company's network, put the proxy behind your VPN. Programs in the cloud, such as ChatGPT, can't [connect as agents](agents.md#connecting-one) then.

## Health check

`GET /healthz` answers `ok` once the app has started. It needs no sign-in and works under any host name. The image uses it already. It doesn't check the databases, because restarting the app wouldn't repair them.

## The system database

People, requests and the audit log live in a Postgres database of their own, in a schema called `unchained`. The app makes and updates its tables when it starts, so its user must own the database or be allowed to create a schema in it:

```sql
CREATE ROLE unchained_records LOGIN PASSWORD 'a long random password';
CREATE DATABASE unchained_records OWNER unchained_records;
```

You can use the server your data is on, but use two users. The one in `DATABASE_URL` should not be able to touch these records: your actions can run any SQL it can.

Several copies of the app can share one system database. Each counts [rate limits](reference.md#limits) for itself.

## The secret

`UNCHAINED_SECRET` signs the audit log and encrypts two-factor keys and waiting requests.

- **Keep a copy** in your password manager, away from the backups.
- **If you lose or change it,** the audit log can't be verified any more, people must set up two-factor again, and waiting requests can't be read. There is no way yet to replace it without this.
- **Who has it and the system database** can write false entries that look genuine.

Keep `.env.production` readable only by you (`chmod 600 .env.production`), or set the variables from your host's store for secrets.

## Backups

Back up the system database as you do your own. With the included Postgres:

```sh
docker compose --env-file .env.production exec -T records \
  pg_dump --username=unchained --format=custom unchained > records.dump
```

For a Postgres of your own:

```sh
pg_dump --format=custom --schema=unchained --file=records.dump "$SYSTEM_DATABASE_URL"
pg_restore --no-owner --exit-on-error --dbname="$NEW_DATABASE_URL" records.dump
```

The second line restores it into an empty database. Try that once before you need it: start the app on the copy with the same secret, and choose **Verify** in the audit log.

A backup holds names, email addresses and the values of changed records, so protect it like your data.

## Proof that the audit log is complete

Each entry is signed with the one before it, so a changed entry is noticed. Someone who controls the system database could still cut off the newest ones. To notice that too, keep a checkpoint where they can't write. This example uses a folder, such as one on another machine:

```ts
import type { Anchor, Checkpoint } from "unchained";

const file = Bun.file("/mnt/audit/checkpoint.json");

export const anchor: Anchor = {
  save: async (checkpoint) => {
    await file.write(JSON.stringify(checkpoint));
  },
  latest: async () => ((await file.exists()) ? ((await file.json()) as Checkpoint) : null),
  minutes: 5,
};
```

Pass it as `anchor` to `serve()`. Auditors can also save a checkpoint by hand under **Verify**.

## Upgrades

There are no upgrade guarantees yet: names and behaviour may change between versions. Until there are:

1. Read what changed: `git log` in your copy of the repository, after `git pull`.
2. Pack the new version as [above](#prepare-your-project), and run `bun run typecheck` and the app on your own computer.
3. Back up the system database.
4. Start the new version with the command from [Start it](#start-it).

New versions add to the system database's tables when they start. To go back, restore the backup along with the old version.

## SQLite

Put the file in a volume, for example `volumes: ["shop:/data"]` with `DATABASE_URL=sqlite:/data/shop.db`. The user in the container has the number 1000 and must be able to write to the folder as well as the file. Run only one copy of the app.

## What was tested

Done on 2027-01-01 on macOS with Bun 1.4.3, by running each step of the image by hand:

- The install from a packed copy, and the app on a full Postgres 18 with separate, limited users
- Running without being able to write to its own folder, the health check, and stopping cleanly
- Backup, restore and verifying the log afterwards
- That `compose.yaml` is valid

**Not done:** building the image, running it or `compose.yaml` on Linux, getting a certificate, a real sign-in provider, or SQLite in a container. If something doesn't work, please open an issue.
