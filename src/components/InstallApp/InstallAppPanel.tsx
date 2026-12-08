import { Code, HStack, Link, List, Stack, Tabs, Text } from "@chakra-ui/react";
import { type ReactNode, useState } from "react";
import type { IconType } from "react-icons";
import { FaApple, FaLinux, FaWindows } from "react-icons/fa";
import { LuDownload } from "react-icons/lu";

import { Alert } from "@/components/ui/alert";
import { LinkButton } from "@/components/ui/link-button";
import { Skeleton } from "@/components/ui/skeleton";

import {
  DESKTOP_OSES,
  groupInstallers,
  type Installer,
  OS_LABEL,
} from "@/desktop-release/assets";
import { type Release, RELEASES_URL } from "@/desktop-release/github";
import { formatSize } from "@/utils/format-size";
import type { DesktopOs } from "@/utils/platform";

export type ReleaseState =
  | { status: "loading" }
  | { status: "error"; message: string }
  /** `release` is `null` when nothing has been published yet. */
  | { status: "ready"; release: Release | null };

export type InstallAppPanelProps = {
  state: ReleaseState;
  /** The visitor's system, when the browser says. */
  os: DesktopOs | null;
  /**
   * The system tab asked for, such as by a link; it wins over the visitor's
   * when the release has files for it. Leave both this and `onSelect` out to
   * let the panel keep the choice itself.
   */
  selected?: DesktopOs | null;
  onSelect?: (os: DesktopOs) => void;
};

/**
 * The latest release's desktop installers, one tab per system, opening on the
 * one asked for, else the visitor's.
 */
export function InstallAppPanel({ state, ...choice }: InstallAppPanelProps) {
  switch (state.status) {
    case "loading":
      return (
        <Stack gap="4" aria-busy="true" aria-label="Finding the latest release">
          <Skeleton height="10" />
          <Skeleton height="12" width="64" />
          <Skeleton height="20" />
        </Stack>
      );
    case "error":
      return (
        <Unavailable title="Couldn't load the downloads from GitHub">
          {state.message} The installers are all on the GitHub releases page.
        </Unavailable>
      );
    case "ready":
      return <ReleaseDownloads release={state.release} {...choice} />;
  }
}

function ReleaseDownloads({
  release,
  os,
  selected,
  onSelect,
}: Omit<InstallAppPanelProps, "state"> & { release: Release | null }) {
  const installers = groupInstallers(release?.assets ?? []);
  const tabs = DESKTOP_OSES.filter((candidate) => installers[candidate].length);
  const [ownPick, setOwnPick] = useState<DesktopOs | null>(null);
  const picked = onSelect ? (selected ?? null) : ownPick;
  const select = onSelect ?? setOwnPick;
  const tab =
    [picked, os].find(
      (candidate): candidate is DesktopOs =>
        candidate !== null && tabs.includes(candidate),
    ) ?? tabs[0];

  if (!release || !tab) {
    return (
      <Unavailable title="The desktop app isn't published yet">
        Its installers will appear here with the next release. Keep an eye on
        the GitHub releases page.
      </Unavailable>
    );
  }

  return (
    <Stack gap="6">
      {release.prerelease ? (
        // The beta shares the release updater: it never sees newer betas, but
        // offers the next full release. See desktop-release.yml.
        <Alert status="warning" variant="surface" title="This is a dev build">
          It&apos;s built from the latest changes, not a release. Once installed
          it won&apos;t get newer dev builds; it&apos;ll offer the next full
          release when one comes out. For the regular app, install it from{" "}
          <Link
            href={PRODUCTION_URL}
            target="_blank"
            rel="noopener noreferrer"
            fontWeight="semibold"
            colorPalette="accent"
          >
            printmyproxy.com
          </Link>
          .
        </Alert>
      ) : null}
      <Tabs.Root
        value={tab}
        onValueChange={(details) => {
          const next = DESKTOP_OSES.find((o) => o === details.value);
          if (next) {
            select(next);
          }
        }}
        fitted
      >
        <Tabs.List>
          {tabs.map((candidate) => {
            const Icon = OS_ICON[candidate];
            return (
              <Tabs.Trigger key={candidate} value={candidate}>
                <Icon />
                {OS_LABEL[candidate]}
              </Tabs.Trigger>
            );
          })}
        </Tabs.List>
        {tabs.map((candidate) => (
          <Tabs.Content key={candidate} value={candidate} paddingTop="6">
            <OsDownloads os={candidate} installers={installers[candidate]} />
          </Tabs.Content>
        ))}
      </Tabs.Root>
      <Text fontSize="sm" color="fg.muted">
        {release.prerelease
          ? "Beta"
          : `Version ${release.tag_name.replace(/^v/, "")}`}
        .{" "}
        <Link
          href={release.html_url}
          target="_blank"
          rel="noopener noreferrer"
          colorPalette="accent"
        >
          Release notes
        </Link>{" "}
        ·{" "}
        <Link
          href={RELEASES_URL}
          target="_blank"
          rel="noopener noreferrer"
          colorPalette="accent"
        >
          All releases
        </Link>
      </Text>
    </Stack>
  );
}

