import {interferences} from './interference';
import {Matrix4, Vector3} from 'three';
import {
  boolean,
  bounds,
  circle,
  components,
  mountingTab,
  offset,
  pathData,
  rect,
  transform,
} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';

export const finishes = {Birch: '#e5c592', Pine: '#648978', Cherry: '#c08458', Walnut: '#836149', Snow: '#eae2cd'};
export interface Part {
  id: string;
  name: string;
  paths: Paths;
  width: number;
  height: number;
  stock: keyof typeof finishes;
  thickness: number;
  parent: string | null;
  face: 1 | -1;
  u: number;
  v: number;
  angle: number;
  tabWidth: number;
  tabOffset: number;
}
export interface Project {
  version: 1;
  parts: Part[];
  allowance: number;
}
export const movePaths = (paths: Paths, x: number, y: number, rotation = 0) => transform(paths, {x, y, rotation});

export function makePart(name: string, paths: Paths, width: number, height: number, parent: string | null): Part {
  return {
    id: crypto.randomUUID(),
    name,
    paths,
    width,
    height,
    parent,
    face: 1,
    stock: 'Birch',
    thickness: 3,
    angle: 0,
    u: 0,
    v: 0,
    tabWidth: Math.max(1, Math.min(12, width / 3)),
    tabOffset: 0,
  };
}
export function example(kind: 'Village' | 'Organizer' | 'Empty base'): Project {
  const box = kind === 'Organizer';
  const base = makePart('Base', [box ? rect(-1, -1, 2, 2) : circle(1)], box ? 140 : 160, box ? 92 : 88, null);
  const parts = [base];
  function add(
    name: string,
    paths: Paths,
    w: number,
    h: number,
    u: number,
    v: number,
    angle: number,
    stock: Part['stock']
  ) {
    parts.push({...makePart(name, paths, w, h, base.id), u, v, angle, stock});
  }
  if (box) {
    for (const [name, w, u, v, angle] of [
      ['Back wall', 124, 0, -38, 0],
      ['Left wall', 73, -60.5, 0, 90],
      ['Right wall', 73, 60.5, 0, 90],
      ['Front wall', 124, 0, 38, 0],
      ['Divider', 73, 0, 0, 90],
    ] as const)
      add(name, [rect(0, 0, 1, 1)], w, name === 'Front wall' ? 23 : 38, u, v, angle, 'Birch');
  } else if (kind === 'Village') {
    const polygon = (coords: number[][]) => coords.map(([X, Y]) => ({X, Y}));
    const fir = [
      polygon([
        [0, 0],
        [12, 17],
        [7, 16],
        [17, 30],
        [10, 28],
        [22, 44],
        [4, 43],
        [4, 50],
        [-4, 50],
        [-4, 43],
        [-22, 44],
        [-10, 28],
        [-17, 30],
        [-7, 16],
        [-12, 17],
      ]),
    ];
    add('Tall fir', fir, 45, 70, -42, -12, -14, 'Pine');
    add('Small fir', fir, 33, 48, 44, -15, 17, 'Pine');
    const cottage = boolean(
      [
        polygon([
          [-22, 0],
          [-22, -29],
          [-27, -29],
          [-1, -52],
          [13, -40],
          [13, -49],
          [19, -49],
          [19, -35],
          [26, -29],
          [22, -29],
          [22, 0],
        ]),
      ],
      [rect(-15, -27, 6, 6), rect(-7, -27, 6, 6), rect(-15, -19, 6, 6), rect(-7, -19, 6, 6), rect(8, -18, 8, 19)],
      'difference'
    );
    add('Cottage', cottage, 52, 50, 0, -4, -5, 'Cherry');
    const snowman = boolean([
      circle(12, 0, 20),
      circle(8.5, 0, 4),
      rect(-10, -5, 20, 2.7),
      rect(-6, -12, 12, 8),
      rect(-8, 29, 16, 3),
    ]);
    add(
      'Snowman',
      boolean(
        snowman,
        [circle(1.1, -3, 2), circle(1.1, 3, 2), circle(1.2, 0, 17), circle(1.2, 0, 23)],
        'difference'
      ),
      19,
      32,
      -19,
      20,
      6,
      'Snow'
    );
  }
  return {version: 1, parts, allowance: 0};
}

export function descendants(parts: Part[], id: string) {
  const found = new Set([id]);
  for (const parent of found) for (const p of parts) if (p.parent === parent) found.add(p.id);
  return found;
}

export function readProject(text: string): Project {
  if (text.length > 4_000_000) throw Error('Invalid scene file.');
  const p: Project = JSON.parse(text);
  const num = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max;
  if (
    p?.version !== 1 ||
    !num(p.allowance, -0.4, 2) ||
    !Array.isArray(p.parts) ||
    !p.parts.length ||
    p.parts.length > 60
  )
    throw Error('Invalid scene file.');
  for (const q of p.parts) {
    if (
      !q ||
      typeof q.id !== 'string' ||
      typeof q.name !== 'string' ||
      q.name.length > 100 ||
      !Object.hasOwn(finishes, q.stock) ||
      !num(q.thickness, 0.5, 20) ||
      !num(q.width, 1, 600) ||
      !num(q.height, 1, 600) ||
      !num(q.u, -600, 600) ||
      !num(q.v, -600, 600) ||
      !num(q.angle, -360, 360) ||
      !num(q.tabWidth, 1, 200) ||
      !num(q.tabOffset, -300, 300) ||
      ![1, -1].includes(q.face) ||
      !Array.isArray(q.paths) ||
      !q.paths.length ||
      q.paths.flat().length > 20000 ||
      !q.paths.every(
        (r) =>
          Array.isArray(r) &&
          r.length >= 3 &&
          r.every((v) => v && num(v.X, -10000, 10000) && num(v.Y, -10000, 10000))
      )
    )
      throw Error('Invalid scene file.');
    const b = bounds(q.paths);
    if (!b.w || !b.h) throw Error('Invalid scene file.');
  }
  const roots = p.parts.filter((q) => q.parent === null);
  if (roots.length !== 1 || descendants(p.parts, roots[0].id).size !== p.parts.length)
    throw Error('Invalid scene file.');
  return p;
}

