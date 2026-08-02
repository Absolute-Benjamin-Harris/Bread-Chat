import { extForAudioMimetype, audioMimetypeForFilename, waveformHeights, AUDIO_MAX_MS } from './audioMeta';

describe('extForAudioMimetype', () => {
  it('maps known mimetypes to extensions', () => {
    expect(extForAudioMimetype('audio/mp4')).toBe('m4a');
    expect(extForAudioMimetype('audio/mpeg')).toBe('mp3');
    expect(extForAudioMimetype('audio/aac')).toBe('aac');
  });

  it('falls back to m4a for unknown mimetypes', () => {
    expect(extForAudioMimetype('audio/weird')).toBe('m4a');
    expect(extForAudioMimetype('')).toBe('m4a');
  });
});

describe('audioMimetypeForFilename', () => {
  it('reads the mimetype from the extension', () => {
    expect(audioMimetypeForFilename('voice.m4a')).toBe('audio/mp4');
    expect(audioMimetypeForFilename('clip.mp3')).toBe('audio/mpeg');
  });

  it('falls back when the extension is missing or unknown', () => {
    expect(audioMimetypeForFilename('voice')).toBe('audio/mp4');
    expect(audioMimetypeForFilename('voice.xyz')).toBe('audio/mp4');
    expect(audioMimetypeForFilename(null)).toBe('audio/mp4');
    expect(audioMimetypeForFilename('voice.wav', 'audio/fallback')).toBe('audio/wav');
    expect(audioMimetypeForFilename('voice.xyz', 'audio/fallback')).toBe('audio/fallback');
  });
});

describe('AUDIO_MAX_MS', () => {
  it('is a positive length cap', () => {
    expect(AUDIO_MAX_MS).toBeGreaterThan(0);
  });
});

describe('waveformHeights', () => {
  it('returns `count` values, all within [0, 1]', () => {
    const bars = waveformHeights('$evt:server', 28);
    expect(bars).toHaveLength(28);
    for (const b of bars) {
      expect(b).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(1);
    }
  });

  it('is deterministic for the same seed', () => {
    expect(waveformHeights('$abc:s', 20)).toEqual(waveformHeights('$abc:s', 20));
  });

  it('differs between seeds', () => {
    expect(waveformHeights('$abc:s', 20)).not.toEqual(waveformHeights('$xyz:s', 20));
  });

  it('keeps a visible floor and clamps count to >= 1', () => {
    for (const b of waveformHeights('$e:s', 30)) expect(b).toBeGreaterThanOrEqual(0.25);
    expect(waveformHeights('$e:s', 0)).toHaveLength(1);
  });
});
