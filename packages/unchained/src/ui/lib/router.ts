import { useSyncExternalStore } from "react";

type Guard = () => Promise<boolean>;

const listeners = new Set<() => void>();
const guards = new Set<Guard>();
const notify = () => {
  for (const l of listeners) l();
};

// Each history entry remembers its position, so a refused Back can be undone.
let position: number = history.state?.position ?? 0;
let ignoreNext = false;
history.replaceState({ ...history.state, position }, "");

const mayLeave = async () => {
  for (const guard of guards) if (!(await guard())) return false;
  return true;
};

window.addEventListener("popstate", async () => {
  if (ignoreNext) {
    ignoreNext = false;
    return;
  }
  const target: number = history.state?.position ?? 0;
  if (guards.size) {
    // The browser has already moved. Go back to where we were while we ask.
    const by = target - position;
    ignoreNext = true;
    history.go(-by);
    if (!(await mayLeave())) return;
    ignoreNext = true;
    history.go(by);
    await new Promise((done) => window.addEventListener("popstate", done, { once: true }));
  }
  position = target;
  notify();
});

/** Goes to an address in the app. Asks first if a form on the page has unsaved changes. */
export function go(to: string, replace = false) {
  const move = () => {
    if (!replace) position++;
    history[replace ? "replaceState" : "pushState"]({ position }, "", to);
    notify();
  };
  const samePage = new URL(to, location.href).pathname === location.pathname;
  if (!guards.size || samePage) move();
  else mayLeave().then((ok) => ok && move());
}

/** Runs before leaving the current page. Resolve to false to stay. Returns a way to remove it. */
export function guardLeaving(guard: Guard) {
  guards.add(guard);
  return () => {
    guards.delete(guard);
  };
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export const useUrl = (): URL => new URL(useSyncExternalStore(subscribe, () => location.href));
