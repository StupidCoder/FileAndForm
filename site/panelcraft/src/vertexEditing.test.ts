import {describe, expect, it} from 'vitest';
import {insertVertex} from './insertVertex';
import {edgeEndpoint, editContourEdge, measureEdge, moveContourPoint} from './contourDimensions';
import {canFillet, composePanel, createPanelShape, localContours, segmentControls, validDesign} from './panelDesign';
import {snapVertex, vertexSnapTargets} from './vertexSnap';

const p = (X: number, Y: number) => ({X, Y});
const panel = () => createPanelShape('Contour', [[p(-10, -10), p(10, -10), p(10, 10), p(-10, 10)]], 'add');

describe('editing contour vertices', () => {
  it('builds the arcade side profile from lengths and turns and updates only its measured run', () => {
    const origin = p(0, 0);
    const rear = {...edgeEndpoint(origin, origin, undefined, {length: 350, heading: 90}), measured: true as const};
    const top = {...edgeEndpoint(rear, rear, origin, {length: 190, angle: 100, side: 'right'}), measured: true as const};
    const tip = {...edgeEndpoint(top, top, rear, {length: 50, angle: 90, side: 'right'}),
      measured: true as const, filletRadius: 4};
    const free = p(230, 0);
    const points = [origin, rear, top, tip, free];
    expect(rear.Y).toBeCloseTo(-350);
    expect(top.X).toBeCloseTo(187.113);
    expect(top.Y).toBeCloseTo(-382.993);
    expect(tip.X).toBeCloseTo(195.795);
    expect(tip.Y).toBeCloseTo(-333.753);
    const raised = editContourEdge(points, 0, {length: 360});
    expect(raised[0]).toBe(origin);
    expect(raised[1].Y).toBeCloseTo(-360);
    expect(raised[2].Y).toBeCloseTo(top.Y - 10);
    expect(raised[3].Y).toBeCloseTo(tip.Y - 10);
    expect(raised[4]).toBe(free);
    const adjusted = editContourEdge(raised, 1, {angle: 105, side: 'right'});
    expect(measureEdge(adjusted[1], adjusted[2], adjusted[0]).angle).toBeCloseTo(105);
    expect(measureEdge(adjusted[2], adjusted[3], adjusted[1]).angle).toBeCloseTo(90);
    expect(measureEdge(adjusted[2], adjusted[3]).length).toBeCloseTo(50);
    expect(adjusted[3].filletRadius).toBe(4);
    expect(adjusted[4]).toBe(free);
    const moved = moveContourPoint(adjusted, 2, p(180, -400));
    expect(moved.map(point => point.measured ?? false)).toEqual([false, true, false, false, false]);
    const saved = JSON.parse(JSON.stringify([createPanelShape('Side', [adjusted], 'add')]));
    expect(validDesign(saved)).toBe(true);
    expect(saved[0].contours[0][3].measured).toBe(true);
  });

  it('rounds a selected corner tangentially while preserving the sharp skeleton and other corners', () => {
    const shape = panel();
    const ring = shape.contours[0];
    ring[1].filletRadius = 4;
    const [curve] = localContours(shape);
    const arc = curve.slice(1, -2);
    expect(arc[0]).toEqual(p(6, -10));
    expect(arc.at(-1)).toEqual(p(10, -6));
    for (const point of arc)
      expect(Math.hypot(point.X - 6, point.Y + 6)).toBeCloseTo(4, 8);
    expect(curve.slice(-2)).toEqual(ring.slice(-2));
    expect(ring[1]).toMatchObject({...p(10, -10), filletRadius: 4});
    const saved = JSON.parse(JSON.stringify([shape]));
    expect(validDesign(saved)).toBe(true);
    expect(composePanel([], saved, true)[0]).toHaveLength(curve.length);
  });

  it('fits competing fillets and supports a re-entrant turn alongside a smooth segment', () => {
    const shape = createPanelShape('Side',
      [[p(0, 0), p(40, 0), p(40, 10), p(10, 10), p(10, 30), p(0, 30)]], 'add');
    const ring = shape.contours[0];
    ring[1].filletRadius = 8;
    ring[2].filletRadius = 8;
    ring[3].filletRadius = 4;
    ring[5].smooth = true;
    expect(canFillet(ring, 4)).toBe(false);
    expect(canFillet(ring, 0, true)).toBe(false);
    const actual = new Map<(typeof ring)[number], number>();
    const [curve] = localContours(shape, (point, radius) => actual.set(point, radius));
    expect(actual.get(ring[1])).toBeCloseTo(5);
    expect(actual.get(ring[2])).toBeCloseTo(5);
    expect(actual.get(ring[3])).toBeCloseTo(4);
    const concave = curve.filter(point => Math.abs(Math.hypot(point.X + 6, point.Y + 1) - 4) < 1e-8);
    expect(concave.length).toBeGreaterThan(3);
    expect(concave[0]).toEqual(p(-6, -5));
    expect(concave.at(-1)!.X).toBeCloseTo(-10, 8);
    expect(concave.at(-1)!.Y).toBeCloseTo(-1, 8);
  });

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
