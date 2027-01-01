import { useState } from "react";

function read<T>(name: string, initial: T): T {
  try {
    const saved = localStorage.getItem(name);
    return saved === null ? initial : (JSON.parse(saved) as T);
  } catch {
    return initial;
  }
}

/** State that survives a reload, for interface choices such as a collapsed menu section. */
export function useSaved<T>(key: string, initial: T): [T, (value: T) => void] {
  const name = `unchained.${key}`;
  const [state, setState] = useState(() => ({ name, value: read(name, initial) }));
  // Another key is another choice, such as the columns of a different view.
  const current = state.name === name ? state : { name, value: read(name, initial) };
  if (current !== state) setState(current);
  const save = (next: T) => {
    setState({ name, value: next });
    try {
      localStorage.setItem(name, JSON.stringify(next));
    } catch {}
  };
  return [current.value, save];
}
