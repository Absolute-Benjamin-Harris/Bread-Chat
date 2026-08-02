// Pure logic for the Messenger-style composer's collapsed/expanded state. Kept
// React-free so the rule ("expand on focus or typing, collapse when the chevron
// re-reveals the action icons") is unit-testable without rendering.

export interface ComposerInputs {
  /** The text input currently holds the keyboard focus. */
  focused: boolean;
  /** There is at least one character typed. */
  hasText: boolean;
  /** The user tapped the chevron to bring the action icons back. */
  revealed: boolean;
}

/**
 * Expanded = the input has grown and the action icons are hidden behind a
 * chevron. We expand while focused or when there's text, unless the user has
 * explicitly re-revealed the icons via the chevron.
 */
export function composerExpanded({ focused, hasText, revealed }: ComposerInputs): boolean {
  if (revealed) return false;
  return focused || hasText;
}
