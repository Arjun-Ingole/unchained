import { useState } from "react";

/** State that survives a reload, for interface choices such as a collapsed menu section. */
export function useSaved<T>(key: string, initial: T): [T, (value: T) => void] {
  const name = `unchained.${key}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(name);
      return saved === null ? initial : (JSON.parse(saved) as T);
    } catch {
      return initial;
    }
  });
  const save = (next: T) => {
    setValue(next);
    try {
      localStorage.setItem(name, JSON.stringify(next));
    } catch {}
  };
  return [value, save];
}
