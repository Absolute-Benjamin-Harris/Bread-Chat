import { deleteAccount } from './deleteAccount';

describe('deleteAccount', () => {
  it('calls the deactivateAccount RPC with the password, then signs out', async () => {
    const call = jest.fn().mockResolvedValue('{"ok":true}');
    const onSignedOut = jest.fn();

    await deleteAccount({ call }, 'hunter2', onSignedOut);

    expect(call).toHaveBeenCalledWith('deactivateAccount', { password: 'hunter2' });
    expect(onSignedOut).toHaveBeenCalledTimes(1);
    // Sign-out must happen AFTER the server confirms deletion, never before.
    expect(call.mock.invocationCallOrder[0]).toBeLessThan(
      onSignedOut.mock.invocationCallOrder[0],
    );
  });

  it('does NOT sign out when the server rejects (wrong password / error)', async () => {
    const call = jest.fn().mockRejectedValue(new Error('M_FORBIDDEN: bad password'));
    const onSignedOut = jest.fn();

    await expect(deleteAccount({ call }, 'wrong', onSignedOut)).rejects.toThrow(
      'M_FORBIDDEN',
    );
    expect(onSignedOut).not.toHaveBeenCalled();
  });
});
