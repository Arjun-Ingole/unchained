import { BarChart, BarList, LineChart, NumberStat } from "../components/index.ts";

const DAYS = Array.from({ length: 30 }, (_, i) =>
  new Date(2027, 0, i + 1).toLocaleDateString(undefined, { day: "numeric", month: "short" }),
);
const wave = (base: number, size: number, shift: number) =>
  DAYS.map((_, i) => Math.round(base + i * 6 + size * Math.sin(i / 3 + shift)));
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Made-up numbers, only to see the shapes. */
export function ChartExamples() {
  return (
    <div className="space-y-10">
      <div className="grid grid-cols-2 gap-x-8 gap-y-6 sm:grid-cols-3">
        <NumberStat
          label="Open invoices"
          value={1284}
          change={{ by: 0.124, since: "last month", good: "down" }}
          trend={[8, 9, 8, 11, 12, 11, 13, 14]}
          to="/r/invoices"
        />
        <NumberStat
          label="Paid"
          value={482_300}
          format={(n) => `€${Math.round(n / 1000)}K`}
          change={{ by: 0.08, since: "last month", good: "up" }}
          trend={[4, 5, 5, 6, 7, 6, 8, 9]}
        />
        <NumberStat label="Waiting for approval" value={3} change={{ by: 0, since: "last week" }} />
      </div>
      <LineChart
        title="Invoices received"
        note="Per day, January 2027"
        labels={DAYS}
        series={[{ name: "Received", values: wave(120, 30, 0) }]}
      />
      <LineChart
        title="Invoices by result"
        note="Per day, January 2027"
        labels={DAYS}
        series={[
          { name: "Paid", values: wave(160, 30, 0) },
          { name: "On hold", values: wave(60, 20, 2).map((v, i) => (i > 11 && i < 15 ? null : v)) },
          { name: "Rejected", values: wave(5, 12, 4).map((v) => Math.max(0, v)) },
        ]}
      />
      <div className="grid gap-x-10 gap-y-10 sm:grid-cols-2">
        <BarChart
          title="Payments"
          note="Per month, 2026"
          unit="Payments"
          data={MONTHS.map((label, i) => ({ label, value: 300 + ((i * 7919) % 900) }))}
        />
        <BarList
          title="Largest vendors"
          note="Paid in 2026, in euros"
          unit="Paid"
          data={[
            { label: "Halden Cloud", value: 182_400 },
            { label: "Northwind Paper", value: 121_050 },
            { label: "Kestrel Legal", value: 64_800 },
            { label: "Mori Design Studio", value: 9_300 },
          ]}
        />
      </div>
      <BarChart title="Nothing yet" unit="Payments" data={[]} />
    </div>
  );
}
