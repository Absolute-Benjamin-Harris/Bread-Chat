// Pure logic for the inline photo tray (the picker that replaces the keyboard).
// Kept React-free so selection and the drag-to-snap rules are unit-testable
// without rendering or touching the native media library.

/** Where the tray settles after a drag/fling. */
export type SnapState = 'peek' | 'full' | 'closed';

/**
 * Toggle an asset id in the ordered selection. Selecting appends (so the send
 * order matches tap order); tapping an already-selected asset removes it. Never
 * duplicates.
 */
export function toggleSelection(selected: readonly string[], id: string): string[] {
  return selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id];
}

export interface SnapInput {
  /** The tray's height at the moment the drag ended. */
  height: number;
  /** Vertical drag velocity in px/ms, positive = downward (matches gesture-handler velocityY). */
  velocity: number;
}

export interface SnapBounds {
  /** Resting height when first opened (≈ the keyboard height it replaced). */
  peek: number;
  /** Full, dragged-all-the-way-up height. */
  full: number;
  /** Below this height (with no upward fling) the tray closes. */
  closeBelow: number;
}

// px/ms past which a drag counts as an intentional fling and wins over position.
const FLING = 0.5;

/**
 * Decide where the tray should settle after the drag handle is released.
 * - A fast fling wins over position: fling down collapses (peek → closed),
 *   fling up expands to full.
 * - Otherwise close if dragged below `closeBelow`, else snap to whichever of
 *   peek / full the release height is nearer.
 */
export function snapHeight({ height, velocity }: SnapInput, bounds: SnapBounds): SnapState {
  const { peek, full, closeBelow } = bounds;
  if (velocity > FLING) return height <= peek ? 'closed' : 'peek'; // flinging down
  if (velocity < -FLING) return 'full'; // flinging up
  if (height < closeBelow) return 'closed';
  return Math.abs(height - full) < Math.abs(height - peek) ? 'full' : 'peek';
}
