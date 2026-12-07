import {pageSvg} from './cutPages';
import {createPanelShape, designPaths, editableShapes, composePanel} from './panelDesign';
import {orderedLayers, arrangeLayers} from './layers';
import {describe, expect, it} from 'vitest';
import {Vector3} from 'three';
import {area, boolean, bounds, circle, pathData, rect} from '../../cutcharm/src/geometry';
import {
  compile,
  outline,
  cutSheets,
  example,
  exportSvg,
  makePart,
  readProject,
  groupMounted,
  memberAtScope,
  setHoleDistance,
  removeMountCenters,
} from './model';

function allPageSvgs(scene: ReturnType<typeof compile>, pass: 'front' | 'back' = 'front') {
  const layout = cutSheets(scene);
  return layout.sheets.map((_, i) => pageSvg(layout, i, pass)).join('');
}

describe('PanelCraft assemblies', () => {
  it.each(['Village', 'Organizer', 'Empty base'] as const)(
    'exports the complete %s example by stock',
    (kind) => {
      const project = readProject(JSON.stringify(example(kind))),
        scene = compile(project);
      expect(scene.issues).toEqual([]);
      const layout = cutSheets(scene);
      expect(layout.sheets.flatMap((s) => s.items)).toHaveLength(project.parts.length);
      expect(allPageSvgs(scene)).toContain('mm" viewBox=');
    }
  );
  it('cuts a rotated slot to measured stock thickness with a tab flush to the far face', () => {
    const p = example('Empty base'),
      base = p.parts[0];
    base.thickness = 5;
    p.allowance = 0.15;
    const wall = makePart('Wall', [rect(0, 0, 50, 60)], 50, 60, base.id);
    Object.assign(wall, {thickness: 2, angle: 90, u: 3, v: 4, tabWidth: 14});
    p.parts.push(wall);
    const scene = compile(p);
    expect(scene.issues).toEqual([]);
    const slot = scene.byId.get(base.id)!.slots[0];
    const b = bounds(slot);
    expect(b.w).toBeCloseTo(2.15);
    expect(b.h).toBeCloseTo(14);
    expect(b.x + b.w / 2).toBeCloseTo(3);
    expect(b.y + b.h / 2).toBeCloseTo(4);
    const child = scene.byId.get(wall.id)!;
    expect(bounds(child.paths).y + bounds(child.paths).h).toBe(5);
    expect(new Vector3(0, 5, -1).applyMatrix4(child.world).y).toBeCloseTo(0);
    expect(boolean(scene.byId.get(base.id)!.paths, slot, 'intersection')).toEqual([]);
  });
  it('places a shelf on the face of a wall and carries it when that wall moves', () => {
    const p = example('Empty base'),
      base = p.parts[0];
    const wall = makePart('Wall', [rect(0, 0, 60, 40)], 60, 40, base.id);
    const shelf = {...makePart('Shelf', [rect(0, 0, 30, 20)], 30, 20, wall.id), v: -18};
    p.parts.push(wall, shelf);
    const first = compile(p);
    expect(first.issues).toEqual([]);
    const old = new Vector3(0, 0, -shelf.thickness / 2).applyMatrix4(first.byId.get(shelf.id)!.world);
    wall.u = 15;
    wall.v = -3;
    shelf.face = -1;
    const next = compile(p),
      updated = new Vector3(0, 0, -shelf.thickness / 2).applyMatrix4(next.byId.get(shelf.id)!.world);
    expect(next.issues).toEqual([]);
    expect(updated.x - old.x).toBeCloseTo(15);
    expect(updated.y).toBeCloseTo(old.y);
    expect(updated.z).not.toBeCloseTo(old.z);
  });
  it('allows slots beyond the support while detecting overlapping slots and crossing silhouettes', () => {
    const p = example('Empty base'),
      base = p.parts[0];
    const wall = makePart('Wall', [rect(0, 0, 70, 30)], 70, 30, base.id);
    p.parts.push(wall, {...wall, id: 'divider', angle: 90});
    expect(() => exportSvg(compile(p))).toThrow('slots overlap');
    p.parts[2].u = 25;
    expect(compile(p).issues.map((i) => i.message)).toEqual(['Intersects {other}. Move or rotate one part.']);
    p.parts[2].u = 300;
    expect(() => exportSvg(compile(p))).not.toThrow();
  });
  it('preserves holes and rejects detached supports and cycles on import', () => {
    const p = example('Village'),
      valid = compile(p);
    expect(valid.pieces.find((q) => q.part.name === 'Cottage')!.paths.some((r) => area(r) < 0)).toBe(true);
    p.parts[1].parent = p.parts[2].id;
    p.parts[2].parent = p.parts[1].id;
    expect(() => readProject(JSON.stringify(p))).toThrow();
  });
});

