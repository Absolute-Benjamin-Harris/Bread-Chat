import { fileIconName, formatFileSize } from './fileMeta';

describe('formatFileSize', () => {
  it('scales bytes to a human unit', () => {
    expect(formatFileSize(500)).toBe('500 B');
    expect(formatFileSize(1024)).toBe('1 KB');
    expect(formatFileSize(1536)).toBe('1.5 KB');
    expect(formatFileSize(5 * 1024 * 1024)).toBe('5 MB');
    expect(formatFileSize(1.25 * 1024 * 1024 * 1024)).toBe('1.3 GB');
  });

  it('returns empty for unknown/zero/invalid', () => {
    expect(formatFileSize(0)).toBe('');
    expect(formatFileSize(-1)).toBe('');
    expect(formatFileSize(NaN)).toBe('');
  });
});

describe('fileIconName', () => {
  it('picks an icon by mimetype family', () => {
    expect(fileIconName('image/png')).toBe('image');
    expect(fileIconName('video/mp4')).toBe('film');
    expect(fileIconName('audio/mpeg')).toBe('music');
    expect(fileIconName('application/pdf')).toBe('file-text');
    expect(fileIconName('text/csv')).toBe('file-text');
    expect(fileIconName('application/zip')).toBe('archive');
    expect(fileIconName('application/octet-stream')).toBe('file');
    expect(fileIconName('')).toBe('file');
  });
});
