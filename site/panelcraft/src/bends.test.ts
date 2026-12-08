import {describe, expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import {Vector3} from 'three';
import {bounds, components} from '../../cutcharm/src/geometry';
import {compile, readProject} from './model';
import {bandLength, bendRange, facePoint, foldedPoint} from './bends';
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
