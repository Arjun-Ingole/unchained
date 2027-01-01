import { randomBytes } from "node:crypto";
import type { Address } from "./address.ts";
import { COMMAND, NAME, PACKED, VERSION } from "./framework.ts";
import type { Names } from "./names.ts";
import { appName, words } from "./names.ts";
import { text } from "./print.ts";

export interface Project {
  folder: string;
  resources: Names[];
  write: boolean;
  port: number;
  /** Null for the sample. */
  database: Pick<Address, "kind" | "url"> | null;
}
/** By path. `secret` files can only be read by their owner. */
export type Files = Record<string, { content: string; secret?: boolean }>;

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

function packageName(folder: string): string {
  const name = words(folder).join("-") || "internal-tools";
  // A package can't depend on one with its own name.
  return name === NAME ? `${name}-app` : name;
}

const packageJson = (p: Project) =>
  json({
    name: packageName(p.folder),
    private: true,
    type: "module",
    scripts: { dev: "bun --watch main.ts", start: "bun main.ts", typecheck: "tsc --noEmit" },
    dependencies: { [NAME]: VERSION },
    devDependencies: { "@types/bun": "^1.5.0", typescript: "^7.1.2" },
  });

const tsconfig = json({
  compilerOptions: {
    target: "ESNext",
    module: "ESNext",
    moduleResolution: "bundler",
    lib: ["ESNext", "DOM", "DOM.Iterable"],
    jsx: "react-jsx",
    types: ["bun"],
    strict: true,
    noUncheckedIndexedAccess: true,
    verbatimModuleSyntax: true,
    allowImportingTsExtensions: true,
    noEmit: true,
    skipLibCheck: true,
  },
});

/** The order formatters keep imports in. */
const byFile = (a: Names, b: Names) =>
  a.file.replace(".ts", "").localeCompare(b.file.replace(".ts", ""), "en", { numeric: true });

export const importLine = (n: Names) =>
  `import { ${n.variable} } from ${text(`./resources/${n.file}`)};`;
export const resourceEntry = (n: Names) =>
  n.key === n.variable ? n.key : `${n.key}: ${n.variable}`;

function appFile(p: Project): string {
  const imports = p.resources.toSorted(byFile).map(importLine);
  return `import { type Db, defineApp } from ${text(NAME)};
${imports.join("\n")}

export const app = (main: Db) =>
  defineApp({
    name: ${text(appName(p.folder))},
    databases: { main },
    // The menu shows these in this order.
    resources: {
${p.resources.map((n) => `      ${resourceEntry(n)},\n`).join("")}    },
    admins: ["admin"],
    auditors: ["admin"],
  });

/** Who you can be while developing. Later, real people sign in instead: see README.md. */
export const people = [
  { email: "admin@example.test", name: "Ada Admin", roles: ["admin"] },
${p.write ? `  { email: "editor@example.test", name: "Eli Editor", roles: ["editor"] },\n` : ""}  { email: "staff@example.test", name: "Sam Staff", roles: ["staff"] },
];
`;
}

function mainFile(p: Project): string {
  const imports = p.database
    ? `import { database, postgres, serve } from ${text(NAME)};
import { pglite } from ${text(`${NAME}/pglite`)};
import { app, people } from "./app.ts";`
    : `import { postgres, serve } from ${text(NAME)};
import { pglite } from ${text(`${NAME}/pglite`)};
import { app, people } from "./app.ts";
import { fill } from "./sample.ts";`;
  const needs = p.database ? "!DATABASE_URL || !UNCHAINED_SECRET" : "!UNCHAINED_SECRET";
  const main = p.database
    ? "const main = database(DATABASE_URL);"
    : `// A made-up database in a folder. Use database(DATABASE_URL) for a real one.
const main = pglite(join(data, "sample"));
await fill(main);`;
  return `import { mkdirSync } from "node:fs";
import { join } from "node:path";
${imports}

const { ${p.database ? "DATABASE_URL, " : ""}SYSTEM_DATABASE_URL, UNCHAINED_SECRET, PORT } = process.env;
if (${needs}) {
  throw new Error("Copy .env.example to .env and fill it in.");
}

const data = join(import.meta.dir, ".data");
mkdirSync(data, { recursive: true });

${main}
// People, requests and the audit log are kept apart from your data: in a folder, until you set this.
const system = SYSTEM_DATABASE_URL ? postgres(SYSTEM_DATABASE_URL) : pglite(join(data, "system"));

const { kernel, origin } = await serve(app(main), {
  system,
  secret: UNCHAINED_SECRET,
  // Whoever opens the app picks who to be, so this only starts on your own computer.
  auth: { mode: "dev" },
  port: Number(PORT ?? 3000),
});
for (const person of people) await kernel.store.people.upsert(person);
console.log(\`Running at \${origin}\`);
`;
}

