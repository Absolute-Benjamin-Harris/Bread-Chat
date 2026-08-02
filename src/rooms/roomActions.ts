// Pure specs for the destructive room actions surfaced by swipe / the "…" menu.
// Centralises the confirm-dialog copy and which host RPC each action calls, so
// the screen just renders the spec. Unit-tested.

export type RoomAction = 'leave' | 'delete';

export interface RoomActionSpec {
  /** Host RPC method to invoke. */
  method: 'leaveRoom' | 'deleteRoom';
  /** Confirm-dialog title. */
  title: string;
  /** Confirm-dialog body. */
  message: string;
  /** Destructive confirm button label. */
  confirmLabel: string;
}

function quoted(roomName: string): string {
  const name = roomName.trim();
  return name ? `"${name}"` : 'this chat';
}

export function roomActionSpec(action: RoomAction, roomName: string): RoomActionSpec {
  const target = quoted(roomName);
  if (action === 'leave') {
    return {
      method: 'leaveRoom',
      title: 'Leave chat',
      message: `Leave ${target}? You'll stop receiving messages and can only return if you're re-invited.`,
      confirmLabel: 'Leave',
    };
  }
  return {
    method: 'deleteRoom',
    title: 'Delete chat',
    message: `Delete ${target}? It will be removed from this device along with its history.`,
    confirmLabel: 'Delete',
  };
}