export function outline(p: Part) {
  const b = bounds(p.paths);
  return p.paths.map((r) =>
    r.map((v) => ({
      X: ((v.X - b.x) / b.w - 0.5) * p.width,
      Y: ((v.Y - b.y) / b.h - (p.parent === null ? 0.5 : 1)) * p.height,
    }))
  );
}
function mountMatrix(p: Part, parent: Part) {
  const a = (p.angle * Math.PI) / 180,
    x = new Vector3(Math.cos(a), Math.sin(a), 0);
  const y = new Vector3(0, 0, p.face),
    z = x.clone().cross(y);
  const at = new Vector3(p.u, p.v, p.face === 1 ? -parent.thickness : 0).addScaledVector(z, p.thickness / 2);
  return new Matrix4().makeBasis(x, y, z).setPosition(at);
}
export function compile(project: Project) {
  const pieces = project.parts.map((part) => ({
    part,
    paths: outline(part),
    slots: [] as Paths[],
    world: new Matrix4(),
  }));
  const byId = new Map(pieces.map((p) => [p.part.id, p]));
  const root = pieces.find((p) => p.part.parent === null)!;
  root.world.makeRotationX(Math.PI / 2);
  const issues: {id: string; message: string; other?: string}[] = [];
  function attach(parent: typeof root) {
    for (const child of pieces.filter((q) => q.part.parent === parent.part.id)) {
      const p = child.part;
      child.world.multiplyMatrices(parent.world, mountMatrix(p, parent.part));
      const {tab, tabX} = mountingTab(child.paths, 0, p.tabOffset, p.tabWidth, parent.part.thickness);
      if (!tab.length) issues.push({id: p.id, message: 'Move the tab under the part.'});
      child.paths = boolean(child.paths, tab);
      const width = p.thickness + project.allowance;
      const slot = movePaths([rect(tabX - p.tabWidth / 2, -width / 2, p.tabWidth, width)], p.u, p.v, p.angle);
      if (boolean(offset(slot, 0.01), outline(parent.part), 'difference').length)
        issues.push({id: p.id, message: 'Move the slot inside the support.'});
      if (parent.slots.some((other) => boolean(offset(slot, 0.01), other, 'intersection').length))
        issues.push({id: p.id, message: 'Two slots overlap on this support.'});
      parent.slots.push(slot);
      attach(child);
    }
    parent.paths = boolean(parent.paths, parent.slots.flat(), 'difference');
    if (components(parent.paths).length !== 1)
      issues.push({id: parent.part.id, message: 'The cut leaves separate pieces.'});
  }
  attach(root);
  for (const hit of interferences(pieces))
    issues.push({id: hit.a, other: hit.b, message: 'Intersects {other}. Move or rotate one part.'});
  return {pieces, byId, issues};
}
export type Scene = ReturnType<typeof compile>;

export function cutSheets(scene: Scene) {
  const stocks = new Map<string, typeof scene.pieces>();
  for (const p of scene.pieces) {
    const key = p.part.stock + ' · ' + p.part.thickness + ' mm';
    if (!stocks.has(key)) stocks.set(key, []);
    stocks.get(key)!.push(p);
  }
  let x = 5,
    maxY = 0;
  const sheets = [...stocks].map(([stock, pieces]) => {
    const start = x;
    let y = 8,
      w = 0;
    const items = pieces.map(({part, paths}) => {
      const b = bounds(paths),
        outline = movePaths(paths, x - b.x, y - b.y);
      y += b.h + 6;
      w = Math.max(w, b.w);
      return {id: part.id, name: part.name, paths: outline};
    });
    maxY = Math.max(maxY, y);
    x += w + 12;
    return {stock, items, x: start, w};
  });
  return {sheets, width: x - 7, height: maxY};
}
const escape = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'})[c]!);
export function exportSvg(scene: Scene) {
  if (scene.issues.length) throw Error(scene.issues[0].message);
  const {sheets, width, height} = cutSheets(scene);
  const groups = sheets.map(
    (s) =>
      '<g inkscape:groupmode="layer" inkscape:label="' +
      escape(s.stock) +
      '">' +
      s.items
        .map((p) => '<path d="' + pathData(p.paths) + '"><title>' + escape(p.name) + '</title></path>')
        .join('') +
      '</g>'
  );
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape" width="' +
    width +
    'mm" height="' +
    height +
    'mm" viewBox="0 0 ' +
    width +
    ' ' +
    height +
    '" fill="none" stroke="#ff0000" stroke-width="0.01">' +
    groups.join('') +
    '</svg>'
  );
}
