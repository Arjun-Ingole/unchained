import { useState } from "react";
import { Button, Dialog, Tabs } from "../../components/index.ts";
import type { Me } from "../../lib/types.ts";
import { CopyButton, CopyLine, MCP_ADDRESS } from "./address.tsx";
import { TokenDialog } from "./token-dialog.tsx";

const PROGRAMS = {
  claude: "Claude",
  chatgpt: "ChatGPT",
  code: "Claude Code",
  other: "Other",
};
type Program = keyof typeof PROGRAMS;

const Steps = ({ items }: { items: string[] }) => (
  <ol className="list-decimal space-y-1.5 pl-5 text-ink-2 marker:text-ink-3">
    {items.map((text) => (
      <li key={text} className="pl-1">
        {text}
      </li>
    ))}
  </ol>
);

const Note = ({ children }: { children: string }) => (
  <p className="mt-3 text-small text-ink-3">{children}</p>
);

/*
 * Checked on 2027-01-01 against claude.com/docs/connectors/custom/remote-mcp,
 * help.openai.com/en/articles/12584461 and code.claude.com/docs/en/mcp.
 */
function Instructions({ program, name }: { program: Program; name: string }) {
  const last = "Sign in here when your browser opens, and choose what it may use.";
  switch (program) {
    case "claude":
      return (
        <>
          <Steps
            items={[
              "In Claude, open Customize, then Connectors.",
              "Select Add, then Add custom connector, and paste the address.",
              `Select Connect. ${last}`,
            ]}
          />
          <Note>
            On Team and Enterprise plans an owner first adds it under Organization settings,
            Connectors.
          </Note>
        </>
      );
    case "chatgpt":
      return (
        <>
          <Steps
            items={[
              "In ChatGPT on the web, open Plugins, select the plus button, then Add custom MCP server.",
              "Paste the address as the server URL and choose OAuth.",
              "Select Create as a plugin, then install it.",
              last,
            ]}
          />
          <Note>
            Needs a Business, Enterprise or Edu plan, and a role that may create plugins with MCPs.
          </Note>
        </>
      );
    case "code": {
      const command = `claude mcp add --transport http ${name} ${MCP_ADDRESS}`;
      return (
        <div className="space-y-3">
          <pre className="whitespace-pre-wrap break-words rounded-md border border-line bg-canvas p-3 text-small">
            {command}
          </pre>
          <div className="flex items-start gap-3">
            <p className="flex-1 text-ink-2">
              Run this, then enter <span className="font-medium text-ink">/mcp</span> in Claude Code
              and select {name} to sign in.
            </p>
            <CopyButton text={command} label="Copy command" />
          </div>
        </div>
      );
    }
    default:
      return (
        <Steps items={["Add a remote MCP server in your program and paste the address.", last]} />
      );
  }
}

/** Connecting by address comes first: nothing secret has to be copied around. */
export function ConnectAgent({ me, onClose }: { me: Me; onClose: () => void }) {
  const [program, setProgram] = useState<Program>("claude");
  const [withToken, setWithToken] = useState(false);
  if (withToken) return <TokenDialog me={me} onClose={onClose} />;
  const local = ["localhost", "127.0.0.1"].includes(location.hostname);
  return (
    <Dialog
      title="Connect an agent"
      description="Give your program this address. It sends you back here to choose what it may use."
      onClose={onClose}
      footer={
        <>
          <Button tone="ghost" className="mr-auto -ml-2.5" onClick={() => setWithToken(true)}>
            Use a token instead
          </Button>
          <Button onClick={onClose}>Done</Button>
        </>
      }
    >
      <CopyLine text={MCP_ADDRESS} label="Copy address" />
      {local && (
        <p className="mt-2 text-small text-ink-3">
          This address only works for programs on this computer, such as Claude Code. Claude and
          ChatGPT connect over the internet, so they can't reach it.
        </p>
      )}
      <Tabs
        className="mb-4 mt-4"
        label="Program"
        value={program}
        onChange={setProgram}
        options={Object.entries(PROGRAMS).map(([value, label]) => ({
          value: value as Program,
          label,
        }))}
      >
        <div className="min-h-36">
          <Instructions program={program} name={slug(me.app)} />
        </div>
      </Tabs>
    </Dialog>
  );
}

export const slug = (app: string) =>
  app
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "tools";
