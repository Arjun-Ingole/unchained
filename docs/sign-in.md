# Sign-in and people

A new project has no sign-in: whoever opens it picks who to be. It therefore only runs on your own computer. To let others in, set `auth` and `origin` in the options of `serve()`.

Everything here was tested against a simulated provider. Nobody has yet tried it with real Google, Okta or Entra accounts. If you do, please report what you find.

## Google

<!-- in: serve -->
```ts
origin: "https://tools.example.com",
auth: google({
  clientId: process.env.GOOGLE_CLIENT_ID ?? "",
  clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
  allowedDomains: ["example.com"],
}),
```

1. In the Google Cloud console, create an OAuth client of the type "Web application".
2. Add `https://tools.example.com/auth/callback` as an authorised redirect address.
3. Put its ID and secret in the environment, not in the code.

`allowedDomains` is checked against the Google Workspace account, so a personal account made with a work address doesn't get in. Without it, any Google account passes this step, but still has to be one of your [people](#people-and-roles).

## Okta, Entra, Auth0 and others

Any provider that supports OpenID Connect should work. Register `<origin>/auth/callback` with it.

<!-- in: serve -->
```ts
origin: "https://tools.example.com",
auth: {
  mode: "oidc",
  name: "Okta", // on the button
  issuer: "https://example.okta.com",
  clientId: process.env.OIDC_CLIENT_ID ?? "",
  clientSecret: process.env.OIDC_CLIENT_SECRET ?? "",
},
```

- **`issuer`** must be exactly what the provider calls itself, including a slash at the end if it has one. You find it as `issuer` at `<issuer>/.well-known/openid-configuration`.
- **The provider must say that the email address is verified.** Some say nothing about it, such as Entra. If your company creates every account there, set `assumeEmailVerified: true`. Never do that for a provider where people can sign up by themselves.

## Your own sign-in

If a proxy or your own session library already knows who someone is, return their email address:

<!-- in: serve -->
```ts
origin: "https://tools.example.com",
auth: {
  mode: "custom",
  // Only safe if nobody can reach the app except through the proxy that sets this header.
  authenticate: (request) => {
    const email = request.headers.get("x-verified-email");
    return email ? { email, mfa: request.headers.get("x-verified-mfa") === "true" } : null;
  },
},
```

Anyone who can set that header can be anyone, so the proxy must remove it from incoming requests. Signing out and two-factor are then up to your own sign-in.

## The first admin

Nobody can sign in until they have been added, so add one admin from code, after `serve()`:

<!-- in: kernel -->
```ts
await kernel.store.people.upsert({
  email: "you@example.com",
  name: "Your name",
  roles: ["admin"],
});
```

This can run at every start. Once an admin changes that person in the app, the app decides and this line does nothing.

## People and roles

Admins add people under **People**, with their email address and roles. No message is sent, so tell them yourself.

- **The roles to choose from** are those your [definition](permissions.md#roles) uses.
- **Changes work at once,** also for people who are signed in.
- **Deactivating** someone ends their sessions and disconnects their agents.
- **Admins can't change their own access,** and the last admin can't be removed.

People can ask for a role themselves under **Access**, for some hours or for good, and an admin decides. The menu shows that page once it is used; press ⌘K to find it before. **Unused access**, under People, shows roles nobody has used for a while.

To let everyone from your company in without adding them first, set `join` to the roles they start with:

<!-- in: serve -->
```ts
auth: google({
  clientId: process.env.GOOGLE_CLIENT_ID ?? "",
  clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
  allowedDomains: ["example.com"],
  join: { roles: ["support"] },
}),
```

To follow a staff list you already have, call `upsert()` for everyone on it and this for everyone who left:

<!-- in: kernel -->
```ts
await kernel.store.people.setActive("someone@example.com", false);
```

There is no SCIM.

## Two-factor

People turn it on in **Your account**, with an authenticator app and ten recovery codes. Your definition can [require it](permissions.md#two-factor) for a role or an action. An admin can reset it for someone who lost both.

Five wrong codes in a row lock it for 15 minutes, and longer each time after that.

## Sessions

A sign-in ends after 2 hours without use, and after 12 hours in any case. Change that with `session: { idleMinutes: 30, hours: 8 }` in the options of `serve()`. People see where they are signed in under **Your account** and can end those sessions.
