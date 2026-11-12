"use client";

import { useCallback, useSyncExternalStore } from "react";

/**
 * Small on/off settings remembered on this device (localStorage). Voice settings
 * move to per-student storage in S22.
 */
const listeners = new Set<() => void>();

export function useDeviceSetting(key: string, fallback = false): [boolean, (on: boolean) => void] {
  const value = useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => {
      try {
        const v = localStorage.getItem(key);
        return v === null ? fallback : v === "true";
      } catch {
        return fallback;
      }
    },
    () => fallback,
  );
  const set = useCallback(
    (on: boolean) => {
      try {
        localStorage.setItem(key, String(on));
      } catch {
        // Private mode: the setting just isn't remembered.
      }
      listeners.forEach((cb) => cb());
    },
    [key],
  );
  return [value, set];
}
