import { join } from "node:path";
import manifest from "../../package.json";

/*
 * What this package is called and how a project gets it. Publishing it under another name only
 * takes a change to package.json: everything the command writes uses these.
 */

const ROOT = join(import.meta.dir, "../..");

export const NAME: string = manifest.name;
/** Until it is published, projects use this copy on disk. */
export const VERSION: string = manifest.private ? `file:${ROOT}` : `^${manifest.version}`;
/** The command's name. */
export const BIN: string = Object.keys(manifest.bin)[0] as string;
/** How to run it inside a project. Unlike bunx, this never downloads a package of that name. */
export const COMMAND = `bun run ${BIN}`;
