import { describe, expect, it } from "vitest";

import { formatSize, groupInstallers } from "./assets";
import type { ReleaseAsset } from "./github";

const asset = (name: string, size = 1): ReleaseAsset => ({
  name,
  size,
  browser_download_url: `https://example.com/${name}`,
});

const names = (installers: { asset: ReleaseAsset }[]) =>
  installers.map((installer) => installer.asset.name);

describe("groupInstallers", () => {
  it("sorts a release's files into systems, recommended first", () => {
    const grouped = groupInstallers([
      asset("Print.My.Proxy_2.1.6_x64_en-US.msi"),
      asset("Print.My.Proxy_2.1.6_x64-setup.exe"),
      asset("Print.My.Proxy_2.1.6_universal.dmg"),
      asset("Print.My.Proxy-2.1.6-1.x86_64.rpm"),
      asset("Print.My.Proxy_2.1.6_amd64.deb"),
      asset("Print.My.Proxy_2.1.6_amd64.AppImage"),
    ]);

    expect(names(grouped.windows)).toEqual([
      "Print.My.Proxy_2.1.6_x64-setup.exe",
      "Print.My.Proxy_2.1.6_x64_en-US.msi",
    ]);
    expect(names(grouped.macos)).toEqual([
      "Print.My.Proxy_2.1.6_universal.dmg",
    ]);
    expect(names(grouped.linux)).toEqual([
      "Print.My.Proxy_2.1.6_amd64.AppImage",
      "Print.My.Proxy_2.1.6_amd64.deb",
      "Print.My.Proxy-2.1.6-1.x86_64.rpm",
    ]);
  });

  it("hides the updater's files and ignores unknown ones", () => {
    const grouped = groupInstallers([
      asset("latest.json"),
      asset("Print.My.Proxy_2.1.6_x64-setup.exe.sig"),
      asset("Print.My.Proxy_universal.app.tar.gz"),
      asset("Print.My.Proxy_universal.app.tar.gz.sig"),
      asset("Print.My.Proxy_2.1.6_amd64.AppImage.sig"),
      asset("checksums.txt"),
    ]);

    expect(grouped).toEqual({ windows: [], macos: [], linux: [] });
  });
});

describe("formatSize", () => {
  it("picks a readable unit", () => {
    expect(formatSize(512)).toBe("512 B");
    expect(formatSize(2048)).toBe("2 KB");
    expect(formatSize(12.34 * 1024 ** 2)).toBe("12.3 MB");
  });
});
