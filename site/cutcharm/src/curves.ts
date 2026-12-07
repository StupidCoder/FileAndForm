import type { Point } from './model';

export function distanceSquaredToSegment(p: Point, a: Point, b: Point) {
    const dx = b.X - a.X, dy = b.Y - a.Y;
    const t = Math.max(0, Math.min(1, ((p.X - a.X) * dx + (p.Y - a.Y) * dy) / (dx * dx + dy * dy || 1)));
    return (p.X - a.X - t * dx) ** 2 + (p.Y - a.Y - t * dy) ** 2;
}

export function cubicPoints(start: Point, a: Point, b: Point, end: Point, steps: number): Point[] {
    return Array.from({ length: steps + 1 }, (_, i) => {
        const t = i / steps, u = 1 - t;
        return {
            X: u ** 3 * start.X + 3 * u ** 2 * t * a.X + 3 * u * t ** 2 * b.X + t ** 3 * end.X,
            Y: u ** 3 * start.Y + 3 * u ** 2 * t * a.Y + 3 * u * t ** 2 * b.Y + t ** 3 * end.Y,
        };
    });
}

export function curvedPath(start: Point, curves: [Point, Point, Point][], steps = 18): Point[] {
    const path = [start];
    for (const [a, b, end] of curves) path.push(...cubicPoints(path[path.length - 1], a, b, end, steps).slice(1));
    return path;
}

export function taperedStroke(path: Point[], startWidth: number, endWidth: number, overlap = 0): Point[] {
    const lengths = [0];
    for (let i = 1; i < path.length; i++) lengths.push(lengths[i - 1] + Math.hypot(path[i].X - path[i - 1].X, path[i].Y - path[i - 1].Y));
    const span = lengths[lengths.length - 1];
    if (span < .001) return [];
    const normals = path.map((_, i) => {
        const a = path[Math.max(0, i - 1)], b = path[Math.min(i + 1, path.length - 1)];
        return Math.atan2(b.Y - a.Y, b.X - a.X) + Math.PI / 2;
    });
    const radius = (i: number) => (startWidth + (endWidth - startWidth) * lengths[i] / span) / 2 + overlap;
    const point = (i: number, sweep: number) => ({
        X: path[i].X + radius(i) * Math.cos(normals[i] - sweep),
        Y: path[i].Y + radius(i) * Math.sin(normals[i] - sweep),
    });
    const cap = (i: number, start: number) => Array.from({ length: 11 }, (_, j) => point(i, start + (j + 1) * Math.PI / 12));
    return [...path.map((_, i) => point(i, 0)), ...cap(path.length - 1, 0),
        ...path.map((_, i) => point(i, Math.PI)).reverse(), ...cap(0, Math.PI)];
}

const midpoint = (a: Point, b: Point) => ({ X: (a.X + b.X) / 2, Y: (a.Y + b.Y) / 2 });

export function flattenCubic(path: Point[], start: Point, a: Point, b: Point, end: Point, toleranceSquared: number) {
    if (Math.max(distanceSquaredToSegment(a, start, end), distanceSquaredToSegment(b, start, end)) <= toleranceSquared) {
        path.push(end);
        return;
    }
    const ab = midpoint(a, b), left = midpoint(start, a), right = midpoint(b, end);
    const leftControl = midpoint(left, ab), rightControl = midpoint(ab, right);
    const middle = midpoint(leftControl, rightControl);
    flattenCubic(path, start, left, leftControl, middle, toleranceSquared);
    flattenCubic(path, middle, rightControl, right, end, toleranceSquared);
}
