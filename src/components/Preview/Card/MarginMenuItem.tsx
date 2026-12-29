import { LuExpand } from "react-icons/lu";

import {
  MenuContent,
  MenuItemText,
  MenuRadioItem,
  MenuRadioItemGroup,
  MenuRoot,
  MenuTriggerItem,
} from "@/components/ui/menu";

import type { MarginChoice } from "@/queries/images";

export type MarginMenuItemProps = {
  /** The choice in use; null when the selected cards differ. */
  value: MarginChoice | null;
  /** Whether the image is being used as having its margin. */
  hasMargin: boolean | null;
  onChange: (choice: MarginChoice) => void;
  disabled?: boolean;
};

const describe = ({
  value,
  hasMargin,
}: Pick<MarginMenuItemProps, "value" | "hasMargin">) => {
  if (value === null) return "Has margin…";
  if (value === "yes") return "Has margin: Yes";
  if (value === "no") return "Has margin: No";
  if (hasMargin === null) return "Has margin: Auto";
  return `Has margin: Auto (${hasMargin ? "Yes" : "No"})`;
};

/**
 * "Has margin" with a submenu to say whether an image includes its print
 * margin, for when the app judges it wrong.
 */
export const MarginMenuItem = ({
  value,
  hasMargin,
  onChange,
  disabled,
}: MarginMenuItemProps) => (
  <MenuRoot positioning={{ gutter: 10, placement: "right-start" }}>
    <MenuTriggerItem
      value="has-margin"
      startIcon={<LuExpand />}
      disabled={disabled}
    >
      <MenuItemText>{describe({ value, hasMargin })}</MenuItemText>
    </MenuTriggerItem>
    <MenuContent>
      <MenuRadioItemGroup
        value={value ?? ""}
        onValueChange={(details) => onChange(details.value as MarginChoice)}
      >
        <MenuRadioItem value="auto" disabled={disabled}>
          Auto
        </MenuRadioItem>
        <MenuRadioItem value="yes" disabled={disabled}>
          Yes, use the image&apos;s own
        </MenuRadioItem>
        <MenuRadioItem value="no" disabled={disabled}>
          No, add one
        </MenuRadioItem>
      </MenuRadioItemGroup>
    </MenuContent>
  </MenuRoot>
);
