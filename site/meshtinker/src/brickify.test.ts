import { describe, expect, it } from 'vitest';
import { BoxGeometry, ClampToEdgeWrapping, Matrix3, Vector3 } from 'three';
import { brickGeometry } from './brick-geometry';
import { brickify, brickHeight, brickPitch, legoBrickColors, studHeight } from './brickify';
import { bounds, fromGeometry, weld } from './mesh';
import { operate } from './operations';
import { surfaceAppearance } from './surface-geometry';

describe('Brickify', () => {
  it('fills box layers exactly with whole rectangular footprints and alternate directions', () => {
    const source = fromGeometry(new BoxGeometry(64, 56, 64));
    const result = brickify(source, { studs: 8, palette: 'lego' }, []);
    expect(result.size).toEqual([8, 6, 8]);
    const used = new Set<string>();
    for (const { x, y, z, width, depth } of result.bricks) {
      expect(Math.min(width, depth)).toBeLessThanOrEqual(2);
      expect(Math.max(width, depth)).toBeLessThanOrEqual(4);
      for (let dz = 0; dz < depth; dz++) for (let dx = 0; dx < width; dx++) {
        const cell = `${x + dx},${y},${z + dz}`;
        expect(used.has(cell)).toBe(false);
        used.add(cell);
      }
    }
    expect(used.size).toBe(8 * 6 * 8);
    expect(result.bricks[0]).toMatchObject({ y: 0, width: 4, depth: 2 });
    expect(result.bricks.find(brick => brick.y === 1)).toMatchObject({ width: 2, depth: 4 });
  });

  it('samples a textured surface and can restrict the result to the LEGO colors', () => {
    const geometry = new BoxGeometry(64, 50, 64);
    const mesh = fromGeometry(geometry);
    const source = { ...mesh, appearance: surfaceAppearance(geometry, mesh.indices) };
    source.appearance.materials.fill(0);
    const materials = [{ color: [1, 1, 1] as [number, number, number], vertexColors: false, map: {
      pixels: Uint8ClampedArray.of(240, 13, 30, 255, 35, 85, 180, 255), width: 2, height: 1,
      channel: 0, matrix: new Matrix3().toArray(), wrapS: ClampToEdgeWrapping, wrapT: ClampToEdgeWrapping,
      flipY: false, srgb: true,
    } }];
    const colors = (palette: 'lego' | 'model') => new Set(brickify(source, { studs: 8, palette }, materials).bricks.map(brick => brick.color));
    expect(colors('model')).toEqual(new Set([0xf00d1e, 0x2355b4]));
    const lego = colors('lego');
    expect(lego.size).toBe(2);
    expect([...lego].every(color => (legoBrickColors as readonly number[]).includes(color))).toBe(true);
    expect(lego).not.toEqual(colors('model'));
    geometry.dispose();
  });

  it.each([[1, 1], [1, 3], [4, 2]])('makes a closed %i × %i brick with standard proportions', async (width, depth) => {
    const geometry = brickGeometry(width, depth);
    const mesh = weld(fromGeometry(geometry));
    const size = bounds(mesh).getSize(new Vector3());
    expect(size.x).toBeCloseTo(width * brickPitch - .2, 4);
    expect(size.y).toBeCloseTo(brickHeight + studHeight, 4);
    expect(size.z).toBeCloseTo(depth * brickPitch - .2, 4);
    expect(await operate(mesh, { kind: 'inspect' })).toMatchObject({ diagnostics: { solids: 1, open: 0, branching: 0 } });
    geometry.dispose();
  });
});
