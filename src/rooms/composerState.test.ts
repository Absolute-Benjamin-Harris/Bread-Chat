import { composerExpanded } from './composerState';

describe('composerExpanded', () => {
  it('is collapsed at rest (idle, empty, not revealed)', () => {
    expect(composerExpanded({ focused: false, hasText: false, revealed: false })).toBe(false);
  });

  it('expands on focus', () => {
    expect(composerExpanded({ focused: true, hasText: false, revealed: false })).toBe(true);
  });

  it('expands while there is text, even after blur', () => {
    expect(composerExpanded({ focused: false, hasText: true, revealed: false })).toBe(true);
  });

  it('collapses back to icons when the chevron is revealed, even while focused', () => {
    expect(composerExpanded({ focused: true, hasText: false, revealed: true })).toBe(false);
    expect(composerExpanded({ focused: true, hasText: true, revealed: true })).toBe(false);
  });
});
