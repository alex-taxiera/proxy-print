import { Stack, Text } from "@chakra-ui/react";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";

import {
  DialogBody,
  DialogCloseTrigger,
  DialogContent,
  DialogHeader,
  DialogRoot,
  type DialogRootProps,
  DialogTitle,
} from "@/components/ui/dialog";

import { fetchDesktopRelease } from "@/desktop-release/github";
import { type DesktopOs, detectDesktopOs } from "@/utils/platform";

import { InstallAppPanel, type ReleaseState } from "./InstallAppPanel";

export type InstallAppDialogProps = Omit<DialogRootProps, "children"> & {
  /** The system tab asked for; `null` opens on the visitor's. */
  os: DesktopOs | null;
  onOsChange: (os: DesktopOs) => void;
};

/** Download links for the desktop app, for the visitor's system first. */
export function InstallAppDialog({
  os,
  onOsChange,
  ...props
}: InstallAppDialogProps) {
  return (
    // Mounted on open, so GitHub is only asked once someone wants the app.
    <DialogRoot
      size="lg"
      scrollBehavior="inside"
      lazyMount
      unmountOnExit
      {...props}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Install Print My Proxy</DialogTitle>
          <DialogCloseTrigger />
        </DialogHeader>
        <DialogBody>
          <Stack gap="6" paddingBottom="2">
            <Text color="fg.muted">
              The desktop app is the same Print My Proxy, plus swapping card art
              from MPCFill and taking print jobs straight from Card Anvil. It
              updates itself when a new version is out.
            </Text>
            <LatestRelease selected={os} onSelect={onOsChange} />
          </Stack>
        </DialogBody>
      </DialogContent>
    </DialogRoot>
  );
}

function LatestRelease({
  selected,
  onSelect,
}: {
  selected: DesktopOs | null;
  onSelect: (os: DesktopOs) => void;
}) {
  const [os] = useState(() => detectDesktopOs(navigator));
  const { data, error, isPending } = useQuery({
    queryKey: ["desktop-release"],
    queryFn: () => fetchDesktopRelease(),
    staleTime: 10 * 60 * 1000,
    retry: 1,
  });

  const state: ReleaseState = isPending
    ? { status: "loading" }
    : error
      ? { status: "error", message: error.message }
      : { status: "ready", release: data ?? null };

  return (
    <InstallAppPanel
      state={state}
      os={os}
      selected={selected}
      onSelect={onSelect}
    />
  );
}
