import type { RootRoute, Route } from "../http.ts";
import { agentRoutes } from "./agents.ts";
import { auditRoutes } from "./audit.ts";
import { callRoutes } from "./calls.ts";
import { extensionRoutes } from "./extensions.ts";
import { importRoutes } from "./imports.ts";
import { mfaRoutes } from "./mfa.ts";
import { notificationRoutes } from "./notifications.ts";
import { oauthRootRoutes, oauthRoutes } from "./oauth.ts";
import { accessRoutes, peopleRoutes } from "./people.ts";
import { recordRoutes } from "./records.ts";
import { requestRoutes } from "./requests.ts";
import { sessionRoutes } from "./session.ts";
import { signInRoutes } from "./signin.ts";
import { viewRoutes } from "./views.ts";

/** Every API route, tried in order. Paths are relative to /api. */
export const routes: Route[] = [
  ...sessionRoutes,
  ...mfaRoutes,
  ...peopleRoutes,
  ...accessRoutes,
  ...recordRoutes,
  ...importRoutes,
  ...requestRoutes,
  ...callRoutes,
  ...viewRoutes,
  ...auditRoutes,
  ...agentRoutes,
  ...extensionRoutes,
  ...notificationRoutes,
  ...oauthRoutes,
];

/** Routes outside /api, tried in order with their full path. See rootRoute() for the rules. */
export const rootRoutes: RootRoute[] = [...signInRoutes, ...oauthRootRoutes];
