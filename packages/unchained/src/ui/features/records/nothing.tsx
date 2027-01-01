import { Table2 } from "lucide-react";
import { Button, Empty } from "../../components/index.ts";
import { go } from "../../lib/router.ts";
import type { Resource } from "../../lib/types.ts";
import type { List } from "./use-list.ts";

/** An empty list, which means something else when filters are on. */
export const Nothing = ({
  resource: r,
  list,
  onCreate,
}: {
  resource: Resource;
  list: List;
  onCreate: () => void;
}) => {
  if (list.filtered) {
    return (
      <Empty
        title="Nothing matches"
        action={<Button onClick={list.clear}>Clear search and filters</Button>}
      >
        No {r.label.toLowerCase()} fit this search and these filters.
      </Empty>
    );
  }
  if (list.offset > 0) {
    return (
      <Empty
        title="There's nothing on this page"
        action={<Button onClick={() => list.setOffset(0)}>Go to the first page</Button>}
      />
    );
  }
  return (
    <Empty
      icon={Table2}
      title={`No ${r.label.toLowerCase()} yet`}
      action={
        (r.create || r.import) && (
          <>
            {r.create && <Button onClick={onCreate}>New record</Button>}
            {r.import && <Button onClick={() => go(`/import/${r.name}`)}>Import a file</Button>}
          </>
        )
      }
    >
      {r.description}
    </Empty>
  );
};
