#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { addTables } from "./add.ts";
import { BIN } from "./framework.ts";
import { newProject } from "./new.ts";
import { dim, Problem, red, say } from "./terminal.ts";

const HELP = `
Creates an app for internal work over a database you already have.

  ${BIN} new [folder]      a new project
  ${BIN} add [table ...]   more tables, in an existing project

The address of the database is asked for, or taken from DATABASE_URL:
  postgres://…, mysql://…, mariadb://… or sqlite:path/to/file.db

  --sample          use made-up data instead of a database
  --url-stdin       read the address from standard input
  --tables a,b      only these tables
  --schema name     only tables in this schema, for Postgres
  --write           let editors add and change records
  --yes             ask nothing, and choose what is usual
  --no-install      only write the files
  --no-start        don't start the app afterwards
`;

const options = {
  sample: { type: "boolean", default: false },
  "url-stdin": { type: "boolean", default: false },
  tables: { type: "string" },
  schema: { type: "string" },
  write: { type: "boolean", default: false },
  yes: { type: "boolean", short: "y", default: false },
  install: { type: "boolean", default: true },
  start: { type: "boolean" },
  help: { type: "boolean", short: "h", default: false },
} as const;

function read(args: string[]) {
  if (args.some((a) => /^\S*:\/\/\S*@/.test(a.replace(/^--\w+=/, "")))) {
    throw new Problem(
      "Don't put the address in the command: your shell keeps it, with the password.",
      [
        "Run the command without it and you'll be asked, or set DATABASE_URL. Then clear it from your shell's history.",
      ],
    );
  }
  try {
    return parseArgs({ args, options, allowPositionals: true, allowNegative: true });
  } catch (e) {
    throw new Problem((e as Error).message, [`See ${BIN} --help`]);
  }
}

async function main(): Promise<number> {
  const { values: v, positionals } = read(process.argv.slice(2));
  const [command, ...rest] = positionals;
  if (v.help || !command) {
    console.log(HELP);
    return v.help ? 0 : 1;
  }
  const quiet = v.yes || v["url-stdin"] || !process.stdin.isTTY || !process.stdout.isTTY;
  const url = v["url-stdin"] ? await Bun.stdin.text() : process.env.DATABASE_URL;
  const tables = (v.tables ?? "").split(",").flatMap((t) => t.trim() || []);
  const common = { url, schema: v.schema, write: v.write, quiet };
  if (command === "add") {
    return addTables({ ...common, folder: process.cwd(), tables: [...tables, ...rest] });
  }
  if (command !== "new" || rest.length > 1)
    throw new Problem("Unknown command.", [`See ${BIN} --help`]);
  return newProject({
    ...common,
    ...{ folder: rest[0], tables, sample: v.sample, install: v.install },
    start: v.install && (v.start ?? process.stdout.isTTY),
  });
}

try {
  process.exit(await main());
} catch (e) {
  if (e instanceof Problem) {
    say`${red("✗")} ${e.message}`;
    for (const help of e.help) say`  ${dim(help)}`;
  } else {
    // Not the error itself: a driver's can hold the address, and with it the password.
    say`${red("✗")} Something unexpected went wrong: ${(e as Error).name}, ${String((e as { code?: string }).code ?? "no code")}`;
    if (process.env.DEBUG) console.error(e);
  }
  process.exit(1);
}
