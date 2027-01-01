import { useSyncExternalStore } from "react";

const wide = matchMedia("(width >= 80rem)");
const subscribe = (l: () => void) => {
  wide.addEventListener("change", l);
  return () => wide.removeEventListener("change", l);
};
/** Whether a record fits beside its list. */
export const useWide = () => useSyncExternalStore(subscribe, () => wide.matches);
