import { buildAudioContent } from './audioContent';

const FILE = { url: 'mxc://s/cipher', key: { k: 'x' }, iv: 'iv', hashes: { sha256: 'h' }, v: 'v2' };

describe('buildAudioContent', () => {
  it('builds an encrypted m.audio (media under `file`, no `url`)', () => {
    const c = buildAudioContent({
      filename: 'voice.m4a',
      mimetype: 'audio/mp4',
      size: 1234,
      durationMs: 4200,
      file: FILE,
    });
    expect(c.msgtype).toBe('m.audio');
    expect(c.body).toBe('voice.m4a');
    expect(c.file).toEqual(FILE);
    expect(c.url).toBeUndefined();
    expect(c.info).toEqual({ mimetype: 'audio/mp4', size: 1234, duration: 4200 });
    expect(c['org.matrix.msc1767.audio']).toEqual({ duration: 4200 });
  });

  it('builds a plaintext m.audio (media under `url`, no `file`)', () => {
    const c = buildAudioContent({
      filename: 'voice.m4a',
      mimetype: 'audio/mp4',
      size: 99,
      durationMs: 1000,
      url: 'mxc://s/plain',
    });
    expect(c.url).toBe('mxc://s/plain');
    expect(c.file).toBeUndefined();
  });

  it('throws when neither url nor file is given', () => {
    expect(() =>
      buildAudioContent({ filename: 'v.m4a', mimetype: 'audio/mp4', size: 1, durationMs: 1 }),
    ).toThrow(/need either/);
  });
});
