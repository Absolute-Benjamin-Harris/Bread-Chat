import { BATCH_KEY, buildImageContent, buildVideoContent, EncryptedFile } from './imageContent';

const base = { filename: 'photo.jpg', width: 1200, height: 800, mimetype: 'image/jpeg', size: 54321 };

describe('buildImageContent', () => {
  it('builds an encrypted (file) image content', () => {
    const file: EncryptedFile = {
      url: 'mxc://bread.chat/abc',
      key: { kty: 'oct', k: 'secret' },
      iv: 'iv==',
      hashes: { sha256: 'hash' },
      v: 'v2',
    };
    const content = buildImageContent({ ...base, file });
    expect(content).toEqual({
      msgtype: 'm.image',
      body: 'photo.jpg',
      info: { w: 1200, h: 800, mimetype: 'image/jpeg', size: 54321 },
      file,
    });
    expect(content.url).toBeUndefined();
  });

  it('builds a plaintext (url) image content', () => {
    const content = buildImageContent({ ...base, url: 'mxc://bread.chat/plain' });
    expect(content.url).toBe('mxc://bread.chat/plain');
    expect(content.file).toBeUndefined();
    expect(content.msgtype).toBe('m.image');
  });

  it('prefers file over url when (incorrectly) given both', () => {
    const file = { url: 'mxc://enc', key: {}, iv: 'iv' } as EncryptedFile;
    const content = buildImageContent({ ...base, url: 'mxc://plain', file });
    expect(content.file).toBe(file);
    expect(content.url).toBeUndefined();
  });

  it('throws when neither url nor file is supplied', () => {
    expect(() => buildImageContent({ ...base })).toThrow(/url.*file/);
  });

  it('stamps the album batch id under the namespaced key when given', () => {
    const withBatch = buildImageContent({ ...base, url: 'mxc://x', batchId: 'b-123' });
    expect(withBatch[BATCH_KEY]).toBe('b-123');
    const without = buildImageContent({ ...base, url: 'mxc://x' });
    expect(without[BATCH_KEY]).toBeUndefined();
  });
});

describe('buildVideoContent', () => {
  const vbase = {
    filename: 'clip.mp4',
    width: 1920,
    height: 1080,
    mimetype: 'video/mp4',
    size: 1234567,
    durationMs: 8200,
  };
  const encFile: EncryptedFile = { url: 'mxc://bread.chat/vid', key: { kty: 'oct', k: 's' }, iv: 'iv==' };
  const thumbFile: EncryptedFile = { url: 'mxc://bread.chat/thumb', key: { kty: 'oct', k: 't' }, iv: 'iv2==' };
  const thumbnail = { width: 640, height: 360, mimetype: 'image/jpeg', size: 4321, file: thumbFile };

  it('builds an encrypted m.video with duration + encrypted thumbnail', () => {
    const content = buildVideoContent({ ...vbase, file: encFile, thumbnail });
    expect(content).toEqual({
      msgtype: 'm.video',
      body: 'clip.mp4',
      info: {
        w: 1920,
        h: 1080,
        mimetype: 'video/mp4',
        size: 1234567,
        duration: 8200,
        thumbnail_info: { w: 640, h: 360, mimetype: 'image/jpeg', size: 4321 },
        thumbnail_file: thumbFile,
      },
      file: encFile,
    });
    expect(content.url).toBeUndefined();
    expect((content.info as any).thumbnail_url).toBeUndefined();
  });

  it('builds a plaintext m.video using url + thumbnail_url', () => {
    const content = buildVideoContent({
      ...vbase,
      url: 'mxc://plain/vid',
      thumbnail: { width: 640, height: 360, mimetype: 'image/jpeg', size: 10, url: 'mxc://plain/thumb' },
    });
    expect(content.url).toBe('mxc://plain/vid');
    expect((content.info as any).thumbnail_url).toBe('mxc://plain/thumb');
    expect(content.file).toBeUndefined();
  });

  it('stamps the batch id and throws without media or thumbnail', () => {
    expect(buildVideoContent({ ...vbase, file: encFile, thumbnail, batchId: 'v-1' })[BATCH_KEY]).toBe('v-1');
    expect(() => buildVideoContent({ ...vbase, thumbnail } as any)).toThrow(/url.*file/);
    expect(() =>
      buildVideoContent({ ...vbase, file: encFile, thumbnail: { width: 1, height: 1, mimetype: 'image/jpeg', size: 1 } }),
    ).toThrow(/thumbnail/);
  });
});
