import {describe, expect, it} from 'vitest';
import {insertVertex} from './insertVertex';
import {createPanelShape, segmentControls, validDesign} from './panelDesign';
import {snapVertex, vertexSnapTargets} from './vertexSnap';

const p = (X: number, Y: number) => ({X, Y});
const panel = () => createPanelShape('Contour', [[p(-10, -10), p(10, -10), p(10, 10), p(-10, 10)]], 'add');

describe('editing contour vertices', () => {
  it('uses the two incident edges, wrapping only for closed contours and aligning in panel coordinates', () => {
    const shape = {...panel(), rotation: 90, x: 30, y: 8};
    const node = {ring: 0, index: 0};
    const {targets, neighbors} = vertexSnapTargets([shape], shape, node);
    expect(targets.length).toBe(3);
    expect(neighbors.map((q) => [Math.round(q.X), Math.round(q.Y)])).toEqual([
      [20, -2],
      [40, 18],
    ]);
    expect(vertexSnapTargets([shape], {...shape, open: true}, node).neighbors).toHaveLength(1);
    expect(snapVertex(p(20.3, 18.4), [], neighbors, undefined, 0.1).position).toEqual(p(20, 18));
  });

  it('retains the last touched reference during free movement and replaces it on a new pickup', () => {
    const a = p(20, 38),
      b = p(40, 15),
      targets = [a, b];
    const raw = p(20.4, 5);
    expect(snapVertex(raw, targets, [], undefined, 0.1).position).toEqual(raw);
    const pickup = snapVertex(p(20.2, 38.3), targets, [], undefined, 0.1);
    expect(pickup.position).toBe(a);
    const free = snapVertex(p(10, 5), targets, [], pickup.reference, 0.1);
    expect(free.guide).toBeNull();
    expect(snapVertex(raw, targets, [], free.reference, 0.1).position).toEqual(p(20, 5));
    expect(snapVertex(b, targets, [], a, 0.1).reference).toBe(b);
  });

  it('projects onto a closing edge and excludes the gap at the ends of an open contour', () => {
    const shape = panel();
    const click = p(-10.3, -3);
    const result = insertVertex(shape, click, 1)!;
    expect(result.node).toEqual({ring: 0, index: 4});
    expect(result.shape.contours[0][4]).toEqual(p(-10, -3));
    expect(insertVertex({...shape, open: true}, click, 1)).toBeUndefined();
    expect(insertVertex(shape, p(-10, -10), 1)).toBeUndefined();
  });

  it('splits a cubic away from its midpoint without changing either neighboring curve', () => {
    const shape = panel();
    const ring = shape.contours[0];
    ring.forEach((anchor) => {
      anchor.smooth = true;
    });
    function evaluate(controls: ReturnType<typeof segmentControls>, t: number) {
      const weights = [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
      return controls.reduce((sum, q, i) => p(sum.X + q.X * weights[i], sum.Y + q.Y * weights[i]), p(0, 0));
    }
    const before = segmentControls(ring, 1, false);
    const fraction = 0.27;
    const result = insertVertex(shape, evaluate(before, fraction), 1)!;
    const after = result.shape.contours[0];
    expect(result.node.index).toBe(2);
    expect(validDesign(JSON.parse(JSON.stringify([result.shape])))).toBe(true);
    for (const [oldIndex, newIndex] of [
      [0, 0],
      [2, 3],
      [3, 4],
    ]) {
      const old = segmentControls(ring, oldIndex, false),
        next = segmentControls(after, newIndex, false);
      expect(old.map((q) => p(q.X, q.Y))).toEqual(next.map((q) => p(q.X, q.Y)));
    }
    for (const t of [0.1, 0.26, 0.27, 0.55, 0.9]) {
      const left = t < fraction;
      const actual = evaluate(
        segmentControls(after, left ? 1 : 2, false),
        left ? t / fraction : (t - fraction) / (1 - fraction)
      );
      const expected = evaluate(before, t);
      expect(actual.X).toBeCloseTo(expected.X, 4);
      expect(actual.Y).toBeCloseTo(expected.Y, 4);
    }
  });
});
