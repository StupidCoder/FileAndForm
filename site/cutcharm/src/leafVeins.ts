import type { Bounds, Paths, Point } from './model';
import { cubicPoints } from './curves';

export function veinGuides(box: Bounds, origin: Point, density: number, width: number) {
    const pitch = Math.max(box.h / (density + 1), width * 1.65);
    const span = Math.max(box.h, box.w * .4);
    const bend = Math.min(box.w * .115, span * .17);
    const onMidrib = (Y: number) => ({ X: origin.X + bend * Math.sin((Y - origin.Y) * Math.PI / span), Y });
    const top = box.y - width, bottom = box.y + box.h + width;
    const midrib = Array.from({ length: 65 }, (_, i) => onMidrib(top + (bottom - top) * i / 64));
    const branches: Paths = [];
    const first = Math.floor((top - origin.Y) / pitch);
    const last = Math.ceil((bottom - origin.Y) / pitch) + 2;
    for (let i = first; i <= last; i++) {
        const root = onMidrib(origin.Y + i * pitch);
        for (const edge of [box.x - width, box.x + box.w + width]) {
            const dx = edge - root.X;
            if (edge < box.x ? dx >= 0 : dx <= 0) continue;
            branches.push(cubicPoints(root, { X: root.X + dx * .28, Y: root.Y - .08 * pitch },
                { X: root.X + dx * .72, Y: root.Y - .65 * pitch }, { X: edge, Y: root.Y - 1.42 * pitch }, 24));
        }
    }
    return { midrib, branches, pitch };
}

export function veinFork(path: Point[], pitch: number) {
    const tip = path[path.length - 1], base = path[0];
    if (Math.abs(tip.X - base.X) < pitch * 1.45) return [];
    const root = path[Math.floor(path.length * .54)], dx = (tip.X - root.X) * .68;
    return cubicPoints(root, { X: root.X + dx * .26, Y: root.Y - pitch * .32 },
        { X: root.X + dx * .67, Y: root.Y - pitch * .55 }, { X: root.X + dx, Y: root.Y - pitch * .8 }, 14);
}

export function taperedVein(path: Point[], startWidth: number, endWidth: number): Point[] {
    const lengths = [0];
    for (let i = 1; i < path.length; i++) lengths.push(lengths[i - 1] + Math.hypot(path[i].X - path[i - 1].X, path[i].Y - path[i - 1].Y));
    const span = lengths[lengths.length - 1];
    if (span < .001) return [];
    const normals = path.map((_, i) => {
        const a = path[Math.max(0, i - 1)], b = path[Math.min(i + 1, path.length - 1)];
        return Math.atan2(b.Y - a.Y, b.X - a.X) + Math.PI / 2;
    });
    const radius = (i: number) => (startWidth + (endWidth - startWidth) * lengths[i] / span) / 2 + .008;
    const point = (i: number, sweep: number) => ({
        X: path[i].X + radius(i) * Math.cos(normals[i] - sweep),
        Y: path[i].Y + radius(i) * Math.sin(normals[i] - sweep),
    });
    const cap = (i: number, start: number) => Array.from({ length: 11 }, (_, j) => point(i, start + (j + 1) * Math.PI / 12));
    return [...path.map((_, i) => point(i, 0)), ...cap(path.length - 1, 0),
        ...path.map((_, i) => point(i, Math.PI)).reverse(), ...cap(0, Math.PI)];
}
