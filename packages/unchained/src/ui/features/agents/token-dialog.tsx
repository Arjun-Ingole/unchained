import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Dialog, FormError, TextField, useUnsaved } from "../../components/index.ts";
import { api, queryClient } from "../../lib/api.ts";
import type { Me } from "../../lib/types.ts";
import { CopyButton, MCP_ADDRESS } from "./address.tsx";
import { slug } from "./connect-agent.tsx";
import { LimitFields, type Limits } from "./limits.tsx";

const FORM = "agent-token";

/** For programs that can't sign in through the browser, such as scheduled jobs. */
export function TokenDialog({ me, onClose }: { me: Me; onClose: () => void }) {
  const [name, setName] = useState("");
  const [limits, setLimits] = useState<Limits>({ resources: [], canPropose: false, days: "30" });
  const create = useMutation({
    mutationFn: () =>
      api<{ token: string }>("agents", "POST", { name, ...limits, days: Number(limits.days) }),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ["agents"] }),
  });
  const guard = useUnsaved((name !== "" || limits.resources.length > 0) && !create.data);

  if (create.data) return <Created me={me} token={create.data.token} onClose={onClose} />;
  return (
    <Dialog
      title="Create a token"
      description="For programs that can't sign in through a browser. It can never do more than you can, or see sensitive fields."
      onClose={guard(onClose)}
      footer={
        <>
          <Button tone="ghost" onClick={guard(onClose)}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={FORM}
            tone="primary"
            disabled={!name.trim() || !limits.resources.length}
            loading={create.isPending}
          >
            Create token
          </Button>
        </>
      }
    >
      <form
        id={FORM}
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate();
        }}
      >
        <TextField
          label="Name"
          required
          maxLength={80}
          value={name}
          onChange={setName}
          placeholder="Nightly report"
        />
        <LimitFields value={limits} onChange={setLimits} resources={me.resources} />
        <FormError error={create.error} />
      </form>
    </Dialog>
  );
}

function Created({ me, token, onClose }: { me: Me; token: string; onClose: () => void }) {
  const server = {
    type: "http",
    url: MCP_ADDRESS,
    headers: { Authorization: `Bearer ${token}` },
  };
  const config = JSON.stringify({ mcpServers: { [slug(me.app)]: server } }, null, 2);
  return (
    <Dialog
      size="lg"
      title="Copy this now"
      description="Add it to your program's MCP settings. The token is a password and won't be shown again."
      onClose={onClose}
      footer={
        <>
          <CopyButton text={config} />
          <Button tone="primary" onClick={onClose}>
            Done
          </Button>
        </>
      }
    >
      <pre className="overflow-x-auto rounded-md border border-line bg-canvas p-3 text-small leading-5">
        {config}
      </pre>
    </Dialog>
  );
}
