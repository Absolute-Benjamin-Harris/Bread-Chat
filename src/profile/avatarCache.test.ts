import { MatrixBridge } from '../bridge/MatrixBridge';
import { _clearAvatarCache, resolveAvatarUri } from './avatarCache';

// A minimal bridge stub: only `call` is exercised here. Each test resets the module
// cache so memoisation from a prior test doesn't leak.
function stubBridge(call: jest.Mock): MatrixBridge {
  return { call } as unknown as MatrixBridge;
}

beforeEach(() => _clearAvatarCache());

describe('resolveAvatarUri', () => {
  it('returns null immediately for a null/empty mxc without calling the bridge', async () => {
    const call = jest.fn();
    const bridge = stubBridge(call);
    await expect(resolveAvatarUri(bridge, null)).resolves.toBeNull();
    await expect(resolveAvatarUri(bridge, undefined)).resolves.toBeNull();
    await expect(resolveAvatarUri(bridge, '')).resolves.toBeNull();
    expect(call).not.toHaveBeenCalled();
  });

  it('resolves the data URI from the resolveAvatar RPC', async () => {
    const call = jest.fn().mockResolvedValue({ dataUri: 'data:image/jpeg;base64,AAA' });
    const uri = await resolveAvatarUri(stubBridge(call), 'mxc://server/abc');
    expect(uri).toBe('data:image/jpeg;base64,AAA');
    expect(call).toHaveBeenCalledWith('resolveAvatar', { mxc: 'mxc://server/abc' }, 30000);
  });

  it('downloads a given mxc at most once (dedupes concurrent + later callers)', async () => {
    const call = jest.fn().mockResolvedValue({ dataUri: 'data:image/jpeg;base64,AAA' });
    const bridge = stubBridge(call);
    const [a, b] = await Promise.all([
      resolveAvatarUri(bridge, 'mxc://server/abc'),
      resolveAvatarUri(bridge, 'mxc://server/abc'),
    ]);
    const c = await resolveAvatarUri(bridge, 'mxc://server/abc');
    expect([a, b, c]).toEqual(['data:image/jpeg;base64,AAA', 'data:image/jpeg;base64,AAA', 'data:image/jpeg;base64,AAA']);
    expect(call).toHaveBeenCalledTimes(1);
  });

  it('treats a missing dataUri as no avatar (null)', async () => {
    const call = jest.fn().mockResolvedValue({ dataUri: null });
    await expect(resolveAvatarUri(stubBridge(call), 'mxc://server/none')).resolves.toBeNull();
  });

  it('returns null on error and does not cache the failure (allows retry)', async () => {
    const call = jest
      .fn()
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ dataUri: 'data:image/jpeg;base64,ZZZ' });
    const bridge = stubBridge(call);
    await expect(resolveAvatarUri(bridge, 'mxc://server/flaky')).resolves.toBeNull();
    // Second attempt for the same mxc retries rather than returning the cached null.
    await expect(resolveAvatarUri(bridge, 'mxc://server/flaky')).resolves.toBe('data:image/jpeg;base64,ZZZ');
    expect(call).toHaveBeenCalledTimes(2);
  });
});
