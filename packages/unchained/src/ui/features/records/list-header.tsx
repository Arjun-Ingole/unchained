import { Download, Plus, Upload } from "lucide-react";
import type { ComponentProps, RefObject } from "react";
import { Button, IconButton, PageHeader, SearchBox } from "../../components/index.ts";
import { go } from "../../lib/router.ts";
import type { Resource } from "../../lib/types.ts";

/** The name of a list, how long it is, its search box and what can be done with all of it. */
export const ListHeader = ({
  resource: r,
  total,
  search,
  searchRef,
  onExport,
  onCreate,
}: {
  resource: Resource;
  total: string | undefined;
  search: ComponentProps<typeof SearchBox>;
  searchRef: RefObject<HTMLInputElement | null>;
  onExport: () => void;
  onCreate: () => void;
}) => (
  <>
    <PageHeader
      title={r.label}
      actions={
        <>
          {r.searchable && (
            <SearchBox {...search} inputRef={searchRef} className="!w-56 max-sm:!hidden" />
          )}
          {r.import && (
            <IconButton label="Import" icon={Upload} onClick={() => go(`/import/${r.name}`)} />
          )}
          {r.export && <IconButton label="Export" icon={Download} onClick={onExport} />}
          {r.create && (
            <Button tone="primary" icon={Plus} onClick={onCreate}>
              New
            </Button>
          )}
        </>
      }
    >
      {total && <span className="tabular-nums text-ink-3">{total}</span>}
    </PageHeader>
    {/* Phones have no room for it next to the title. */}
    {r.searchable && (
      <div className="border-b border-line px-4 py-2 sm:hidden">
        <SearchBox {...search} className="" />
      </div>
    )}
  </>
);
