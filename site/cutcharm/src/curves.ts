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
