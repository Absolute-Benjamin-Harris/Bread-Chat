import { isValidPin, pinsMatch, PIN_LENGTH } from './pin';

describe('isValidPin', () => {
  it('accepts exactly 6 digits', () => {
    expect(isValidPin('123456')).toBe(true);
    expect(isValidPin('000000')).toBe(true);
  });

  it('rejects wrong length or non-digits', () => {
    expect(isValidPin('12345')).toBe(false);
    expect(isValidPin('1234567')).toBe(false);
    expect(isValidPin('12345a')).toBe(false);
    expect(isValidPin('')).toBe(false);
    expect(isValidPin(' 123456')).toBe(false);
  });

  it('PIN_LENGTH is 6', () => {
    expect(PIN_LENGTH).toBe(6);
  });
});

describe('pinsMatch', () => {
  it('is true only when both are valid and equal', () => {
    expect(pinsMatch('123456', '123456')).toBe(true);
  });
  it('is false on mismatch or invalid', () => {
    expect(pinsMatch('123456', '123457')).toBe(false);
    expect(pinsMatch('12345', '12345')).toBe(false); // valid-length fail
  });
});
