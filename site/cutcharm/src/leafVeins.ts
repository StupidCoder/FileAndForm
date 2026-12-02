import type { Bounds, Paths, Point } from './model';
import { cubicPoints, taperedStroke } from './curves';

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
    return taperedStroke(path, startWidth, endWidth, .008);
}
