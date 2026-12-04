import { describe, expect, it } from 'vitest';
import { BoxGeometry, ClampToEdgeWrapping, Matrix3, Mesh, MeshBasicMaterial, Raycaster, Triangle, Vector3 } from 'three';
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

  it.each([[1, 1], [1, 2], [2, 1], [1, 3], [3, 1], [1, 4], [4, 1], [2, 2], [2, 3], [3, 2], [2, 4], [4, 2]])(
    'keeps the detailed %i × %i brick closed and in the same footprint', async (width, depth) => {
      const detailed = brickGeometry(width, depth, true);
      const simple = brickGeometry(width, depth);
      const mesh = weld(fromGeometry(detailed));
      expect(await operate(mesh, { kind: 'inspect' })).toMatchObject({ diagnostics: { solids: 1, open: 0, branching: 0 } });
      const actual = bounds(mesh).getSize(new Vector3());
      expect(actual.distanceTo(bounds(fromGeometry(simple)).getSize(new Vector3()))).toBeLessThan(1e-5);
      simple.dispose();
      detailed.dispose();
    });

  it('models recess depth, tube bores, pegs and the center brace at their respective heights', () => {
    const material = new MeshBasicMaterial();
    const simple = new Mesh(brickGeometry(4, 2), material);
    const detailed = new Mesh(brickGeometry(4, 2, true), material);
    const narrow = new Mesh(brickGeometry(2, 1, true), material);
    const ray = new Raycaster(new Vector3(), new Vector3(0, 1, 0));
    function undersideHeight(mesh: Mesh, x: number, z: number) {
      ray.ray.origin.set(x, -1, z);
      return ray.intersectObject(mesh)[0]?.point.y;
    }
    expect(undersideHeight(simple, 0, 0)).toBeCloseTo(8.6, 5);
    for (const center of [-8, 0, 8]) {
      expect(undersideHeight(detailed, center, 0)).toBeCloseTo(8.6, 5);
      expect(undersideHeight(detailed, center + 2.8, 0)).toBeCloseTo(0, 5);
    }
    expect(undersideHeight(detailed, 0, 5)).toBeCloseTo(2.3, 5);
    expect(undersideHeight(detailed, 4, 4)).toBeCloseTo(10.3, 5);
    expect(undersideHeight(narrow, 0, 0)).toBeCloseTo(0, 5);
    expect(undersideHeight(narrow, 4, 0)).toBeCloseTo(8, 5);
    for (const mesh of [simple, detailed, narrow]) mesh.geometry.dispose();
    material.dispose();
  });

  it('keeps brick faces and stud caps flat while shading the stud walls radially', () => {
    const geometry = brickGeometry(1, 1);
    const positions = geometry.getAttribute('position');
    const normals = geometry.getAttribute('normal');
    const triangle = new Triangle(), expected = new Vector3(), actual = new Vector3();
    let capTriangles = 0, wallTriangles = 0, bodyTriangles = 0;
    for (let i = 0; i < positions.count; i += 3) {
      triangle.a.fromBufferAttribute(positions, i);
      triangle.b.fromBufferAttribute(positions, i + 1);
      triangle.c.fromBufferAttribute(positions, i + 2);
      const top = Math.max(triangle.a.y, triangle.b.y, triangle.c.y);
      const bottom = Math.min(triangle.a.y, triangle.b.y, triangle.c.y);
      const isBody = top <= brickHeight + 1e-5;
      const isCap = bottom >= brickHeight + studHeight - 1e-5;
      if (isBody || isCap) {
        if (isBody) bodyTriangles++;
        if (isCap) capTriangles++;
        triangle.getNormal(expected);
      } else if (top < brickHeight + studHeight - 1e-5) wallTriangles++;

      for (let corner = i; corner < i + 3; corner++) {
        if (!isBody && !isCap) {
          expected.set(positions.getX(corner), 0, positions.getZ(corner)).normalize();
          if (top >= brickHeight + studHeight - 1e-5) expected.setY(1).normalize();
        }
        expect(actual.fromBufferAttribute(normals, corner).distanceTo(expected)).toBeLessThan(1e-6);
      }
    }
    expect(bodyTriangles).toBeGreaterThan(0);
    expect(capTriangles).toBeGreaterThan(0);
    expect(wallTriangles).toBeGreaterThan(0);
    geometry.dispose();
  });
});