describe('Cabinet shelves', () => {
  it('updates both slot patterns and mounted placeholder when the shelf or walls move', () => {
    const p = readProject(JSON.stringify(example('Cabinet shelves')));
    const [base, left, right, shelf, , speaker] = p.parts;
    const first = compile(p);
    expect(first.issues).toEqual([]);
    expect(first.byId.get(shelf.id)!.span).toBeCloseTo(213);
    const speakerPosition = (scene: typeof first) =>
      new Vector3().setFromMatrixPosition(scene.byId.get(speaker.id)!.world);
    const slots = (scene: typeof first, id: string) =>
      scene.byId
        .get(id)!
        .slots.slice(0, 2)
        .map((s) => bounds(s).y);
    const before = [slots(first, left.id), slots(first, right.id)];
    right.u += 16;
    base.width += 40;
    shelf.v -= 11;
    const after = compile(p);
    expect(after.issues).toEqual([]);
    expect(after.byId.get(shelf.id)!.span).toBeCloseTo(229);
    for (const [i, wall] of [left, right].entries()) {
      expect(slots(after, wall.id)).toEqual(before[i].map((y) => y - 11));
    }
    expect(speakerPosition(after).y - speakerPosition(first).y).toBeCloseTo(11);
    const svg = allPageSvgs(after);
    expect(svg).toContain('<title>Speaker shelf</title>');
    expect(svg).not.toContain('<title>Left speaker</title>');
    expect(svg.match(/<path /g) || []).toHaveLength(5);
  });
  it('reports real placeholder collisions, allows placeholder contact, and blocks invalid shelf joints', () => {
    const p = example('Cabinet shelves');
    const [, , right, upper, lower] = p.parts;
    const board = p.parts.at(-1)!;
    upper.v = lower.v - board.clearance - board.thickness - (lower.thickness + upper.thickness) / 2;
    expect(compile(p).issues).toEqual([]);
    upper.v += 4;
    const scene = compile(p);
    expect(scene.issues.some((i) => i.clearance)).toBe(true);
    expect(() => exportSvg(scene)).not.toThrow();
    right.angle += 15;
    expect(() => exportSvg(compile(p))).toThrow('parallel wall');
    upper.opposite = upper.id;
    expect(() => readProject(JSON.stringify(p))).toThrow();
  });
});

