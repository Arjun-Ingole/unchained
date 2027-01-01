import type { LucideIcon } from "lucide-react";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

/**
 * Something a person can do from the keyboard. One definition gives it a shortcut, a line in the
 * "?" sheet and an entry in the command palette, so the three never disagree.
 */
export interface Command {
  label: string;
  /** "e", "shift+x", "mod+k" (Command on a Mac, Ctrl elsewhere) or "g r" (one after the other). */
  keys?: string;
  /** Heading in the "?" sheet and the palette. */
  group?: string;
  icon?: LucideIcon;
  run: (e?: KeyboardEvent) => void;
  /** Leaves it out of the palette, for keys that only make sense in place, such as "j". */
  keyOnly?: boolean;
  disabled?: boolean;
}

interface Registration {
  layer: number;
  commands: { current: Command[] };
}

/** Each open dialog is a layer. Only the top layer hears shortcuts. */
export const Layer = createContext(0);
const layers: number[] = [0];
let lastLayer = 0;

/** Makes a layer for as long as the component is on screen. Dialog and Sheet do this for you. */
export function useLayer(): number {
  const [id] = useState(() => ++lastLayer);
  useEffect(() => {
    layers.push(id);
    return () => {
      layers.splice(layers.indexOf(id), 1);
    };
  }, [id]);
  return id;
}

const registered = new Set<Registration>();
const listeners = new Set<() => void>();
let snapshot: Registration[] = [];
const changed = () => {
  snapshot = [...registered];
  for (const l of listeners) l();
};

/** Offers commands while the component is on screen. Inside a dialog they belong to that dialog. */
export function useCommands(commands: Command[]) {
  const layer = useContext(Layer);
  const current = useRef(commands);
  current.current = commands;
  // Only what people can see matters here. "run" is always read fresh from the ref.
  const shape = commands.map((c) => `${c.keys}|${c.label}|${c.disabled}`).join("\n");
  // biome-ignore lint/correctness/useExhaustiveDependencies: "shape" stands for the commands
  useEffect(() => {
    const registration = { layer, commands: current };
    registered.add(registration);
    changed();
    return () => {
      registered.delete(registration);
      changed();
    };
  }, [layer, shape]);
}

/** Every command on the page below any dialog, newest first. */
export function useAllCommands(): Command[] {
  const all = useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snapshot,
  );
  return all
    .filter((r) => r.layer === 0)
    .toReversed()
    .flatMap((r) => r.commands.current)
    .filter((c) => !c.disabled);
}

export const isMac = /Mac|iP/.test(navigator.platform);

/** True while focus is somewhere that uses plain keys itself. */
const typing = (target: EventTarget | null) =>
  target instanceof Element &&
  target.closest(
    "input:not([type=checkbox],[type=radio]), textarea, select, [contenteditable], [role=menu], [role=listbox], [role=combobox]",
  ) !== null;

const pressed = (e: KeyboardEvent) => {
  const mod = isMac ? e.metaKey : e.ctrlKey;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  // "?" needs Shift on most keyboards, so Shift only counts for letters and named keys.
  const shift = e.shiftKey && (key.length > 1 || /[a-z]/.test(key));
  return `${mod ? "mod+" : ""}${shift ? "shift+" : ""}${key === " " ? "Space" : key}`;
};

let pending = "";
let forget: ReturnType<typeof setTimeout> | undefined;

window.addEventListener("keydown", (e) => {
  if (e.defaultPrevented || e.isComposing || e.altKey) return;
  if (isMac ? e.ctrlKey : e.metaKey) return;
  if (["Shift", "Meta", "Control"].includes(e.key)) return;
  const key = pressed(e);
  if (!key.startsWith("mod+") && typing(e.target)) return;
  // A focused button or link already does something on Enter and Space.
  const onControl = e.target instanceof Element && e.target.closest("button, a, summary, input");
  if (onControl && (key === "Enter" || key === "Space")) return;

  const top = layers.at(-1);
  const available = [...registered]
    .filter((r) => r.layer === top)
    .toReversed()
    .flatMap((r) => r.commands.current)
    .filter((c) => c.keys && !c.disabled);
  const typed = pending ? `${pending} ${key}` : key;
  pending = "";
  clearTimeout(forget);
  const match = available.find((c) => c.keys === typed) ?? available.find((c) => c.keys === key);
  if (match) {
    e.preventDefault();
    match.run(e);
  } else if (available.some((c) => c.keys?.startsWith(`${key} `))) {
    pending = key;
    forget = setTimeout(() => {
      pending = "";
    }, 1000);
  }
});
