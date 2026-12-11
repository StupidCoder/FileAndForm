import {glueScore, validFaceGlues, type FaceGlue} from './faceGlue';
import {groundFrame, poseRotation} from './position';
import {exposedFaces, overlapJoints, removeCutSlivers} from './overlapJoints';
import {geometryCache} from './geometryCache';
import {edgePattern, validEdgeJoints, type EdgeJoint} from './edgeJoints';
import {syncLinkedAssemblies, validAssemblyLinks} from './sceneParts';
import {
  panelBends,
  type FaceCorrection,
  bendFits,
  bendPlacementMatrix,
  bendPrismTolerance,
  validBendPlacement,
  type BendPlacement,
  bendRange,
  bendSolids,
  foldFrame,
  foldedPoint,
  hingeCutGroups,
  validBend,
  type Bend,
} from './bends';
import {
  applyPanelJoint,
  fabricated,
  contactBetween,
  wallEndContact,
  crossingAtFoot,
  footRanges,
  mountLayout,
  mountingContact,
  mountingFootprint,
  mountingStations,
  pairKey,
  validJoints,
  validMount,
  type MountJoint,
  type PanelJoint,
} from './joinery';
import {validateInlayProject, type InlayProject} from '../../inlayfit/src/model';
import {
  partition,
  defaultWorkArea,
  validSeams,
  validWorkArea,
  type PuzzleSeam,
  type WorkArea,
  type SplitResult,
} from './panelSplits';
import {matchingTrials, trialFor, validTrials, wrapCorrections, type BendTrial} from './bendTrials';
import {resolveProfile} from './profiles';
import {roundCorners} from '../../shared/round-corners';
import {composePanel, createPanelShape, designPaths, validDesign, type PanelShape} from './panelDesign';
import {
  arrangeLayers,
  orderedLayers,
  validLayer,
  validPattern,
  fastenerOutline,
  type PanelLayer,
  type StackPattern,
} from './layers';
import {scoreMarkPaths, scoreShape, supportedLabel, validMarks, type ScoreLines, type ScoreMark} from './scoring';
import {interferences} from './interference';
import {applyVeneerCovers, placeholderOpenings, validVeneerCovers, veneerSides,
  type PlaceholderCutter, type VeneerCover, type VeneerOpening} from './placeholderVeneer';
import {Matrix4, Vector3} from 'three';
import {
  boolean,
  bounds,
  circle,
  clipLines,
  shapeScores,
  solid,
  components,
  mountingTab,
  offset,
  rect,
  transform,
} from '../../cutcharm/src/geometry';
import type {Paths} from '../../cutcharm/src/model';

import {defaultStock, finishes, migrateStockFits, stockAllowance, validStockFits, type StockFit} from './stockFits';
export {finishes} from './stockFits';
export interface Primitive {
  kind: 'box' | 'cylinder';
  name: string;
  width: number;
  height: number;
  thickness: number;
  x: number;
  y: number;
  z: number;
  angle: number;
}

export type HoleDimension = {a: number; b: number; offset: number};
export interface ScrewMount {
  dimensions?: HoleDimension[];
  centers: {x: number; y: number}[];
  bore: number;
  supportBore: number;
  mounted: boolean;
}

export function cornerMount(width: number, height: number): ScrewMount {
  const x = width / 2 - Math.min(6, width / 4);
  const y = height / 2 - Math.min(6, height / 4);
  const bore = Math.min(3.2, width / 3, height / 3);
  return {
    centers: [
      {x: -x, y: -y},
      {x, y: -y},
      {x, y},
      {x: -x, y},
    ],
    bore,
    supportBore: bore,
    mounted: false,
  };
}

export function removeMountCenters(mount: ScrewMount, removed: number[]): ScrewMount | undefined {
  const kept = mount.centers.map((_, i) => i).filter((i) => !removed.includes(i));
  if (!kept.length) return undefined;
  const dimensions = mount.dimensions
    ?.filter((d) => kept.includes(d.a) && kept.includes(d.b))
    .map((d) => ({...d, a: kept.indexOf(d.a), b: kept.indexOf(d.b)}));
  return {...mount, centers: kept.map((i) => mount.centers[i]), dimensions};
}

export function setHoleDistance(mount: ScrewMount, d: HoleDimension, distance: number) {
  const a = mount.centers[d.a],
    b = mount.centers[d.b];
  const length = Math.hypot(b.x - a.x, b.y - a.y);
  if (!Number.isFinite(distance) || distance <= 0 || !length) return;
  const x = a.x + (distance * (b.x - a.x)) / length,
    y = a.y + (distance * (b.y - a.y)) / length;
  if (Math.max(Math.abs(x), Math.abs(y)) > 600) return;
  return {...mount, centers: mount.centers.map((p, i) => (i === d.b ? {x, y} : p))};
}

export function primitivePaths(p: Primitive) {
  const path =
    p.kind === 'box'
      ? rect(-p.width / 2, -p.height / 2, p.width, p.height)
      : circle(1).map(({X, Y}) => ({X: (X * p.width) / 2, Y: (Y * p.height) / 2}));
  return movePaths([path], p.x, p.y, p.angle);
}
export type PlaceholderKind = 'box' | 'cylinder' | 'screw' | 'dowel' | 'nut';
export type ScrewHead = {shape: 'round' | 'hex'; diameter: number; thickness: number};

