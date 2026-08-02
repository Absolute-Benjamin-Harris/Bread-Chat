export type SendStatus = 'sending' | 'sent' | 'failed';

/**
 * Map matrix-js-sdk's EventStatus (MatrixEvent.status) to a UI send status.
 * Remote/confirmed events have a null status. Local echoes carry one of the
 * EventStatus strings while in flight.
 */
export function mapSendStatus(status: string | null | undefined): SendStatus {
  switch (status) {
    case 'sending':
    case 'encrypting':
    case 'queued':
      return 'sending';
    case 'not_sent':
    case 'cancelled':
      return 'failed';
    default:
      // null / undefined / 'sent' → confirmed by the server
      return 'sent';
  }
}
