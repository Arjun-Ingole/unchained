# UI guide

How to build a screen that looks and behaves like the rest. In development, `/_components` shows every component in every state.

## Rules

1. **Build from `components/index.ts`.** If something is missing, add it there, not in a feature.
2. **Use the colour names below.** No raw colours, no `dark:` classes: every name already covers both themes.
3. **Start every page with `PageHeader`.** On phones it holds the menu button.
4. **Handle four states:** loading (`SkeletonRows`, `Skeleton`), failed (`Problem`), empty (`Empty`) and filled.
5. **One primary button per view.** `plain-danger` opens a question; `danger` is the button that answers it.
6. **Everything works from the keyboard.** Register shortcuts with `useCommands`, never with your own listener.
7. **Keep the security policy strict.** No `<style>` tags, inline scripts or other hosts. React's `style={{}}` is fine, for computed sizes only.
8. **Words:** short, sentence case. Buttons say what they do ("Revoke access"), errors say what to do next.

No gradients, glows, emoji, uppercase labels or cards inside cards. Group with space and hairlines.

## Tokens

| Names | For |
| --- | --- |
| `canvas` `panel` `raised` `field` | Window, page, popups and dialogs, text boxes |
| `hover` `active` `thumb` | Pointed at, chosen or pressed, chosen part of a segmented control |
| `line` `line-strong` `line-control` | Hairlines, edges of buttons and fields, edges of checkboxes |
| `ink` `ink-2` `ink-3` | Main, secondary and quiet text |
| `accent` `good` `warn` `bad`, each with `-soft` | Coloured text and icons, and their backgrounds |
| `accent-solid` `bad-solid`, with `on-solid` text | Filled buttons |

Use them as `bg-panel`, `text-ink-2`, `border-line`. `test/ui.test.ts` computes their contrast: if you change a colour, run it.

- **Text:** 13px by default. `text-tiny` 11, `text-small` 12, `text-title` 15, `text-display` 20. Numbers in columns take `tabular-nums`.
- **Heights:** `h-control` (28px), `h-control-sm` (24px), `h-row` (36px). They grow on touch screens, so don't write `h-7`.
- **Spacing:** 16px page padding, 20px in dialogs, 16px between form fields, 8px between buttons.
- **Corners:** `rounded-md` for controls, `rounded-lg` for panels, `rounded-xl` for dialogs.
- **Shadows:** `shadow-popup` and `shadow-dialog`. Both include their hairline, so add no border.

## Adding a screen

Add an entry to `pages` in `app/pages.tsx`:

```tsx
{
  path: "exports",                // the address: /exports
  label: "Exports",
  icon: Download,                 // from lucide-react
  component: ExportsPage,         // gets { me, rest }; /exports/12 gives rest ["12"]
  show: (me) => me.auditor,       // optional; the server still checks
  place: "account",               // optional: the menu under the person's name, or "hidden"
  keys: "g e",                    // optional shortcut; also shown in the palette
  useWanted: (me) => me.uses.x,   // optional hook: leaves it out of the menu until it is of use
  useCount: () => 3,              // optional hook for the number in the menu
  alone: true,                    // optional: fills the window, without the menu
}
```

It then appears in the menu, the palette and the `?` sheet. The palette has it even while the menu leaves it out. Groups that differ per person, such as resources and their saved views, come from `sections` in the same file. The bell goes in `slots.bell`.

```tsx
export function ExportsPage() {
  const q = useQuery({ queryKey: ["exports"], queryFn: () => api<Export[]>("exports") });
  return (
    <>
      <PageHeader title="Exports" actions={<Button tone="primary">New export</Button>} />
      <PageBody>
        {q.error ? <Problem error={q.error} retry={() => q.refetch()} />
          : !q.data ? <SkeletonRows />
          : !q.data.length ? <Empty icon={Download} title="No exports yet">Ones you make appear here.</Empty>
          : <ExportTable rows={q.data} />}
      </PageBody>
    </>
  );
}
```

## Components

**Layout**

- `PageHeader` `title, parents?, actions?, children?`. `parents` is `[{ label, to }]` and makes a breadcrumb.
- `Toolbar` `end?` for filters under the header. With `end`, that part stays on the right and the rest wraps. `PageBody` `width?: "full" | "text"` is the scrolling part.
- `Link` `to` for every address in the app.

**Buttons**

- `Button` `tone?: "plain" | "primary" | "danger" | "plain-danger" | "ghost"`, `size?: "sm" | "md"`, `icon?`, `keys?`, `loading?`, and everything a `<button>` takes. It is `type="button"` unless you say otherwise.
- `IconButton` `label, icon` and the same options. The label is its tooltip and its accessible name.

**Forms.** All fields take `label, hint?, error?, required?, disabled?, id?, name?, className?`, and `onChange` gets the value, not an event. Without a `label`, pass `aria-label` (in toolbars and tables). `required={false}` adds "Optional".

- `TextField`, `TextareaField` `rows?`, `NumberField` `decimals?`, `DateField` `withTime?, min?, max?`. Values are strings; numbers stay text so they are never rounded.
- `Select` `value, onChange, options: [{ value, label, icon?, disabled? }], placeholder?, clearable?`. With `clearable`, `onChange` may get `null`.
- `Combobox` `value: { value, label, detail? } | null, onChange`, and `options` or `load(search, signal)` for a server search. Use it for linked records.
- `Checkbox` `checked, onChange, label?, hint?, indeterminate?` in forms. `Switch`, same props, for settings that apply at once.
- `Segmented` `label, value, onChange, options` for two to five choices.
- `SearchBox` `label, value, onSearch, onLeave?, inputRef?` above a list. It waits for a pause in typing.
- `FormError` `error` above the buttons when saving fails.