const env = (p: Project, filled: boolean) => `${
  p.database
    ? `# The database the app shows.${p.database.kind === "sqlite" ? "" : " Use a user that can't do more than the app needs."}
DATABASE_URL=${filled ? p.database.url : ""}
`
    : ""
}# Signs the audit log. Keep it: without it, the log can't be checked. From: openssl rand -hex 32
UNCHAINED_SECRET=${filled ? randomBytes(32).toString("hex") : ""}
# Where the app keeps its own records. Empty means the folder .data
SYSTEM_DATABASE_URL=
PORT=${p.port}
`;

function readme(p: Project): string {
  const changing = p.write
    ? "People with the role `editor` can add and change records. Each change needs a reason and is logged."
    : 'Nobody can change anything yet. To allow it for some fields, add this to a resource: `edit: { fields: ["name"], access: ["admin"] }`.';
  const add = p.database
    ? `- **Another table:** run \`${COMMAND} add <table>\`. It writes a new file and never touches yours.\n`
    : "";
  return `# ${appName(p.folder)}

\`\`\`sh
bun install
bun dev    # http://localhost:${p.port}
\`\`\`

## Where things are

- \`resources/\`: one file per table. What isn't listed there is never read.
- \`app.ts\`: the lists in the menu, who manages people, and the people for development.
- \`main.ts\`: databases and sign-in.
- \`.env\`: the secrets. Never commit it.
${PACKED ? `- \`vendor/\`: a copy of ${NAME}, until it is on npm. Commit it.\n` : ""}
## Make it yours

${add}- **Columns:** secrets were left out and personal data is hidden from everyone but admins, judging by the names. Check that nothing was missed.
- **Changes:** ${changing}
- **Actions and approvals:** a button like "Refund" is a few lines of code, and can need a second person.
- **AI agents** can read what their owner can, except hidden columns. They can't ask for a change until you allow it.

## Before others use it

1. **Sign-in.** Replace \`auth\` in \`main.ts\`, set \`origin\`, and give yourself the role \`admin\`:

   \`\`\`ts
   // import { google } from ${text(NAME)}
   auth: google({ clientId, clientSecret, allowedDomains: ["example.com"] }),
   origin: "https://tools.example.com",
   \`\`\`

   \`\`\`ts
   await kernel.store.people.upsert({ email: "you@example.com", name: "You", roles: ["admin"] });
   \`\`\`
2. **Records.** Set \`SYSTEM_DATABASE_URL\` to a database of its own, and back it up.
3. **Database user.** ${databaseUser(p)}
`;
}
const databaseUser = (p: Project) =>
  p.database?.kind === "sqlite"
    ? "SQLite has none. Whoever can open the file can do everything, so let only the app open it."
    : p.write
      ? "Give it SELECT, and INSERT or UPDATE only on the tables people change. It never needs DELETE."
      : "Give it nothing but SELECT, so that even a mistake can't change your data.";

/** Every file of a new project except the resources. */
export const projectFiles = (p: Project): Files => ({
  "app.ts": { content: appFile(p) },
  "main.ts": { content: mainFile(p) },
  "package.json": { content: packageJson(p) },
  "tsconfig.json": { content: tsconfig },
  ".gitignore": { content: "node_modules\n.data\n.env\n.env.*\n!.env.example\n" },
  ".env": { content: env(p, true), secret: true },
  ".env.example": { content: env(p, false) },
  "README.md": { content: readme(p) },
});
