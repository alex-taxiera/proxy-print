import { useSyncExternalStore } from "react";

import { DESKTOP_OSES } from "@/desktop-release/assets";
import type { DesktopOs } from "@/utils/platform";

const HASH_PREFIX = "/install";

/**
 * The hash that opens the Install App dialog, without the leading `#`. With an
 * `os`, the dialog opens on that system's tab instead of the visitor's.
 */
export function installAppHash(os?: DesktopOs | null): string {
  return os ? `${HASH_PREFIX}/${os}` : HASH_PREFIX;
}

export function parseInstallAppHash(hash: string): {
  open: boolean;
  os: DesktopOs | null;
} {
  const path = hash.replace(/^#/, "");
  if (path !== HASH_PREFIX && !path.startsWith(`${HASH_PREFIX}/`)) {
    return { open: false, os: null };
  }
  const segment = path.slice(HASH_PREFIX.length + 1);
  const os = DESKTOP_OSES.find((candidate) => candidate === segment) ?? null;
  return { open: true, os };
}

// `pushState` and `replaceState` don't fire `hashchange`, so changes made here
// are announced with one of our own.
const notify = () => window.dispatchEvent(new HashChangeEvent("hashchange"));

const subscribe = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};

const urlWithHash = (hash: string) =>
  `${window.location.pathname}${window.location.search}${hash ? `#${hash}` : ""}`;

/**
 * Drives the Install App dialog (open state and system tab) from the URL hash
 * `#/install[/<os>]` instead of component state. Links can open it directly,
 * on a given system's tab, and the browser's back button closes it.
 */
export function useInstallAppHash() {
  const hash = useSyncExternalStore(
    subscribe,
    () => window.location.hash,
    () => "",
  );
  const { open, os } = parseInstallAppHash(hash);

  const openInstallApp = () => {
    window.history.pushState(null, "", urlWithHash(installAppHash()));
    notify();
  };
  // Switching tabs replaces the entry, so back still closes the dialog.
  const setOs = (next: DesktopOs) => {
    window.history.replaceState(null, "", urlWithHash(installAppHash(next)));
    notify();
  };
  const closeInstallApp = () => {
    window.history.pushState(null, "", urlWithHash(""));
    notify();
  };

  return { open, os, openInstallApp, setOs, closeInstallApp };
}