describe('Nested cabinet', () => {
  it('moves the speaker shelf, rings, speakers and both sets of wall slots together', () => {
    const p = readProject(JSON.stringify(example('Nested cabinet')));
    const group = p.parts.find((part) => part.name === 'Speaker module')!;
    const members = p.parts.filter((part) => part.owner === group.id);
    expect(members.map((part) => part.name).sort()).toEqual([
      'Left retaining ring',
      'Left speaker',
      'Right retaining ring',
      'Right speaker',
      'Speaker shelf',
    ]);
    const shelf = members.find((part) => part.kind === 'shelf')!;
    const before = compile(p);
    group.v -= 7;
    const after = compile(p);
    expect(after.issues).toEqual([]);
    for (const part of members) {
      expect(memberAtScope(after.byId, part.id, null)).toBe(group.id);
      expect(
        after.byId.get(part.id)!.world.elements[13] - before.byId.get(part.id)!.world.elements[13]
      ).toBeCloseTo(7);
    }
    const guides = (scene: typeof before) =>
      scene.byId.get(shelf.id)!.scores.map((s) => pathData(s.paths, false));
    expect(guides(after)).toEqual(guides(before));
    for (const id of [group.parent!, shelf.opposite!]) {
      const wall = after.byId.get(id)!;
      expect(
        wall.slots.filter(
          (slot, i) => Math.abs(bounds(slot).y - bounds(before.byId.get(id)!.slots[i]).y + 7) < 0.001
        )
      ).toHaveLength(2);
    }
  });
  it('moves a cage, its drive and three cut slots together in shelf coordinates', () => {
    const p = readProject(JSON.stringify(example('Nested cabinet')));
    const named = (name: string) => p.parts.find((part) => part.name === name)!;
    const shelf = named('Electronics shelf'),
      cage = named('HDD cage'),
      drive = named('Hard drive');
    const mod = named('Electronics module'),
      left = named('Left wall'),
      right = named('Right wall');
    const before = compile(p);
    expect(before.issues).toEqual([]);
    expect(memberAtScope(before.byId, drive.id, null)).toBe(mod.id);
    expect(memberAtScope(before.byId, drive.id, mod.id)).toBe(cage.id);
    expect(memberAtScope(before.byId, left.id, cage.id)).toBeUndefined();
    const relative = (scene: typeof before, id: string, parent: string) =>
      scene.byId.get(parent)!.world.clone().invert().multiply(scene.byId.get(id)!.world);
    cage.u += 5;
    const moved = compile(p);
    expect(moved.issues).toEqual([]);
    expect(
      relative(moved, drive.id, shelf.id).elements[12] - relative(before, drive.id, shelf.id).elements[12]
    ).toBeCloseTo(5);
    const slots = (scene: typeof before, id: string) => scene.byId.get(id)!.slots.map((slot) => bounds(slot));
    expect(slots(moved, shelf.id)).toHaveLength(3);
    slots(moved, shelf.id).forEach((b, i) => expect(b.x - slots(before, shelf.id)[i].x).toBeCloseTo(5));
    mod.v -= 7;
    const lifted = compile(p);
    expect(lifted.issues).toEqual([]);
    slots(lifted, shelf.id).forEach((b, i) => {
      const was = slots(moved, shelf.id)[i];
      for (const field of ['x', 'y', 'w', 'h'] as const) expect(b[field]).toBeCloseTo(was[field], 8);
    });
    for (const wall of [left, right]) {
      expect(
        slots(lifted, wall.id).filter((slot, i) => Math.abs(slot.y - slots(moved, wall.id)[i].y + 7) < 0.001)
      ).toHaveLength(2);
    }
    expect(
      lifted.byId.get(drive.id)!.world.elements[13] - moved.byId.get(drive.id)!.world.elements[13]
    ).toBeCloseTo(7);
    expect(cutSheets(lifted).sheets.flatMap((s) => s.items)).toHaveLength(11);
    expect(allPageSvgs(lifted)).not.toContain('HDD cage');
    cage.parent = null;
    expect(compile(p).byId.get(shelf.id)!.slots).toHaveLength(0);
    cage.parent = cage.id;
    expect(() => readProject(JSON.stringify(p))).toThrow();
  });
  it('groups mounted parts while retaining geometry, both end joints and the placeholder pose', () => {
    const project = example('Cabinet shelves'),
      before = compile(project);
    const {project: grouped} = groupMounted(project, project.parts[4], 'Lower module');
    const after = compile(readProject(JSON.stringify(grouped)));
    expect(allPageSvgs(after)).toBe(allPageSvgs(before));
    for (const piece of before.pieces)
      expect(after.byId.get(piece.part.id)!.world.elements).toEqual(piece.world.elements);
  });
});

