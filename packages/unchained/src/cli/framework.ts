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
/** The command as someone would type it inside a project. */
export const COMMAND = `bunx ${Object.keys(manifest.bin)[0]}`;
