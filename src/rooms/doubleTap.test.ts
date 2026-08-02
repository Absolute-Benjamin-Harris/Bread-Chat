import { registerTap, DOUBLE_TAP_MS } from './doubleTap';

describe('registerTap', () => {
  it('does not flag the first tap and records its time', () => {
    expect(registerTap(0, 1000)).toEqual({ isDouble: false, last: 1000 });
  });

  it('flags a second tap inside the window and resets', () => {
    expect(registerTap(1000, 1000 + DOUBLE_TAP_MS - 1)).toEqual({ isDouble: true, last: 0 });
  });

  it('does not flag a second tap at/after the window; it becomes the new anchor', () => {
    expect(registerTap(1000, 1000 + DOUBLE_TAP_MS)).toEqual({ isDouble: false, last: 1000 + DOUBLE_TAP_MS });
  });

  it('needs a real prior tap — a reset (0) never yields a double', () => {
    expect(registerTap(0, 5).isDouble).toBe(false);
  });
});
