import { typingLabel } from './typing';

describe('typingLabel', () => {
  it('is empty when no one is typing (indicator stays hidden)', () => {
    expect(typingLabel([])).toBe('');
  });

  it('names a single typist', () => {
    expect(typingLabel(['Sarah'])).toBe('Sarah is typing…');
  });

  it('names two typists', () => {
    expect(typingLabel(['Sarah', 'Bob'])).toBe('Sarah and Bob are typing…');
  });

  it('collapses three or more to a generic phrase', () => {
    expect(typingLabel(['Sarah', 'Bob', 'Ada'])).toBe('Several people are typing…');
    expect(typingLabel(['A', 'B', 'C', 'D'])).toBe('Several people are typing…');
  });
});