describe('Board screw mounts', () => {
  it('cuts independently sized bores at the transformed centers on either face', () => {
    const p = example('Cabinet shelves');
    const board = p.parts.at(-1)!;
    const shelf = p.parts[4];
    board.screwMount!.centers = [
      {x: 2, y: 7},
      {x: 8, y: -3},
    ];
    board.screwMount!.supportBore = 4;
    board.u = 9;
    board.v = -83;
    board.angle = 90;
    for (const face of [1, -1] as const) {
      board.face = face;
      const scene = compile(readProject(JSON.stringify(p)));
      const piece = scene.byId.get(shelf.id)!;
      expect(piece.screwHoles).toHaveLength(2);
      for (const [i, {center, diameter, source}] of piece.screwHoles.entries()) {
        const {x, y} = board.screwMount!.centers[i];
        expect(center.x).toBeCloseTo(9 - face * y);
        expect(center.y).toBeCloseTo(-83 + x);
        expect(source).toBe(board.id);
        expect(diameter).toBe(4);
        const ring = piece.paths.find((r) => Math.abs(bounds([r]).x - (center.x - 2)) < 0.001)!;
        expect(bounds([ring]).w).toBeCloseTo(4);
      }
      expect(scene.byId.get(board.id)!.paths).toHaveLength(3);
      expect(allPageSvgs(scene)).not.toContain('Main board');
    }
    const before = allPageSvgs(compile(p));
    board.clearance += 9;
    expect(allPageSvgs(compile(p))).toBe(before);
    board.screwMount!.mounted = false;
    const unmounted = compile(p);
    expect(unmounted.byId.get(shelf.id)!.screwHoles).toHaveLength(0);
    expect(unmounted.byId.get(board.id)!.paths).toHaveLength(3);
    expect(allPageSvgs(unmounted)).not.toBe(before);
  });

  it('rejects holes on slots, outer edges, and earlier bores', () => {
    const p = example('Nested cabinet');
    const board = p.parts.find((part) => part.name === 'Main board')!;
    const shelf = p.parts.find((part) => part.name === 'Electronics shelf')!;
    const slot = bounds(compile(p).byId.get(shelf.id)!.slots[0]);
    board.screwMount!.centers = [{x: slot.x + slot.w / 2 - board.u, y: slot.y + slot.h / 2 - board.v}];
    expect(() => exportSvg(compile(p))).toThrow('other cuts');
    board.screwMount!.centers = [{x: 36, y: 0}];
    expect(() => exportSvg(compile(p))).toThrow('inside the board');
    board.screwMount!.centers = [
      {x: 0, y: 0},
      {x: 0, y: 0},
    ];
    expect(() => exportSvg(compile(p))).toThrow('clear of other holes');
    board.screwMount!.bore = -1;
    expect(() => readProject(JSON.stringify(p))).toThrow('Invalid scene');
  });
});

describe('Compound placeholders and sketch dimensions', () => {
  it('lets the plug pass through the cage opening and detects it hitting the wall', () => {
    const p = readProject(JSON.stringify(example('Nested cabinet')));
    const drive = p.parts.find((part) => part.name === 'Hard drive')!;
    const wall = p.parts.find((part) => part.name === 'Cage left wall')!;
    const first = compile(p);
    expect(first.issues).toEqual([]);
    expect(first.solids.filter((s) => s.part.id === drive.id)).toHaveLength(2);
    drive.primitives![0].x += 10;
    const shifted = compile(p);
    expect(
      shifted.issues.filter(
        (i) => i.clearance && [i.id, i.other].includes(drive.id) && [i.id, i.other].includes(wall.id)
      )
    ).toHaveLength(1);
    expect(allPageSvgs(shifted)).toEqual(allPageSvgs(first));
    Object.assign(drive.primitives![0], {x: 0, y: 0, z: -2});
    const embedded = compile(p);
    expect(
      embedded.issues.some(
        (i) => i.clearance && [i.id, i.other].includes(drive.id) && [i.id, i.other].includes(drive.parent!)
      )
    ).toBe(true);
  });
  it('keeps the first center fixed, updates shelf cuts, and remaps dimensions after hole deletion', () => {
    const p = example('Nested cabinet'),
      board = p.parts.find((p) => p.name === 'Main board')!;
    const shelf = p.parts.find((p) => p.name === 'Electronics shelf')!;
    const mount = board.screwMount!,
      d = {a: 1, b: 2, offset: 8};
    mount.dimensions = [d];
    const before = compile(p);
    board.screwMount = setHoleDistance(mount, d, 77)!;
    const after = compile(readProject(JSON.stringify(p)));
    expect(after.issues).toEqual([]);
    expect(board.screwMount.centers[1]).toEqual(mount.centers[1]);
    expect(board.screwMount.centers[2].y - mount.centers[1].y).toBe(77);
    expect(
      after.byId.get(shelf.id)!.screwHoles[2].center.y - before.byId.get(shelf.id)!.screwHoles[2].center.y
    ).toBeCloseTo(-9);
    const renumbered = removeMountCenters(board.screwMount, [0])!;
    expect(renumbered.dimensions).toEqual([{a: 0, b: 1, offset: 8}]);
    expect(removeMountCenters(renumbered, [1])!.dimensions).toEqual([]);
    board.screwMount.dimensions = [{...d, b: 42}];
    expect(() => readProject(JSON.stringify(p))).toThrow();
  });
});

