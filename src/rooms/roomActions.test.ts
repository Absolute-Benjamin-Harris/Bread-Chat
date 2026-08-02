import { roomActionSpec } from './roomActions';

describe('roomActionSpec', () => {
  it('maps leave to the leaveRoom RPC with leave copy', () => {
    const spec = roomActionSpec('leave', 'Our room');
    expect(spec.method).toBe('leaveRoom');
    expect(spec.title).toBe('Leave chat');
    expect(spec.confirmLabel).toBe('Leave');
    expect(spec.message).toContain('"Our room"');
  });

  it('maps delete to the deleteRoom RPC with delete copy', () => {
    const spec = roomActionSpec('delete', 'Our room');
    expect(spec.method).toBe('deleteRoom');
    expect(spec.title).toBe('Delete chat');
    expect(spec.confirmLabel).toBe('Delete');
    expect(spec.message).toContain('removed from this device');
  });

  it('falls back to a generic target when the name is blank', () => {
    expect(roomActionSpec('delete', '   ').message).toContain('this chat');
    expect(roomActionSpec('delete', '   ').message).not.toContain('""');
  });
});
