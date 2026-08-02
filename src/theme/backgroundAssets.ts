// Pattern-tile image sources for chat backgrounds. Metro needs static require()
// paths, so the id → asset map is literal here and shared by the renderer
// (ChatBackground) and the picker (CustomiseScreen).
export const PATTERN_SOURCES: Record<string, ReturnType<typeof require>> = {
  dots: require('../../assets/textures/dot-grid.png'),
  grid: require('../../assets/textures/grid.png'),
  diagonal: require('../../assets/textures/diagonal.png'),
  waves: require('../../assets/textures/waves.png'),
  cross: require('../../assets/textures/cross.png'),
  halftone: require('../../assets/textures/halftone.png'),
};

export function patternSource(id: string): ReturnType<typeof require> {
  return PATTERN_SOURCES[id] ?? PATTERN_SOURCES.dots;
}

// Vertical alpha gradient of bg0 (opaque top → transparent bottom), stretched over
// a photo background's fade region so the blend is smooth (no banding). Flip it
// vertically for the bottom edge.
export const FADE_GRADIENT = require('../../assets/textures/fade.png');
