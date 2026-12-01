/**
 * Sorts a release's files into what the Install App dialog offers per system.
 * This is the only place that knows about kinds of installer file.
 *
 * Every file is either hidden (the updater's files), matched by a rule, or
 * left out. The macOS build is universal, so there is no processor to pick.
 */
import type { DesktopOs } from "@/utils/platform";

import type { ReleaseAsset } from "./github";

export const DESKTOP_OSES: readonly DesktopOs[] = ["windows", "macos", "linux"];

export const OS_LABEL: Record<DesktopOs, string> = {
  windows: "Windows",
  macos: "macOS",
  linux: "Linux",
};

export type AssetRule = {
  id: "nsis" | "msi" | "dmg" | "appimage" | "deb" | "rpm";
  os: DesktopOs;
  label: string;
  test: RegExp;
  /** Which file a system's tab recommends: the highest. */
  priority: number;
  note?: string;
};

export const ASSET_RULES: readonly AssetRule[] = [
  {
    id: "nsis",
    os: "windows",
    label: "Installer (64-bit)",
    test: /-setup\.exe$/i,
    priority: 100,
  },
  {
    id: "msi",
    os: "windows",
    label: "MSI package (64-bit)",
    test: /\.msi$/i,
    priority: 90,
    note: "For installing across managed machines.",
  },
  {
    id: "dmg",
    os: "macos",
    label: "Disk image (Apple silicon and Intel)",
    test: /\.dmg$/i,
    priority: 100,
  },
  {
    id: "appimage",
    os: "linux",
    label: "AppImage",
    test: /\.AppImage$/i,
    priority: 100,
    note: "Runs on most distributions without installing.",
  },
  {
    id: "deb",
    os: "linux",
    label: "Debian and Ubuntu package",
    test: /\.deb$/i,
    priority: 90,
  },
  {
    id: "rpm",
    os: "linux",
    label: "Fedora and openSUSE package",
    test: /\.rpm$/i,
    priority: 80,
  },
];

/**
 * Files no visitor needs: the updater's manifest, its signatures, and the
 * macOS update bundle. Checked before the rules.
 */
const HIDDEN: readonly RegExp[] = [
  /\.sig$/i,
  /^latest\.json$/i,
  /\.app\.tar\.gz$/i,
];

export type Installer = {
  asset: ReleaseAsset;
  rule: AssetRule;
};

export const ruleFor = (name: string): AssetRule | null =>
  HIDDEN.some((pattern) => pattern.test(name))
    ? null
    : (ASSET_RULES.find((rule) => rule.test.test(name)) ?? null);

/** Each system's installers, recommended first. */
export function groupInstallers(
  assets: readonly ReleaseAsset[],
): Record<DesktopOs, Installer[]> {
  const grouped: Record<DesktopOs, Installer[]> = {
    windows: [],
    macos: [],
    linux: [],
  };
  for (const asset of assets) {
    const rule = ruleFor(asset.name);
    if (rule) {
      grouped[rule.os].push({ asset, rule });
    }
  }
  for (const os of DESKTOP_OSES) {
    grouped[os].sort((a, b) => b.rule.priority - a.rule.priority);
  }
  return grouped;
}

const SIZE = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${SIZE.format(bytes / 1024)} KB`;
  return `${SIZE.format(bytes / 1024 ** 2)} MB`;
}
