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
        size={{ base: "2xs", sm: "xs" }}
        variant="outline"
        colorPalette="accent"
        color="fg"
        aria-label="Install App"
        onClick={() => setOpen(true)}
      >
        <LuMonitorDown />
        {/* Icon only on phones, where the header is short of room. */}
        <Box as="span" hideBelow="sm">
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
