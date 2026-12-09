import {describe, expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import {Vector3} from 'three';
import {bounds, components} from '../../cutcharm/src/geometry';
import {compile, readProject} from './model';
import {
  combineBends,
  panelBends,
  hingeCuts,
  foldFrame,
  bandLength,
  bendRange,
  facePoint,
  foldedPoint,
} from './bends';
import {
  changePanelBend,
  angleForDrag,
  editGrip,
  gripValue,
  radiusForDrag,
  profileDimensions,
  bendPoint,
} from './bendControls';
import {faceDesign} from './panelInlays';
import {cutSheets, pageSvg} from './cutPages';
import {veneerGeometry} from './veneerPreview';

const sample = readFileSync(new URL('../../../public/panelcraft/bend-test.json', import.meta.url), 'utf8');
describe('single-bend fabrication sample', () => {
  it('joins a 37 mm strip to both cheeks, one tab on each flat, leaving two design openings', () => {
    const scene = compile(readProject(sample)),
      p = scene.byId.get('strip')!,
      b = p.part.bend!,
      t = p.part.thickness;
    expect(scene.issues).toEqual([]);
    expect(p.span).toBe(37);
    const [start, end] = bendRange(b, t),
      size = bounds(p.designPaths);
    expect(start - size.x).toBeCloseTo(50);
    expect(size.x + size.w - end).toBeCloseTo(50, 2);
    expect(bandLength(b, t)).toBeCloseTo((26.5 * Math.PI) / 2);
    for (const id of ['left', 'right']) {
      const cheek = scene.byId.get(id)!;
      expect(cheek.slots).toHaveLength(2);
      const [a, c] = cheek.slots.map((slot) => bounds(slot));
      expect([a.w, a.h, c.w, c.h]).toEqual([8, 3, 3, 8]);
      const relative = cheek.world.clone().invert().multiply(p.world);
      for (const [index, u] of [-p.part.width / 4, p.part.width / 4].entries()) {
        const center = foldedPoint(u, id === 'left' ? 0 : -37, -t / 2, b, t).applyMatrix4(relative);
        const box = index ? c : a;
        expect(center.x).toBeCloseTo(box.x + box.w / 2);
        expect(center.y).toBeCloseTo(box.y + box.h / 2);
      }
    }
    const layout = cutSheets(scene, {id: 'strip', section: ''});
    const svg = pageSvg(layout, 0);
    expect(svg).toContain('inkscape:label="Kerf bends"');
    expect(svg.match(/inkscape:label="Kerf bends"\s*><path d="([^"]+)/)?.[1]).not.toMatch(/Z/i);
    expect(pageSvg(layout, 0, 'back')).not.toContain('Kerf bends');
    for (const line of p.kerfs!) {
      expect(line[0].X).toBeGreaterThan(start);
      expect(line[0].X).toBeLessThan(end);
    }
    const [front, back] = (['front', 'back'] as const).map((s) => faceDesign(p, s));
    expect(front.base.width).toBeCloseTo(100 + (25 * Math.PI) / 2, 2);
    expect(back.base.width - front.base.width).toBeCloseTo(1.2 + (3 * Math.PI) / 2, 2);
    for (const design of [front, back]) {
      const [, ...openings] = components(design.panelOutline!)[0];
      expect(openings).toHaveLength(2);
      const centers = openings
        .map((r) => bounds([r]))
        .map((v) => {
          expect(v.w).toBeCloseTo(6, 2);
          expect(v.h).toBeCloseTo(6, 2);
          return v.x + v.w / 2;
        })
        .sort((a, b) => a - b);
      expect(centers[0]).toBeCloseTo(25, 2);
      expect(design.base.width - centers[1]).toBeCloseTo(25, 2);
    }
  });
  it('extends either flat while keeping the bend, registration holes and mounted frame in place', () => {
    const project = readProject(sample);
    const before = compile(project).byId.get('strip')!;
    const bend = before.part.bend!;
    const part = project.parts.find((p) => p.id === 'strip')!;
    const getStrip = () => compile(readProject(JSON.stringify(project))).byId.get('strip')!;
    const beforeSize = bounds(before.designPaths);
    const holes = (piece: typeof before) =>
      components(piece.designPaths)[0]
        .slice(1)
        .map((r) => bounds([r]));
    Object.assign(part, editGrip(before, bend, 'first', gripValue(before, bend, 'first') + 3));
    const first = getStrip();
    expect(gripValue(first, bend, 'last')).toBeCloseTo(gripValue(before, bend, 'last'), 3);
    Object.assign(part, editGrip(first, bend, 'last', gripValue(first, bend, 'last') + 3.5));
    const after = getStrip();
    expect(bounds(after.designPaths).x).toBeCloseTo(beforeSize.x - 3, 3);
    expect(bounds(after.designPaths).w).toBeCloseTo(beforeSize.w + 6.5, 3);
    expect(holes(after)).toEqual(holes(before));
    expect(after.world.elements).toEqual(before.world.elements);
    expect(after.part.bend).toEqual(bend);
  });
  it('keeps the opposite tip on its assembled end plane when sliding either boundary', () => {
    for (const angle of [-90, 60, -120])
      for (const reverse of [false, true]) {
        const project = readProject(sample);
        const part = project.parts.find((p) => p.id === 'strip')!;
        part.bend = {...part.bend!, angle, reverse, start: reverse ? 20 : -20};
        const getStrip = () => compile(readProject(JSON.stringify(project))).byId.get('strip')!;
        for (const grip of ['startLine', 'endLine'] as const) {
          const before = getStrip(),
            b = before.part.bend!;
          const {first, last, mid, dir} = profileDimensions(before, b);
          const start = grip === 'startLine';
          const far = start ? last : first;
          const tip = bendPoint(before, b, far, mid);
          const tangent = bendPoint(before, b, far + (start ? dir : -dir), mid)
            .sub(tip)
            .normalize();
          const value = gripValue(before, b, grip) + 8;
          Object.assign(part, editGrip(before, b, grip, value));
          const updated = getStrip(),
            next = updated.part.bend!,
            dims = profileDimensions(updated, next);
          const newTip = bendPoint(updated, next, start ? dims.last : dims.first, mid);
          expect(newTip.sub(tip).dot(tangent)).toBeCloseTo(0, 3);
          expect(gripValue(updated, next, grip)).toBeCloseTo(value, 3);
          expect(updated.part.width - before.part.width).toBeCloseTo(
            8 * (1 - Math.cos((angle * Math.PI) / 180)),
            4
          );
          expect(next.angle).toBe(b.angle);
          expect(next.radius).toBe(b.radius);
        }
      }
  });
  it('only catches nearby angle and radius stops, with Alt bypassing both', () => {
    expect(angleForDrag(-69, false)).toBe(-69);
    expect(angleForDrag(-87.5, false)).toBe(-90);
    expect(angleForDrag(47, false)).toBe(45);
    expect(angleForDrag(47, true)).toBe(47);
    expect(angleForDrag(51.2, false)).toBe(51.2);
    expect(radiusForDrag(19.8, false)).toBe(20);
    expect(radiusForDrag(19.8, true)).toBe(19.8);
    expect(radiusForDrag(21.3, false)).toBe(21.3);
  });
  it('slides along either flat, rotates each flat independently and holds the arc midpoint for radius edits', () => {
    for (const axis of ['X', 'Y'] as const)
      for (const reverse of [false, true]) {
        const project = readProject(sample);
        const part = project.parts.find((p) => p.id === 'strip')!;
        const dir = reverse ? -1 : 1;
        const t = part.thickness;
        const b = {
          ...part.bend!,
          axis,
          reverse,
          angle: -75,
          radius: 5,
          start: (axis === 'Y' ? -18 : 0) - dir * 4,
        };
        part.bend = b;
        const strip = () => compile(readProject(JSON.stringify(project))).byId.get('strip')!;
        for (const grip of ['startAngle', 'endAngle', 'startLine', 'endLine', 'radius'] as const) {
          const before = strip(),
            bend = before.part.bend!;
          const {after, first, last, mid} = profileDimensions(before, bend);
          const middle = (bend.start + after) / 2;
          const isFirst = grip.startsWith('start');
          const anchor =
            grip === 'radius' ? middle : grip === 'startAngle' || grip === 'endLine' ? last : first;
          const here = bendPoint(before, bend, anchor, mid);
          const value =
            grip === 'radius' ? 6.5 : grip.endsWith('Line') ? gripValue(before, bend, grip) + 1 : -65;
          Object.assign(part, editGrip(before, bend, grip, value));
          const updated = strip(),
            next = updated.part.bend!;
          expect(gripValue(updated, next, grip)).toBeCloseTo(value, 5);
          expect(bendPoint(updated, next, anchor, mid).distanceTo(here)).toBeLessThan(1e-8);
          const end = profileDimensions(updated, next).after;
          if (grip === 'radius') {
            expect((next.start + end) / 2).toBeCloseTo(middle, 7);
            expect(next.angle).toBe(bend.angle);
          } else {
            expect(next.radius).toBe(bend.radius);
            if (grip.endsWith('Line')) expect(next.angle).toBe(bend.angle);
            else expect(isFirst ? end : next.start).toBeCloseTo(isFirst ? after : bend.start, 7);
            const nearby = anchor + (anchor === last ? -dir : dir);
            expect(
              bendPoint(before, bend, nearby, mid).distanceTo(bendPoint(updated, next, nearby, mid))
            ).toBeLessThan(1e-8);
          }
        }
        const before = strip();
        const last = profileDimensions(before, before.part.bend!).last;
        const old = bendPoint(before, before.part.bend!, last, 0);
        Object.assign(part, editGrip(before, before.part.bend!, 'startAngle', 0));
        const flat = strip();
        expect(flat.part.bend).toBeUndefined();
        const tip = new Vector3(axis === 'X' ? last : 0, axis === 'Y' ? last : 0, -t / 2).applyMatrix4(
          flat.world
        );
        expect(tip.distanceTo(old)).toBeLessThan(1e-8);
      }
  });
  it('maps reversed and vertical bends and tessellates their veneer previews', () => {
    const scene = compile(readProject(sample)),
      p = scene.byId.get('strip')!;
    for (const axis of ['X', 'Y'] as const)
      for (const reverse of [false, true])
        for (const angle of [90, -90]) {
          const b = {...p.part.bend!, axis, reverse, angle, start: 0},
            t = 3,
            dir = reverse ? -1 : 1;
          const d = (bandLength(b, t) + 20) * dir;
          const point = {X: axis === 'X' ? d : 0, Y: axis === 'Y' ? d : 0};
          const bent = foldedPoint(point.X, point.Y, -1.5, b, t);
          expect(axis === 'X' ? bent.x : bent.y).toBeCloseTo(dir * 26.5);
          expect(bent.z).toBeCloseTo(-1.5 + Math.sign(angle) * 46.5);
          expect(
            Math.abs(facePoint(point, b, t, true)[axis] - facePoint(point, b, t, false)[axis])
          ).toBeCloseTo((3 * Math.PI) / 2);
        }
    const geo = veneerGeometry(p.veneerPaths, 'front', 3, p.part.bend);
    geo.computeBoundingBox();
    expect(geo.boundingBox!.getSize(new Vector3()).z).toBeGreaterThan(74);
    geo.dispose();
  });
  it('reports an invalid blank and warns about a user-tested radius independently', () => {
    const project = readProject(sample),
      b = project.parts.at(-1)!.bend!;
    delete project.bendTrials;
    b.testedRadius = 30;
    expect(compile(project).issues.some((i) => i.clearance && i.message.includes('tested minimum'))).toBe(
      true
    );
    b.start = 200;
    expect(compile(project).issues.some((i) => !i.clearance && i.message.includes('extends past'))).toBe(
      true
    );
    b.pitch = 0;
    expect(() => readProject(JSON.stringify(project))).toThrow();
  });
});