/** Where the regular app is offered: production only offers full releases. */
const PRODUCTION_URL = "https://printmyproxy.com";

const OS_ICON: Record<DesktopOs, IconType> = {
  windows: FaWindows,
  macos: FaApple,
  linux: FaLinux,
};

function OsDownloads({
  os,
  installers,
}: {
  os: DesktopOs;
  installers: Installer[];
}) {
  const [recommended, ...rest] = installers;
  const help = INSTALL_HELP[os](installers);

  return (
    <Stack gap="6">
      <Stack gap="2" align="flex-start">
        <LinkButton
          href={recommended.asset.browser_download_url}
          size="lg"
          colorPalette="accent"
        >
          <LuDownload /> Download for {OS_LABEL[os]}
        </LinkButton>
        <Text fontSize="sm" color="fg.muted">
          {recommended.rule.label} · {formatSize(recommended.asset.size)}
        </Text>
      </Stack>

      {rest.length > 0 ? (
        <Stack gap="2">
          <Text fontWeight="semibold">Other downloads</Text>
          <Stack
            as="ul"
            listStyleType="none"
            gap="0"
            borderWidth="1px"
            rounded="l2"
            divideY="1px"
          >
            {rest.map(({ asset, rule }) => (
              <HStack
                as="li"
                key={asset.name}
                justify="space-between"
                align="flex-start"
                gap="4"
                paddingX="4"
                paddingY="3"
              >
                <Stack gap="0" minWidth="0">
                  <Link
                    href={asset.browser_download_url}
                    fontWeight="medium"
                    colorPalette="accent"
                  >
                    {rule.label}
                  </Link>
                  {rule.note ? (
                    <Text fontSize="sm" color="fg.muted">
                      {rule.note}
                    </Text>
                  ) : null}
                </Stack>
                <Text fontSize="sm" color="fg.muted" flexShrink="0">
                  {formatSize(asset.size)}
                </Text>
              </HStack>
            ))}
          </Stack>
        </Stack>
      ) : null}

      {help ? (
        <Alert status="info" variant="surface" title={help.title}>
          {help.body}
        </Alert>
      ) : null}
    </Stack>
  );
}

function Unavailable({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <Stack gap="4" align="flex-start">
      <Alert status="warning" variant="surface" title={title}>
        {children}
      </Alert>
      <LinkButton
        href={`${RELEASES_URL}/latest`}
        target="_blank"
        rel="noopener noreferrer"
        variant="outline"
        colorPalette="accent"
      >
        Go to GitHub releases
      </LinkButton>
    </Stack>
  );
}

/** What to expect the first time the app is opened. The installers aren't signed yet. */
const INSTALL_HELP: Record<
  DesktopOs,
  (installers: Installer[]) => { title: string; body: ReactNode } | null
> = {
  windows: () => ({
    title: "Windows may warn you the first time",
    body: (
      <>
        The installer isn’t signed yet, so SmartScreen may say it protected your
        PC. Click <strong>More info</strong>, then <strong>Run anyway</strong>.
      </>
    ),
  }),
  macos: () => ({
    title: "macOS asks you to approve Print My Proxy once",
    body: (
      <Stack gap="2">
        <List.Root as="ol" gap="1" paddingStart="5">
          <List.Item>
            Open the downloaded <strong>.dmg</strong> and drag{" "}
            <strong>Print My Proxy</strong> into the{" "}
            <strong>Applications</strong> folder.
          </List.Item>
          <List.Item>
            Open Print My Proxy from Applications. macOS warns that it can’t
            verify the app; click <strong>Done</strong> (not Move to Trash).
          </List.Item>
          <List.Item>
            Open <strong>System Settings → Privacy &amp; Security</strong> and
            scroll to the bottom. Next to the message that Print My Proxy was
            blocked, click <strong>Open Anyway</strong>.
          </List.Item>
          <List.Item>
            Confirm with <strong>Open Anyway</strong> and enter your password.
            From then on, Print My Proxy opens normally.
          </List.Item>
        </List.Root>
        <Text>
          On macOS 12 and earlier, the setting is under System Preferences →
          Security &amp; Privacy → General.
        </Text>
      </Stack>
    ),
  }),
  linux: (installers) =>
    installers.some((installer) => installer.rule.id === "appimage")
      ? {
          title: "Running the AppImage",
          body: (
            <>
              Make it executable, then run it:{" "}
              <Code>chmod +x Print*.AppImage</Code>. The .deb and .rpm packages
              install with your system’s package manager instead.
            </>
          ),
        }
      : null,
};
