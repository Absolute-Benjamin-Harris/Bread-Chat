import { pastelForKey } from './avatar';
import { colors } from '../theme/colors';

describe('pastelForKey', () => {
  it('is deterministic — same key always maps to the same pastel', () => {
    expect(pastelForKey('@sam:bread.chat')).toBe(pastelForKey('@sam:bread.chat'));
  });

  it('always returns a colour from the pastel palette', () => {
    for (const key of ['@a:s', '@bob:s', '@sarah:example.com', 'x']) {
      expect(colors.avatarPastels).toContain(pastelForKey(key));
    }
  });

  it('falls back to the first pastel for an empty string', () => {
    expect(pastelForKey('')).toBe(colors.avatarPastels[0]);
  });

  it('spreads different keys across more than one pastel', () => {
    const used = new Set(['@a:s', '@b:s', '@c:s', '@d:s', '@e:s'].map(pastelForKey));
    expect(used.size).toBeGreaterThan(1);
  });
});
