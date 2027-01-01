/** Written by server/ui-build.ts from the `pages` in the app's definition. */
declare module "unchained:pages" {
  import type { ComponentType } from "react";
  export const customPages: Record<string, () => Promise<{ default: ComponentType }>>;
}
