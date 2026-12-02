import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { MAX_SMOOTH_TRIANGLES, smoothGeometry, smoothingSegments } from '../smooth-geometry';
import { bakeSurface, surfaceGeometry, surfaceRanges } from '../posed-surface';

function patch() {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1], 3));
  g.setAttribute('normal', g.getAttribute('position').clone());
  g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
  return g;
}

describe('normal-guided geometry subdivision', () => {
  it('curves a coarse sphere patch toward its surface and preserves its corners and UVs', () => {
    const source = patch();
    const result = smoothGeometry(source, 4);
    const p = result.getAttribute('position'); const uv = result.getAttribute('uv');
    expect(p.count).toBe(48);
    const v = new THREE.Vector3();
    let curvedError = 0, flatError = 0;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const b = uv.getX(i), c = uv.getY(i), a = 1 - b - c;
      curvedError += Math.abs(1 - v.length());
      flatError += Math.abs(1 - Math.hypot(a, b, c));
      if (a === 1 || b === 1 || c === 1) expect(v.distanceTo(new THREE.Vector3(a, b, c))).toBeLessThan(1e-6);
    }
    expect(curvedError).toBeLessThan(flatError * 0.5);
    expect(Array.from(source.getAttribute('position').array)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1]);
  });

  it('leaves flat faces planar, including sharp cube corners', () => {
    const cube = new THREE.BoxGeometry();
    const result = smoothGeometry(cube, 4);
    const p = result.getAttribute('position'); const n = result.getAttribute('normal');
    for (let i = 0; i < p.count; i++) {
      expect(p.getX(i) * n.getX(i) + p.getY(i) * n.getY(i) + p.getZ(i) * n.getZ(i)).toBeCloseTo(0.5, 6);
    }
  });

  it('keeps matching curved edges across split UVs and material groups', () => {
    const source = patch();
    source.setAttribute('position', new THREE.Float32BufferAttribute([1,0,0, 0,1,0, 0,0,1, 0,1,0, 1,0,0, 0,0,-1], 3));
    source.setAttribute('normal', source.getAttribute('position').clone());
    source.setAttribute('uv', new THREE.Float32BufferAttribute([0,0, 1,0, 0,1, 10,0, 11,0, 10,1], 2));
    source.addGroup(0, 3, 0); source.addGroup(3, 3, 1);
    const result = smoothGeometry(source, 4);
    expect(result.groups).toEqual([{start:0,count:48,materialIndex:0},{start:48,count:48,materialIndex:1}]);
    const p = result.getAttribute('position'); const uv = result.getAttribute('uv');
    const edge = (start: number) => {
      const values = new Set<string>();
      for (let i = start; i < start + 48; i++) if (uv.getY(i) === 0) values.add(`${p.getX(i)},${p.getY(i)},${p.getZ(i)}`);
      return [...values].sort();
    };
    expect(edge(0)).toEqual(edge(48));
    expect(uv.getX(48)).toBe(10);
    // A split normal keeps the crease on both tangent planes, without a crack.
    const normal = source.getAttribute('normal');
    normal.setXYZ(3, 0, 0, -1); normal.setXYZ(4, 0, 0, -1);
    const crease = smoothGeometry(source, 4);
    const cp = crease.getAttribute('position'); const cuv = crease.getAttribute('uv');
    const sides = [new Set<string>(), new Set<string>()];
    for (let i = 0; i < cp.count; i++) if (cuv.getY(i) === 0) {
      expect(cp.getZ(i)).toBeCloseTo(0, 6);
      sides[i < 48 ? 0 : 1].add(`${cp.getX(i)},${cp.getY(i)},${cp.getZ(i)}`);
    }
    expect([...sides[0]].sort()).toEqual([...sides[1]].sort());
  });

  it('has a reversible zero-strength result and caps subdivision by triangle count', () => {
    const source = patch();
    const off = smoothGeometry(source, 8, 0);
    expect(Array.from(off.getAttribute('position').array)).toEqual(Array.from(source.getAttribute('position').array));
    expect(smoothingSegments(MAX_SMOOTH_TRIANGLES, 8)).toBe(1);
    expect(smoothingSegments(MAX_SMOOTH_TRIANGLES / 16, 8)).toBe(4);
    expect(smoothingSegments(100, 8)).toBe(8);
  });

  it('handles degenerate triangles and zero normals without NaNs', () => {
    const source = new THREE.BufferGeometry();
    source.setAttribute('position', new THREE.Float32BufferAttribute(new Array(9).fill(0), 3));
    source.setAttribute('normal', new THREE.Float32BufferAttribute(new Array(9).fill(0), 3));
    const result = smoothGeometry(source, 4);
    for (const attr of Object.values(result.attributes)) expect(Array.from(attr.array).every(Number.isFinite)).toBe(true);
  });

  it('bakes the current skin pose and retains separate material groups and texture coordinates', () => {
    const source = patch();
    source.setAttribute('skinIndex', new THREE.Uint8BufferAttribute(new Uint8Array(12), 4));
    source.setAttribute('skinWeight', new THREE.Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4));
    const paint = new THREE.MeshBasicMaterial();
    const part = new THREE.SkinnedMesh(source, paint);
    const joint = new THREE.Bone();
    part.add(joint);
    part.bind(new THREE.Skeleton([joint]));
    joint.rotation.z = Math.PI / 2;
    joint.position.z = 2;
    const mirror = new THREE.Mesh(patch(), new THREE.MeshBasicMaterial());
    mirror.scale.x = -1;
    const scene = new THREE.Group().add(part, mirror);
    scene.updateMatrixWorld(true);

    const ranges = surfaceRanges(scene, new THREE.Layers());
    expect(ranges.map(range => range.material)).toEqual([paint, mirror.material]);
    const baked = surfaceGeometry(bakeSurface(ranges, 6));
    const p = baked.getAttribute('position'), n = baked.getAttribute('normal'), uv = baked.getAttribute('uv');
    expect(new THREE.Vector3().fromBufferAttribute(p, 0).distanceTo(new THREE.Vector3(0, 1, 2))).toBeLessThan(1e-6);
    expect(new THREE.Vector3().fromBufferAttribute(n, 0).distanceTo(new THREE.Vector3(0, 1, 0))).toBeLessThan(1e-6);
    expect(uv.getY(3)).toBe(1); // The mirrored part's corner order is reversed to preserve winding.
    const smoothed = smoothGeometry(baked, 2);
    expect(smoothed.groups).toEqual([{start: 0, count: 12, materialIndex: 0}, {start: 12, count: 12, materialIndex: 1}]);
    expect(smoothed.getAttribute('uv').count).toBe(24);
  });
});
