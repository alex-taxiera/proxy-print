import { Box, Button } from "@chakra-ui/react";
import { useState } from "react";
import { LuMonitorDown } from "react-icons/lu";

import { IS_DESKTOP } from "@/desktop/window";

import { InstallAppDialog } from "./InstallAppDialog";

/**
 * Offers the desktop app on the web. The desktop app itself has nothing to
 * install; it shows its own update button instead.
 */
export const InstallAppButton = () => {
  const [open, setOpen] = useState(false);

  if (IS_DESKTOP) {
    return null;
  }

  return (
    <>
      <Button
        size={{ base: "2xs", md: "xs" }}
        variant="outline"
        colorPalette="accent"
        aria-label="Install App"
        // Phones can't run the desktop app; the room is better left to the title.
        hideBelow="sm"
        onClick={() => setOpen(true)}
      >
        <LuMonitorDown />
        {/* Icon only in the compact header, where room is short. */}
        <Box as="span" hideBelow="md">
          Install App
        </Box>
      </Button>
      <InstallAppDialog
        open={open}
        onOpenChange={(details) => setOpen(details.open)}
      />
    </>
  );
};
