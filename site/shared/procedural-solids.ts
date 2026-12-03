import { BufferGeometry, Float32BufferAttribute } from 'three';

const tau = 2 * Math.PI;
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (t: number) => {
  const u = Math.min(1, Math.max(0, t));
  return u * u * (3 - 2 * u);
};

export function indexedSolid(vertices: number[], triangles: number[]) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new Float32BufferAttribute(vertices, 3));
  geometry.setIndex(triangles);
  geometry.computeVertexNormals();
  return geometry;
}

// Each ring is counterclockwise in its 2D coordinate plane. Use the same
// oriented strip for outside walls, inside walls and annular caps.
function strip(triangles: number[], a: number, b: number, count: number) {
  for (let i = 0; i < count; i++) {
    const j = (i + 1) % count;
    triangles.push(a + i, a + j, b + j, a + i, b + j, b + i);
  }
}

function cap(triangles: number[], ring: number, center: number, count: number, reverse = false) {
  for (let i = 0; i < count; i++) {
    const a = ring + i, b = ring + (i + 1) % count;
    triangles.push(center, reverse ? b : a, reverse ? a : b);
  }
}

export function rosette(p: { petals: number; petalRings: number; petalDepth: number; centerSize: number; petalTwist: number }) {
  const petals = Math.round(p.petals), rings = Math.round(p.petalRings);
  const angles = petals * 24, levels = rings * 18 + 10;
  const centerSize = p.centerSize / 100;
  const vertices = [0, .37 * p.petalDepth / 100, 0], triangles: number[] = [];
  for (let ring = 1; ring <= levels; ring++) {
    const u = ring / levels;
    for (let i = 0; i < angles; i++) {
      const a = tau * i / angles;
      const twist = p.petalTwist * Math.PI / 180;
      const edge = .5 * (.91 + .09 * Math.cos(petals * (a - twist)));
      const s = Math.max(0, (u - centerSize) / (1 - centerSize)) * rings;
      const petal = Math.abs(Math.sin(Math.PI * s)) ** 1.3;
      const crown = (.5 + .5 * Math.cos(petals * (a - twist * u) + Math.floor(s) * Math.PI)) ** 1.2;
      const center = 1 - smooth(u / centerSize);
      const height = p.petalDepth / 100 * (.12 + .25 * center + .83 * petal * (.15 + .85 * crown));
      vertices.push(Math.cos(a) * u * edge, height, -Math.sin(a) * u * edge);
    }
    if (ring === 1) cap(triangles, 1, 0, angles);
    else strip(triangles, 1 + (ring - 1) * angles, 1 + (ring - 2) * angles, angles);
  }
  const perimeter = 1 + (levels - 1) * angles;
  const bottom = vertices.length / 3;
  for (let i = perimeter; i < perimeter + angles; i++) vertices.push(vertices[i * 3], 0, vertices[i * 3 + 2]);
  // The angle parameter runs counterclockwise when viewed from above.
  strip(triangles, bottom, perimeter, angles);
  vertices.push(0, 0, 0);
  cap(triangles, bottom, bottom + angles, angles, true);
  return indexedSolid(vertices, triangles);
}

export function twistedLoft(p: { profileSides: number; profileRoundness: number; loftTwist: number;
  loftTaper: number; loftHeight: number; loftWall: number }) {
  const sides = Math.round(p.profileSides), around = sides * 24, levels = 64;
  const wall = p.loftWall / 100;
  const vertices: number[] = [], triangles: number[] = [];
  const sector = tau / sides;
  const roundness = p.profileRoundness / 100, roundWidth = roundness * sector / 2;
  function rings(inset: number) {
    for (let level = 0; level <= levels; level++) {
      const t = level / levels;
      for (let i = 0; i < around; i++) {
        const a = i * tau / around;
        const phase = a % sector;
        const cornerDistance = Math.min(phase, sector - phase);
        const rounded = cornerDistance < roundWidth ? .5 * (roundWidth + cornerDistance ** 2 / roundWidth) : cornerDistance;
        const radius = mix(Math.cos(sector / 2) / Math.cos(rounded - sector / 2), 1, roundness);
        const r = radius * (1 - inset) * .5 * mix(1, p.loftTaper / 100, t);
        const angle = a + t * p.loftTwist * Math.PI / 180;
        vertices.push(r * Math.cos(angle), p.loftHeight / 100 * t, -r * Math.sin(angle));
      }
    }
  }
  rings(0);
  const top = levels * around, inner = vertices.length / 3;
  for (let i = 0; i < top; i += around) strip(triangles, i, i + around, around);
  if (wall > 0) {
    rings(wall);
    for (let i = inner; i < inner + top; i += around) strip(triangles, i + around, i, around);
    strip(triangles, inner, 0, around);
    strip(triangles, top, inner + top, around);
  } else {
    vertices.push(0, 0, 0, 0, p.loftHeight / 100, 0);
    cap(triangles, 0, inner, around, true);
    cap(triangles, top, inner + 1, around);
  }
  return indexedSolid(vertices, triangles);
}

