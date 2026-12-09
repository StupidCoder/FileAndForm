import {Matrix4, BufferGeometry, Float32BufferAttribute, Vector2, Vector3} from 'three';
import {
  bandLength,
  bendStations,
  facePoint,
  foldedPoint,
  foldFrame,
  type FaceCorrection,
  type Bend,
} from './bends';
import {bounds} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';

type Vertex = {p: Vector3; uv: Vector2; normal: Vector3};

// Slice triangles in flat coordinates first; otherwise a large face would span the arc as a chord.
export function bendGeometry(
  source: BufferGeometry,
  b: Bend,
  t: number,
  veneer?: {front: boolean; paths: Paths; correction: FaceCorrection}
) {
  const pos = source.getAttribute('position'),
    uv = source.getAttribute('uv'),
    norm = source.getAttribute('normal');
  const axis = b.axis === 'X' ? 'x' : 'y',
    stations = bendStations(b, t);
  const buffer = new BufferGeometry(),
    positions: number[] = [],
    flatPoints: number[] = [],
    uvs: number[] = [],
    normals: number[] = [];
  const extent = veneer && bounds(veneer.paths);
  const frames = new Map<number, Matrix4>();
  function emit(v: Vertex) {
    const {p, normal: n} = v;
    let frame = frames.get(p[axis]);
    if (b.additional && !frame) {
      frame = foldFrame(b, t, p.x, p.y);
      frames.set(p[axis], frame);
    }
    const folded = frame ? p.clone().applyMatrix4(frame) : foldedPoint(p.x, p.y, p.z, b, t);
    flatPoints.push(p.x, p.y, p.z);
    positions.push(folded.x, folded.y, folded.z);
    if (frame) {
      const normal = n.clone().transformDirection(frame);
      normals.push(normal.x, normal.y, normal.z);
    } else {
      const dir = b.reverse ? -1 : 1;
      const arc = Math.min(bandLength(b, t), Math.max(0, (p[axis] - b.start) * dir));
      const a = (dir * Math.sign(b.angle) * arc) / (b.radius + t / 2);
      const along = n[axis] * Math.cos(a) - n.z * Math.sin(a),
        z = n[axis] * Math.sin(a) + n.z * Math.cos(a);
      normals.push(axis === 'x' ? along : n.x, axis === 'y' ? along : n.y, z);
    }
    if (extent && veneer) {
      const q = facePoint({X: p.x, Y: p.y}, b, t, veneer.front, veneer.correction);
      const u = (q.X - extent.x) / extent.w;
      uvs.push(veneer.front ? u : 1 - u, 1 - (q.Y - extent.y) / extent.h);
    } else uvs.push(v.uv.x, v.uv.y);
  }
  function triangleFan(r: Vertex[]) {
    for (let i = 1; i < r.length - 1; i++) {
      emit(r[0]);
      emit(r[i]);
      emit(r[i + 1]);
    }
  }
  for (const g of source.groups.length
    ? source.groups
    : [{start: 0, count: source.index?.count ?? pos.count, materialIndex: 0}]) {
    const start = positions.length / 3;
    for (let i = g.start; i < g.start + g.count; i += 3) {
      let ring = [0, 1, 2].map((j) => {
        const k = source.index?.getX(i + j) ?? i + j;
        return {
          p: new Vector3().fromBufferAttribute(pos, k),
          uv: new Vector2(uv.getX(k), uv.getY(k)),
          normal: new Vector3().fromBufferAttribute(norm, k),
        };
      });
      const lo = Math.min(...ring.map((v) => v.p[axis])),
        hi = Math.max(...ring.map((v) => v.p[axis]));
      for (const s of stations) {
        if (s <= lo || s >= hi) continue;
        const left: Vertex[] = [],
          right: Vertex[] = [];
        for (let j = 0; j < ring.length; j++) {
          const a = ring[j],
            c = ring[(j + 1) % ring.length],
            u = a.p[axis] - s,
            v = c.p[axis] - s;
          if (u <= 0) left.push(a);
          if (u >= 0) right.push(a);
          if (u * v < 0) {
            const f = u / (u - v);
            const cut = {
              p: a.p.clone().lerp(c.p, f),
              uv: a.uv.clone().lerp(c.uv, f),
              normal: a.normal.clone().lerp(c.normal, f),
            };
            cut.p[axis] = s;
            left.push(cut);
            right.push(cut);
          }
        }
        triangleFan(left);
        ring = right;
      }
      triangleFan(ring);
    }
    buffer.addGroup(start, positions.length / 3 - start, g.materialIndex);
  }
  buffer.setAttribute('blankPosition', new Float32BufferAttribute(flatPoints, 3));
  buffer.setAttribute('position', new Float32BufferAttribute(positions, 3));
  buffer.setAttribute('normal', new Float32BufferAttribute(normals, 3));
  buffer.setAttribute('uv', new Float32BufferAttribute(uvs, 2));
  source.dispose();
  return buffer;
}
