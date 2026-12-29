import { useState } from "react";

import { ChangePrintContext } from "@/context/ChangePrintContext";
import { CardFace } from "@/utils/change-print-queue";

import { ChangePrintDialog } from "./ChangePrintDialog";

/**
 * Holds the one change print dialog. It lives above the cards because it can
 * step to a card on another page, whose own component isn't mounted.
 */
export const ChangePrintProvider = ({ children }: React.PropsWithChildren) => {
  const [session, setSession] = useState<{
    /** Changes on every opening, so the dialog starts afresh. */
    key: number;
    slotId: string;
    face: CardFace;
  } | null>(null);
  // Separate from the session so the dialog can animate closed.
  const [open, setOpen] = useState(false);

  const openChangePrint = (slotId: string, face: CardFace) => {
    setSession((old) => ({ key: (old?.key ?? 0) + 1, slotId, face }));
    setOpen(true);
  };

  return (
    <ChangePrintContext.Provider value={{ openChangePrint }}>
      {children}
      {session ? (
        <ChangePrintDialog
          key={session.key}
          initialSlotId={session.slotId}
          face={session.face}
          open={open}
          onOpenChange={(details) => setOpen(details.open)}
        />
      ) : null}
    </ChangePrintContext.Provider>
  );
};
