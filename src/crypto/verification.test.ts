import { verificationView, RawVerification, SasEmoji } from './verification';

const off: RawVerification = {
  active: false,
  incoming: false,
  phase: null,
  otherUserId: null,
  emoji: null,
};
const emoji: SasEmoji[] = [
  ['🐶', 'Dog'],
  ['🐱', 'Cat'],
  ['🦁', 'Lion'],
  ['🐎', 'Horse'],
  ['🦄', 'Unicorn'],
  ['🐷', 'Pig'],
  ['🐘', 'Elephant'],
];

describe('verificationView', () => {
  it('idle when inactive', () => {
    expect(verificationView(off)).toEqual({ kind: 'idle' });
    expect(verificationView({ ...off, active: true, phase: null })).toEqual({ kind: 'idle' });
  });

  it('incoming request from the other side', () => {
    expect(
      verificationView({ active: true, incoming: true, phase: 'requested', otherUserId: '@sarah:s', emoji: null }),
    ).toEqual({ kind: 'incoming', userId: '@sarah:s' });
  });

  it('outgoing request shows waiting (not incoming)', () => {
    expect(
      verificationView({ active: true, incoming: false, phase: 'requested', otherUserId: '@sarah:s', emoji: null }),
    ).toEqual({ kind: 'waiting', userId: '@sarah:s' });
  });

  it('ready negotiates as waiting', () => {
    expect(
      verificationView({ active: true, incoming: false, phase: 'ready', otherUserId: '@sarah:s', emoji: null }),
    ).toEqual({ kind: 'waiting', userId: '@sarah:s' });
  });

  it('sas with emoji shows compare', () => {
    expect(
      verificationView({ active: true, incoming: false, phase: 'sas', otherUserId: '@sarah:s', emoji }),
    ).toEqual({ kind: 'compare', userId: '@sarah:s', emoji });
  });

  it('sas without emoji yet is waiting', () => {
    expect(
      verificationView({ active: true, incoming: false, phase: 'sas', otherUserId: '@sarah:s', emoji: null }),
    ).toEqual({ kind: 'waiting', userId: '@sarah:s' });
  });

  it('done and cancelled', () => {
    expect(
      verificationView({ active: true, incoming: false, phase: 'done', otherUserId: '@sarah:s', emoji: null }),
    ).toEqual({ kind: 'done', userId: '@sarah:s' });
    expect(
      verificationView({ active: true, incoming: false, phase: 'cancelled', otherUserId: '@sarah:s', emoji: null }),
    ).toEqual({ kind: 'cancelled', userId: '@sarah:s' });
  });
});
