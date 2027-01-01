# Connect an AI agent

The app is also an MCP server. People can connect a program such as Claude, ChatGPT or Claude Code, and it can look things up and ask for changes.

- **It sees part of what its owner sees.** The person who connects it chooses which resources. If they lose access, so does the agent.
- **It never sees sensitive columns** and can't export or import.
- **It can't change anything.** It can only send a request, and only for actions you allow. A person decides.
- **Everything is logged,** including what it read.

## Connecting one

In the app, open **Agents** and choose **Connect agent**. If the menu doesn't show the page, press ⌘K and type its name: it appears there once an agent is connected or your definition lets agents ask for something. It shows the address, `<origin>/mcp`, and the steps for common programs. The program opens your browser, where you choose what it may read, whether it may ask for changes, and when its access ends: after 90 days at most.

Programs in the cloud, such as Claude and ChatGPT on the web, must be able to reach the address over the internet. Programs on your own computer, such as Claude Code, can use one that only your network can reach.

A scheduled job can't open a browser. Choose **Use a token instead** and keep the token like a password.

## Letting agents ask for changes

Agents can't ask for anything until you say so, for each action:

<!-- in: orders -->
```ts
edit: { fields: ["note"], access: ["support"], agents: "propose" },
actions: {
  cancel: action({
    label: "Cancel order",
    description: "Stop this order from being shipped. Only for orders that are still open.",
    access: ["support"],
    agents: "propose",
    available: (record) => record.status === "open",
    run: ({ update }) => update({ status: "cancelled" }),
  }),
},
```

The request appears under **Requests**. Who can approve it?

- If the action has `approval`, the roles in it, but never the agent's owner.
- Otherwise anyone who may run the action, including the owner.

Agents read `label` and `description` to understand what an action is for, so write them for someone who doesn't know your company.

## What an agent can use

| Tool | What it does |
| --- | --- |
| `list_orders`, `get_orders` | Finds records and opens one. There is a pair for each resource |
| `summarize` | Counts records or adds up a column, also in groups |
| `get_dashboard` | Reads a [dashboard](dashboards.md) |
| `propose_orders_cancel` | Asks for an action. There is one for each that you allowed |
| `read_…`, `request_…` | Calls an [endpoint](pages.md#letting-agents-use-an-endpoint) you allowed |
| `list_my_proposals` | Shows what became of its requests |

## What to be careful about

**Text in your data can try to give an agent orders,** for example in a customer's message. Unchained tells agents not to follow such text, but no one can guarantee that they don't. What holds is that an agent can't change anything by itself. So read a request before you approve it, and be careful with programs that can also send data elsewhere.

What an agent reads goes to the company that runs it. Decide which resources that is fine for.
