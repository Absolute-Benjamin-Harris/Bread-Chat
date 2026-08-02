// Regenerate the Android adaptive-icon source assets from the brand icon
// (assets/icon.png = white bread on black). The old android-icon-foreground was a
// leftover blue chevron and the background was a design-guide template, so modern
// Android (adaptive icons, API 26+) showed a chevron on guide lines instead of the
// bread. We key the black out of icon.png to get a white bread on transparency,
// scale it into the adaptive safe zone, and pair it with a solid black background.
const path = require('path');
const Jimp = require('jimp-compact');

const SIZE = 1024;
// Keep the logo well within the adaptive safe zone. The full 108dp layer only
// guarantees the centre ~66dp circle is visible (~0.61); masks like Samsung's
// squircle clip the corners, so the wide loaf was getting cut at 0.66. Scaling the
// content box to 0.55 leaves margin on every mask shape.
const CONTENT = Math.round(SIZE * 0.48);
const ASSETS = path.join(__dirname, '..', 'assets');

(async () => {
  const src = await Jimp.read(path.join(ASSETS, 'icon.png'));

  // Black background -> transparent, everything -> white with a luminance-driven
  // alpha so the bread's anti-aliased edges stay feathered (and the corner
  // watermark, being near-black, disappears).
  src.scan(0, 0, src.bitmap.width, src.bitmap.height, (x, y, idx) => {
    const d = src.bitmap.data;
    const lum = (d[idx] + d[idx + 1] + d[idx + 2]) / 3;
    d[idx] = 255;
    d[idx + 1] = 255;
    d[idx + 2] = 255;
    // Alpha follows luminance so the bread's edges stay feathered; a small floor
    // drops the near-black background and the corner watermark entirely.
    d[idx + 3] = lum < 55 ? 0 : Math.round(Math.min(255, lum));
  });

  src.autocrop(); // trim the transparent border down to the bread's bounds
  src.scaleToFit(CONTENT, CONTENT);

  const fg = new Jimp(SIZE, SIZE, 0x00000000);
  fg.composite(src, Math.round((SIZE - src.bitmap.width) / 2), Math.round((SIZE - src.bitmap.height) / 2));

  await fg.writeAsync(path.join(ASSETS, 'android-icon-foreground.png'));
  // The monochrome (themed-icon) layer is the same white silhouette; the OS tints it.
  await fg.clone().writeAsync(path.join(ASSETS, 'android-icon-monochrome.png'));

  console.log('wrote android-icon-foreground.png + android-icon-monochrome.png');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
