// Human-readable labels for the SDK's structured "unable to decrypt" reason codes, shown
// on the 🔒 placeholder so an affected user's screenshot classifies *why* a message failed
// to decrypt. Codes come from matrix-rust-sdk's UnableToDecryptReason (see the Rust core's
// `utd_reason_str`). This is the key diagnostic signal for intermittent decryption failures.

/** A short, friendly explanation for a UTD reason code. */
export function utdReasonLabel(reason?: string): string {
  switch (reason) {
    case 'missing_megolm_session':
      return 'the key never arrived';
    case 'unknown_message_index':
      return 'the key arrived too late';
    case 'megolm_decryption_failure':
      return 'the key didn’t match';
    case 'mismatched_identity_keys':
      return 'the sender’s device changed';
    case 'sender_identity_not_trusted':
      return 'the sender isn’t verified';
    case 'malformed_event':
      return 'the message was malformed';
    case 'payload_deserialization_failure':
      return 'the message was unreadable';
    default:
      return 'the encryption key hasn’t arrived yet';
  }
}

/**
 * The full placeholder line. Includes the raw reason code in parentheses (when known) so a
 * screenshot from an affected user carries the exact SDK classification — deliberately
 * verbose while we're diagnosing the intermittent-UTD bug.
 */
export function utdPlaceholderText(reason?: string): string {
  const label = utdReasonLabel(reason);
  return reason
    ? `🔒 Waiting for this message — ${label} (${reason})`
    : `🔒 Waiting for this message — ${label}`;
}
