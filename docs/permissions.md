# Permissions

What you don't allow, nobody can do. There is no role that can do everything, and `admin` is no exception: it means whatever your definition says.

## Roles

A role is a name you make up. It exists as soon as you use it in a definition:

<!-- in: orders -->
```ts
read: ["support", "lead"],
edit: { fields: ["note"], access: ["support"] },
export: { access: ["lead"] },
```

| Option | Who it names |
| --- | --- |
| `read` | Who may see the resource. Everything else needs this too |
| `access` | Who may use an action, an export, an import or an endpoint |
| `by`, in `approval` | Who may approve it |
| `only`, in `edit` | Who may change a field, out of those in `access` |
| `sensitive` | Who may see a column |
| `auditors`, in `app.ts` | Who may read the whole audit log |
| `admins`, in `app.ts` | Who may add people and give them roles |

The rules are in your code, so they are reviewed like code. Who has which role is set [in the app](sign-in.md#people-and-roles). Someone can have several roles and gets all they allow.

## Rows

`scope` limits which records someone may see. It returns what their columns must hold:

<!-- in: orders -->
```ts
// import type { Scope } from "unchained"
scope: (person, now): Scope => {
  if (person.roles.includes("lead")) return {}; // everything
  if (person.roles.includes("support_north")) return { region: "north" };
  if (person.roles.includes("support")) {
    // Any of these is enough
    return [{ status: { in: ["open", "paid"] } }, { total: { lt: 100 } }];
  }
  return null; // nothing
},
```

- It applies everywhere: lists, search, charts, exports, imports, links, changes, approvals and agents. A shared [saved view](resources.md#saved-views) shows each person their own rows.
- **Conditions** are those of a [filter](dashboards.md#filters), without `contains`: `is`, `not`, `in`, `gt`, `gte`, `lt`, `lte`, `empty` and `filled`. All in one object must hold. With a list of objects, one of them is enough.
- **`not` leaves out exactly what `is` lets in.** So `not: "north"` lets `North` through, even in a column that ignores letter case, and records without a value too. To leave those out, add `filled: true`. Prefer to name what people may see.
- **For time, use `now`,** the second argument: `{ placed_at: { gte: lastWeek(now) } }`. Whether an approver sees as much as the person who asked is then judged at one moment. With a clock of your own, they may not see the request.
- **A missing value matches nothing.** `{ region: undefined }`, `{}` as a condition and an empty `in` never show more than you meant. What can't be understood, such as a price below "cheap", is an error.
- You get the person's `id`, `email`, `name` and `roles`. For "only their own", compare a column: `{ owner_email: person.email }`.
- New records get plain values by themselves, unless there are several ways to be inside. A new record or an edit that would end up outside is undone. Your own actions can move a record out.
- Who approves a new record must be sure to see it. If that depends on something only the database fills in, or on decimals that the column rounds away, they don't get the request.
- **A misspelled column here isn't found when the app starts,** only when someone opens the list.

## Sensitive columns

`sensitive` hides a column from everyone but the roles you name:

<!-- in: customers -->
```ts
columns: ["name", "email", "phone", "date_of_birth"],
sensitive: { date_of_birth: ["lead"], phone: ["support", "lead"] },
```

- Lists, exports, requests and the audit log show `••••••` to everyone. Those roles see the value when they open the record, and that is logged, unless there is no value.
- Agents never see it, whoever owns them.
- Nobody can search, sort or filter by it, and it can't be a title or a link. Any of those would give the value away bit by bit.
- Whoever may edit it must also be allowed to see it, for the same reason. The app doesn't start otherwise.

To keep a column away from everyone, don't list it.

Input that isn't a column can be hidden too: name it in an action's [`masked`](actions.md#options).

## Two-factor

- **For an action:** `mfa: true`. Whoever runs or approves it must have signed in with two-factor.
- **For a role:** `requireMfa` in `app.ts`. People with that role can't use the app without it.

<!-- in: app -->
```ts
requireMfa: ["admin"],
```

[Sign-in and people](sign-in.md#two-factor) explains how people set it up.

## What permissions don't cover

- **Your own code.** SQL in an action or endpoint can reach everything its database user can. So can the `sql` of a [computed column](tables.md#computed-columns): everyone who sees the list sees its result. Give that user [only the rights it needs](databases.md#rights-for-the-database-user).
- **Custom pages** run as whoever is signed in. `read` on a page decides who gets a link to it. What protects the data is the API behind it.
- **Admins** can add a second account for themselves and approve their own work with it. That is logged, not prevented, so have few admins.
