import { z } from "zod";
import { route } from "../http.ts";

// Reasons are checked by the kernel, so every caller gets the same rule and message.
const Reason = z.object({ reason: z.unknown() });
const Roles = z.array(z.string().max(100)).max(100);
const NewPerson = Reason.extend({
  email: z.email("Enter an email address").max(254),
  name: z.string().trim().min(1, "Enter a name").max(120),
  roles: Roles,
});
const NewRoles = Reason.extend({ roles: Roles, current: Roles });
const NewRequest = Reason.extend({ role: z.string(), hours: z.number().optional() });
const ok = { ok: true };

/** Admins managing people. */
export const peopleRoutes = [
  route("GET", "/people", async ({ kernel, user }) => kernel.people.list(user)),
  route("POST", "/people", async ({ kernel, user, body }) => {
    const { reason, ...person } = await body(NewPerson);
    return kernel.people.add(user, person, reason);
  }),
  route(
    "GET",
    "/people/unused",
    async ({ kernel, user, url }) =>
      kernel.people.unused(user, Number(url.searchParams.get("days") ?? 90)),
    { limit: "expensive" },
  ),
  route("POST", "/people/:id/roles", async ({ kernel, user, params, body }) => {
    const { roles, current, reason } = await body(NewRoles);
    await kernel.people.setRoles(user, params.id as string, roles, current, reason);
    return ok;
  }),
  route("POST", "/people/:id/temporary/:grant/end", async ({ kernel, user, params: p, body }) => {
    const { reason } = await body(Reason);
    await kernel.people.endTemporary(user, p.id as string, p.grant as string, reason);
    return ok;
  }),
  route("POST", "/people/:id/deactivate", async ({ kernel, user, params, body }) => {
    await kernel.people.deactivate(user, params.id as string, (await body(Reason)).reason);
    return ok;
  }),
  route("POST", "/people/:id/reactivate", async ({ kernel, user, params, body }) => {
    await kernel.people.reactivate(user, params.id as string, (await body(Reason)).reason);
    return ok;
  }),
  route("POST", "/people/:id/reset-mfa", async ({ kernel, user, params, body }) => {
    await kernel.people.resetMfa(user, params.id as string, (await body(Reason)).reason);
    return ok;
  }),
];

/** People asking for a role, and admins deciding. */
export const accessRoutes = [
  route("GET", "/access", async ({ kernel, user }) => kernel.roleRequests.list(user)),
  route("POST", "/access", async ({ kernel, user, body }) => {
    const { role, reason, hours } = await body(NewRequest);
    return kernel.roleRequests.create(user, { role, reason, hours });
  }),
  route("POST", "/access/:id/cancel", async ({ kernel, user, params }) => {
    await kernel.roleRequests.cancel(user, params.id as string);
    return ok;
  }),
  route("POST", "/access/:id/approve", async ({ kernel, user, params, body }) => {
    await kernel.roleRequests.decide(user, params.id as string, true, (await body(Reason)).reason);
    return ok;
  }),
  route("POST", "/access/:id/reject", async ({ kernel, user, params, body }) => {
    await kernel.roleRequests.decide(user, params.id as string, false, (await body(Reason)).reason);
    return ok;
  }),
];
