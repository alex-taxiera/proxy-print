import { describe, expect, it } from "vitest";

import { installAppHash, parseInstallAppHash } from "./useInstallAppHash";

describe("installAppHash", () => {
  it("names the dialog, and a system's tab when given one", () => {
    expect(installAppHash()).toBe("/install");
    expect(installAppHash("macos")).toBe("/install/macos");
  });
});

describe("parseInstallAppHash", () => {
  it("is closed for a hash that isn't the dialog's", () => {
    expect(parseInstallAppHash("")).toEqual({ open: false, os: null });
    expect(parseInstallAppHash("#/settings")).toEqual({
      open: false,
      os: null,
    });
    expect(parseInstallAppHash("#/installer")).toEqual({
      open: false,
      os: null,
    });
  });

  it("opens on the visitor's system when no tab is named", () => {
    expect(parseInstallAppHash("#/install")).toEqual({ open: true, os: null });
    expect(parseInstallAppHash("#/install/")).toEqual({ open: true, os: null });
  });

  it("reads a system's tab, with or without the leading #", () => {
    expect(parseInstallAppHash("#/install/linux")).toEqual({
      open: true,
      os: "linux",
    });
    expect(parseInstallAppHash("/install/windows")).toEqual({
      open: true,
      os: "windows",
    });
  });

  it("ignores a tab that isn't a system", () => {
    expect(parseInstallAppHash("#/install/beos")).toEqual({
      open: true,
      os: null,
    });
  });
});