describe('Glue joints and face scoring', () => {
  it('moves both elliptical outlines with the ring, without cutting the receiving panel', () => {
    const p = readProject(JSON.stringify(example('Nested cabinet')));
    const ring = p.parts.find((p) => p.name === 'Left retaining ring')!;
    const shelf = p.parts.find((p) => p.name === 'Speaker shelf')!;
    const scene = compile(p);
    const target = scene.byId.get(shelf.id)!;
    const guide = target.scores.find((s) => s.source === ring.id)!;
    expect(guide.paths.length).toBeGreaterThanOrEqual(2);
    expect(bounds(guide.paths)).toMatchObject({w: 59, h: 69});
    expect(guide.face).toBe(1);
    ring.face = -1;
    ring.u += 4;
    ring.angle = 90;
    const changed = compile(p);
    expect(changed.issues).toEqual([]);
    const later = changed.byId.get(shelf.id)!;
    expect(later.paths).toEqual(target.paths);
    const back = later.scores.find((s) => s.source === ring.id)!;
    expect(back.face).toBe(-1);
    expect(bounds(back.paths)).toMatchObject({w: 69, h: 59, x: -30.5});
    expect(allPageSvgs(changed, 'back')).toContain('scale(-1 1)');
    expect(allPageSvgs(changed, 'back')).not.toContain('inkscape:label="Cut"');
    expect(allPageSvgs(changed)).toContain('inkscape:label="Score front"');
    ring.glue = 'plain';
    expect(
      compile(p)
        .byId.get(shelf.id)!
        .scores.some((s) => s.source === ring.id)
    ).toBe(false);
    ring.u = 400;
    expect(() => exportSvg(compile(p))).toThrow('contact');
  });
  it('projects a spaced component and its plug while leaving the shelf cut profile intact', () => {
    const p = example('Nested cabinet');
    const drive = p.parts.find((p) => p.name === 'Hard drive')!,
      floor = p.parts.find((p) => p.name === 'Cage floor')!;
    const before = compile(p);
    drive.footprintScore = 'outline';
    const target = compile(p).byId.get(floor.id)!;
    const guide = target.scores.find((s) => s.source === drive.id)!;
    expect(guide.face).toBe(-1);
    expect(guide.paths.length).toBeGreaterThan(0);
    expect(target.paths).toEqual(before.byId.get(floor.id)!.paths);
    drive.footprintScore = 'crosshatch';
    const hatching = compile(readProject(JSON.stringify(p))).byId.get(floor.id)!.scores[0];
    expect(hatching.paths.length).toBeGreaterThan(guide.paths.length);
    drive.clearance += 5;
    expect(compile(p).byId.get(floor.id)!.scores[0].paths).toEqual(hatching.paths);
  });
  it('preserves the guide through grouping and switches faces on a flipped workplane', () => {
    const p = example('Nested cabinet'),
      ring = p.parts.find((p) => p.name === 'Left retaining ring')!;
    const shelf = p.parts.find((p) => p.name === 'Speaker shelf')!;
    const guide = (scene: ReturnType<typeof compile>) =>
      scene.byId.get(shelf.id)!.scores.find((s) => s.source === ring.id)!;
    const original = guide(compile(p));
    const {project, assembly} = groupMounted(p, ring, 'Ring mount');
    expect(guide(compile(project))).toEqual(original);
    assembly.face = -1;
    expect(guide(compile(project)).face).toBe(-1);
    assembly.parent = null;
    expect(compile(project).issues.some((i) => i.id === ring.id && !i.clearance)).toBe(true);
  });
  it('clips an arrow across a hole and preserves score registration through sheet layout', () => {
    const p = example('Empty base'),
      base = p.parts[0];
    base.paths = boolean([rect(-20, -20, 40, 40)], [rect(-2, -2, 4, 4)], 'difference');
    base.width = base.height = 40;
    base.marks = [{id: 'one', kind: 'arrow', text: '', x: 0, y: 0, angle: 0, size: 20, face: 1}];
    const scene = compile(p),
      lines = scene.byId.get(base.id)!.scores[0].paths;
    const horizontal = lines
      .filter((line) => line.every((pt) => pt.Y === 0))
      .map((line) => bounds([line]))
      .sort((a, b) => a.x - b.x);
    expect(horizontal.map((b) => [b.x, b.w])).toEqual([
      [-10, 8],
      [2, 8],
    ]);
    const item = cutSheets(scene).sheets[0].items[0];
    expect(bounds(item.scores[0].paths).x - bounds(lines).x).toBe(bounds(item.paths).x + 20);
    const modified = JSON.parse(JSON.stringify(p));
    modified.parts[0].marks[0].size = -1;
    expect(() => readProject(JSON.stringify(modified))).toThrow();
  });
});

