# Documentation

**First steps**

- [Start with your database](start.md): from nothing to your own tables on screen
- [Define a resource](resources.md): columns, search, links, adding and editing
- [Permissions](permissions.md): roles, rows and sensitive columns
- [Actions and approvals](actions.md): buttons that run your code
- [Sign-in and people](sign-in.md): Google, other providers, the first admin, two-factor

**More**

- [Fit your tables](tables.md): keys and times your app fills in, choices, formats, computed columns, views
- [Actions that call another service](service-calls.md), such as a refund
- [Connect an AI agent](agents.md)
- [Dashboards](dashboards.md)
- [Custom pages and endpoints](pages.md)
- [Databases](databases.md): what differs between them, and which rights to give

**Whole apps to copy from:** [customer support](../examples/support/README.md), [an online shop](../examples/shop/README.md) and [community moderation](../examples/moderation/README.md)

**Running it**

- [Deploying](deploying.md): Docker, proxy, backups, upgrades
- [Fixing a problem](troubleshooting.md)
- [Security](../SECURITY.md)

**Looking things up**

- [Every option](reference.md)
- [How it compares](comparison.md), and when not to use it

**For contributors:** [contributing](../CONTRIBUTING.md), [architecture](ARCHITECTURE.md), [interface components](UI.md)

## Words used here

- **Resource:** a table people can use in the app, with the rules for it.
- **Record:** one row of that table.
- **Role:** a name such as `support` that your definition gives access to. People have roles.
- **Action:** something a person can do to a record. Editing is one; you can add your own.
- **Request:** a change that waits for someone to approve it.
- **Agent:** an AI program that someone connected. That person is its owner.
- **Endpoint:** a server function for your own pages.
- **System database:** where Unchained keeps people, requests and the audit log, apart from your data.