**Popups**

- `Menu` `trigger, align?, side?` with `MenuItem` (`onSelect` or `to`, `icon?, keys?, danger?, disabled?`), `MenuSeparator`, `MenuGroup` `label`, `MenuChoice` (pick one), `MenuToggle` (on or off), `Submenu`.
- `Popover` `title, trigger, open?, onOpenChange?` for content with controls.
- `Tooltip` `label, keys?` is extra help only. Touch screens don't show it.
- `Dialog` `title, onClose, description?, footer?, size?: "sm" | "md" | "lg", initialFocus?`. `Sheet` is the same from the edge, with `side?`. Mount to open, unmount to close. Focus goes to the first field and returns afterwards.
- `await ask({ title, text, confirm, danger? })` returns true or false. Use it before anything that can't be undone.
- `toast({ title, description?, tone?: "good" | "bad", action? })` for what just happened. Problems people must fix belong next to the form.

**Showing data**

- `Table` `label, stale?` with `TableHead`, `Th` `sorted?, onSort?, align?`, `Tr` `current?, cursor?, selected?, onOpen?`, `Td` `align?`. Put it straight inside the scrolling element. With `onOpen`, also put a `Link` in the first cell.
- `useSelection(ids)` with `SelectAllTh` and `SelectTd` for ticking rows; Shift-click takes a range. `set(ids)` selects exactly those.
- `Value` `column, value, record?, exact?` for anything from a record; `exact` adds the time of day, and `record` holds its other values, such as the currency. `Status` `value, label?, tone?`, and `ChoiceLabel` `of, value` for a column's choices: a status gets a circle, a role or a plan doesn't. `Changes` `changes, columns?, show?`, `When` `at`, `Actor` `actor`.
- `Data` `value` shows data of any shape, such as the input of an endpoint.
- `Badge` `tone?`, `Chip` `label?, value, onRemove?` for filters, `Avatar` `name, agent?, size?`, `Kbd` `keys`, `Tabs` `label, value, onChange, options, children`.

**Charts.** Each has a table view and can be read with the arrow keys.

- `NumberStat` `label, value, format?, change?: { by, since, good? }, trend?, to?`
- `LineChart` `title, note?, labels, series: [{ name, values }], format?` for change over time. At most five series; `null` leaves a gap.
- `BarChart` `title, note?, unit, data: [{ label, value }], format?` for amounts per period. `BarList`, same props, compares names.

Labels within one chart must be unique. Keep each series in the same position when filters change, so its colour stays the same.

## Behaviour

**Commands.** One definition gives a shortcut, a line in the `?` sheet and an entry in the palette:

```tsx
useCommands([
  { label: "Archive", group: title, icon: Archive, keys: "shift+a", run: archive },
  { label: "Next", group: "Invoices", keys: "j", keyOnly: true, run: next }, // not in the palette
]);
```

Keys look like `"e"`, `"shift+x"`, `"mod+Enter"` or `"g r"`. Inside a `Dialog` they work only there, and the page's own shortcuts pause. Plain keys never fire while someone types. Taken: `mod+k`, `?`, `[`, `g h`, `g r`, `g a`, `g p`, `g l`, on lists `j k Enter / f c x Escape` and Shift with `j k x`, on records `e o shift+c`, and on requests `a r`.

**Unsaved changes.** `const guard = useUnsaved(dirty)` asks before links, Back and closing the tab. Wrap a dialog's close with it: `onClose={guard(onClose)}`. Set `dirty` to false once saved.

**Errors.** `api()` throws `ApiError` with `message` (ready to show), `status` and `code`.

- 401 brings up sign-in by itself. 429 says how long to wait.
- `mfa_required`: call `onMfaRequired(async () => …)` once at the start. Resolve to true after the person confirms, and the request is sent again. Without it, the error is shown.

**Saving.** Wait for the server; don't show a change before it happened. It may need approval or be refused. Use `loading` on the button, then `toast`.

**Files.** `download(path, method, body)` in `lib/api.ts` saves what the server answers, with the same errors as `api()`. `saveFile(blob, name)` saves something made in the browser.

**Custom pages** come from the app's definition and import from `unchained/ui`. They get a header with their title; `<PageActions>` puts buttons in it. `useCommands` is there too. See `examples/moderation/pages`.

**Format.** `lib/format.ts` has `relative`, `day`, `time`, `digits` (exact values), `compact` (figures and charts), `count(2, "entry", "entries")`, `list` and `words`.

**Remembered choices.** `useSaved("list.columns", initial)` keeps interface choices in the browser. Never store data from records there.

## Size

`package.json` marks the code as free of side effects, so a component only used by a page loaded with `lazy()` is downloaded with that page. Load heavy or rarely opened screens that way. A module that does something when imported must also export something its users need.

## Trying it in a browser

Run these after changing the screens they are about. Set `CHROME` if Chrome isn't in the usual place.

- `bun e2e/records.ts` starts the app the tests use with empty data and goes through creating, editing, filtering, bulk changes, approval, export, import, views and search.
- `bun e2e/tables.ts` does the same for column types and formats, and for times seen from several time zones.
- `bun e2e/service-calls.ts` calls a service that loses answers.
- `bun e2e/examples.ts` opens the main screens of every example in both themes and on a phone. `--save` renews the pictures in `docs/images`.
