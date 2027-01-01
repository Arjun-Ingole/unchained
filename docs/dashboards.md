# Dashboards

A dashboard shows figures, charts and short lists from your resources. Define it in `app.ts`:

<!-- in: app -->
```ts
dashboards: {
  today: {
    label: "Today",
    description: "What needs attention, and how sales are going.",
    read: ["support", "lead"],
    widgets: [
      {
        kind: "number",
        label: "Open orders",
        resource: "orders",
        measure: "count",
        filters: { status: "open" },
      },
      {
        kind: "line",
        label: "Sales per week",
        resource: "orders",
        measure: "sum",
        column: "total",
        groupBy: "placed_at",
        interval: "week",
        filters: { status: { in: ["paid", "shipped"] } },
      },
      {
        kind: "bar",
        label: "Customers by plan",
        resource: "subscriptions",
        measure: "count",
        groupBy: "plan",
      },
      {
        kind: "table",
        label: "Largest open orders",
        resource: "orders",
        columns: ["number", "customer_id", "total"],
        filters: { status: "open" },
        sort: "total",
        dir: "desc",
        limit: 5,
      },
    ],
  },
},
```

Each person only sees figures about records they may see. A widget about a resource they can't read is left out, and so is a dashboard with nothing in it for them.

## Widgets

| Kind | Shows | Needs |
| --- | --- | --- |
| `number` | One figure | `measure` |
| `line` | A figure over time | `measure`, `groupBy` with a date column, `interval`: `"day"`, `"week"` or `"month"` |
| `bar` | A figure per group | `measure`, `groupBy` |
| `table` | Up to 50 records, 10 if you don't say | Nothing. `columns`, `sort`, `dir` and `limit` are optional |

`measure` is `"count"`, `"sum"`, `"avg"`, `"min"` or `"max"`. All but `count` also need `column`, a column with numbers.

Days, weeks and months are counted in UTC, and weeks start on Monday. Figures can be up to 15 seconds old. Sensitive columns can't be used.

## Filters

A plain value means exactly that value. For anything else, use these; several on one column must all hold.

| Filter | Works on |
| --- | --- |
| `is`, `not`, `in` | Text, numbers and choices. `is` also works on dates and yes or no |
| `contains` | Text |
| `gt`, `gte`, `lt`, `lte` | Numbers and dates. For a date with a time, only `gte` and `lt` |
| `empty: true`, `filled: true` | Everything |

Values are always text, also for numbers: `{ total: { gte: "100" } }`.

For a figure that needs a join or a calculation, write an [endpoint](pages.md) and show it on a page of your own.