describe('Layered screen panel', () => {
  it('aligns the round bores and hexagonal head openings, and seats every physical layer', () => {
    const p = readProject(JSON.stringify(example('Screen panel')));
    const stack = p.parts.find((p) => p.stack)!;
    const layers = orderedLayers(p, stack.id);
    expect(layers.map((l) => l.name)).toEqual([
      'Screen back plate',
      'Rear spacer frame',
      'Front spacer frame',
      'Front bezel',
    ]);
    const check = () => {
      const scene = compile(p);
      expect(scene.issues).toEqual([]);
      const stackPieces = layers.map((l) => scene.byId.get(l.id)!);
      const back = stackPieces[0];
      let depth = 0;
      for (const piece of stackPieces) {
        const relative = back.world.clone().invert().multiply(piece.world);
        expect(relative.elements[14]).toBeCloseTo(-depth);
        depth += piece.part.thickness;
        expect(piece.screwHoles).toHaveLength(4);
        for (const [i, h] of piece.screwHoles.entries()) {
          const projected = new Vector3(h.center.x, h.center.y, 0).applyMatrix4(relative);
          expect(projected.x).toBeCloseTo(back.screwHoles[i].center.x);
          expect(projected.y).toBeCloseTo(back.screwHoles[i].center.y);
        }
        expect(piece.paths).toHaveLength(6);
      }
      const bezel = stackPieces[3];
      expect(bezel.paths.filter((r) => r.length === 6)).toHaveLength(4);
      expect(bezel.screwHoles[0].acrossFlats).toBe(stack.stack!.acrossFlats);
      expect(bounds([bezel.paths.find((r) => r.length === 6)!]).h).toBeCloseTo(stack.stack!.acrossFlats, 2);
      const svg = allPageSvgs(scene);
      for (const layer of layers) expect(svg).toContain('<title>' + layer.name + '</title>');
      return scene;
    };
    const before = check();
    layers[1].thickness += 2;
    stack.stack!.centers[0].y += 3;
    stack.v += 4;
    const after = check();
    for (const id of [stack.parent!, layers[0].opposite!]) {
      const slots = (s: typeof after) => s.byId.get(id)!.slots.map((slot) => bounds(slot).y);
      expect(slots(after).filter((y, i) => Math.abs(y - slots(before)[i] - 4) < 0.001)).toHaveLength(2);
    }
    layers[2].layer!.fastener = 'none';
    expect(compile(p).byId.get(layers[2].id)!.screwHoles).toHaveLength(0);
    stack.stack!.centers[0] = {x: 0, y: 0};
    expect(() => exportSvg(compile(p))).toThrow('screws clear');
  });
  it('restacks actual panels, round-trips the order, and rejects broken chains', () => {
    const p = example('Screen panel');
    const stack = p.parts.find((p) => p.stack)!;
    const [back, rear, front, bezel] = orderedLayers(p, stack.id);
    rear.thickness = 5;
    const next = readProject(JSON.stringify(arrangeLayers(p, stack, [back, bezel, rear, front])));
    const scene = compile(next);
    expect(scene.issues).toEqual([]);
    expect(next.parts.filter((p) => p.owner === stack.id && p.layer).map((p) => p.id)).toEqual([
      back.id,
      bezel.id,
      rear.id,
      front.id,
    ]);
    expect(orderedLayers(next, stack.id).map((l) => l.id)).toEqual(
      [back, bezel, rear, front].map((l) => l.id)
    );
    const a = scene.byId.get(rear.id)!,
      b = scene.byId.get(front.id)!;
    expect(a.world.clone().invert().multiply(b.world).elements[14]).toBeCloseTo(-5);
    next.parts.find((p) => p.id === front.id)!.parent = back.id;
    expect(() => readProject(JSON.stringify(next))).toThrow('Invalid scene');
  });
});

