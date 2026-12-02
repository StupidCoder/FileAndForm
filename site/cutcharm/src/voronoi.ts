import type { Bounds, Paths, Point } from './model';
import { patternHash } from './patternRandom';

function clippedCell(cell: Point[], site: Point, neighbor: Point, inset: number): Point[] {
    const nx = neighbor.X - site.X, ny = neighbor.Y - site.Y;
    const midX = (site.X + neighbor.X) / 2, midY = (site.Y + neighbor.Y) / 2;
    const insetDistance = inset * Math.hypot(nx, ny);
    const distance = (p: Point) => (p.X - midX) * nx + (p.Y - midY) * ny + insetDistance;
    const clipped: Point[] = [];
    let previous = cell[cell.length - 1], before = distance(previous);
    for (const point of cell) {
        const after = distance(point);
        if ((before <= 0) !== (after <= 0)) {
            const t = before / (before - after);
            clipped.push({ X: previous.X + (point.X - previous.X) * t, Y: previous.Y + (point.Y - previous.Y) * t });
        }
        if (after <= 0) clipped.push(point);
        previous = point;
        before = after;
    }
    return clipped;
}

export function voronoiCells(domain: Point[], sites: Point[]): Paths {
    return sites.map((site, index) => {
        let cell = domain;
        for (let i = 0; i < sites.length && cell.length; i++) {
            if (i !== index) cell = clippedCell(cell, site, sites[i], 0);
        }
        return cell;
    });
}

export function voronoiOpenings(box: Bounds, origin: Point, pitch: number, width: number, seed: number): Paths {
    const left = (box.x - origin.X) / pitch, top = (box.y - origin.Y) / pitch;
    const right = left + box.w / pitch, bottom = top + box.h / pitch;
    const inset = width / (2 * pitch);
    const sites = new Map<string, Point>();
    const at = (x: number, y: number) => {
        const key = `${x},${y}`;
        let site = sites.get(key);
        if (!site) {
            const hash = Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ seed;
            const jitter = (value: number) => .14 + .72 * patternHash(value) / 4294967296;
            site = { X: x + jitter(hash), Y: y + jitter(hash ^ 0xaf51ce2d) };
            sites.set(key, site);
        }
        return site;
    };
    const domain = [{ X: left, Y: top }, { X: right, Y: top }, { X: right, Y: bottom }, { X: left, Y: bottom }];
    const openings: Paths = [];
    for (let y = Math.floor(top) - 2; y <= Math.ceil(bottom) + 1; y++) {
        for (let x = Math.floor(left) - 2; x <= Math.ceil(right) + 1; x++) {
            const site = at(x, y);
            let cell = domain;
            // Each tile has a site. Beyond three tiles, even maximally jittered
            // sites are too far away to bound this cell or its inset opening.
            for (let dy = -3; dy <= 3 && cell.length; dy++) {
                for (let dx = -3; dx <= 3 && cell.length; dx++) {
                    if (dx || dy) cell = clippedCell(cell, site, at(x + dx, y + dy), inset);
                }
            }
            if (cell.length >= 3) openings.push(cell.map(({ X, Y }) => ({ X: origin.X + X * pitch, Y: origin.Y + Y * pitch })));
        }
    }
    return openings;
}
