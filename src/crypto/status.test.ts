import { cryptoNeeds, isCryptoReady, RawCryptoStatus } from './status';

const base: RawCryptoStatus = {
  secretStorageReady: false,
  crossSigningReady: false,
  thisDeviceVerified: false,
  backupOnServer: false,
  backupActive: false,
};

describe('cryptoNeeds', () => {
  it('bootstrap when nothing is set up for the account', () => {
    expect(cryptoNeeds(base)).toBe('bootstrap');
  });

  it('unlock on a new device when the account is set up but this device is not keyed', () => {
    expect(
      cryptoNeeds({
        ...base,
        secretStorageReady: true,
        backupOnServer: true,
        // crossSigning/verified/backupActive still false on the fresh device
      }),
    ).toBe('unlock');
  });

  it('unlock (not bootstrap) when a server backup exists but SSSS reads false', () => {
    // A WebView-era account (or one whose account_data has not synced yet) can report
    // secretStorageReady:false while a backup already lives on the server. Bootstrapping
    // here fails — the server won't overwrite the existing backup — so we must unlock
    // with the existing PIN instead.
    expect(
      cryptoNeeds({
        ...base,
        secretStorageReady: false,
        backupOnServer: true,
        crossSigningReady: false,
      }),
    ).toBe('unlock');
  });

  it('unlock when SSSS exists but the backup is not yet active locally', () => {
    expect(
      cryptoNeeds({
        secretStorageReady: true,
        crossSigningReady: true,
        thisDeviceVerified: true,
        backupOnServer: true,
        backupActive: false,
      }),
    ).toBe('unlock');
  });

  it('none once SSSS + backup are active, even if this device is not cross-sign-verified', () => {
    const restored: RawCryptoStatus = {
      secretStorageReady: true,
      crossSigningReady: false,
      thisDeviceVerified: false, // best-effort; does not gate
      backupOnServer: true,
      backupActive: true,
    };
    expect(cryptoNeeds(restored)).toBe('none');
    expect(isCryptoReady(restored)).toBe(true);
  });
});