export interface Part {
  fastener?: 'screw' | 'dowel' | 'nut';
  screwHead?: ScrewHead;
  cutPanels?: boolean;
  cutClearance?: number;
  pose?: {z: number; tiltX: number; tiltY: number};
  stockOffset?: {x: number; y: number};
  bend?: Bend;
  bendPlacement?: BendPlacement;
  mountJoint?: MountJoint;
  oppositeJoint?: MountJoint;
  inlays?: Partial<Record<'front' | 'back', InlayProject>>;
  inlayOrigins?: Partial<Record<'front' | 'back', {x: number; y: number}>>;
  seams?: PuzzleSeam[];
  profileSource?: string;
  assemblyLink?: {source: string; members: Record<string, string>};
  stack?: StackPattern;
  layer?: PanelLayer;
  screwMount?: ScrewMount;
  primitives?: Primitive[];
  kind: 'panel' | 'shelf' | 'box' | 'cylinder' | 'assembly';
  owner: string | null;
  // A free assembly can retain its original reference plane when reorganized.
  freePlane?: string | null;
  flat?: boolean;
  glue?: 'outline' | 'plain';
  marks?: ScoreMark[];
  design?: PanelShape[];
  orderedDesign?: boolean;
  footprintScore?: 'outline' | 'crosshatch';
  opposite: string | null;
  clearance: number;
  // A through-mounted cylinder is positioned by its outer tip, measured from the selected face.
  protrusion?: number;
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
export const maxSceneNameLength = 75;

export interface Project {
  name?: string;
  joinery?: 'overlap';
  overlapOverrides?: Record<string, {disabled?: boolean; pitch?: number; flip?: boolean}>;
  joints?: PanelJoint[];
  edgeJoints?: EdgeJoint[];
  faceGlues?: FaceGlue[];
  veneerCovers?: VeneerCover[];
  workArea?: WorkArea;
  version: 1;
  parts: Part[];
  stockFits?: StockFit[];
  bendTrials?: BendTrial[];
  /** Legacy project-wide allowance, migrated when opening an older scene. */
  allowance?: number;
}
export const movePaths = (paths: Paths, x: number, y: number, rotation = 0) =>
  transform(paths, {x, y, rotation});

export function makePart(
  name: string,
  paths: Paths,
  width: number,
  height: number,
  parent: string | null
): Part {
  return {
    kind: 'panel',
    owner: null,
    opposite: null,
    clearance: 0,
    id: crypto.randomUUID(),
    name,
    paths,
    width,
    height,
    parent,
    face: 1,
    ...defaultStock,
    angle: 0,
    u: 0,
    v: 0,
    tabWidth: Math.max(1, Math.min(12, width / 3)),
    tabOffset: 0,
  };
}
export function isPlaceholder(p: Part) {
  return p.kind === 'box' || p.kind === 'cylinder';
}

function hexagon(radius: number) {
  return Array.from({length: 6}, (_, i) => ({
    X: radius * Math.cos(i * Math.PI / 3), Y: radius * Math.sin(i * Math.PI / 3),
  }));
}

export function makePlaceholder(kind: PlaceholderKind, parent: string | null): Part {
  const box = kind === 'box';
  const fastener = kind === 'screw' || kind === 'dowel' || kind === 'nut' ? kind : undefined;
  const name = kind === 'screw' ? 'Screw' : kind === 'dowel' ? 'Dowel' : kind === 'nut' ? 'Hex nut'
    : box ? 'Box placeholder' : 'Cylinder placeholder';
  const diameter = kind === 'nut' ? 8 : fastener ? 4 : 30;
  const path = box ? rect(0, 0, 1, 1) : kind === 'nut' ? hexagon(1) : circle(1);
  const part = makePart(name, [path], diameter, kind === 'nut' ? diameter * Math.sqrt(3) / 2 : diameter, parent);
  return {...part, kind: box ? 'box' : 'cylinder', thickness: kind === 'nut' ? 3 : fastener ? 12 : 20, fastener,
    ...(fastener === 'screw' && {screwHead: {shape: 'round', diameter: 7, thickness: 3}})};
}

function makeShelf(parent: string, opposite: string, face: Part['face']) {
  const part = makePart('Shelf', [rect(0, 0, 1, 1)], 60, 80, parent);
  return {...part, kind: 'shelf' as const, face, opposite};
}

export function makeAssembly(name: string, owner: string | null, support: string | null = null): Part {
  return {...makePart(name, [rect(0, 0, 1, 1)], 1, 1, support), kind: 'assembly', owner};
}

// Wrap an existing mounted branch without changing its local placement or cuts.
export function groupMounted(project: Project, part: Part, name: string) {
  const assembly = makeAssembly(name, part.owner, part.parent);
  assembly.u = part.u;
  assembly.v = part.v;
  assembly.angle = part.angle;
  const branch = descendants(project.parts, part.id);
  const parts = project.parts.map((p) => {
    if (p.id === part.id) return {...p, owner: assembly.id, parent: assembly.id, u: 0, v: 0, angle: 0};
    if (branch.has(p.id) && p.owner === part.owner) return {...p, owner: assembly.id};
    return p;
  });
  return {project: {...project, parts: [...parts, assembly]}, assembly};
}

export function makeLayeredPanel(project: Project, backing: Part, height: number, name: string) {
  const grouped = groupMounted(project, backing, name);
  const stack = grouped.assembly;
  const originY = backing.flat ? 0 : -height / 2;
  const {centers, bore} = cornerMount(backing.width, height);
  stack.stack = {originY, centers, bore, acrossFlats: 5.5};
  const base = grouped.project.parts.find((p) => p.id === backing.id)!;
  base.layer = {fastener: 'round'};
  return grouped;
}

export function appendPanelLayer(
  project: Project,
  stack: Part,
  width: number,
  height: number,
  name = 'Panel layer'
) {
  const layers = orderedLayers(project, stack.id);
  const below = layers.at(-1)!;
  const part = makePart(name, [rect(0, 0, 1, 1)], width, height, below.id);
  Object.assign(part, {owner: stack.id, flat: true, thickness: below.thickness, stock: below.stock});
  part.layer = {fastener: 'round'};
  const next = arrangeLayers({...project, parts: [...project.parts, part]}, stack, [...layers, part]);
  return {project: next, part: next.parts.find((p) => p.id === part.id)!};
}

export function screenPanel(project: Project, backing: Part, height: number) {
  const grouped = makeLayeredPanel(project, backing, height, 'Screen assembly');
  const width = backing.width;
  let next = grouped.project;
  const base = next.parts.find((p) => p.id === backing.id)!;
  base.design = [
    createPanelShape(
      'Ribbon cable opening',
      [rect(-width * 0.1, grouped.assembly.stack!.originY + height * 0.16, width * 0.2, height * 0.08)],
      'subtract'
    ),
  ];
  for (const name of ['Rear spacer frame', 'Front spacer frame', 'Front bezel']) {
    const added = appendPanelLayer(next, grouped.assembly, width, height, name);
    const bezel = name === 'Front bezel';
    added.part.layer = {fastener: bezel ? 'hex' : 'round'};
    const w = width * (bezel ? 0.73 : 0.8),
      h = height * (bezel ? 0.68 : 0.75);
    added.part.design = [createPanelShape('Display opening', [rect(-w / 2, -h / 2, w, h)], 'subtract')];
    next = added.project;
  }
  return {project: next, assembly: grouped.assembly};
}

// A detached assembly is positioned in its enclosing assembly's coordinate system.
export function positionParent(p: Part) {
  return p.parent ?? (p.kind === 'assembly' ? (p.freePlane === undefined ? p.owner : p.freePlane) : null);
}

export function cabinetBase(parts: Part[]) {
  return parts.find((p) => p.kind === 'panel' && p.parent === null);
}

// The direct member to select when a nested mesh is picked at this editing depth.
export function memberAtScope(byId: Map<string, {part: Part}>, id: string, scope: string | null) {
  let part = byId.get(id)?.part;
  while (part && part.owner !== scope) part = part.owner ? byId.get(part.owner)?.part : undefined;
  return part?.id;
}

function cabinetExample(): Project {
  const rectangle = [rect(0, 0, 1, 1)];
  const base = makePart('Base', rectangle, 230, 155, null);
  base.stock = 'MDF';
  const wall = (name: string, u: number) => ({
    ...makePart(name, rectangle, 140, 180, base.id),
    u,
    angle: 90,
    stock: base.stock,
    tabWidth: 30,
  });
  const left = wall('Left wall', -108);
  const right = {...wall('Right wall', 108), profileSource: left.id};
  const shelf = (name: string, elevation: number, width: number) => ({
    ...makeShelf(left.id, right.id, -1),
    stock: base.stock,
    name,
    width,
    v: -elevation,
  });
  const upper = shelf('Speaker shelf', 92, 116);
  const lower = shelf('Electronics shelf', 38, 104);
  const speaker = (name: string, v: number) => ({
    ...makePlaceholder('cylinder', upper.id),
    name,
    width: 52,
    height: 62,
    thickness: 78,
    v,
  });
  const board = {
    ...makePlaceholder('box', lower.id),
    name: 'Main board',
    screwMount: {...cornerMount(72, 98), mounted: true},
    width: 72,
    height: 98,
    thickness: 20,
    v: -108,
    clearance: 6,
  };
  return {
    version: 1,
    stockFits: [],
    parts: [
      base,
      left,
      right,
      upper,
      lower,
      speaker('Left speaker', -40),
      speaker('Right speaker', -172),
      board,
    ],
  };
}

export function retainingRing(speaker: Part, support: Part): Part {
  const ellipse = (w: number, h: number) => circle(1).map(({X, Y}) => ({X: (X * w) / 2, Y: (Y * h) / 2}));
  const width = speaker.width + 7,
    height = speaker.height + 7;
  const paths = boolean(
    [ellipse(width, height)],
    [ellipse(speaker.width + 1, speaker.height + 1)],
    'difference'
  );
  return {
    ...makePart('Retaining ring', paths, width, height, speaker.parent),
    owner: speaker.owner,
    stock: support.stock,
    thickness: support.thickness,
    flat: true,
    glue: 'outline',
    u: speaker.u,
    v: speaker.v,
    angle: speaker.angle,
    face: speaker.face,
  };
}

function nestedCabinet(): Project {
  const project = cabinetExample();
  const [, left, , , shelf, , , board] = project.parts;
  const electronics = makeAssembly('Electronics module', null, left.id);
  electronics.v = shelf.v;
  shelf.v = 0;
  shelf.owner = electronics.id;
  shelf.parent = electronics.id;
  board.owner = electronics.id;
  const cage = makeAssembly('HDD cage', electronics.id, shelf.id);
  cage.v = -106;
  cage.face = -1;
  const wall = (name: string, width: number, u: number, v: number, angle: number) => ({
    ...makePart(name, [rect(0, 0, 1, 1)], width, 29, cage.id),
    owner: cage.id,
    stock: shelf.stock,
    u,
    v,
    angle,
  });
  const a = wall('Cage left wall', 82, 0, 31, 0);
  a.paths = boolean([rect(0, 0, 82, 29)], [rect(21, 8, 12, 8)], 'difference');
  const b = wall('Cage right wall', 82, 0, -31, 0);
  const rear = wall('Cage back wall', 59, 39.5, 0, -90);
  const floor = {
    ...makeShelf(a.id, b.id, -1),
    name: 'Cage floor',
    owner: cage.id,
    stock: shelf.stock,
    width: 76,
    v: -24,
  };
  const drive = {
    ...makePlaceholder('box', floor.id),
    name: 'Hard drive',
    primitives: [
      {
        kind: 'box' as const,
        name: 'USB plug',
        width: 8,
        height: 12,
        thickness: 5,
        x: -14,
        y: -31,
        z: 3,
        angle: 0,
      },
    ],
    owner: cage.id,
    width: 69,
    height: 54,
    thickness: 17,
    face: -1 as const,
    v: -29.5,
  };
  board.footprintScore = 'crosshatch';
  const upper = project.parts[3];
  const rings = project.parts
    .filter((p) => p.kind === 'cylinder' && p.parent === upper.id)
    .map((p) => ({
      ...retainingRing(p, upper),
      name: p.name === 'Left speaker' ? 'Left retaining ring' : 'Right retaining ring',
    }));
  upper.marks = [
    {id: crypto.randomUUID(), kind: 'label', text: 'DISPLAY', x: 0, y: -108, angle: 0, size: 4, face: 1},
    {id: crypto.randomUUID(), kind: 'arrow', text: '', x: 0, y: -121, angle: -90, size: 12, face: 1},
  ];
  project.parts.push(electronics, cage, a, b, rear, floor, drive, ...rings);
  return groupMounted(project, upper, 'Speaker module').project;
}

export function emptyScene(joinery?: Project['joinery']): Project {
  return {version: 1, parts: [], stockFits: [], joinery};
}

export function example(
  kind: 'Village' | 'Organizer' | 'Empty base' | 'Cabinet shelves' | 'Nested cabinet' | 'Screen panel'
): Project {
  if (kind === 'Screen panel') {
    const project = nestedCabinet();
    const [base, left, right] = project.parts;
    const back = Object.assign(makeShelf(left.id, right.id, -1), {
      name: 'Screen back plate',
      width: 112,
      angle: 90,
      u: 66,
      v: -100,
      stock: base.stock,
    });
    project.parts.push(back);
    const span = compile(project).byId.get(back.id)!.span!;
    return screenPanel(project, back, span).project;
  }
  if (kind === 'Nested cabinet') return nestedCabinet();
  if (kind === 'Cabinet shelves') return cabinetExample();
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
      [
        rect(-15, -27, 6, 6),
        rect(-7, -27, 6, 6),
        rect(-15, -19, 6, 6),
        rect(-7, -19, 6, 6),
        rect(8, -18, 8, 19),
      ],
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
  return {version: 1, parts, stockFits: []};
}

// Overlap projects use the positioning hierarchy for assembly membership.
export function syncAssemblyOwners(project: Project): Project {
  if (project.joinery !== 'overlap') return project;
  const byId = new Map(project.parts.map(part => [part.id, part]));
  let changed = false;
  const parts = project.parts.map(part => {
    let parent = byId.get(positionParent(part) ?? '');
    while (parent && parent.kind !== 'assembly') {
      parent = byId.get(positionParent(parent) ?? '');
    }
    const owner = parent?.id ?? null;
    if (owner === part.owner) return part;
    changed = true;
    return {...part, owner};
  });
  return changed ? {...project, parts} : project;
}

export function descendants(parts: Part[], id: string) {
  const found = new Set([id]);
  for (const parent of found) for (const p of parts) if (positionParent(p) === parent) found.add(p.id);
  return found;
}

function validOverlapKey(key: string) {
  try {
    const ids = JSON.parse(key);
    return Array.isArray(ids) && ids.length === 2 && ids.every(id => typeof id === 'string') &&
      ids[0] !== ids[1] && pairKey(ids[0], ids[1]) === key;
  } catch {
    return false;
  }
}
export const maxProjectSize = 64_000_000;
export function readProject(text: string): Project {
  if (text.length > maxProjectSize) throw Error('Invalid scene file.');
  const p: Project = JSON.parse(text);
  const num = (n: number, min: number, max: number) => Number.isFinite(n) && n >= min && n <= max;
  if (
    p?.version !== 1 ||
    (p.name !== undefined && (typeof p.name !== 'string' || p.name.length > maxSceneNameLength)) ||
    (p.joinery !== undefined && p.joinery !== 'overlap') ||
    (p.overlapOverrides !== undefined && (
      !p.overlapOverrides || typeof p.overlapOverrides !== 'object' || Array.isArray(p.overlapOverrides) ||
      Object.keys(p.overlapOverrides).length > 1770 ||
      Object.entries(p.overlapOverrides).some(([key, v]) => !validOverlapKey(key) || !v || typeof v !== 'object' ||
        Array.isArray(v) ||
        (v.disabled !== undefined && typeof v.disabled !== 'boolean') ||
        (v.flip !== undefined && typeof v.flip !== 'boolean') ||
        (v.pitch !== undefined && !num(v.pitch, 2, 600)))
    )) ||
    (p.workArea !== undefined && !validWorkArea(p.workArea)) ||
    (p.allowance === undefined && p.stockFits === undefined) ||
    (p.allowance !== undefined && !num(p.allowance, -0.4, 2)) ||
    (p.bendTrials !== undefined && !validTrials(p.bendTrials)) ||
    (p.stockFits !== undefined && !validStockFits(p.stockFits)) ||
    !Array.isArray(p.parts) ||
    p.parts.length > 60 || !validJoints(p) || !validEdgeJoints(p) || !validFaceGlues(p) || !validVeneerCovers(p)
  )
    throw Error('Invalid scene file.');
  if (!p.parts.length) return migrateStockFits(p);
  for (const q of p.parts) {
    if (q?.inlayOrigins !== undefined && (!q.inlayOrigins || typeof q.inlayOrigins !== 'object' ||
      Array.isArray(q.inlayOrigins) || Object.entries(q.inlayOrigins).some(([side, point]) =>
        !['front', 'back'].includes(side) || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y))))
      throw Error('Invalid scene file.');
    if (q?.inlays !== undefined) {
      if (
        !q.inlays ||
        typeof q.inlays !== 'object' ||
        Array.isArray(q.inlays) ||
        !['panel', 'shelf'].includes(q.kind)
      )
        throw Error('Invalid scene file.');
      for (const [face, design] of Object.entries(q.inlays)) {
        if ((face !== 'front' && face !== 'back') || !design?.panelOutline)
          throw Error('Invalid scene file.');
        q.inlays[face] = validateInlayProject(design);
      }
    }
    if (q && q.owner === undefined) q.owner = null;
    if (
      !q ||
      (q.pose !== undefined && (!q.pose || !num(q.pose.z, -600, 600) ||
        !num(q.pose.tiltX, -360, 360) || !num(q.pose.tiltY, -360, 360))) ||
      (q.stockOffset !== undefined && (!q.stockOffset || !Number.isFinite(q.stockOffset.x) || !Number.isFinite(q.stockOffset.y))) ||
      (q.bendPlacement !== undefined && (!['panel', 'shelf'].includes(q.kind) || !validBendPlacement(q.bendPlacement))) ||
      (q.bend !== undefined && (!['panel', 'shelf'].includes(q.kind) || !validBend(q.bend))) ||
      (q.oppositeJoint !== undefined && (q.kind !== 'shelf' || !validMount(q.oppositeJoint))) ||
      (q.mountJoint !== undefined && !validMount(q.mountJoint)) ||
      typeof q.id !== 'string' ||
      !q.id ||
      (q.owner !== null && typeof q.owner !== 'string') ||
      typeof q.name !== 'string' ||
      q.name.length > 100 ||
      (q.flat !== undefined && (q.kind !== 'panel' || typeof q.flat !== 'boolean')) ||
      (q.glue !== undefined && (!q.flat || !q.parent || !['outline', 'plain'].includes(q.glue))) ||
      (q.footprintScore !== undefined &&
        (!isPlaceholder(q) || !['outline', 'crosshatch'].includes(q.footprintScore))) ||
      (q.seams !== undefined && (!['panel', 'shelf'].includes(q.kind) || !validSeams(q.seams))) ||
      (q.marks !== undefined && (!['panel', 'shelf'].includes(q.kind) || !validMarks(q.marks))) ||
      (q.orderedDesign !== undefined &&
        (q.orderedDesign !== true ||
          !Array.isArray(q.design) ||
          q.design.some((s) => s?.operation === 'outline'))) ||
      (q.design !== undefined && (!['panel', 'shelf'].includes(q.kind) || !validDesign(q.design))) ||
      (q.stack !== undefined && (q.kind !== 'assembly' || !validPattern(q.stack))) ||
      (q.layer !== undefined && (!['panel', 'shelf'].includes(q.kind) || !validLayer(q.layer))) ||
      !Object.hasOwn(finishes, q.stock) ||
      !['panel', 'shelf', 'box', 'cylinder', 'assembly'].includes(q.kind) ||
      !num(q.clearance, 0, 600) ||
      (q.cutPanels !== undefined && (!isPlaceholder(q) || typeof q.cutPanels !== 'boolean')) ||
      (q.cutClearance !== undefined && (!isPlaceholder(q) || !num(q.cutClearance, 0, 600))) ||
      (q.fastener !== undefined && (q.kind !== 'cylinder' || !['screw', 'dowel', 'nut'].includes(q.fastener) ||
        (q.fastener !== 'nut' && q.width !== q.height))) ||
      (q.fastener === 'screw' ? !q.screwHead || !['round', 'hex'].includes(q.screwHead.shape) ||
        !num(q.screwHead.diameter, 1, 600) || !num(q.screwHead.thickness, 0.5, 600) : q.screwHead !== undefined) ||
      (q.protrusion !== undefined && (q.kind !== 'cylinder' || q.pose || !q.parent || !num(q.protrusion, 0, q.thickness))) ||
      !num(q.thickness, 0.5, isPlaceholder(q) ? 600 : 20) ||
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
    if (
      q.primitives !== undefined &&
      (!isPlaceholder(q) ||
        !Array.isArray(q.primitives) ||
        q.primitives.length > 32 ||
        !q.primitives.every(
          (p) =>
            p &&
            ['box', 'cylinder'].includes(p.kind) &&
            typeof p.name === 'string' &&
            p.name.length <= 100 &&
            num(p.width, 1, 600) &&
            num(p.height, 1, 600) &&
            num(p.thickness, 0.5, 600) &&
            num(p.angle, -360, 360) &&
            [p.x, p.y, p.z].every((n) => num(n, -600, 600))
        ))
    )
      throw Error('Invalid scene file.');
    if (q.screwMount !== undefined) {
      const mount = q.screwMount;
      if (
        !isPlaceholder(q) ||
        !mount ||
        typeof mount.mounted !== 'boolean' ||
        !num(mount.bore, 0.1, 100) ||
        !num(mount.supportBore, 0.1, 100) ||
        !Array.isArray(mount.centers) ||
        !mount.centers.length ||
        mount.centers.length > 64 ||
        (mount.dimensions !== undefined &&
          (!Array.isArray(mount.dimensions) ||
            mount.dimensions.length > 2016 ||
            !mount.dimensions.every(
              (d) =>
                d &&
                d.a !== d.b &&
                [d.a, d.b].every((i) => Number.isInteger(i) && num(i, 0, mount.centers.length - 1)) &&
                num(d.offset, -600, 600)
            ))) ||
        !mount.centers.every((c) => c && num(c.x, -600, 600) && num(c.y, -600, 600))
      )
        throw Error('Invalid scene file.');
    }
    const b = bounds(q.paths);
    if (!b.w || !b.h) throw Error('Invalid scene file.');
  }
  const roots = p.parts.filter((q) => q.kind !== 'assembly' && q.parent === null && !(isPlaceholder(q) && q.pose));
  const ids = new Map(p.parts.map((q) => [q.id, q]));
  if (
    ids.size !== p.parts.length ||
    (p.joinery !== 'overlap' &&
      (roots.length > 1 || (roots.length === 1 && roots[0].kind !== 'panel')))
  )
    throw Error('Invalid scene file.');
  for (const q of p.parts) {
    if (q.profileSource !== undefined) {
      const source = ids.get(q.profileSource);
      if (
        !source ||
        source.profileSource !== undefined ||
        source.kind !== q.kind ||
        (q.kind !== 'panel' && q.kind !== 'shelf')
      )
        throw Error('Invalid panel design link.');
    }
    const parent = ids.get(q.parent ?? '');
    if (q.layer && !ids.get(q.owner ?? '')?.stack) throw Error('Invalid scene file.');
    if (q.layer?.opening) {
      const o = q.layer.opening;
      const originY = q.parent === q.owner ? ids.get(q.owner!)!.stack!.originY : 0;
      q.design = [
        createPanelShape(
          'Opening',
          [rect(o.x - o.width / 2, o.y + originY - o.height / 2, o.width, o.height)],
          'subtract'
        ),
        ...(q.design ?? []),
      ];
      delete q.layer.opening;
      if (!validDesign(q.design)) throw Error('Invalid scene file.');
    }
    if (q.stack) {
      const layers = orderedLayers(p, q.id);
      if (
        !layers.length ||
        layers.length !== p.parts.filter((part) => part.owner === q.id && part.layer).length ||
        layers
          .slice(1)
          .some((l) => l.kind !== 'panel' || !l.flat || l.face !== 1 || l.angle !== 0 || l.clearance !== 0)
      )
        throw Error('Invalid scene file.');
    }
    if (q.freePlane !== undefined && (q.kind !== 'assembly' || q.parent !== null ||
        (q.freePlane !== null && ids.get(q.freePlane)?.kind !== 'assembly'))) throw Error('Invalid scene file.');
    if (q.owner !== null && ids.get(q.owner)?.kind !== 'assembly') throw Error('Invalid scene file.');
    // Legacy projects allow assembly membership and mounting to differ.
    // Overlap projects synchronize ownership after validating the parent chain.
    if (q.parent !== null && (!parent || isPlaceholder(parent))) throw Error('Invalid scene file.');
    const seen = new Set<string>();
    for (let at: Part | undefined = q; at; at = ids.get(positionParent(at) ?? '')) {
      if (seen.has(at.id)) throw Error('Invalid scene file.');
      seen.add(at.id);
    }
    const owners = new Set<string>();
    for (let at = q.owner; at; at = ids.get(at)!.owner) {
      if (owners.has(at)) throw Error('Invalid scene file.');
      owners.add(at);
    }
    if (q.kind === 'shelf') {
      const wall = ids.get(q.opposite ?? '');
      if (
        !wall ||
        wall.kind === 'assembly' ||
        isPlaceholder(wall) ||
        wall.id === q.parent ||
        descendants(p.parts, q.id).has(wall.id)
      )
        throw Error('Invalid scene file.');
    } else if (q.opposite !== null) throw Error('Invalid scene file.');
  }
  const project = syncAssemblyOwners(migrateStockFits(p));
  if (!validAssemblyLinks(project)) throw Error('Invalid scene file.');
  const synced = syncLinkedAssemblies(project);
  if (!synced) throw Error('Invalid scene file.');
  return synced;
}

const centeredOutline = (p: Part) => p.parent === null || !!p.pose || !!p.flat || isPlaceholder(p);

export function outline(p: Part, span?: number) {
  const {x, y} = p.stockOffset ?? {x: 0, y: 0};
  if (span !== undefined) return [rect(x - p.width / 2, -span, p.width, span)];
  const b = bounds(p.paths);
  return p.paths.map((r) =>
    r.map((v) => ({
      X: x + ((v.X - b.x) / b.w - 0.5) * p.width,
      Y: y + ((v.Y - b.y) / b.h - (centeredOutline(p) ? 0.5 : 1)) * p.height,
    }))
  );
}
const compiledOutline = geometryCache<Paths>();
const compiledOverlapCuts = geometryCache<{paths: Paths; tabs: Paths}>();
const compiledCut = geometryCache<Paths>();
const compiledPieceCount = geometryCache<number>();
function cutPanel(paths: Paths, cut: Paths) {
  return compiledCut(paths, [JSON.stringify(cut)], () => boolean(paths, cut, 'difference'));
}
function pieceCount(paths: Paths) {
  return compiledPieceCount(paths, [], () => components(paths).length);
}
function panelOutline(p: Part, span?: number) {
  return compiledOutline(p.paths, [
    p.width, p.height, span, p.stockOffset?.x, p.stockOffset?.y, centeredOutline(p), p.design, p.orderedDesign,
  ], () => composePanel(outline(p, span), p.design, p.orderedDesign));
}
function mountMatrix(p: Part, thickness: number) {
  const a = (p.angle * Math.PI) / 180,
    x = new Vector3(Math.cos(a), Math.sin(a), 0);
  if (isPlaceholder(p) || p.flat) {
    const z = new Vector3(0, 0, p.face);
    const surface = p.face === 1 ? -thickness : 0;
    const standOff = p.protrusion === undefined ? p.clearance : p.protrusion - p.thickness;
    return new Matrix4()
      .makeBasis(x, z.clone().cross(x), z)
      .setPosition(p.u, p.v, surface - p.face * standOff);
  }
  const y = new Vector3(0, 0, p.face),
    z = x.clone().cross(y);
  const at = new Vector3(p.u, p.v, p.face === 1 ? -thickness : 0).addScaledVector(z, p.thickness / 2);
  return new Matrix4().makeBasis(x, y, z).setPosition(at);
}
export type Piece = {
  wrapCorrection?: {front: FaceCorrection; back: FaceCorrection};
  kerfs?: Paths;
  designPaths: Paths;
  veneerPaths: Paths;
  exposedFaces?: {front: Paths; back: Paths};
  placeholderOpenings?: Paths;
  veneerUncutPaths?: Paths;
  veneerOpenings?: VeneerOpening[];
  part: Part;
  paths: Paths;
  slots: Paths[];
  tabs: Paths;
  scores: ScoreLines[];
  screwHoles: {
    source: string;
    center: {x: number; y: number};
    diameter: number;
    shape?: 'hex';
    acrossFlats?: number;
  }[];
  world: Matrix4;
  span?: number;
};

// Distance from the first wall's face to the facing surface of the second wall.
function wallSpan(first: Piece, second: Piece, face: Part['face']) {
  const relative = first.world.clone().invert().multiply(second.world);
  if (Math.abs(relative.elements[10]) < 1 - 1e-10) return null;
  const near = relative.elements[14];
  const far = near - second.part.thickness * relative.elements[10];
  const distance = face === 1 ? -first.part.thickness - Math.max(near, far) : Math.min(near, far);
  return distance >= 1 ? distance : null;
}

export function compile(project: Project) {
  project = migrateStockFits(project);
  const nodes: Piece[] = project.parts
    .map((part) => resolveProfile(project, part))
    .map((part) => {
      const paths = panelOutline(part);
      return {
        part,
        paths,
        designPaths: paths,
        veneerPaths: paths,
        slots: [],
        tabs: [],
        scores: [],
        screwHoles: [],
        world: new Matrix4(),
      };
    });
  const byId = new Map(nodes.map((p) => [p.part.id, p]));
  const pieces = nodes.filter((q) => q.part.kind !== 'assembly');
  const ground = groundFrame();
  // A workplane can transmit several member joints into the same actual panel.
  function supportFor(p: Part) {
    let mounting = p.parent ? byId.get(p.parent) : undefined;
    while (mounting?.part.kind === 'assembly') {
      mounting = mounting.part.parent ? byId.get(mounting.part.parent) : undefined;
    }
    return mounting;
  }
  function supportPlane(support: Piece, child: Piece) {
    const bend = support.part.bend;
    if (!bend || child.part.parent !== support.part.id) return support.world;
    return support.world
      .clone()
      .multiply(foldFrame(bend, support.part.thickness, child.part.u, child.part.v));
  }
  function position(child: Piece, parent?: Piece) {
    const p = child.part;
    if (p.pose) {
      const local = poseRotation({pose: p.pose, angle: p.angle}).setPosition(p.u, p.v, p.pose.z);
      child.world.multiplyMatrices(parent?.world ?? ground, local);
    } else if (p.kind === 'assembly') {
      const local = new Matrix4().makeRotationZ((p.angle * Math.PI) / 180);
      if (p.face === -1) local.multiply(new Matrix4().makeRotationX(Math.PI));
      const surface = p.face === -1 ? -(supportFor(p)?.part.thickness ?? 0) : 0;
      local.setPosition(p.u, p.v, surface);
      child.world.multiplyMatrices(parent?.world ?? ground, local);
    } else if (parent) {
      const thickness = supportFor(p)?.part.thickness ?? 0;
      const local = mountMatrix(p, thickness);
      if (parent.part.bend) local.premultiply(foldFrame(parent.part.bend, thickness, p.u, p.v));
      child.world.multiplyMatrices(parent.world, local);
    } else child.world.copy(ground).multiply(new Matrix4().makeTranslation(p.u, p.v, 0));
    if (p.bendPlacement) child.world.multiply(bendPlacementMatrix(p.bendPlacement));
    for (const next of nodes) if (positionParent(next.part) === p.id) position(next, child);
  }
  for (const node of nodes) if (positionParent(node.part) === null) position(node);
  const issues: {
    id: string; message: string; other?: string; clearance?: boolean; veneerFace?: 'front' | 'back';
  }[] = [];
  // Spanning shelves have a measured outline once their two mounting walls are positioned.
  for (const child of pieces) {
    const p = child.part;
    if (p.kind !== 'shelf' || !p.parent) continue;
    const support = supportFor(p);
    if (!support) continue;
    const span = wallSpan({...support, world: byId.get(p.parent)!.world}, byId.get(p.opposite!)!, p.face);
    if (span === null) continue;
    child.span = span;
    child.paths = panelOutline(p, span);
    child.designPaths = child.veneerPaths = child.paths;
  }
  const automatic = project.joinery === 'overlap';
  const overlapCandidates = automatic ? overlapJoints(project, pieces) : [];
  const overlaps = overlapCandidates.filter(joint => !project.overlapOverrides?.[joint.key]?.disabled);
  const connections: [string, string][] = overlaps.map(({a, b}) => [a.part.id, b.part.id]);
  const reservations = new Map<string, [number, number][]>();
  const oppositeReservations = new Map<string, [number, number][]>();
  const resolvedJoints = (automatic ? [] : project.joints ?? []).map((joint) => {
    const a = byId.get(joint.a)!,
      b = byId.get(joint.b)!;
    const contact = joint.wallEnd ? wallEndContact(a, b) : contactBetween(a, b);
    if (!contact || contact.type !== joint.type) {
      issues.push({id: a.part.id, other: b.part.id, message: 'Joint panels no longer meet as configured.'});
      return {joint, contact: undefined};
    }
    for (const [piece, side] of [
      [a, contact.A],
      [b, contact.B],
    ] as const) {
      const area = crossingAtFoot(side, contact.lo, contact.hi);
      if (area) reservations.set(piece.part.id, [...(reservations.get(piece.part.id) ?? []), area]);
      const far = piece.span && crossingAtFoot(side, contact.lo, contact.hi, -piece.span);
      if (far)
        oppositeReservations.set(piece.part.id, [...(oppositeReservations.get(piece.part.id) ?? []), far]);
    }
    return {joint, contact};
  });
  const flushPieces: {child: Piece; depth: number; edge: number}[] = [];
  const joints: {child: Piece; wall: Piece; slot: Paths}[] = [];
  for (const child of pieces) {
    const p = child.part;
    if (automatic || !p.parent || isPlaceholder(p) || p.flat) continue;
    const wall = supportFor(p);
    if (!wall) {
      if (p.kind === 'shelf') issues.push({id: p.id, message: 'Mount the assembly to the first wall.'});
      continue;
    }
    if (p.kind === 'shelf' && child.span === undefined) {
      issues.push({id: p.id, message: 'Choose a parallel wall on the other side of the shelf.'});
      continue;
    }
    const supports: {support: Piece; edge: number}[] = [{support: wall, edge: 0}];
    if (child.span) supports.push({support: byId.get(p.opposite!)!, edge: -child.span});
    for (const {support, edge} of supports) {
      const config = edge === 0 ? p.mountJoint : p.oppositeJoint;
      const blocked = (edge === 0 ? reservations : oppositeReservations).get(p.id) ?? [];
      const depth = support.part.thickness;
      const width = p.thickness + stockAllowance(project, support.part);
      const toWall = supportPlane(support, child).clone().invert().multiply(child.world);
      function addTab(tab: Paths, left: number, tabWidth: number) {
        if (p.bend?.axis === 'Y') {
          const box = bounds(tab);
          const crossesBend = panelBends(p.bend).some((band) => {
            const [lo, hi] = bendRange(band, p.thickness);
            return box.y < hi && box.y + box.h > lo;
          });
          if (crossesBend) issues.push({id: p.id, message: 'Move mounting tabs outside the bend band.'});
          if (Math.abs(foldedPoint(0, edge, 0, p.bend, p.thickness).y - edge) > 0.01)
            issues.push({id: p.id, message: 'The folded mounting edge no longer reaches its support.'});
        }
        child.tabs.push(...tab);
        child.paths = boolean(child.paths, tab);
        const bottom = -(p.thickness + width) / 2;
        const stations = mountingStations(child, left, left + tabWidth);
        const projectSlot = (top: number, height: number) =>
          mountingFootprint(child, toWall, edge, stations, top, height);
        let slotWidth = width;
        if (config?.perimeter && config.flush) {
          // Cut through the perimeter when the wall follows it. A wall
          // moved inside the floor still receives an enclosed slot.
          const beyond = Math.max(0.02, p.thickness / 4);
          if (!boolean([projectSlot(beyond, 0.02)], support.designPaths, 'intersection').length)
            slotWidth = Math.max(width, beyond - bottom);
        }
        const slot = [projectSlot(bottom, slotWidth)];
        if (p.bend && !boolean(slot, support.designPaths, 'intersection').length) {
          issues.push({id: p.id, message: 'A folded tab misses its support.'});
        }
        joints.push({child, wall: support, slot});
      }
      if (config) {
        const {available, outside} = mountingContact(child, support, edge, toWall);
        const layout = mountLayout(p, child.designPaths, blocked, edge, available);
        if (config.flush) {
          // Stock overhanging the support can continue all the way down.
          child.paths = boolean(
            child.paths,
            outside.map(([lo, hi]) => rect(lo, edge === 0 ? 0 : edge - depth, hi - lo, depth))
          );
        }
        if (layout.error || (!layout.foot && config.mode !== 'none'))
          issues.push({id: p.id, message: layout.error ?? 'Move the tab under the part.'});
        for (const [lo, hi] of layout.tabs)
          addTab([rect(lo, edge === 0 ? 0 : edge - depth, hi - lo, depth)], lo, hi - lo);
        if (config.flush) flushPieces.push({child, depth, edge});
      } else if (p.kind === 'shelf') {
        if (p.tabWidth >= p.width / 2) {
          issues.push({id: p.id, message: 'Use tab widths smaller than half the shelf depth.'});
          continue;
        }
        for (const center of [-p.width / 4, p.width / 4]) {
          const left = center - p.tabWidth / 2;
          addTab([rect(left, edge === 0 ? 0 : edge - depth, p.tabWidth, depth)], left, p.tabWidth);
        }
      } else {
        const {tab, tabX} = mountingTab(child.paths, 0, p.tabOffset, p.tabWidth, depth);
        if (!tab.length) issues.push({id: p.id, message: 'Move the tab under the part.'});
        if (blocked.some(([lo, hi]) => tabX + p.tabWidth / 2 > lo && tabX - p.tabWidth / 2 < hi))
          issues.push({id: p.id, message: 'A tab conflicts with another joint or the panel edge.'});
        addTab(tab, tabX - p.tabWidth / 2, p.tabWidth);
      }
    }
  }
  const pressFits = new Map<string, {a: Piece; b: Piece; cuts: [Paths, Paths]}>();
  for (const {joint, contact} of resolvedJoints) {
    if (!contact) continue;
    const a = byId.get(joint.a)!,
      b = byId.get(joint.b)!;
    const allowances: [number, number] = [stockAllowance(project, a.part), stockAllowance(project, b.part)];
    const cuts: [Paths, Paths] | undefined = allowances.some((value) => value < 0) ? [[], []] : undefined;
    if (!applyPanelJoint(a, b, contact, joint, allowances, cuts)) {
      issues.push({id: joint.a, message: 'The joint span is too short.'});
      continue;
    }
    connections.push([joint.a, joint.b]);
    if (cuts) {
      const key = pairKey(joint.a, joint.b);
      const existing = pressFits.get(key);
      if (existing) {
        const index = existing.a === a ? 0 : 1;
        existing.cuts[index].push(...cuts[0]);
        existing.cuts[1 - index].push(...cuts[1]);
      } else pressFits.set(key, {a, b, cuts});
    }
  }
  const overlapCuts = new Map<Piece, {cut: Paths; kept: Paths}>();
  for (const {key, a, b, cuts, nominal, kept} of overlaps) {
    for (const [i, piece] of [a, b].entries()) {
      const plan = overlapCuts.get(piece) ?? {cut: [], kept: []};
      plan.cut.push(...cuts[i]);
      plan.kept.push(...kept[i]);
      overlapCuts.set(piece, plan);
    }
    const fit = pressFits.get(key);
    if (fit) {
      const first = fit.a === a ? 0 : 1;
      fit.cuts[first].push(...nominal[0]);
      fit.cuts[1 - first].push(...nominal[1]);
    } else pressFits.set(key, {a, b, cuts: [[...nominal[0]], [...nominal[1]]]});
  }
  for (const [piece, {cut, kept}] of overlapCuts) {
    const geometry = compiledOverlapCuts(piece.paths, [JSON.stringify([cut, kept])], () => {
      const paths = removeCutSlivers(boolean(piece.paths, cut, 'difference'));
      return {paths, tabs: boolean(kept, paths, 'intersection')};
    });
    piece.paths = geometry.paths;
    piece.tabs.push(...geometry.tabs);
  }
  const edgePatterns = (automatic ? [] : project.edgeJoints ?? []).map(joint => {
    const child = byId.get(joint.wall)!, wall = byId.get(joint.receiver)!;
    const pattern = edgePattern(project, child, wall, joint);
    if (!pattern) {
      issues.push({id: joint.wall, other: joint.receiver, message: 'Joint panels no longer meet as configured.'});
    } else {
      const tongue = pattern.inset ? wall : child;
      const socket = pattern.inset ? child : wall;
      tongue.tabs.push(...pattern.tabs);
      if (pattern.inset) tongue.paths = boolean(tongue.paths, pattern.trim, 'difference');
      else for (const tab of pattern.tabs) tongue.paths = boolean(tongue.paths, [tab]);
      for (const slot of pattern.slots) joints.push({child: tongue, wall: socket, slot});
      const key = pairKey(joint.wall, joint.receiver);
      const fit = pressFits.get(key) ?? {a: tongue, b: socket, cuts: [[], []] as [Paths, Paths]};
      // The mating tongues may overlap their slots by the calibrated press fit.
      const pairCuts = fit.cuts[fit.a === tongue ? 0 : 1];
      pairCuts.push(...pattern.tabs);
      if (pattern.inset && child.part.bend) {
        // The collision mesh uses tangent prisms while the plate shoulders follow
        // chords. Allow that approximation only along this pair's cut boundary.
        const tolerance = bendPrismTolerance(child.part.bend, child.part.thickness);
        pairCuts.push(...offset(boolean([...pattern.trim, ...pattern.tabs]), tolerance + 0.002));
      }
      pressFits.set(key, fit);
    }
    return {joint, pattern};
  });
  for (const {child, depth, edge} of flushPieces) {
    const extensions = footRanges(child.veneerPaths, edge).map(([lo, hi]) =>
      rect(lo, edge === 0 ? -0.005 : edge - depth, hi - lo, depth + 0.005)
    );
    child.veneerPaths = boolean(child.veneerPaths, extensions);
  }
  for (const {child, wall, slot} of joints) {
    if (wall.slots.some((other) => boolean(offset(slot, 0.01), other, 'intersection').length))
      issues.push({id: child.part.id, message: 'Two slots overlap on this support.'});
    wall.slots.push(slot);
    if (boolean(slot, wall.designPaths, 'intersection').length) connections.push([child.part.id, wall.part.id]);
  }
  for (const piece of pieces) {
    if (isPlaceholder(piece.part)) continue;
    piece.paths = cutPanel(piece.paths, piece.slots.flat());
    if (pieceCount(piece.paths) !== 1)
      issues.push({id: piece.part.id, message: 'The cut leaves separate pieces.'});
  }
  for (const group of nodes.filter((n) => n.part.stack)) {
    const pattern = group.part.stack!;
    const layers = orderedLayers(project, group.part.id);
    const anchor = byId.get(layers[0].id)!;
    const jointAnchors = new Map<number, string>();
    for (const layer of layers) {
      const piece = byId.get(layer.id)!;
      const config = layer.layer!;
      if (config.fastener === 'none') continue;
      const toLayer = piece.world.clone().invert().multiply(anchor.world);
      for (const [index, center] of pattern.centers.entries()) {
        const pt = new Vector3(center.x, center.y + pattern.originY, 0).applyMatrix4(toLayer);
        const hole = [fastenerOutline(config.fastener, pt.x, pt.y, pattern)];
        if (boolean(offset(hole, 0.01), piece.paths, 'difference').length) {
          issues.push({
            id: layer.id,
            message: 'Move the stack screws clear of openings, edges and other screws.',
          });
          break;
        }
        const joined = jointAnchors.get(index);
        if (joined) connections.push([joined, layer.id]);
        else jointAnchors.set(index, layer.id);
        piece.paths = boolean(piece.paths, hole, 'difference');
        piece.screwHoles.push({
          source: group.part.id,
          center: {x: pt.x, y: pt.y},
          diameter: config.fastener === 'hex' ? (2 * pattern.acrossFlats) / Math.sqrt(3) : pattern.bore,
          ...(config.fastener === 'hex' ? {shape: 'hex' as const, acrossFlats: pattern.acrossFlats} : {}),
        });
      }
    }
  }
  // Cut the barrel footprint once on its mounting panel. The complete placeholder,
  // including any extra primitives, still participates in the solid clearance check.
  const rejectedOpeningHosts = new Map<Piece, string>();
  for (const button of pieces) {
    if (button.part.protrusion === undefined || button.part.cutPanels) continue;
    const support = supportFor(button.part);
    if (!support || isPlaceholder(support.part)) {
      issues.push({id: button.part.id, message: 'Choose a panel face for the opening.'});
      continue;
    }
    const toPanel = supportPlane(support, button).clone().invert().multiply(button.world);
    const opening = button.designPaths.map(r => r.map(({X, Y}) => {
      const point = new Vector3(X, Y, 0).applyMatrix4(toPanel);
      return {X: point.x, Y: point.y};
    }));
    const box = bounds(opening);
    const crossesBend = panelBends(support.part.bend).some(band => {
      const start = band.axis === 'X' ? box.x : box.y;
      const end = start + (band.axis === 'X' ? box.w : box.h);
      const [lo, hi] = bendRange(band, support.part.thickness);
      return start < hi && end > lo;
    });
    if (crossesBend || (support.part.bend && button.part.parent !== support.part.id)) {
      issues.push({id: button.part.id, message: 'Place the opening on a flat section of the panel.'});
      continue;
    }
    if (boolean(offset(opening.map(solid), 0.001), support.paths, 'difference').length) {
      rejectedOpeningHosts.set(button, support.part.id);
      issues.push({id: button.part.id, message: 'Move the opening clear of panel edges and other cuts.'});
      continue;
    }
    support.paths = boolean(support.paths, opening, 'difference');
    support.veneerPaths = boolean(support.veneerPaths, opening, 'difference');
  }
  // Cut in support-local coordinates after all slots have been resolved. The board may
  // be spaced off the face or mounted through a rotated assembly workplane.
  function cutScrewHole(piece: Piece, hole: Paths, source: string, x: number, y: number, diameter: number) {
    piece.paths = boolean(piece.paths, hole, 'difference');
    piece.screwHoles.push({source, center: {x, y}, diameter});
  }
  const solids: Piece[] = [];
  const cutters: PlaceholderCutter[] = [];
  for (const board of pieces) {
    const extras: Piece[] = (board.part.primitives ?? []).map((primitive) => ({
      ...board,
      paths: primitivePaths(primitive),
      screwHoles: [],
      world: board.world.clone().multiply(new Matrix4().makeTranslation(0, 0, -primitive.z)),
      part: {...board.part, thickness: primitive.thickness},
    }));
    if (board.part.screwHead) {
      const head = board.part.screwHead;
      const radius = head.diameter / 2;
      const rim = head.shape === 'round' ? circle(radius) : hexagon(radius);
      extras.push({...board, paths: [rim], screwHoles: [],
        world: board.world.clone().multiply(new Matrix4().makeTranslation(0, 0, head.thickness)),
        part: {...board.part, thickness: head.thickness}});
    }
    solids.push(board, ...extras);
    if (isPlaceholder(board.part) && board.part.cutPanels) {
      cutters.push({source: board, solids: [board, ...extras], clearance: board.part.cutClearance ?? 0});
    }
    const mount = board.part.screwMount;
    if (!mount) continue;
    const id = board.part.id;
    const support = supportFor(board.part);
    const toSupport = support && supportPlane(support, board).clone().invert().multiply(board.world);
    const problems = new Set<string>();
    if (mount.mounted && !support) problems.add('Attach the board to a panel to cut mounting holes.');
    for (const [index, {x, y}] of mount.centers.entries()) {
      const hole = [circle(mount.bore / 2, x, y)];
      const boundary = offset(hole, 0.01);
      const touched = [board, ...extras].filter((s) => boolean(boundary, s.paths, 'intersection').length);
      // A through bore can cross multiple stacked primitives. Reject partial edge cuts.
      if (
        !touched.length ||
        touched.some((s) => boolean(boundary, s.paths, 'difference').length) ||
        mount.centers.slice(0, index).some((c) => Math.hypot(c.x - x, c.y - y) < mount.bore + 0.01)
      ) {
        problems.add('Keep mounting holes inside the board and clear of other holes.');
        continue;
      }
      for (const solid of touched) cutScrewHole(solid, hole, id, x, y, mount.bore);
      if (!mount.mounted || !support || !toSupport) continue;
      const center = new Vector3(x, y, 0).applyMatrix4(toSupport);
      const supportHole = [circle(mount.supportBore / 2, center.x, center.y)];
      if (boolean(offset(supportHole, 0.01), support.paths, 'difference').length)
        problems.add('Move the screw hole clear of panel edges and other cuts.');
      else cutScrewHole(support, supportHole, id, center.x, center.y, mount.supportBore);
    }
    for (const message of problems) issues.push({id, message});
  }
  for (const piece of pieces) {
    if (!cutters.length || !fabricated(piece.part) || !piece.paths.length) continue;
    const openings = placeholderOpenings(piece, cutters);
    if (!openings.length) continue;
    const paths = boolean(openings.flatMap(opening => opening.paths));
    piece.placeholderOpenings = paths;
    piece.veneerUncutPaths = piece.veneerPaths;
    piece.veneerOpenings = openings;
    piece.paths = cutPanel(piece.paths, paths);
    piece.veneerPaths = cutPanel(piece.veneerPaths, paths);
    if (!piece.paths.length)
      issues.push({id: piece.part.id, message: 'A placeholder cut removes the entire panel.'});
    else if (pieceCount(piece.paths) !== 1)
      issues.push({id: piece.part.id, message: 'The cut leaves separate pieces.'});
  }
  // Score only after through-cuts have established the remaining material.
  for (const piece of pieces) {
    const p = piece.part;
    for (const shape of p.design ?? []) {
      if (
        shape.annotation?.kind === 'label' &&
        (!supportedLabel.test(shape.annotation.text) || !shape.annotation.text.trim())
      ) {
        issues.push({
          id: p.id,
          message: 'Use letters A–Z, digits, spaces, periods or hyphens for a score label.',
        });
        continue;
      }
      if (shape.operation !== 'score') continue;
      const source = shape.stockContour
        ? roundCorners(
            outline(p, piece.span),
            shape.cornerRadius
          )
        : designPaths(shape);
      const score = scoreShape(shape, source, piece.paths);
      piece.scores.push(score);
      if (!score.paths.length) issues.push({id: p.id, message: 'Move the score mark onto the panel.'});
    }
    for (const mark of p.marks ?? []) {
      if (mark.kind === 'label' && (!supportedLabel.test(mark.text) || !mark.text.trim())) {
        issues.push({
          id: p.id,
          message: 'Use letters A–Z, digits, spaces, periods or hyphens for a score label.',
        });
        continue;
      }
      const paths = scoreMarkPaths(mark, piece.paths);
      if (!paths.length) issues.push({id: p.id, message: 'Move the score mark onto the panel.'});
      piece.scores.push({source: mark.id, face: mark.face, paths});
    }
    if (p.protrusion !== undefined || (!p.glue && !p.footprintScore)) continue;
    const support = supportFor(p);
    if (!support) {
      issues.push({
        id: p.id,
        message: p.glue
          ? 'Mount the assembly on a panel to complete the glue joint.'
          : 'Attach the placeholder to a panel to score its footprint.',
      });
      continue;
    }
    const relative = supportPlane(support, piece).clone().invert().multiply(piece.world);
    const face = relative.elements[10] > 0 ? 1 : -1;
    const surface = face === 1 ? -support.part.thickness : 0;
    function projectPaths(paths: Paths): Paths {
      return paths.map((r) =>
        r.map(({X, Y}) => {
          const pt = new Vector3(X, Y, 0).applyMatrix4(relative);
          return {X: pt.x, Y: pt.y};
        })
      );
    }
    if (p.footprintScore) {
      const profile = boolean([...outline(p), ...(p.primitives ?? []).flatMap(primitivePaths)]);
      const lines = shapeScores({scoreStyle: p.footprintScore, scoreAngle: 45, scoreSpacing: 4}, profile);
      const paths = clipLines(projectPaths(lines), offset(support.paths, -0.01));
      support.scores.push({source: p.id, face, paths});
      if (!paths.length) issues.push({id: p.id, message: 'Move the scored footprint onto its support.'});
      continue;
    }
    const footprint = projectPaths(piece.paths);
    if (
      Math.abs(relative.elements[14] - surface) > 0.01 ||
      !boolean(footprint, support.paths, 'intersection').length
    ) {
      issues.push({id: p.id, message: 'Move the glued part into contact with its support.'});
      continue;
    }
    connections.push([p.id, support.part.id]);
    if (p.glue === 'outline') {
      // The uncut profile supplies placement guides. Screw bores and generated slots do not.
      const guides = projectPaths(composePanel(outline(p), p.design, p.orderedDesign)).map((r) => [
        ...r,
        r[0],
      ]);
      support.scores.push({source: p.id, face, paths: clipLines(guides, offset(support.paths, -0.01))});
    }
  }
  const activeFaceGlues: FaceGlue[] = [];
  for (const glue of project.faceGlues ?? []) {
    const source = byId.get(glue.source);
    const target = byId.get(glue.target);
    if (!source || !target) continue;
    const paths = glueScore(source, target, glue);
    if (paths === undefined) {
      issues.push({id: glue.source, message: 'Bring the glued faces back into contact to score the glue outline.', clearance: true});
      continue;
    }
    activeFaceGlues.push(glue);
    connections.push([glue.source, glue.target]);
    if (paths.length) target.scores.push({source: glue.source, face: glue.targetFace, paths});
  }
  for (const hit of interferences(
    solids.flatMap((piece) => {
      // A rejected opening leaves the host uncut. Its fit warning accounts for the
      // barrel there. Extra primitives have their own solids and still test the host.
      const parent = isPlaceholder(piece.part)
        ? rejectedOpeningHosts.get(piece)
        : automatic ? null : supportFor(piece.part)?.part.id;
      return bendSolids({...piece, part: {...piece.part, parent: parent ?? null}});
    })
  )) {
    // A negative fit allowance deliberately compresses the mating edges. Recheck
    // this pair at nominal size so intersections elsewhere still get reported.
    const fit = pressFits.get(pairKey(hit.a, hit.b));
    if (
      fit &&
      !interferences(
        [fit.a, fit.b].flatMap((p, i) => bendSolids({...p, paths: boolean(p.paths, fit.cuts[i], 'difference')}))
      ).length
    )
      continue;
    const clearance = isPlaceholder(byId.get(hit.a)!.part) || isPlaceholder(byId.get(hit.b)!.part);
    issues.push({
      id: hit.a,
      other: hit.b,
      clearance,
      message: 'Intersects {other}. Move or rotate one part.',
    });
  }
  for (const piece of pieces) {
    const {bend, thickness, id} = piece.part;
    if (!bend) continue;
    if (!bendFits(bend, thickness, piece.designPaths)) {
      issues.push({id, message: 'The bend band extends past the panel.'});
      continue;
    }
    const bands = panelBends(bend);
    const cuts = hingeCutGroups(piece.paths, bend, thickness);
    piece.kerfs = cuts.flat();
    if (cuts.some((lines) => !lines.length))
      issues.push({id, message: 'The bend band has no room for hinge cuts.'});
    const corrections = bands.map((band) => {
      const trials = matchingTrials(project.bendTrials ?? [], trialFor(piece.part, band));
      const exact = trials.find((v) => v.radius === band.radius);
      const minimum = trials.find((v) => v.result === 'pass')?.radius ?? band.testedRadius;
      if (exact?.result === 'fail')
        issues.push({id, message: 'This radius failed the bend test.', clearance: true});
      else if (minimum && band.radius < minimum)
        issues.push({id, message: 'Inside radius is below the tested minimum.', clearance: true});
      return wrapCorrections(exact, band);
    });
    piece.wrapCorrection = corrections.length === 1 ? corrections[0] : {
      front: corrections.map((v) => v.front), back: corrections.map((v) => v.back)
    };
  }
  const findExposedFaces = automatic ? exposedFaces(pieces) : undefined;
  const cuttersById = new Map(cutters.map(cutter => [cutter.source.part.id, cutter]));
  for (const piece of pieces) {
    const openings = piece.veneerOpenings;
    if (!findExposedFaces && !openings?.length) continue;
    const covers = (project.veneerCovers ?? []).filter(cover => cover.panel === piece.part.id);
    let surface: {faces: Piece['exposedFaces']} | undefined;
    const resolveSurface = () => {
      if (!surface) {
        const exposed = findExposedFaces?.(piece);
        surface = {faces: openings?.length
          ? applyVeneerCovers(piece, openings, exposed, covers, cuttersById) : exposed};
      }
      return surface.faces;
    };
    // Viewport work often copies solids to apply a temporary pose. Those
    // copies do not need to resolve the scene's veneer surfaces.
    Object.defineProperties(piece, {
      exposedFaces: {get: resolveSurface, enumerable: false},
      ...(openings && {veneerOpenings: {get: () => { resolveSurface(); return openings; }, enumerable: false}}),
    });
    if (!openings?.length || !covers.length) continue;
    resolveSurface();
    for (const side of veneerSides) {
      const sources = new Set(openings.filter(opening => opening.faces[side]?.protrudes)
        .map(opening => opening.source));
      for (const source of sources) {
        issues.push({id: piece.part.id, other: source, clearance: true, veneerFace: side,
          message: '{other} protrudes through this veneer face.'});
      }
    }
  }
  const splits = new Map<string, SplitResult>();
  for (const piece of pieces) {
    if (!piece.part.seams?.length) continue;
    const plan = splitPanel(piece);
    splits.set(piece.part.id, plan);
    if (plan.error) issues.push({id: piece.part.id, message: plan.error});
  }
  return {
    joinery: project.joinery,
    pieces,
    solids,
    byId,
    issues,
    supportFor,
    splits,
    resolvedJoints,
    edgePatterns,
    overlaps,
    overlapCandidates,
    connections,
    activeFaceGlues,
    reservations,
    oppositeReservations,
    workArea: project.workArea ?? defaultWorkArea,
  };
}
export type Scene = ReturnType<typeof compile>;

export function splitPanel(piece: Piece, seams = piece.part.seams ?? []) {
  const openings = components(piece.paths).flatMap((group) => group.slice(1).map(solid));
  const guards = offset([...piece.tabs.map(solid), ...openings], 0.25);
  return partition(piece.paths, guards, seams);
}

export {cutSheets, exportSvg} from './cutPages';
