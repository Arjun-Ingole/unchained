# Objective: the framework to beat them all

**Goal:** build a public, code-first framework for internal tools that matches every capability in the matrices below, goes beyond them, and is the best at each.

**Pitch:** Add safe internal tools to the databases you already have. Audit logs, approvals and required reasons are free.

Recorded 2027-01-01. Working name: Unchained (from the folder name).

## The bar

| Capability              | Today's best                        | We win when                                                                                        |
| ----------------------- | ----------------------------------- | -------------------------------------------------------------------------------------------------- |
| Generated admin screens | Django admin, Filament              | A useful list, search, filter and edit screen comes from a model or existing table with no UI code |
| Roles and permissions   | Django, Retool (paid)               | Model, row, field and action-level rules, all free                                                 |
| Audit log               | Frappe (opt-in), most others paid   | On by default, free: who, what, when, why, before and after                                        |
| Approvals               | NocoBase, Frappe, Windmill          | Any action can require approval with one declaration                                               |
| MCP for AI agents       | Payload, Strapi, Directus, Windmill | Every tool can be exposed to agents under the same permissions and audit log, read-only by default |
| Existing databases      | Django (unmanaged models), Retool   | Connect several databases we don't own without changing their schema                               |
| Custom tools            | Refine, Retool                      | Custom pages and actions get the same safety features as generated ones                            |
| Licence                 | MIT projects                        | Permissive licence, with no safety feature behind a paywall                                        |

## Beyond the bar

Needs seen in real internal tools. Check competitors before claiming any of these are unique.

- Required reason for every change
- Soft delete by default; permanent delete is an explicit opt-in
- 2FA tied to specific permissions
- Built-in access requests, and detection of unused permissions
- Writes to another service's data go through its API or declared hooks, so its validation and caches aren't bypassed
- Read-replica routing for heavy reads
- Permission-checked, logged exports

## Rules we hold ourselves to

1. **Safe by default.** Skipping a safety feature takes more code than using it.
2. **No dead ends.** Any generated screen can be customised or replaced without leaving the framework.
3. **Proof over claims.** We say "better" only after building the same tool in both and comparing.

## Proposed first milestone

One generated screen and one custom action on an existing Postgres database, with permissions, a required reason, an audit log, one approval step and read-only MCP access.

It passes if a new developer gets there in under 30 minutes, and the same tool takes more code in Frappe, NocoBase and Refine.

## Decided

- **Stack:** TypeScript on Bun, Postgres, React, Tailwind, MCP.
- **Licence:** MIT.
- **Agent first:** agents get the same tools as people, but can only propose changes. A person approves each one.
- **Security first:** every read and write goes through one kernel that checks permissions and writes the audit log.
- **Look:** dense, fast and keyboard-driven, in the spirit of Linear.

## Not decided

- Name
- How the project is funded
- First target user
- Whether code from any existing internal tool may be reused. Without its owner's permission, assume not.

## Competitor matrix (2027-01-01)

Key: ✅ included · 🔌 plugin or build it yourself · 💰 paid tier · ❌ no · ? not confirmed · \* from general knowledge, not checked

### Code-first frameworks

| Tool           | Stack     | Licence               | Roles            | Audit log           | Approvals | MCP  | Existing DB  |
| -------------- | --------- | --------------------- | ---------------- | ------------------- | --------- | ---- | ------------ |
| **Our target** | TS        | Permissive            | ✅               | ✅                  | ✅        | ✅   | ✅           |
| Django admin   | Python    | BSD\*                 | ✅ per model     | Basic\*; full 🔌    | 🔌        | 🔌\* | ✅           |
| ActiveAdmin    | Rails     | MIT                   | 🔌\*             | 🔌\*                | 🔌\*      | ?    | ✅\*         |
| Avo            | Rails     | LGPL core, paid tiers | ?                | 💰 beta (v3 docs)   | 🔌\*      | ?    | ✅\*         |
| Filament       | Laravel   | MIT                   | ✅ policies\*    | 🔌                  | 🔌\*      | ?    | ✅\*         |
| Laravel Nova   | Laravel   | Commercial, from $99  | ✅ policies\*    | Actions log ✅      | 🔌\*      | ?    | ✅\*         |
| AdminJS        | Node      | MIT                   | 🔌               | 🔌\*                | 🔌\*      | ?    | ✅\*         |
| Refine         | React     | MIT, paid enterprise  | 🔌 hooks         | 🔌 hooks            | 🔌\*      | ?    | Via your API |
| React Admin    | React     | MIT, paid enterprise  | Basic\*; full 💰 | 💰                  | 🔌\*      | ?    | Via your API |
| Payload        | Next.js   | MIT, paid enterprise  | ✅ in code\*     | 💰                  | 💰        | ✅   | Limited\*    |
| Frappe         | Python/JS | MIT                   | ✅\*             | ✅ opt-in per model | ✅\*      | ?    | Limited\*    |

