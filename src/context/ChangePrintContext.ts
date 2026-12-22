import { createContext } from "react";

import { CardFace } from "@/utils/change-print-queue";

export type ChangePrintContextValue = {
  /** Opens the change print dialog on one face of a slot. */
  openChangePrint: (slotId: string, face: CardFace) => void;
};

export const ChangePrintContext = createContext<ChangePrintContextValue>({
  openChangePrint: () => {},
});
