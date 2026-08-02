import { centerSquareRect } from './photoRender';

describe('centerSquareRect', () => {
  it('returns the whole image when already square', () => {
    expect(centerSquareRect(500, 500)).toEqual({ originX: 0, originY: 0, side: 500 });
  });

  it('crops the wider side of a landscape image, centred', () => {
    expect(centerSquareRect(800, 600)).toEqual({ originX: 100, originY: 0, side: 600 });
  });

  it('crops the taller side of a portrait image, centred', () => {
    expect(centerSquareRect(600, 800)).toEqual({ originX: 0, originY: 100, side: 600 });
  });

  it('rounds an odd offset to a whole pixel', () => {
    expect(centerSquareRect(801, 600)).toEqual({ originX: 101, originY: 0, side: 600 });
  });
});
