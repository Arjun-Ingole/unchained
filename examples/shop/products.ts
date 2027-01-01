import { AppError, action, now, resource } from "unchained";
import { z } from "zod";

export const products = resource({
  label: "Products",
  group: "Catalogue",
  table: "products",
  title: "name",
  columns: ["name", "sku", "status", "category", "price", "stock", "created_at"],
  display: { sku: { label: "SKU" }, price: { format: { currency: "USD" } } },
  // Through the order items, which join products and orders.
  related: [{ path: ["order_items", "order_id"] }],
  search: ["name", "sku"],
  sort: { column: "name", direction: "asc" },
  read: ["staff"],
  // The shop's own code sets this, not the database, so changes made here have to as well.
  touch: { updated_at: now },
  // New products start as drafts, which is the default of the status column.
  create: {
    fields: ["name", "sku", "category", "price"],
    access: ["staff"],
    agents: "propose",
  },
  edit: {
    fields: ["name", "category", "price"],
    access: ["staff", "manager"],
    only: { price: ["manager"] },
    bulk: true,
  },
  // A price list from a spreadsheet, matched by SKU.
  import: { access: ["manager"] },
  archive: { set: { status: "hidden" }, access: ["manager"], bulk: true },
  actions: {
    publish: action({
      label: "Publish",
      description: "Show this product in the shop.",
      access: ["manager"],
      bulk: true,
      available: (product) => product.status !== "active",
      run: ({ update }) => update({ status: "active" }),
    }),
    adjust_stock: action({
      label: "Adjust stock",
      description: "After a delivery, a count, or when something broke.",
      access: ["staff"],
      input: z.object({
        change: z.number().int().min(-1000).max(1000).describe("Change, such as 20 or -3"),
        cause: z.enum(["delivery", "count", "damaged"]),
      }),
      run: async ({ record, input, requester, insert, update }) => {
        const stock = Number(record.stock) + input.change;
        if (stock < 0) throw new AppError("invalid", `There are only ${record.stock} in stock.`);
        await update({ stock });
        await insert("stock_movements", {
          ...input,
          product_id: record.id,
          made_by: requester.name,
        });
      },
    }),
  },
});

export const stockMovements = resource({
  label: "Stock movements",
  group: "Catalogue",
  table: "stock_movements",
  title: "id",
  columns: ["product_id", "change", "cause", "made_by", "created_at"],
  links: { product_id: "products" },
  sort: { column: "created_at", direction: "desc" },
  read: ["staff"],
});