describe('Panel design operations', () => {
  it('cuts a circle, restores a bridge, and clips a back score to the resulting material', () => {
    const p = example('Empty base'),
      panel = p.parts[0];
    const hole = createPanelShape('Round opening', [circle(15)], 'subtract');
    const bridge = createPanelShape('Bridge', [rect(-18, -2, 36, 4)], 'add');
    const score = createPanelShape(
      'Vertical score',
      [
        [
          {X: 0, Y: -25},
          {X: 0, Y: 25},
        ],
      ],
      'score',
      -1
    );
    score.open = true;
    panel.design = [hole, score, bridge];
    const scene = compile(readProject(JSON.stringify(p)));
    const part = scene.byId.get(panel.id)!;
    expect(scene.issues).toEqual([]);
    expect(part.paths).toHaveLength(3);
    const ySpans = part.scores[0].paths.map((r) => bounds([r])).sort((a, b) => a.y - b.y);
    expect(ySpans.map((b) => [b.y, b.h])).toEqual([
      [-25, 10],
      [-2, 4],
      [15, 10],
    ]);
    const layout = cutSheets(scene).sheets[0].items[0];
    expect(allPageSvgs(scene)).toContain(pathData(layout.paths));
    expect(allPageSvgs(scene, 'back')).toContain(pathData(layout.scores[0].paths, false));
    panel.design = [bridge, score, hole];
    const reversed = compile(p).byId.get(panel.id)!;
    expect(reversed.paths).toHaveLength(2);
    expect(reversed.scores[0].paths).toHaveLength(2);
  });
  it('keeps mounting slots and stack screws through added material, and imports old window cutouts', () => {
    const p = example('Screen panel'),
      stack = p.parts.find((p) => p.stack)!;
    const layers = orderedLayers(p, stack.id),
      back = layers[0],
      bezel = layers[3];
    for (const layer of [back, bezel]) {
      const o = layer.design![0];
      const b = bounds(designPaths(o));
      const originY = layer === back ? stack.stack!.originY : 0;
      layer.layer!.opening = {x: b.x + b.w / 2, y: b.y + b.h / 2 - originY, width: b.w, height: b.h};
      delete layer.design;
    }
    const restored = readProject(JSON.stringify(p)),
      scene = compile(restored);
    expect(scene.issues).toEqual([]);
    for (const id of [back.id, bezel.id]) {
      const sheet = scene.byId.get(id)!;
      expect(sheet.part.layer!.opening).toBeUndefined();
      expect(sheet.part.design![0].operation).toBe('subtract');
      expect(sheet.paths).toHaveLength(6);
      const h = sheet.screwHoles[0].center;
      sheet.part.design!.push(createPanelShape('Pad', [rect(h.x - 4, h.y - 4, 8, 8)], 'add'));
    }
    const wall = scene.byId.get(stack.parent!)!,
      slot = wall.slots[0];
    wall.part.design = [createPanelShape('Cover slot', slot, 'add')];
    const updated = compile(restored);
    expect(updated.issues).toEqual([]);
    expect(boolean(updated.byId.get(wall.part.id)!.paths, slot, 'intersection')).toEqual([]);
    expect(updated.byId.get(bezel.id)!.screwHoles).toHaveLength(4);
  });
  it('uses the same editable spline for a side-wall outline and scoring', () => {
    const p = example('Organizer'),
      wall = p.parts[1];
    const contour = createPanelShape(
      'Side profile',
      [rect(-wall.width / 2, -wall.height, wall.width, wall.height)],
      'outline'
    );
    contour.contours[0][0].smooth = true;
    contour.contours[0][0].tangent = {X: 9, Y: -6};
    wall.design = [contour];
    const result = compile(readProject(JSON.stringify(p))).byId.get(wall.id)!;
    expect(result.paths.flat().length).toBeGreaterThan(12);
    expect(bounds(result.paths).y).toBeLessThan(-wall.height);
    const original = pathData(result.paths);
    contour.contours[0][0].tangent = {X: 5, Y: -1};
    expect(pathData(compile(p).byId.get(wall.id)!.paths)).not.toBe(original);
    contour.open = true;
    expect(() => readProject(JSON.stringify(p))).toThrow('Invalid scene');
    contour.operation = 'score';
    expect(readProject(JSON.stringify(p)).parts[1].design![0].open).toBe(true);
  });
});

