import { Avatar } from "./avatar.tsx";

/** Who did something. An agent is always shown with the person it acts for. */
export const Actor = ({ actor }: { actor: { kind: string; name: string; owner?: string } }) => {
  const agent = actor.kind === "agent";
  return (
    <span className="inline-flex align-bottom min-w-0 items-center gap-1.5 font-medium">
      <Avatar name={actor.name} agent={agent} size="sm" />
      {agent && <span className="sr-only">Agent</span>}
      <span className="truncate">{actor.name}</span>
      {actor.owner && <span className="truncate font-normal text-ink-3">for {actor.owner}</span>}
    </span>
  );
};
