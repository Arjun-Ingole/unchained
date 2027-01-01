import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  House,
  List,
  Pencil,
  Plus,
  Trash2,
  Users,
} from "lucide-react";
import { useState } from "react";
import { inSentence } from "../../../core/words.ts";
import { ask, Button, Menu, MenuGroup, MenuItem, MenuSeparator } from "../../components/index.ts";
import { useCommands } from "../../lib/commands.ts";
import { go } from "../../lib/router.ts";
import type { Resource } from "../../lib/types.ts";
import { allPath, viewPath } from "./address.ts";
import { useViewChanges, type View } from "./use-views.ts";
import { ViewDialog } from "./view-dialog.tsx";

/** Opens, saves and arranges the views of one list. */
export function ViewMenu({
  resource: r,
  views,
  view,
  content,
  changed,
}: {
  resource: Resource;
  /** All views of this resource, in order. */
  views: View[];
  /** The one that is open. */
  view: View | undefined;
  /** What the list shows now. */
  content: { query: string; columns: string[] | null };
  /** The list shows something else than the view, or than it does by itself. */
  changed: boolean;
}) {
  const [dialog, setDialog] = useState<"new" | "edit" | null>(null);
  const { arrange, update, remove } = useViewChanges();
  const first = views.find((v) => v.first)?.id ?? null;
  const order = views.map((v) => v.id);
  const at = order.indexOf(view?.id ?? "");
  const move = (by: 1 | -1) => {
    const next = order.toSpliced(at, 1).toSpliced(at + by, 0, order[at] as string);
    arrange.mutate({ resource: r.name, order: next, first });
  };
  const save = () => view && update.mutate({ id: view.id, ...content });
  const drop = async () => {
    const sure = await ask({
      title: `Delete “${view?.name}”?`,
      text: view?.shared
        ? "It disappears for everyone. No records are deleted."
        : "No records are deleted.",
      confirm: "Delete view",
      danger: true,
    });
    if (sure && view) remove.mutate(view.id, { onSuccess: () => go(allPath(r.name)) });
  };
  const create = () => setDialog("new");
  useCommands([
    { label: "Save as a view", group: r.label, icon: Bookmark, run: create },
    ...(view && changed && view.canEdit
      ? [{ label: `Save changes to ${view.name}`, group: r.label, icon: Bookmark, run: save }]
      : []),
  ]);
  return (
    <>
      {changed &&
        (view?.canEdit ? (
          <Button size="sm" loading={update.isPending} onClick={save}>
            Save view
          </Button>
        ) : (
          <Button size="sm" tone="ghost" onClick={create}>
            Save view
          </Button>
        ))}
      <Menu
        align="end"
        trigger={
          <Button size="sm" tone="ghost" icon={Bookmark} aria-label="Views">
            <span className="max-w-40 truncate max-sm:hidden">{view?.name ?? "Views"}</span>
          </Button>
        }
      >
        {views.length > 0 && (
          <>
            <MenuItem icon={List} to={allPath(r.name)}>
              All {inSentence(r.label)}
            </MenuItem>
            {views.map((v) => (
              <MenuItem key={v.id} icon={v.shared ? Users : Bookmark} to={viewPath(v)}>
                {v.name}
              </MenuItem>
            ))}
            <MenuSeparator />
          </>
        )}
        <MenuItem icon={Plus} onSelect={create}>
          {view ? "Save as a new view" : "Save as a view"}
        </MenuItem>
        {view && (
          <>
            <MenuSeparator />
            <MenuGroup label={view.by ? `${view.name}, shared by ${view.by}` : view.name}>
              {view.canEdit && (
                <MenuItem icon={Pencil} onSelect={() => setDialog("edit")}>
                  Rename or share
                </MenuItem>
              )}
              <MenuItem
                icon={House}
                onSelect={() =>
                  arrange.mutate({ resource: r.name, order, first: view.first ? null : view.id })
                }
              >
                {view.first ? "Don't open with this view" : "Open with this view"}
              </MenuItem>
              {at > 0 && (
                <MenuItem icon={ArrowUp} onSelect={() => move(-1)}>
                  Move up
                </MenuItem>
              )}
              {at < views.length - 1 && (
                <MenuItem icon={ArrowDown} onSelect={() => move(1)}>
                  Move down
                </MenuItem>
              )}
              {view.canEdit && (
                <MenuItem icon={Trash2} danger onSelect={() => void drop()}>
                  Delete
                </MenuItem>
              )}
            </MenuGroup>
          </>
        )}
      </Menu>
      {dialog && (
        <ViewDialog
          resource={r}
          view={dialog === "edit" ? view : undefined}
          views={views}
          content={content}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}
