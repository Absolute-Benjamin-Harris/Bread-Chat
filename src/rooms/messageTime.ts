// Wall-clock time a message was sent, shown when a bubble is tapped. Split into
// pure formatters (unit tested, locale-independent) and a Date wrapper so the
// display reads identically everywhere. Messages from an earlier day are prefixed
// with the date (with the year too, once it's not the current year).

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatClock(hours: number, minutes: number): string {
  const ampm = hours >= 12 ? 'PM' : 'AM';
  let h = hours % 12;
  if (h === 0) h = 12;
  return `${h}:${minutes.toString().padStart(2, '0')} ${ampm}`;
}

export function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

export function formatDate(d: Date, now: Date): string {
  const base = `${MONTHS[d.getMonth()]} ${d.getDate()}`;
  return d.getFullYear() === now.getFullYear() ? base : `${base} ${d.getFullYear()}`;
}

export function formatMessageTime(ts: number, now: number = Date.now()): string {
  const d = new Date(ts);
  const nowDate = new Date(now);
  const time = formatClock(d.getHours(), d.getMinutes());
  return isSameDay(d, nowDate) ? time : `${formatDate(d, nowDate)}, ${time}`;
}

// Compact timestamp for the chat list row: just the clock for a message sent today,
// otherwise the short date (no time) so it stays a single tidy token.
export function formatListTime(ts: number, now: number = Date.now()): string {
  const d = new Date(ts);
  const nowDate = new Date(now);
  return isSameDay(d, nowDate) ? formatClock(d.getHours(), d.getMinutes()) : formatDate(d, nowDate);
}
