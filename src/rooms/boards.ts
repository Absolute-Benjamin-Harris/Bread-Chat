// Boards: a member creates a titled board (with an optional description) that's posted into the
// chat; everyone can then leave messages on it, shown underneath. A board is a timeline event
// (app.breadchat.board); its messages are app.breadchat.board_message events carrying the
// board's id, aggregated under the card (in-chat) and by the `getBoards` scan (for the menu).
// This module is the pure, storage-free logic so it unit-tests in Node.

import { BoardMessage } from './types';

export type { BoardMessage };

export interface ChatBoard {
  /** Matrix event_id of the in-chat announcement — board messages target it. */
  eventId: string;
  title: string;
  description: string;
  /** MXID of whoever created it. */
  creator?: string;
  /** Creation time, epoch ms (0 when unknown). */
  ts?: number;
}

/** The per-board wire shape from the `getBoards` RPC: a ChatBoard plus its posted messages. */
export interface BoardWire extends ChatBoard {
  messages: BoardMessage[];
}

/** Defensively parse the `getBoards` result (any client could write these events). */
export function parseBoards(raw: unknown): BoardWire[] {
  const arr =
    raw && typeof raw === 'object' && Array.isArray((raw as { boards?: unknown }).boards)
      ? (raw as { boards: unknown[] }).boards
      : Array.isArray(raw)
        ? raw
        : [];
  const out: BoardWire[] = [];
  for (const b of arr) {
    if (!b || typeof b !== 'object') continue;
    const { eventId, title, description, creator, ts, messages } = b as Record<string, unknown>;
    if (typeof eventId !== 'string' || !eventId) continue;
    out.push({
      eventId,
      title: typeof title === 'string' ? title : '',
      description: typeof description === 'string' ? description : '',
      ...(typeof creator === 'string' && creator ? { creator } : {}),
      ...(typeof ts === 'number' && Number.isFinite(ts) ? { ts } : {}),
      messages: parseBoardMessages(messages),
    });
  }
  return out;
}

/** Parse + sort a board's messages (oldest first, matching how they read down the card). */
export function parseBoardMessages(raw: unknown): BoardMessage[] {
  if (!Array.isArray(raw)) return [];
  const out: BoardMessage[] = [];
  for (const m of raw) {
    if (!m || typeof m !== 'object') continue;
    const { eventId, sender, mine, body, ts } = m as Record<string, unknown>;
    if (typeof eventId !== 'string' || !eventId) continue;
    out.push({
      eventId,
      sender: typeof sender === 'string' ? sender : '',
      mine: mine === true,
      body: typeof body === 'string' ? body : '',
      ts: typeof ts === 'number' && Number.isFinite(ts) ? ts : 0,
    });
  }
  return out.sort((a, b) => a.ts - b.ts);
}
