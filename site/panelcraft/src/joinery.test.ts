import {describe, expect, it} from 'vitest';
import {boolean, bounds, circle, rect} from '../../cutcharm/src/geometry';
import {compile, makePart, readProject, type Project, type Piece} from './model';
import {contactBetween, defaultMount, mountLayout, newJoint} from './joinery';
import {createPanelShape} from './panelDesign';
import {faceDesign} from './panelInlays';
import {deletePart} from './sceneParts';

const rectangle = [rect(0, 0, 1, 1)];
function cross(): Project {
  const base = makePart('Base', rectangle, 300, 100, null);
  const a = makePart('Problem', rectangle, 100, 42.25, base.id),
    b = makePart('Wall', rectangle, 300, 195, base.id);
  a.angle = -90;
  for (const p of [a, b]) p.mountJoint = {...defaultMount(), count: 2, margin: 15};
  return {version: 1, parts: [base, a, b], allowance: 0, joints: [newJoint(a.id, b.id, 'cross')]};
}
function box(): Project {
  const base = makePart('Base', rectangle, 65, 42.25, null);
  const walls = [
    [-19.625, 0],
    [19.625, 0],
    [-31, -90],
    [31, -90],
  ].map(([pos, angle]) => ({
    ...makePart('Wall', rectangle, angle ? 36.25 : 65, 30, base.id),
    angle,
    u: angle ? pos : 0,
    v: angle ? 0 : pos,
    mountJoint: {...defaultMount(), count: 3, mode: 'fingers' as const, flush: true},
  }));
  return {
    version: 1,
    parts: [base, ...walls],
    allowance: 0,
    joints: walls.slice(0, 2).flatMap((a) => walls.slice(2).map((b) => newJoint(a.id, b.id, 'finger'))),
  };
}
function wood(piece: Piece, x: number, y: number) {
  return !!boolean(piece.paths, [rect(x - 0.01, y - 0.01, 0.02, 0.02)], 'intersection').length;
}
describe('Panel joinery', () => {
  it('cuts the two halves of the common height and updates both after resizing and sliding', () => {
    const p = cross(),
      run = () => compile(readProject(JSON.stringify(p)));
    let m = run();
    const [base, a, b] = m.pieces;
    expect(m.issues).toEqual([]);
    expect(base.slots).toHaveLength(4);
    expect([wood(a, 0, -30), wood(a, 0, -10), wood(b, 0, -30), wood(b, 0, -10)]).toEqual([
      false,
      true,
      true,
      false,
    ]);
    p.parts[1].height = 60;
    p.parts[1].u = 30;
    m = run();
    expect(m.issues).toEqual([]);
    expect(wood(m.pieces[2], 30, -29)).toBe(false);
    expect(wood(m.pieces[2], 30, -31)).toBe(true);
    expect(wood(m.pieces[2], 0, -10)).toBe(true);
    p.joints![0].flip = true;
    m = run();
    expect(m.issues).toEqual([]);
    expect(wood(m.pieces[2], 30, -190)).toBe(false);
    expect(wood(m.pieces[1], 0, -2)).toBe(false);
    p.parts[1].u = 180;
    m = run();
    expect(m.resolvedJoints[0].contact).toBeUndefined();
    expect(m.issues.some((i) => i.message.includes('no longer meet'))).toBe(true);
    expect(wood(m.pieces[1], 0, -2)).toBe(true);
    p.parts[1].u = 30;
    expect(run().issues).toEqual([]);
    expect(deletePart(p, p.parts[1]).joints).toEqual([]);
  });
  it('generates four complementary box corners and keeps veneer continuous down to the underside', () => {
    const p = box(),
      a = p.parts[1];
    a.design = [createPanelShape('Button', [circle(2, 0, -16)], 'subtract')];
    const m = compile(p);
    expect(m.issues).toEqual([]);
    expect(m.resolvedJoints).toHaveLength(4);
    const [base, long, , short] = m.pieces;
    expect(base.slots).toHaveLength(12);
    expect(faceDesign(long, 'front').base.height).toBe(33);
    expect(faceDesign(long, 'back').panelOutline).toHaveLength(2);
    expect(bounds(short.veneerPaths).w).toBe(42.25);
    for (const y of [-3, -15, -27]) {
      expect(wood(long, -31, y)).not.toBe(wood(short, 19.625, y));
    }
    const before = m.pieces.map((q) => q.paths);
    expect(compile(readProject(JSON.stringify(p))).pieces.map((q) => q.paths)).toEqual(before);
  });
  it('respects manual positions and relocates automatic tabs around a reserved intersection', () => {
    const p = cross(),
      a = p.parts[1];
    a.mountJoint = {...defaultMount(), count: 1};
    const m = compile(p);
    expect(m.issues).toEqual([]);
    expect(Math.abs(bounds(m.pieces[1].tabs).x + 6)).toBeGreaterThan(7.5);
    a.mountJoint.centers = [0];
    const pinned = compile(p);
    expect(bounds(pinned.pieces[1].tabs).x).toBe(-6);
    expect(pinned.issues.some((i) => i.message.includes('tab conflicts'))).toBe(true);
  });
  it('adds tabs with changing wall length when the user chooses maximum spacing', () => {
    const p = cross(),
      a = p.parts[2];
    a.mountJoint = {...defaultMount(), spacing: 70, margin: 20};
    p.joints = [];
    let m = compile(p);
    expect(mountLayout(a, m.pieces[2].designPaths).tabs).toHaveLength(5);
    a.width = 150;
    m = compile(p);
    expect(mountLayout(a, m.pieces[2].designPaths).tabs).toHaveLength(3);
  });
  it('reserves an individually pinned tab before distributing the rest', () => {
    const p = cross(),
      a = p.parts[1];
    a.mountJoint = {...defaultMount(), count: 3, pinned: [{index: 1, offset: -35}]};
    const m = compile(p);
    expect(m.issues).toEqual([]);
    const tabs = mountLayout(a, m.pieces[1].designPaths, m.reservations.get(a.id)).tabs;
    expect(tabs[1]).toEqual([-41, -29]);
    expect(tabs[0][0]).toBeGreaterThan(tabs[1][1]);
    expect(tabs[2][1]).toBe(47);
  });
  it('accepts press-fit joints without hiding a separate unjoined collision', () => {
    const p = cross();
    p.allowance = -0.1;
    expect(compile(p).issues).toEqual([]);
    const q = {...makePart('Other', rectangle, 90, 25, p.parts[0].id), u: 20, angle: 90};
    p.parts.push(q);
    expect(
      compile(p).issues.some((i) => i.message.startsWith('Intersects') && (i.id === q.id || i.other === q.id))
    ).toBe(true);
  });
  it.each([['cross-laps', cross], ['finger joints', box]] as const)(
    'compensates the cuts in each material independently for %s',
    (_, example) => {
      const project = example();
      const receivingWall = project.parts[1];
      receivingWall.stock = 'MDF';
      const nominal = compile(project);
      const tighter = compile({...project, allowance: -0.1});
      const mixed = compile({...project, stockFits: [{stock: 'MDF', thickness: 3, allowance: -0.1}]});
      for (const piece of mixed.pieces) {
        const expected = piece.part.stock === 'MDF' ? tighter : nominal;
        expect(piece.paths).toEqual(expected.byId.get(piece.part.id)!.paths);
      }
      expect(mixed.byId.get(receivingWall.id)!.paths).not.toEqual(nominal.byId.get(receivingWall.id)!.paths);
      expect(mixed.issues).toEqual([]);
    }
  );
  it('lets each end of a spanning shelf have its own pattern', () => {
    const p = box();
    p.joints = [];
    const near = p.parts[3],
      far = p.parts[4];
    // Choose the face pointing into the box.
    const shelf = {
      ...makePart('Shelf', rectangle, 28, 40, near.id),
      kind: 'shelf' as const,
      v: -15,
      opposite: far.id,
      face: 1 as const,
      tabWidth: 3,
      mountJoint: {...defaultMount(), count: 3},
      oppositeJoint: {...defaultMount(), count: 2},
    };
    p.parts.push(shelf);
    if (!compile(p).byId.get(shelf.id)!.span) Object.assign(shelf, {face: -1});
    const m = compile(readProject(JSON.stringify(p)));
    expect(m.byId.get(near.id)!.slots).toHaveLength(3);
    expect(m.byId.get(far.id)!.slots).toHaveLength(2);
    expect(m.byId.get(shelf.id)!.tabs).toHaveLength(5);
  });
  it('distributes tabs within the real contact and carries a flush overhang down to the underside', () => {
    const base = makePart('Base', rectangle, 60, 30, null);
    const wall = {
      ...makePart('Wall', rectangle, 100, 20, base.id),
      mountJoint: {...defaultMount(), flush: true, count: 2},
    };
    const model = compile({version: 1, parts: [base, wall], allowance: 0});
    expect(model.issues).toEqual([]);
    expect(model.pieces[0].slots.map((slot) => bounds(slot).x)).toEqual([-27, 15]);
    expect(wood(model.pieces[1], 40, 2)).toBe(true);
    expect(wood(model.pieces[1], 0, 2)).toBe(false);
  });
  it('rejects duplicate or dangling references and ignores separated panels as suggestions', () => {
    const p = box();
    p.joints!.push({...p.joints![0]});
    expect(() => readProject(JSON.stringify(p))).toThrow();
    p.joints!.pop();
    p.joints![0].a = 'missing';
    expect(() => readProject(JSON.stringify(p))).toThrow();
    p.joints = [];
    p.parts[3].u = -42;
    const m = compile(p);
    expect(contactBetween(m.pieces[1], m.pieces[3])).toBeUndefined();
  });
});
