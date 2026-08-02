import {
  extForVideoMimetype,
  formatDuration,
  isVideoMimetype,
  mimetypeForFilename,
  shouldCompressVideo,
  sizeCapLabel,
  VIDEO_COMPRESS_THRESHOLD_BYTES,
  VIDEO_MAX_BYTES,
  withinSizeCap,
} from './videoMeta';

describe('formatDuration', () => {
  it('formats sub-minute and minute durations as m:ss', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(5_000)).toBe('0:05');
    expect(formatDuration(83_000)).toBe('1:23');
    expect(formatDuration(600_000)).toBe('10:00');
  });

  it('adds an hours field past 60 minutes', () => {
    expect(formatDuration(3_600_000)).toBe('1:00:00');
    expect(formatDuration(3_661_000)).toBe('1:01:01');
  });

  it('clamps negative / NaN to 0:00', () => {
    expect(formatDuration(-10)).toBe('0:00');
    expect(formatDuration(NaN)).toBe('0:00');
  });
});

describe('withinSizeCap', () => {
  it('accepts sizes up to the cap and rejects above / non-positive', () => {
    expect(withinSizeCap(1)).toBe(true);
    expect(withinSizeCap(VIDEO_MAX_BYTES)).toBe(true);
    expect(withinSizeCap(VIDEO_MAX_BYTES + 1)).toBe(false);
    expect(withinSizeCap(0)).toBe(false);
    expect(withinSizeCap(-5)).toBe(false);
  });

  it('labels the cap in MB', () => {
    expect(sizeCapLabel()).toBe('50 MB');
  });
});

describe('shouldCompressVideo', () => {
  it('transcodes only clips above the threshold', () => {
    expect(shouldCompressVideo(VIDEO_COMPRESS_THRESHOLD_BYTES + 1)).toBe(true);
    expect(shouldCompressVideo(VIDEO_COMPRESS_THRESHOLD_BYTES)).toBe(false);
    expect(shouldCompressVideo(VIDEO_COMPRESS_THRESHOLD_BYTES - 1)).toBe(false);
    expect(shouldCompressVideo(0)).toBe(false);
  });
});

describe('isVideoMimetype', () => {
  it('detects video/* case-insensitively', () => {
    expect(isVideoMimetype('video/mp4')).toBe(true);
    expect(isVideoMimetype('VIDEO/QUICKTIME')).toBe(true);
    expect(isVideoMimetype('image/jpeg')).toBe(false);
    expect(isVideoMimetype(undefined)).toBe(false);
    expect(isVideoMimetype(null)).toBe(false);
  });
});

describe('mimetype <-> filename', () => {
  it('maps common extensions to mimetypes, else fallback', () => {
    expect(mimetypeForFilename('IMG_1234.MOV', 'video/mp4')).toBe('video/quicktime');
    expect(mimetypeForFilename('clip.mp4', 'video/mp4')).toBe('video/mp4');
    expect(mimetypeForFilename('a.webm', 'video/mp4')).toBe('video/webm');
    expect(mimetypeForFilename('noext', 'video/mp4')).toBe('video/mp4');
    expect(mimetypeForFilename(undefined, 'video/mp4')).toBe('video/mp4');
  });

  it('picks a temp-file extension for a mimetype', () => {
    expect(extForVideoMimetype('video/quicktime')).toBe('mov');
    expect(extForVideoMimetype('video/mp4')).toBe('mp4');
    expect(extForVideoMimetype('video/unknown')).toBe('mp4');
  });
});
