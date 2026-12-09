import {describe, expect, it} from 'vitest';
import {readFileSync} from 'node:fs';
import {bounds, boolean, components, offset, rect, stroke, transform} from '../../cutcharm/src/geometry';
import {
  bendCoupon,
  formerProfile,
  staircaseWrapCoupon,
  staircaseCorrection,
  verificationWrapCoupon,
} from './bendCoupons';
import {matchingTrials, recordTrial, validTrials, wrapCorrections, type BendTrial} from './bendTrials';
import {compile, readProject} from './model';
import {pageSvg, cutSheets} from './cutPages';

const trial: BendTrial = {stock: 'MDF', thickness: 3, angle: 90, pitch: 1.5, slit: 12, bridge: 2, radius: 25};
const bend = {
  ...trial,
  axis: 'X' as const,
  reverse: false,
  start: 0,
  facing: {outer: 'Paper', inner: 'Maple'},
};
const sample = readFileSync(new URL('../../../public/panelcraft/bend-test.json', import.meta.url), 'utf8');

// Read the actual machine paths to check that moving and nesting parts on the page
// preserve their dimensions, registration holes and score-to-score distances.
function svgParts(svg: string, layer: string) {
  const group = svg.split('inkscape:label="' + layer + '"')[1].split('</g>')[0];
  return Array.from(group.matchAll(/<path d="([^"]+)"><title>([^<]+)<\/title>/g), ([, d, name]) => ({
    name,
    paths: d
      .split('M')
      .slice(1)
      .map((contour) =>
        contour
          .replace(/Z$/, '')
          .split('L')
          .map((pair) => {
            const [X, Y] = pair.split(',').map(Number);
            return {X, Y};
          }),
      ),
  }));
}

