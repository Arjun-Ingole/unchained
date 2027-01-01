# How it compares

Checked on 2027-01-01 against the linked pages. Plans and prices change, so look again before you decide. We haven't built the same tool in each of these, so this says what they offer, not which one is better.

## When to use something else

- **Nobody on the team writes TypeScript.** A builder with drag and drop, such as Retool, Appsmith or Budibase, suits you better.
- **Your product is in Django, Rails or Laravel** and only needs simple screens for its own tables. Use Django admin, ActiveAdmin or Filament: they already know your models and their rules.
- **Customers will use it.** This is for people inside your company.
- **You write content:** articles, translations, pictures. Use a content system such as Payload, Strapi or Directus.
- **You need workflows,** scheduled jobs or many ready-made connections. Look at Windmill or Retool.
- **Your data is in MongoDB, SQL Server or a service without a database you can reach.** [They aren't supported](databases.md#not-supported).
- **You need something proven.** This is new, isn't on npm, and has had [no outside audit](../SECURITY.md).

## When this fits

You have a database and a developer, your team has to look things up and fix them, and you want rules about who may do what, and a record of it, without building that yourself or paying per person.

## Side by side

| | Unchained | [Retool](https://retool.com/pricing) | [Appsmith](https://www.appsmith.com/pricing) | [Django admin](https://docs.djangoproject.com/en/5.2/ref/contrib/admin/) | [React Admin](https://marmelab.com/react-admin/Features.html) | [AdminForth](https://github.com/devforth/adminforth) |
| --- | --- | --- | --- | --- | --- | --- |
| You write | TypeScript | In a builder | In a builder | Python | React, on your own API | TypeScript, Vue |
| Price | Free, MIT | Per person; free for 5 | Free plan; Business $15 per person a month | Free | Free core, paid edition | Free, MIT |
| Roles of your own | Yes | Business and up | Business and up | Yes | Yes; your API enforces them | Yes |
| Audit log | Always on | Business and up | Business and up | [History](https://docs.djangoproject.com/en/5.2/ref/contrib/admin/#logentry-objects) of changes made in the admin | [Paid edition](https://react-admin-ee.marmelab.com/documentation/ra-audit-log) | Plugin |
| Runs on your servers | Yes | Enterprise | [Yes](https://docs.appsmith.com/getting-started/setup/installation-guides/docker) | Yes | Yes | Yes |
| Agents over MCP | Reads, and requests a person approves | Not checked | Not checked | Not checked | Not checked | Plugin, with the person's permissions |

**AdminForth** is the closest: also TypeScript, MIT and a definition per table. It runs on Node.js, where Unchained needs Bun, and it also supports MongoDB and ClickHouse. Agents there can change what their owner may change; in Unchained a person approves each change first. Try both on one of your tables.

## Or ask an AI to write it

For one page and a few people who trust each other, that can be the best answer. What takes longer to get right is the part nobody sees: sign-in, permissions on every request, two people editing the same record, and a log that can be trusted. Unchained is that part, and its definitions are short enough for an AI to write too.