### Platforms and low-code builders

| Tool     | Licence                       | Roles              | Audit log     | Approvals      | MCP                  | Existing DB |
| -------- | ----------------------------- | ------------------ | ------------- | -------------- | -------------------- | ----------- |
| Retool   | Proprietary                   | 💰                 | 💰 Business   | ✅ workflows\* | ?                    | ✅          |
| Appsmith | Apache 2.0 core               | 3 fixed; custom 💰 | 💰 Business   | 🔌\*           | ?                    | ✅          |
| Budibase | Mostly GPLv3                  | ✅                 | 💰            | ✅             | ?                    | ✅          |
| ToolJet  | AGPLv3 core                   | 💰 custom groups   | 💰 Team       | 🔌\*           | ✅ for building apps | ✅          |
| Windmill | AGPLv3/Apache + proprietary   | ✅\*               | 💰            | ✅             | ✅                   | ✅          |
| NocoBase | Apache 2.0 core, paid plugins | ✅                 | 💰 Enterprise | ✅             | ?                    | ✅          |
| Directus | Source-available              | ✅\*               | ✅\*          | 🔌\*           | ✅                   | ✅\*        |
| Strapi   | MIT core + paid               | ✅ basic           | 💰 Enterprise | 💰 Enterprise  | ✅                   | ❌\*        |
| Lowcoder | AGPLv3                        | ✅\*               | ?             | 🔌\*           | ?                    | ✅\*        |
| Lowdefy  | Apache 2.0                    | ✅\*               | 🔌\*          | 🔌\*           | ?                    | ✅\*        |

### Main sources

- Pricing: [Retool](https://retool.com/pricing), [Appsmith](https://www.appsmith.com/pricing), [Budibase](https://budibase.com/pricing/), [ToolJet](https://www.tooljet.com/pricing), [Windmill](https://www.windmill.dev/pricing), [NocoBase](https://www.nocobase.com/pricing), [Nova](https://nova.laravel.com)
- Licences: each project's GitHub licence file, [NocoBase](https://www.nocobase.com/license/), [Directus](https://directus.com/resources/directus-v12-license-change)
- Audit logs: [Strapi](https://docs.strapi.io/cms/features/audit-logs), [Payload](https://payloadcms.com/enterprise/audit-logs), [Refine](https://refine.dev/docs/audit-logs/audit-log-provider/), [React Admin](https://react-admin-ee.marmelab.com/documentation/ra-audit-log), [Avo](https://docs.avohq.io/3.0/audit-logging.html), [Nova](https://nova.laravel.com/docs/v5/actions/defining-actions), [Filament plugin](https://filamentphp.com/plugins/alizharb-activity-log), [Frappe](https://docs.frappe.io/framework/user/en/audit-trail)
- Approvals: [Windmill](https://www.windmill.dev/docs/flows/flow_approval), [Payload](https://payloadcms.com/enterprise/publishing-workflows)
- MCP: [Payload](https://payloadcms.com/docs/plugins/mcp), [Strapi](https://docs.strapi.io/cms/features/strapi-mcp-server), [Directus](https://directus.io/docs/guides/ai/mcp), [Windmill](https://www.windmill.dev/docs/core_concepts/mcp)
- Roles: [React Admin](https://react-admin-ee.marmelab.com/documentation/ra-rbac), [AdminJS](https://docs.adminjs.co)
