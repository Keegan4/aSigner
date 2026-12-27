import { useStoredFlag } from "@/hooks/useStoredFlag";

/** The id of the switch in the footer, to link to from where the keys are explained. */
export const SHORTCUT_SETTING = "single-key-shortcuts";

/**
 * Whether single letters and numbers work as shortcuts. They can be turned off
 * (WCAG 2.1.4), because someone who speaks to their computer, or whose hand
 * brushes the keys, sets them off without meaning to.
 */
export const useCharacterKeys = () => useStoredFlag("character-keys", true);