describe('bend test records', () => {
  it('updates independent measurements for each facing and side and preserves the radius result', () => {
    let history = recordTrial([], trial, 'fail');
    history = recordTrial(history, trial, {side: 'outer', facing: 'Paper', gap: 1.1});
    history = recordTrial(history, trial, {side: 'outer', facing: 'Paper', gap: 1.2});
    history = recordTrial(history, trial, {side: 'inner', facing: 'Maple', gap: -0.5});
    history = recordTrial(history, trial, 'pass');
    expect(history).toHaveLength(1);
    expect(history[0].wraps).toHaveLength(2);
    expect(history[0].result).toBe('pass');
    expect(wrapCorrections(history[0], bend)).toEqual({front: 1.2, back: -0.5});
    expect(wrapCorrections(history[0], {...bend, angle: -90})).toEqual({front: -0.5, back: 1.2});
    expect(wrapCorrections(history[0], {...bend, facing: {outer: 'Birch'}})).toEqual({front: 0, back: 0});
    expect(validTrials(history)).toBe(true);
    expect(validTrials([...history, ...history])).toBe(false);
    expect(validTrials(recordTrial(history, trial, {side: 'outer', facing: 'Paper', gap: -45}))).toBe(false);
  });

  it('keeps test conditions separate and warns only against applicable evidence', () => {
    const project = readProject(sample);
    const part = project.parts.find((p) => p.id === 'strip')!;
    const b = part.bend!;
    const history = project.bendTrials!;
    for (const change of [
      {stock: 'Birch' as const},
      {thickness: 2.9},
      {bridge: 3},
      {slit: 10},
      {angle: 89},
    ]) {
      expect(matchingTrials(history, {...trial, ...change})).toEqual([]);
    }
    const before = pageSvg(cutSheets(compile(project), {id: 'strip', section: ''}), 0);
    expect(compile(project).byId.get('strip')!.wrapCorrection?.back).toBe(1.2);
    delete project.bendTrials;
    expect(pageSvg(cutSheets(compile(project), {id: 'strip', section: ''}), 0)).toBe(before);
    project.bendTrials = history;
    b.radius = 24;
    const scene = compile(project);
    expect(scene.byId.get('strip')!.wrapCorrection?.back).toBe(0);
    expect(scene.issues.some((i) => i.message.includes('tested minimum'))).toBe(true);
    b.radius = 25;
    b.pitch = 2.5;
    expect(compile(project).issues.some((i) => i.message.includes('failed the bend test'))).toBe(true);
    expect(readProject(JSON.stringify(project)).bendTrials).toEqual(history);
  });

  it.each([
    [3, 25, 90],
    [0.5, 2, 175],
    [20, 50, 45],
  ])(
    'fits four strip tabs, a shouldered backstop and a removable keeper for %s mm stock',
    (thickness, radius, angle) => {
      const setup = {...trial, radius, angle, thickness};
      const parts = svgParts(bendCoupon(setup, -0.1)!, 'Cut');
      expect(parts.map((p) => p.name)).toEqual([
        'R' + radius + ' tabbed strip',
        'R' + radius + ' former',
        'R' + radius + ' former',
        'R' + radius + ' backstop',
        'Removable keeper',
      ]);
      const [strip, first, second, stop, keeper] = parts;
      const {gap} = formerProfile(setup, -0.1);
      const blank = bounds(strip.paths);
      expect(blank.h).toBeCloseTo(gap + 2 * thickness);
      for (const x of [7, blank.w - 13]) {
        for (const y of [0, blank.h - thickness]) {
          const tab = boolean(
            strip.paths,
            [rect(blank.x + x - 0.1, blank.y + y, 6.2, thickness)],
            'intersection',
          );
          expect(bounds(tab).w).toBeCloseTo(6);
          expect(bounds(tab).h).toBeCloseTo(thickness);
        }
      }
      for (const profile of [first, second]) {
        const [piece] = components(profile.paths);
        expect(piece).toHaveLength(3);
        for (const slot of piece.slice(1)) {
          const edges = slot
            .map((p, i) => Math.hypot(p.X - slot[(i + 1) % 4].X, p.Y - slot[(i + 1) % 4].Y))
            .sort((a, b) => a - b);
          const expected = [6, thickness - 0.1].sort((a, b) => a - b);
          expect(edges[0]).toBeCloseTo(expected[0], 2);
          expect(edges[3]).toBeCloseTo(expected[1], 2);
        }
      }
      // Project the unbent tab stations onto both tangent flats.
      const sockets = components(formerProfile(setup, -0.1).gauge)[0].slice(1);
      const firstTab = [rect(-24 + 7, -radius - thickness + 0.05, 6, thickness - 0.1)];
      const lastTab = transform([rect(24 - 13, -radius - thickness + 0.05, 6, thickness - 0.1)], {
        x: 0,
        y: 0,
        rotation: angle,
      });
      for (const target of [firstTab, lastTab]) {
        const b = bounds(target);
        expect(
          sockets.some(
            (slot) => Math.abs(bounds([slot]).x - b.x) < 0.003 && Math.abs(bounds([slot]).y - b.y) < 0.003,
          ),
        ).toBe(true);
      }
      const stopHoles = components(stop.paths)[0]
        .slice(1)
        .map((slot) => bounds([slot]))
        .sort((a, b) => a.x - b.x);
      expect(stopHoles).toHaveLength(3);
      const [left, opening, right] = stopHoles;
      expect(right.x - left.x).toBeCloseTo(gap + thickness);
      for (const slot of [left, right]) {
        expect(slot.w).toBeCloseTo(thickness - 0.1);
        expect(slot.h).toBeCloseTo(4);
      }
      expect(opening.w).toBeGreaterThan(thickness);
      expect(opening.h).toBeGreaterThan(bounds(keeper.paths).h);
      for (const [i, p] of parts.entries())
        for (const q of parts.slice(i + 1)) {
          expect(boolean(offset(p.paths, 1.95), q.paths, 'intersection')).toEqual([]);
        }
    },
  );

  it('cuts handed R20 cheeks with matching, readable radius scores on the outside', () => {
    const svg = bendCoupon({...trial, radius: 20}, -0.1)!;
    const [, left, right] = svgParts(svg, 'Cut');
    const l = bounds(left.paths),
      r = bounds(right.paths);
    const reflectX = l.x + l.w + r.x;
    const shiftY = r.y - l.y;
    for (const [i, ring] of left.paths.entries()) {
      const opposite = right.paths[i].slice().reverse();
      for (const [j, p] of ring.entries()) {
        expect(opposite[j].X).toBeCloseTo(reflectX - p.X, 2);
        expect(opposite[j].Y).toBeCloseTo(p.Y + shiftY, 2);
      }
    }
    const [, first, second] = svgParts(svg, 'Score front');
    const localScores = [first, second].map((part, i) => {
      const paths = transform(part.paths, {x: 0, y: 0, rotation: i === 0 ? 45 : -45});
      const box = bounds(paths);
      return paths.map((ring) => ring.map((p) => ({X: p.X - box.x, Y: p.Y - box.y})));
    });
    for (const [i, ring] of localScores[0].entries())
      for (const [j, p] of ring.entries()) {
        expect(localScores[1][i][j].X).toBeCloseTo(p.X, 2);
        expect(localScores[1][i][j].Y).toBeCloseTo(p.Y, 2);
      }
    for (const [mark, cut] of [
      [first, left],
      [second, right],
    ]) {
      for (const line of mark.paths) expect(boolean(stroke(line, 0.1), cut.paths, 'difference')).toEqual([]);
    }
  });

  it.each([15, 20, 25])('reads the stepped cut edges against the scored MDF at R%s', (radius) => {
    const v = {...trial, radius};
    const wood = bendCoupon(v)!;
    const board = bounds(svgParts(wood, 'Cut')[0].paths);
    const marks = svgParts(wood, 'Score front')[0].paths.filter(
      (path) => path.length === 2 && path[0].X === path[1].X && Math.abs(path[1].Y - path[0].Y - 1.8) < 0.001,
    );
    expect(marks).toHaveLength(40);
    for (const side of ['inner', 'outer'] as const) {
      const nominal = 48 + (Math.PI / 2) * (radius + (side === 'outer' ? v.thickness : 0));
      const svg = staircaseWrapCoupon(v, side);
      expect(svg).not.toMatch(/Score front|Kerf bends/);
      const parts = svgParts(svg, 'Cut');
      expect(parts).toHaveLength(1);
      const long = components(parts[0].paths)[0];
      const [outline, hole] = long.map((path) => bounds([path]));
      expect(outline.h).toBeCloseTo(board.h - 2 * v.thickness);
      expect(outline.x + outline.w - hole.x - hole.w / 2).toBeCloseTo(6);
      expect(hole.w).toBeCloseTo(4);
      const edges = marks.map(([a, b], i) => {
        const y = (a.Y + b.Y) / 2 - board.y - v.thickness;
        expect(y).toBeCloseTo((outline.h - 35) / 2 + 1.75 + 3.5 * (i % 10));
        expect(a.X - board.x).toBeCloseTo(19 + Math.floor(i / 10));
        const tread = long[0].find((p, j, points) => {
          const q = points[(j + 1) % points.length];
          return (
            p.X === q.X &&
            p.X < hole.x &&
            y + outline.y > Math.min(p.Y, q.Y) &&
            y + outline.y < Math.max(p.Y, q.Y)
          );
        })!;
        return nominal - 6 + tread.X - (hole.x + hole.w / 2) - (a.X - board.x);
      });
      for (let count = 0; count <= 40; count++) {
        const correction = (count - 5) * 0.1;
        for (const jitter of [-0.04, 0.04]) {
          expect(edges.filter((x) => x + correction + jitter > 0)).toHaveLength(count);
        }
        if (count === 0 || count === 40) expect(staircaseCorrection(count)).toBeNaN();
        else expect(staircaseCorrection(count)).toBeCloseTo(correction);
      }
    }
  });

  it.each([
    ['outer', 1.45],
    ['inner', -0.15],
  ] as const)(
    'registers the %s verification strip with both jig holes after a %s mm correction',
    (side, gap) => {
      const v = {...trial, radius: 20, angle: 65};
      const wood = svgParts(bendCoupon(v)!, 'Cut')[0];
      const svg = verificationWrapCoupon(v, {side, facing: 'Beech', gap});
      expect(svg).not.toMatch(/Score front|Kerf bends/);
      const [piece] = svgParts(svg, 'Cut');
      const [outline, ...holes] = components(piece.paths)[0].map((p) => bounds([p]));
      const [, ...jigHoles] = components(wood.paths)[0].map((p) => bounds([p]));
      const byX = (a: typeof outline, b: typeof outline) => a.x - b.x;
      holes.sort(byX);
      jigHoles.sort(byX);
      expect(holes).toHaveLength(2);
      expect(outline.h).toBeCloseTo(formerProfile(v, 0).gap);
      const length = 48 + ((side === 'outer' ? 23 : 20) * 65 * Math.PI) / 180 + gap;
      expect(outline.w).toBeCloseTo(length, 2);
      for (const [i, h] of holes.entries()) {
        expect(h.w).toBeCloseTo(jigHoles[i].w);
        expect(h.h).toBeCloseTo(jigHoles[i].h);
        expect(h.y + h.h / 2 - outline.y).toBeCloseTo(outline.h / 2);
        expect(h.x + h.w / 2 - outline.x).toBeCloseTo(i === 0 ? 6 : length - 6, 2);
      }
    },
  );

  it('generates a scored strip and two formers, and independent nominal wrap templates', () => {
    const svg = bendCoupon(trial)!;
    for (const layer of ['Score front', 'Kerf bends', 'Cut'])
      expect(svg).toContain('inkscape:label="' + layer + '"');
    expect(svg.split('inkscape:label="Cut"')[1].match(/R25 former/g)).toHaveLength(2);
    const width = (s: string) => Number(s.match(/width="([\d.]+)mm"/)![1]);
    const outer = staircaseWrapCoupon(trial, 'outer');
    const inner = staircaseWrapCoupon(trial, 'inner');
    // Furthest tread is 18.55 mm from the first end; the export adds 2 mm of margin.
    expect(width(outer)).toBeCloseTo(48 + (28 * Math.PI) / 2 - 18.55 + 2);
    expect(width(outer) - width(inner)).toBeCloseTo((3 * Math.PI) / 2);
    expect(outer).not.toContain('Kerf bends');
    expect(outer).not.toContain('inkscape:label="Score front"');
    expect(bendCoupon({...trial, angle: 1, radius: 1})).toBeUndefined();
  });
});
