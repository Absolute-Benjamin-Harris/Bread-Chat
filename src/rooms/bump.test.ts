import { bumpCaption } from './bump';

describe('bumpCaption', () => {
  const base = {
    bumperMine: false,
    bumperName: 'Alice',
    originalMine: false,
    originalName: 'Bob',
    bumpedOwnMessage: false,
  };

  it('I bump someone else’s message', () => {
    expect(bumpCaption({ ...base, bumperMine: true })).toBe("You bumped Bob's message");
  });

  it('someone bumps my message', () => {
    expect(bumpCaption({ ...base, originalMine: true })).toBe('Alice bumped your message');
  });

  it('someone bumps a third person’s message', () => {
    expect(bumpCaption(base)).toBe("Alice bumped Bob's message");
  });

  it('I re-surface my own message', () => {
    expect(
      bumpCaption({ ...base, bumperMine: true, originalMine: true, bumpedOwnMessage: true }),
    ).toBe('You bumped your own message');
  });

  it('someone re-surfaces their own message', () => {
    expect(
      bumpCaption({ ...base, bumperName: 'Alice', originalName: 'Alice', bumpedOwnMessage: true }),
    ).toBe('Alice bumped their own message');
  });
})
