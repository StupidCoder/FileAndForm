import { describe, expect, it } from 'vitest';
import { BoxGeometry, ClampToEdgeWrapping, ExtrudeGeometry, Matrix3, Mesh, MeshBasicMaterial, Raycaster, Shape, Triangle, Vector3 } from 'three';
import { brickGeometry } from './brick-geometry';
import { brickify, brickHeight, brickPitch, legoBrickColors, studHeight, type Brick } from './brickify';
import { planBrickAssembly } from './brick-connections';
import { bounds, fromGeometry, weld } from './mesh';
import { operate } from './operations';
import { surfaceAppearance } from './surface-geometry';

describe('Brickify', () => {
  it('bridges the seam in the four-stud tower', () => {
    // The full model uses an eight-stud maximum dimension and a 4 × 4 base.
    const geometry = new BoxGeometry(32, 64, 32);
    const result = brickify(fromGeometry(geometry), { studs: 8, palette: 'lego', includeSlopes: false }, []);
    expect(result.bricks.filter(brick => brick.y === 0)).toEqual([
      expect.objectContaining({ width: 4, depth: 2 }), expect.objectContaining({ width: 4, depth: 2 }),
    ]);
    expect(result.bricks.filter(brick => brick.y === 1)).toEqual([
      expect.objectContaining({ width: 2, depth: 4 }), expect.objectContaining({ width: 2, depth: 4 }),
    ]);
    expect(result.assembly).toMatchObject({ groups: 1, blocked: 0 });
    geometry.dispose();
  });

  it.each(['slope', 'inverted'] as const)('uses the %s where it fits a slanted surface', shape => {
    const points = shape === 'slope' ? [[0, 0], [16, 0], [16, 11.2], [8, 19.2], [0, 19.2]] :
      [[0, 0], [8, 0], [16, 8], [16, 19.2], [0, 19.2]];
    const outline = new Shape();
    outline.moveTo(points[0][0], points[0][1]);
    for (const [x, y] of points.slice(1)) outline.lineTo(x, y);
    outline.closePath();
    const geometry = new ExtrudeGeometry(outline, { depth: 64, bevelEnabled: false }).rotateY(Math.PI / 2);
    const mesh = fromGeometry(geometry);
    const result = brickify(mesh, { studs: 8, palette: 'lego', includeSlopes: true }, []);
    expect(result.bricks.some(brick => brick.shape === shape)).toBe(true);
    expect(brickify(mesh, { studs: 8, palette: 'lego', includeSlopes: false }, []).bricks.every(brick => !brick.shape)).toBe(true);
    geometry.dispose();
  });

  it.each(['slope', 'inverted'] as const)('exports the %s as a closed solid with the expected stud rows', async shape => {
    const geometry = brickGeometry(2, 2, false, shape);
    const mesh = weld(fromGeometry(geometry));
    expect(await operate(mesh, { kind: 'inspect' })).toMatchObject({ diagnostics: { solids: 1, open: 0, branching: 0 } });
    const plastic = new MeshBasicMaterial();
    const piece = new Mesh(geometry, plastic);
    const ray = new Raycaster(new Vector3(4, 20, 4), new Vector3(0, -1, 0));
    expect(ray.intersectObject(piece)[0].point.y).toBeCloseTo(shape === 'slope' ? 5.55 : brickHeight + studHeight, 1);
    geometry.dispose();
    plastic.dispose();
  });

  it.each([false, true])('recesses both studs under an inverted slope when detailed undersides are %s', async detailed => {
    const geometry = brickGeometry(2, 2, detailed, 'inverted');
    const material = new MeshBasicMaterial();
    const piece = new Mesh(geometry, material);
    const ray = new Raycaster(new Vector3(0, -1, 2), new Vector3(0, 1, 0));
    const surfaceHeight = (x: number) => {
      ray.ray.origin.x = x;
      return ray.intersectObject(piece)[0].point.y;
    };
    const slopeHeight = surfaceHeight(0);
    expect(slopeHeight).toBeCloseTo(2 * brickPitch / (brickPitch - .1));
    for (const x of [-brickPitch / 2, brickPitch / 2]) expect(surfaceHeight(x)).toBeGreaterThan(slopeHeight + .3);
    expect(await operate(weld(fromGeometry(geometry)), { kind: 'issues' })).toMatchObject({
      report: { issues: [], inward: false, intersectionsChecked: true },
    });
    geometry.dispose();
    material.dispose();
  });

  it('plans an inverted slope from underneath once the piece above it has been placed', () => {
    const bricks: Brick[] = [
      { x: 0, y: 0, z: 0, width: 2, depth: 4, color: 0 },
      { x: 0, y: 1, z: 0, width: 4, depth: 2, color: 0 },
      { x: 2, y: 0, z: 0, width: 2, depth: 2, color: 0, shape: 'inverted' },
    ];
    expect(planBrickAssembly({ bricks, size: [4, 2, 4] })).toEqual({ groups: 1, blocked: 0, steps: [
      { piece: 0, direction: 'base' }, { piece: 1, direction: 'above' }, { piece: 2, direction: 'below' },
    ] });
  });

  it('tries another starting point when building bottom-up blocks an insertion', () => {
    const bricks: Brick[] = [
      { x: 0, y: 0, z: 0, width: 2, depth: 4, color: 0 },
      { x: 0, y: 1, z: 0, width: 1, depth: 2, color: 0 },
      { x: 0, y: 2, z: 0, width: 3, depth: 2, color: 0 },
      { x: 1, y: 1, z: 0, width: 2, depth: 2, color: 0, shape: 'inverted', turn: 3 },
    ];
    const result = planBrickAssembly({ bricks, size: [3, 3, 4] });
    expect(result).toMatchObject({ groups: 1, blocked: 0 });
    expect(result.steps[0].piece).not.toBe(0);
  });

  it('reports the two separate stacks when a tower repeats the same seam', () => {
    const bricks: Brick[] = [0, 1].flatMap(y => [0, 2].map(z => ({ x: 0, y, z, width: 4, depth: 2, color: 0 })));
    expect(planBrickAssembly({ bricks, size: [4, 2, 4] })).toMatchObject({ groups: 2, blocked: 0 });
  });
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