describe('Ordered panel workspace', () => {
  it('can remove every additive shape, with no material left behind', () => {
    const p = example('Empty base'),
      panel = p.parts[0],
      base = outline(panel);
    const list = editableShapes(panel, base);
    expect(list.map((s) => s.operation)).toEqual(['add']);
    const cut = createPanelShape('Round hole', [circle(15)], 'subtract');
    const bridge = createPanelShape('Bridge', [rect(-18, -2, 36, 4)], 'add');
    panel.orderedDesign = true;
    panel.design = [...list, cut, bridge];
    const built = () => compile(readProject(JSON.stringify(p))).byId.get(panel.id)!.paths;
    expect(built()).toHaveLength(3);
    panel.design = [cut, ...list, bridge];
    expect(built()).toHaveLength(1);
    panel.width += 20;
    expect(bounds(built()).w).toBeCloseTo(panel.width, 2);
    panel.design = [cut];
    expect(built()).toEqual([]);
    panel.design = [];
    expect(built()).toEqual([]);
  });
  it('preserves older replacement outlines and both faces of an annotation after conversion', () => {
    const p = example('Empty base'),
      panel = p.parts[0],
      base = outline(panel);
    const window = createPanelShape('Opening', [circle(2)], 'subtract');
    const replacement = createPanelShape('Profile', [rect(-25, -15, 50, 30)], 'outline');
    panel.design = [window, replacement];
    panel.marks = [{id: 'letter', kind: 'label', text: 'F', size: 4, face: -1, x: 4, y: 2, angle: 15}];
    const before = compile(p).byId.get(panel.id)!;
    panel.design = editableShapes(panel, base);
    panel.orderedDesign = true;
    delete panel.marks;
    const after = compile(readProject(JSON.stringify(p))).byId.get(panel.id)!;
    expect(after.paths).toEqual(before.paths);
    expect(after.scores).toEqual(before.scores);
    const label = panel.design[1];
    label.operation = 'subtract';
    expect(composePanel(base, panel.design, true).length).toBeGreaterThan(1);
    label.operation = 'add';
    expect(composePanel(base, panel.design, true)).toHaveLength(1);
  });
  it('fits a reordered shelf stock contour to the current wall span', () => {
    const p = example('Screen panel'),
      back = p.parts.find((q) => q.name === 'Screen back plate')!;
    const span = compile(p).byId.get(back.id)!.span!;
    const base = [rect(-back.width / 2, -span, back.width, span)];
    back.design = editableShapes(back, base);
    back.orderedDesign = true;
    const wall = p.parts.find((q) => q.id === back.opposite)!;
    wall.u += 5;
    const changed = compile(p).byId.get(back.id)!;
    expect(changed.span).not.toBe(span);
    const stock = editableShapes(back, [rect(-back.width / 2, -changed.span!, back.width, changed.span!)])[0];
    expect(bounds(designPaths(stock)).h).toBeCloseTo(changed.span!);
    expect(bounds(changed.paths).h).toBeCloseTo(changed.span! + 6, 2);
  });
});
