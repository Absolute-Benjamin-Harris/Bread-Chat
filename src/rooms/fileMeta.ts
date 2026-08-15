// Pure helpers for shared-file (m.file) bubbles: a human size label and an icon per type.
// Kept free of RN so they unit-test in Node.

/** "1.2 MB", "34 KB", "890 B" — or '' for unknown/zero. */
export function formatFileSize(bytes: number): string {
  if (!bytes || bytes < 0 || !Number.isFinite(bytes)) return '';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let n = bytes;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i += 1;
  }
  const rounded = i === 0 ? Math.round(n) : Math.round(n * 10) / 10;
  return `${rounded} ${units[i]}`;
}

/** A Feather icon name for a file's mimetype. */
export function fileIconName(mimetype: string): string {
  const m = (mimetype || '').toLowerCase();
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'film';
  if (m.startsWith('audio/')) return 'music';
  if (m === 'application/pdf' || m.startsWith('text/')) return 'file-text';
  if (m.includes('zip') || m.includes('compressed') || m.includes('tar') || m.includes('rar')) {
    return 'archive';
  }
  return 'file';
}
