# What teams need from internal tools

Research from 2027-01-01. Vote counts are from that day. It compares what people say they need with what Unchained did at commit `3e315a9`. Since then, both bugs in section 4 were fixed and gaps 1, 2, 4 to 9 and 11 were closed.

**In short**

- People want the boring parts for free: a working screen on their own database, sign-in, permissions, and code in git. Unchained is strong on the last two and weak on the first.
- The commonest jobs are looking up a customer, fixing their record and refunding them. Our only example is paying vendors.
- Nobody we found asks for a written reason on every change. Keep the audit log always on, and make the reason a choice.
- We found two bugs that ordinary databases hit: wrong times on `timestamp` columns, and slow newest-first lists. Fix these before anything new.

## How far to trust this

| Source | Good for | Weakness |
| --- | --- | --- |
| Retool surveys, [2020](https://retool.com/blog/state-of-internal-tools-2020) (310 people), [2021](https://retool.com/blog/state-of-internal-tools-2021) (650), [2022](https://retool.com/reports/state-of-internal-tools-2022) (2,285), [2023](https://retool.com/blog/state-of-internal-tools-2023) (2,276), [2026](https://retool.com/blog/ai-build-vs-buy-report-2026) (817) | Who builds, for whom, on what | Vendor marketing. 87% of the 2022 sample were customers; all of 2026's were customers or builders. Some numbers exist only in charts we couldn't read |
| GitHub votes on 16 projects | What existing users miss | Old issues collect more votes. Projects differ in size, so compare within one, not across. Many are content systems |
| Retool's forum, Hacker News | Why people leave, in their words | Few people, loud ones, mostly developers. Founders often comment; where we know a quoted person sells something similar, we say so |
| [Stack Overflow 2026](https://survey.stackoverflow.co/2026/technology) | Databases | All developers, not internal tools |

We found almost nothing written by the support and operations people who use these tools, and no measured data on where people give up in the first hour. Interviews would fill both gaps better than more searching.

## 1. Who builds them, for what, on what

**Builders.** Mostly developers. In Retool's 2026 sample: 36% engineers, 12% operations, 10% product. In 2022, 57% said their company had at least one full-time internal tools position. Time is the main limit: in 2021, 55% struggled to find time for it.

**Users.** Teams served in 2022: operations 55%, customer support 52%, sales 39%, engineering 38%.

**Jobs, roughly in order:**

1. Look up a customer and fix their record. The [2020 report](https://retool.com/blog/state-of-internal-tools-2020) puts dashboards and admin panels first, "usually for user data management", with support the most common audience.
2. Refund or correct an order.
3. Enter data, or clean it up in bulk.
4. Approve, moderate or work through a queue.
5. Manage content and inventory. The 2020 report calls inventory more niche.

Only the top of this list has survey support; no source gives percentages per job. We found no numbers at all for feature flags or moderation.

**Databases.** In Stack Overflow 2026: PostgreSQL 57.9%, SQLite 42.1%, MySQL 35.1%, SQL Server 27.1%, MariaDB 20.3%, MongoDB 19.0%. Among internal tools (Retool 2022): Postgres over half, MySQL 35%, MongoDB 20%. 82% build on databases directly and 63% also on internal APIs.

**Stacks.** React leads for hand-built tools (57% in 2022). Among people who use an admin framework, about half use Django admin. Last month's npm downloads show which schemas a TypeScript tool will meet: Drizzle 239M, Kysely 144M, Prisma 115M, TypeORM 31M. Downloads count robots too, so read them as an order, not as users.

## 2. What is wrong with today's options

Ranked by strength of evidence and how much it hurts.

**1. Price per person, with permissions behind the expensive plan. Strong.**
- [Retool forum, 2024](https://community.retool.com/t/39824), 66 likes: the Business plan "is now inevitable because of permissions".
- [Hacker News, June 2026](https://news.ycombinator.com/item?id=48584198): "If I have 100 internal users, that's $18k alone."
- Single sign-on and role-based access are among Appsmith's top requests ([26](https://github.com/appsmithorg/appsmith/issues/2840) and [20](https://github.com/appsmithorg/appsmith/issues/3317) votes).

**2. Fear that the tool disappears or changes its terms. Strong.**
- Retool stopped self-hosting for new self-serve customers in February 2026. [A customer](https://community.retool.com/t/64586): "the most severe breach of trust ever".
- AdminJS, still at 269,000 downloads a month, had its last push in July 2025. ["Is it still maintained?"](https://github.com/SoftwareBrothers/adminjs/issues/1801) is its second most-voted issue, and people there ask for an alternative.

**3. Hitting a wall when customising. Strong.**
- Appsmith's top three requests are [custom widgets](https://github.com/appsmithorg/appsmith/issues/2033) (54), [custom styling](https://github.com/appsmithorg/appsmith/issues/3095) (43) and [importing libraries](https://github.com/appsmithorg/appsmith/issues/2430) (42).
- Directus's top request is [fields that appear only when needed](https://github.com/directus/directus/issues/3151) (78).

**4. Work that lives outside git. Strong among developers.**
- [Hacker News, 2022](https://news.ycombinator.com/item?id=32264877): "a baseline requirement of any tool syncing back to Git".
- Appsmith: [multiple environments](https://github.com/appsmithorg/appsmith/issues/2836) (38), [git sync](https://github.com/appsmithorg/appsmith/issues/3199) (24).

**5. AI writes the screens now, so the builder gets in the way. Strong and recent.**
- [Retool forum, June 2026](https://community.retool.com/t/66644): "the drag and drop nature of Retool is a big limiting factor to my team".
- What remains hard, from [Hacker News, September 2026](https://news.ycombinator.com/item?id=49833653): "backups, authentication/access control and vulnerability scanning". This commenter sells hosting for such apps.
- This is the best argument for Unchained. It also means we compete with "ask an agent to write it", so setup must be as quick as that.

**6. Slow screens and big tables. Medium to strong.**
- ActiveAdmin: [huge associations](https://github.com/activeadmin/activeadmin/issues/2692) (20 votes, 61 comments). Filament: [large tables](https://github.com/filamentphp/filament/issues/9304) (10 votes, 78 comments).
- [Hacker News, 2023](https://news.ycombinator.com/item?id=36156407), on another product: "everything-takes-500ms slow. 'Retool' slow".

**7. Raw tables shown to people who don't think in tables. Medium.**
- [Hacker News, July 2026](https://news.ycombinator.com/item?id=48798855): "Non-developer staff should not be expected to interpret the state of rows and relationships among the tables."
- [Django's own manual](https://docs.djangoproject.com/en/5.2/ref/contrib/admin/) says to write your own views once you need "a more process-centric interface".

**8. Getting data in and out in bulk. Medium.**
- Import and export: [Strapi](https://github.com/strapi/strapi/issues/744) 71, [Payload](https://github.com/payloadcms/payload/discussions/4309) 227 (its second most-voted discussion), [Directus](https://github.com/directus/directus/issues/2927) 16, [React Admin import](https://github.com/marmelab/react-admin/issues/3809) 11.
- Bulk actions: [React Admin](https://github.com/marmelab/react-admin/issues/65) 20.
- Imports break easily: one of Budibase's [wiped columns that weren't in the file](https://github.com/Budibase/budibase/issues/20370) (2026).

**9. Files and pictures. Medium, inflated by content systems.** Payload [multiple uploads](https://github.com/payloadcms/payload/discussions/1149) 195, Strapi [media folders](https://github.com/strapi/strapi/issues/8612) 122, Budibase [attachments on your own database](https://github.com/Budibase/budibase/issues/4302) 9.

**10. Interfaces in one language. Medium.** Budibase [translation](https://github.com/Budibase/budibase/issues/3950) 36 (its second), Appsmith [32](https://github.com/appsmithorg/appsmith/issues/4404), Payload [68](https://github.com/payloadcms/payload/discussions/300).

**11. Dates that are off by hours or a day. Medium.** Directus ["1 day before"](https://github.com/directus/directus/issues/7383) 13 votes, 70 comments. The same bug appears in React Admin, AdminJS and Filament.

**12. Ordinary schemas that aren't supported. Medium.** Views without a primary key: [Budibase](https://github.com/Budibase/budibase/issues/6216) 11, also Forest Admin and Directus. Composite keys: several reports, few votes.

**Demand we expected and didn't find**

- **Audit logs:** some. Appsmith [15](https://github.com/appsmithorg/appsmith/issues/3439), Budibase 2. Companies buy them, but few users vote for them.
- **Approvals:** few votes. Budibase opened several approval issues in 2026 ([example](https://github.com/Budibase/budibase/issues/20310)), which shows a vendor's plans rather than user demand.
- **A reason for each change:** keyword searches in 11 projects' issues found nobody asking for it. Some vendor guides recommend reasons for risky cases such as signing in as a customer, not for every edit.
- **Agents proposing changes:** people ask for [working MCP connections](https://github.com/nocobase/nocobase/issues/10965), but the numbers are tiny.

Few votes don't prove there is no need. The people who buy for safety reasons rarely vote on GitHub. But these features won't bring teams in by themselves.

## 3. Why people leave in the first hour

Evidence here is thin: individual reports, not measurements. The last column is our judgement of Unchained today.

| What stops them | Evidence | Unchained |
| --- | --- | --- |
| Can't try it without signing up or paying | [HN, 2026](https://news.ycombinator.com/item?id=49117412): "Please don't let users 'try' your product only to immediately hit a signup/signin wall" (from the maker of a similar product) | Good: `bun dev` needs no account |
| The install or login fails | ToolJet: [default login doesn't work](https://github.com/ToolJet/ToolJet/issues/190), [502 on a fresh install](https://github.com/ToolJet/ToolJet/issues/796) | The demo runs. Using it in your own project doesn't work yet: the package is private and unpublished |
| Their database isn't supported | [HN, 2022](https://news.ycombinator.com/item?id=33594273): missing BigQuery "is what kept me from testing budibase" | Postgres only |
| Their tables aren't supported | The views and keys above | Composite keys refused; `create` refused on common Prisma tables |
| Too much to write before seeing their own data | Payload: [read an existing database](https://github.com/payloadcms/payload/discussions/4919) 20 | Every resource by hand, plus a second database, a secret and a first admin from code |
| The docs or examples are broken or thin | AdminJS [documentation](https://github.com/SoftwareBrothers/adminjs/issues/1034) 11, demo down 7 | One README and one example |
| It looks abandoned or risky | AdminJS, Retool self-hosting | The README says "early and unreleased", which is honest but means nobody should depend on it yet |
| It needs a runtime they don't run | Bun's rewrite in Rust in May 2026 made some people [nervous](https://news.ycombinator.com/item?id=48141239); others defend it | Needs Bun. Its source doesn't load on Node 22 |

A related failure comes later: the tool is built and not used. ["The internal team looks at it and says, 'uh, I don't want to deal with this'"](https://news.ycombinator.com/item?id=49834311) (September 2026). Extra typing on every edit makes that more likely.

## 4. What is missing in Unchained

Checked by reading the code and by running it against small test tables. "Need" combines sections 2 and 3. Effort: S is about a small pull request, M a feature, L a project.

### Bugs to fix first

1. **Times are wrong on `timestamp` columns without a time zone.** That is Prisma's and Drizzle's default on Postgres. The value has no zone, so the browser reads it as local time, and saving sends UTC. With the browser in New York, changing 00:01 to 00:09 stored 05:09. Every view of these columns is off by the person's offset, and editing one stores the wrong time. S.
2. **Newest-first lists can't use an index.** The order is `DESC NULLS LAST`, which an ordinary Postgres index doesn't match. On 500,000 rows with an index, a page took about 1.3 s; plain `DESC` took under 1 ms in the same embedded database. Larger tables could reach the 10 s limit. S.

### Ranked gaps

| # | Gap | What happens today | Need | Effort |
| --- | --- | --- | --- | --- |
| 1 | **Start from your own database** | No published package, no setup command, no generated definitions. The first admin is added from code | Very high | M, started |
| 2 | **Ordinary tables work** | `create` won't start if the app, not the database, fills `id` or `updated_at` (Prisma's `cuid()` and `@updatedAt`). Edits leave `updated_at` old. A `CHECK (role in …)` column is a free text box, and a wrong value gives a vague error. Lists (`text[]`) are treated as text | Very high | M |
| 3 | **Reasons and approvals that fit the risk** | 8 characters for every change, see below | High | S |
| 4 | **Example and docs for ordinary teams** | One finance example | High | M |
| 5 | **MySQL and MariaDB, then SQLite** | Postgres only | High | L, started |
| 6 | **Actions that call other services** | `run` can call Stripe, but inside an open transaction. It has no key for safe retries, no "after saving" step, and can't return a message or link | High: refunds are job 2 | M |
| 7 | **Column labels, help text and computed columns** | Labels come from column names. A list can show a linked record's title but none of its other fields | High | S to M |
| 8 | **CSV import** | None. Bulk changes stop at 100 records | Medium to high | M |
| 9 | **Saved and shared views** | Filters live in the address, so links work, but there are no named views. Payload [57](https://github.com/payloadcms/payload/discussions/4193) votes, Directus 9 | Medium | S |
| 10 | **Pictures, links and files** | An image address is shown as plain text; no uploads | Medium | S to show, L to upload |
| 11 | **Read-only views and composite keys** | A view works if you set `primaryKey`, but the docs don't say so. Composite keys are refused | Medium | S and M |
| 12 | **Deployment** | No Dockerfile or guide; people can't be invited | Medium | S |
| 13 | **Conditional fields** | No way to show a field only when another has a certain value | Medium | M |
| 14 | **Preview as a role** | Only the development sign-in. Retool [19 likes](https://community.retool.com/t/13904) | Medium | M |
| 15 | **Permanent delete, switched on per table** | Archive only. Soft delete is a good default (Payload [80](https://github.com/payloadcms/payload/discussions/4420)), but privacy requests and test data need real deletion. OBJECTIVE.md already promises it as opt-in | Medium | S |
| 16 | **Translation** | English only | Medium | L |
| 17 | **Node.js** | Bun only | Unclear; ask users | L |

Don't build: a drag-and-drop editor, a content system, workflow automation or customer portals. Each is another product, and AI has lowered the value of the first.

### Defaults that would annoy ordinary teams

| Today | Problem | Better default |
| --- | --- | --- |
| A reason of 8 characters for every edit, create, export and change to people | People type "aaaaaaaa", which makes the log worse. A typo fix takes longer to explain than to make | Log everything always. Reason **optional** for plain edits and creates. **Required** for `danger`, approvals, exports, access changes and agent requests. Settable per app and per action. Accept any non-empty text when required |
| The example sends all new vendors for approval | Approvals are opt-in, which is right, but the example suggests otherwise. A team of one can't approve its own work | Keep opt-in. Show one approval in the docs, for a large refund |
| Every resource lists its roles, columns and fields | Good once there are several roles, slow for a first screen | Let the setup command write the lists, readable by one starter role. Keep "nothing by default" |
| Roles exist only in code | Fine: people get roles in the app, and permissions are reviewed in git, which people ask for. Operations people can't adjust a role themselves | Keep. Explain it. Wait for requests before adding role editing |
| Agents and Requests are always in the menu, and Access as soon as the app has admins | Three unfamiliar items in the menu of a two-table app | Show each once the app uses it |
| A second database for our own records | One more thing to set up | Document using a separate schema and user in the same database: the tables are already in their own `unchained` schema |

An optional reason changes rule 4 in ARCHITECTURE.md ("every change has a reason") and a promise in OBJECTIVE.md. It needs the owner's decision. It doesn't weaken who may do what, or what is logged.

### Built, but few ask for it

These work and some buyers will value them. They shouldn't get more effort, or the top of the README, until the gaps above close: signed audit log with checkpoints, temporary roles, unused-access reports, agent proposals, two-factor per action, webhook signing.

### What is already right

Permissions, sign-in and audit for free; definitions in git; real pages in React; search across all tables; linked records loaded as you type; conflict checks; no lock-in, since your schema is never changed. These answer problems 1 to 5 and should lead the pitch.

The closest rival we saw is [AdminForth](https://github.com/devforth/adminforth): TypeScript, MIT, agents under the same permissions, active (392 stars). [Kottster](https://github.com/kottster/kottster) (1,143 stars) is similar but was last pushed in January 2026. We haven't tested either; build the same tool in AdminForth before claiming to be better.

## 5. Example apps

Use the first as the face of the product. Each should have made-up data, three people at most, and one approval or none. Items marked * need a gap above closed.

**A. Customer support for a software product** (most common job)

- **Tables:** `users`, `workspaces`, `memberships`\* (11), `subscriptions`, `support_notes`, `feature_flags`.
- **Actions:** correct an email address, extend a trial, suspend and restore an account (reason required), turn a flag on for one workspace, add a note.
- **Shows:** find a customer by email, see everything about them on one page, fix it. Support and admin roles, hidden fields, no approvals.

**B. Online shop** (orders, refunds, stock)

- **Tables:** `orders`, `order_items`, `customers`, `products`, `refunds`, `stock_movements`.
- **Actions:** refund an order (above a limit, a second person approves), change a delivery address before shipping, adjust stock, change prices in bulk, hide a product.
- **Shows:** a dashboard, bulk edits, one sensible approval, and a payment provider call\* (6). Product pictures\* (10).

**C. Community moderation** (a queue, not a table)

- **Tables:** `reports`, `posts`, `members`, `member_warnings`.
- **Actions:** dismiss a report, remove and restore a post, warn or ban a member, take the next report.
- **Shows:** a custom page built around a task, keyboard use, undoing a mistake, and an agent that suggests decisions for a person to confirm.

Keep the invoice app as a fourth example, for strict approvals and audit. The tests depend on it.

## 6. Documentation, in order of need

1. **Start with your own database:** from nothing to your tables on screen, with Postgres and a read-only user
2. **What it is, and when to use something else:** against Retool, Django admin, React Admin and asking an agent to write it
3. **Show and edit a table:** columns, search, filters, links, create, edit, archive
4. **Add an action:** refund, suspend, resend; calling your own API or Stripe
5. **People, roles and sign-in:** Google, Okta, Entra, your own; the first admin; which rows and columns people see
6. **Put it online:** Docker, a server behind a VPN, environment variables, the system database, backups, upgrades
7. **Supported databases and schemas:** Prisma, Drizzle, Rails and Django tables; views, keys, time zones, limits
8. **Fix a problem:** each startup error and what to do
9. **Make your own page:** components, server functions, charts
10. **Reasons, approvals and the audit log:** when to use each, and what to leave off
11. **Connect an AI agent**, and use an agent to write definitions
12. **Security:** what is protected, what isn't, how to report a problem
13. **Examples**
14. **Reference:** every option, generated from the types
15. **Large tables:** indexes, search, replicas
16. **Moving from** AdminJS, Retool or Django admin

Pages 1 to 6 decide whether someone adopts it. ARCHITECTURE.md and UI.md are for contributors and should be labelled so.

## Open questions

- Will operations people accept any written reason, and for which actions? Ask five teams.
- Do TypeScript teams refuse a tool because it needs Bun?
- Do teams want a separate tool, or an admin area inside their existing app?
- Which of the three examples do new visitors open? Measure it once the site exists.
