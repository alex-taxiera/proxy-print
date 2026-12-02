import type { Meta, StoryObj } from "@storybook/react-vite";

import type { Release } from "@/desktop-release/github";

import { InstallAppPanel } from "./InstallAppPanel";

const MB = 1024 ** 2;
const asset = (name: string, size: number) => ({
  name,
  size,
  browser_download_url: `https://github.com/alex-taxiera/proxy-print/releases/download/v2.2.0/${name}`,
});

const release: Release = {
  tag_name: "v2.2.0",
  name: "v2.2.0",
  prerelease: false,
  html_url: "https://github.com/alex-taxiera/proxy-print/releases/tag/v2.2.0",
  assets: [
    asset("Print.My.Proxy_2.2.0_x64-setup.exe", 9.4 * MB),
    asset("Print.My.Proxy_2.2.0_x64-setup.exe.sig", 420),
    asset("Print.My.Proxy_2.2.0_x64_en-US.msi", 12.1 * MB),
    asset("Print.My.Proxy_2.2.0_universal.dmg", 24.8 * MB),
    asset("Print.My.Proxy_universal.app.tar.gz", 23.9 * MB),
    asset("Print.My.Proxy_2.2.0_amd64.AppImage", 88.2 * MB),
    asset("Print.My.Proxy_2.2.0_amd64.deb", 11.6 * MB),
    asset("Print.My.Proxy-2.2.0-1.x86_64.rpm", 11.7 * MB),
    asset("latest.json", 2100),
  ],
};

const meta: Meta<typeof InstallAppPanel> = {
  title: "Components/InstallAppPanel",
  component: InstallAppPanel,
  decorators: [
    (Story) => (
      <div style={{ maxWidth: "32rem" }}>
        <Story />
      </div>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof meta>;

export const Windows: Story = {
  args: { state: { status: "ready", release }, os: "windows" },
};

export const MacOS: Story = {
  args: { state: { status: "ready", release }, os: "macos" },
};

export const Linux: Story = {
  args: { state: { status: "ready", release }, os: "linux" },
};

export const Beta: Story = {
  args: {
    state: {
      status: "ready",
      release: {
        ...release,
        tag_name: "desktop-beta",
        name: "Desktop beta (531f021)",
        prerelease: true,
        html_url:
          "https://github.com/alex-taxiera/proxy-print/releases/tag/desktop-beta",
      },
    },
    os: "windows",
  },
};

export const UnknownSystem: Story = {
  args: { state: { status: "ready", release }, os: null },
};

export const Loading: Story = {
  args: { state: { status: "loading" }, os: "windows" },
};

export const NotPublishedYet: Story = {
  args: { state: { status: "ready", release: null }, os: "windows" },
};

export const NoInstallersInRelease: Story = {
  args: {
    state: { status: "ready", release: { ...release, assets: [] } },
    os: "windows",
  },
};

export const LoadFailed: Story = {
  args: {
    state: { status: "error", message: "GitHub answered 403." },
    os: "windows",
  },
};
