import type { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import type { Agent } from "../core/define.ts";
import type { Kernel } from "../core/kernel.ts";

type Reply = (fn: () => Promise<unknown>) => Promise<{
  content: { type: "text"; text: string }[];
  isError?: boolean;
}>;

/** Offers an agent the dashboards and endpoints it may use. `reason` is the usual reason field. */
export function registerExtensions(
  server: McpServer,
  kernel: Kernel,
  agent: Agent,
  reply: Reply,
  reason: z.ZodString,
): void {
  const dashboards = kernel.dashboards.list(agent);
  if (dashboards.length) {
    const about = dashboards.map((d) => `${d.name}: ${d.label}. ${d.description}`).join("\n");
    server.registerTool(
      "get_dashboard",
      {
        description: `Get the figures people look at most, already worked out.\n${about}`,
        annotations: { readOnlyHint: true },
        inputSchema: z.object({ name: z.enum(dashboards.map((d) => d.name)) }),
      },
      ({ name }) => reply(() => kernel.dashboards.get(agent, name)),
    );
  }
  for (const [name, e] of kernel.endpoints.callable(agent)) {
    const input = e.input ?? z.object({}).optional();
    if (e.change) {
      server.registerTool(
        `request_${name}`,
        {
          description: `Ask a person to approve: ${e.label}. ${e.description}`,
          annotations: { readOnlyHint: false, destructiveHint: false },
          inputSchema: z.object({ reason, input }),
        },
        (body) => reply(() => kernel.endpoints.call(agent, name, body)),
      );
    } else {
      server.registerTool(
        `read_${name}`,
        {
          description: `${e.label}. ${e.description}`,
          annotations: { readOnlyHint: true },
          inputSchema: z.object({ input }),
        },
        (body) => reply(() => kernel.endpoints.call(agent, name, body)),
      );
    }
  }
}
