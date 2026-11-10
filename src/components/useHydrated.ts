"use client";

import { useSyncExternalStore } from "react";

const subscribe = () => () => {};

/**
 * False in the server-rendered HTML and until React has taken over the page,
 * then true. Use it to keep controls disabled until their handlers are attached,
 * so a tap or file choice made while the page is still loading isn't silently lost.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  );
}