function noise(x: number, y: number, seed: number) {
  const i = Math.floor(x), j = Math.floor(y);
  const sample = (a: number, b: number) => {
    let value = Math.imul(a, 0x9e3779b1) ^ Math.imul(b, 0x85ebca77) ^ Math.imul(seed + 1, 0xc2b2ae3d);
    value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
    return ((value ^ (value >>> 15)) >>> 0) / 0x100000000;
  };
  const u = smooth(x - i), v = smooth(y - j);
  return mix(mix(sample(i, j), sample(i + 1, j), u), mix(sample(i, j + 1), sample(i + 1, j + 1), u), v);
}

export function terrainTile(p: { terrainSeed: number; peaks: number; terrainHeight: number; ridgeStrength: number; edgeFalloff: number }) {
  const resolution = 88, side = resolution + 1, seed = Math.round(p.terrainSeed);
  const vertices: number[] = [], triangles: number[] = [];
  const count = Math.round(p.peaks);
  const phase = tau * noise(0, 0, seed);
  const peaks = Array.from({ length: count }, (_, i) => {
    const angle = phase + i * Math.PI * (3 - Math.sqrt(5)) + noise(i + 7, 0, seed) * .55;
    const radius = count === 1 ? .10 : .36 * Math.sqrt((i + .5) / count);
    return {
      x: .5 + radius * Math.cos(angle), z: .5 + radius * Math.sin(angle),
      height: mix(.65, 1, noise(i + 1, 3, seed)),
      width: mix(.15, .24, noise(i + 1, 4, seed)),
    };
  });
  for (let row = 0; row <= resolution; row++) for (let column = 0; column <= resolution; column++) {
    const x = column / resolution, z = row / resolution;
    const hills = peaks.map(peak => peak.height * Math.exp(-((x - peak.x) ** 2 + (z - peak.z) ** 2) / peak.width ** 2));
    const ridges = 1 - Math.abs(2 * noise(x * 13, z * 13, seed) - 1);
    const fade = mix(1, smooth(Math.min(x, 1 - x, z, 1 - z) / .20), p.edgeFalloff / 100);
    const h = Math.max(...hills) * mix(1, .56 + .5 * ridges, p.ridgeStrength / 100);
    vertices.push(x - .5, .04 + h * fade * p.terrainHeight / 100, z - .5);
    if (row && column) {
      const end = row * side + column;
      triangles.push(end - side - 1, end - 1, end, end - side - 1, end, end - side);
    }
  }
  const edge: number[] = [];
  for (let i = 0; i < resolution; i++) edge.push(i);
  for (let i = 0; i < resolution; i++) edge.push(i * side + resolution);
  for (let i = resolution; i > 0; i--) edge.push(resolution * side + i);
  for (let i = resolution; i > 0; i--) edge.push(i * side);
  const bottom = vertices.length / 3;
  for (const index of edge) vertices.push(vertices[index * 3], 0, vertices[index * 3 + 2]);
  vertices.push(0, 0, 0);
  for (let i = 0; i < edge.length; i++) {
    const j = (i + 1) % edge.length;
    triangles.push(edge[i], edge[j], bottom + j, edge[i], bottom + j, bottom + i, bottom + edge.length, bottom + i, bottom + j);
  }
  return indexedSolid(vertices, triangles);
}

export function spiralShell(p: { shellTurns: number; shellGrowth: number; shellRibs: number; ribDepth: number }) {
  const around = 32, steps = 280, growth = p.shellGrowth / 100;
  const width = (1 - Math.exp(-tau * growth)) * .39;
  const vertices: number[] = [], triangles: number[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps, angle = tau * p.shellTurns * t;
    const radius = .43 * Math.exp(growth * (angle - tau * p.shellTurns));
    const rib = Math.cos(tau * Math.round(p.shellRibs) * t);
    const cross = radius * width * (p.shellRibs ? 1 + p.ribDepth / 100 * .48 * rib : 1);
    const x = Math.cos(angle), y = Math.sin(angle);
    const tilt = Math.atan(growth);
    for (let j = 0; j < around; j++) {
      const a = tau * j / around;
      const side = cross * Math.cos(a);
      vertices.push(radius * x + Math.cos(angle - tilt) * side,
        radius * y + Math.sin(angle - tilt) * side, cross * 1.14 * Math.sin(a));
    }
    if (i) strip(triangles, i * around, (i - 1) * around, around);
  }
  const start = vertices.length / 3;
  const tipRadius = .43 * Math.exp(-growth * tau * p.shellTurns);
  const end = tau * p.shellTurns;
  vertices.push(tipRadius, 0, 0, .43 * Math.cos(end), .43 * Math.sin(end), 0);
  cap(triangles, 0, start, around);
  cap(triangles, steps * around, start + 1, around, true);
  return indexedSolid(vertices, triangles);
}