describe('inserting a parallel bend on a formed panel', () => {
  for (const leading of [true, false]) {
    it(
      'holds the whole opposite side fixed while folding the ' + (leading ? 'first' : 'last') + ' flat',
      () => {
        const project = readProject(sample);
        const old = compile(project).byId.get('strip')!;
        const first = old.part.bend!,
          thickness = old.part.thickness;
        const d = profileDimensions(old, first);
        const station = leading ? first.start - 12 : d.after + 12;
        const draft = {...first, start: station, angle: 0, radius: 8};
        const next = changePanelBend(old, draft, 1, leading ? 'startAngle' : 'endAngle', 45, true);
        const scene = compile(
          readProject(
            JSON.stringify({
              ...project,
              parts: project.parts.map((p) => (p.id === 'strip' ? {...p, ...next} : p)),
            })
          )
        );
        const piece = scene.byId.get('strip')!,
          whole = piece.part.bend!;
        const [original, added] = panelBends(whole);
        expect(original).toEqual(first);
        expect(added.angle).toBe(45);
        expect(piece.kerfs).toEqual([
          ...hingeCuts(piece.paths, first, thickness),
          ...hingeCuts(piece.paths, added, thickness),
        ]);
        for (const at of [first.start, (first.start + d.after) / 2, d.after, leading ? d.last : d.first]) {
          const before = old.world.clone().multiply(foldFrame(first, thickness, at, d.mid));
          const after = piece.world.clone().multiply(foldFrame(whole, thickness, at, d.mid));
          expect(after.elements.every((v, i) => Math.abs(v - before.elements[i]) < 1e-8)).toBe(true);
        }
        const movingEnd = leading ? d.first : d.last;
        expect(
          bendPoint(old, first, movingEnd, d.mid).distanceTo(bendPoint(piece, whole, movingEnd, d.mid))
        ).toBeGreaterThan(1);
        const edit = changePanelBend(piece, added, 1, leading ? 'endAngle' : 'startAngle', 174);
        const [a, z] = bendRange(panelBends(edit.bend)[1], thickness),
          [lo, hi] = bendRange(first, thickness);
        expect(leading ? z <= lo + 1e-7 : a >= hi - 1e-7).toBe(true);
        const line = leading ? 'endLine' : 'startLine';
        const tip = leading ? 'first' : 'last';
        const moved = changePanelBend(piece, first, 0, line, gripValue(piece, first, line) + 2);
        const revised = compile({
          ...project,
          parts: project.parts.map((p) => (p.id === 'strip' ? {...piece.part, ...moved} : p)),
        }).byId.get('strip')!;
        const endBefore = profileDimensions(piece, first)[tip];
        const endAfter = profileDimensions(revised, panelBends(revised.part.bend)[0])[tip];
        const position = bendPoint(piece, whole, endBefore, d.mid);
        const tangent = bendPoint(piece, whole, endBefore + (leading ? -1 : 1), d.mid)
          .sub(position)
          .normalize();
        expect(
          bendPoint(revised, revised.part.bend!, endAfter, d.mid).sub(position).dot(tangent)
        ).toBeCloseTo(0, 4);
        const flattened = changePanelBend(piece, added, 1, leading ? 'startAngle' : 'endAngle', 0);
        expect(flattened.bend).toEqual(first);
      }
    );
  }
  it('sums the developed veneer allowance for each face on a reverse Y-axis S-bend', () => {
    const b = {
      axis: 'Y' as const,
      reverse: true,
      start: 50,
      radius: 8,
      angle: 90,
      pitch: 1.5,
      slit: 12,
      bridge: 2,
    };
    const c = {...b, start: 10, angle: -45},
      p = {X: 7, Y: -20},
      whole = combineBends([c, b])!;
    for (const front of [true, false]) {
      const one = facePoint(p, b, 3, front, 0.4).Y - p.Y,
        two = facePoint(p, c, 3, front, 0.2).Y - p.Y;
      expect(facePoint(p, whole, 3, front, [0.2, 0.4]).Y).toBeCloseTo(p.Y + one + two, 8);
      const expected = foldedPoint(p.X, p.Y, -0.3, c, 3).applyMatrix4(foldFrame(b, 3, p.X, p.Y));
      expect(foldedPoint(p.X, p.Y, -0.3, whole, 3).distanceTo(expected)).toBeLessThan(1e-8);
    }
  });
});
