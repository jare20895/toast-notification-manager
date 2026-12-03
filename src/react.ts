import { useCallback, useSyncExternalStore } from "react";
import type { Toast, ToastManager } from "./manager.js";

/** Subscribe a component to a manager. The snapshot is the manager's cached list, so React does not loop. */
export function useToasts(manager: ToastManager): Toast[] {
  // A stable subscribe function, so React subscribes once per manager instead of on every render.
  const subscribe = useCallback((onChange: () => void) => manager.subscribe(() => onChange()), [manager]);
  const getSnapshot = useCallback(() => manager.getToasts(), [manager]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
