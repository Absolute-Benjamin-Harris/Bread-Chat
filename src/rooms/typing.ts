// Pure formatting for the typing indicator. Kept React-free so the phrasing is
// unit-testable. `names` are already display names, in a stable order.

export function typingLabel(names: string[]): string {
  const n = names.length;
  if (n === 0) return '';
  if (n === 1) return `${names[0]} is typing…`;
  if (n === 2) return `${names[0]} and ${names[1]} are typing…`;
  return 'Several people are typing…';
}
