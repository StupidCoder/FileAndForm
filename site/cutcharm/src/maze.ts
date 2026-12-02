import type { Bounds, MazeStyle, Paths, Point } from './model';
import { patternHash } from './patternRandom';

interface Edge {
    a: number;
    b: number;
    order: number;
    wall: () => Point[];
}

// Order the passages by cell coordinates so drawing, saving and exporting agree.
function priority(x: number, y: number, side: number, seed: number) {
    return patternHash(Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ Math.imul(side, 0xc2b2ae3d) ^ seed);
}

function retainedWalls(edges: Edge[], cellCount: number): Paths {
    const parent = Array.from({ length: cellCount }, (_, i) => i);
    const root = (cell: number) => {
        while (cell !== parent[cell]) {
            parent[cell] = parent[parent[cell]];
            cell = parent[cell];
        }
        return cell;
    };
    const walls: Paths = [];
    // Open passages along a spanning tree. The remaining walls reach the
    // grid boundary, so clipping them to the ornament joins them to the rim.
    for (const edge of edges.sort((a, b) => a.order - b.order)) {
        const a = root(edge.a), b = root(edge.b);
        if (a === b) walls.push(edge.wall());
        else parent[a] = b;
    }
    return walls;
}

function rectangularWalls(box: Bounds, pitch: number, seed: number): Paths {
    // Leave spare cells around the footprint so small center moves keep the same grid.
    const centerX = Math.round((box.x + box.w / 2) / (pitch * 4)) * 4;
    const centerY = Math.round((box.y + box.h / 2) / (pitch * 4)) * 4;
    const halfX = Math.ceil(box.w / (pitch * 2)) + 3, halfY = Math.ceil(box.h / (pitch * 2)) + 3;
    const left = centerX - halfX, top = centerY - halfY, columns = halfX * 2, rows = halfY * 2;
    const edges: Edge[] = [];
    for (let row = 0; row < rows; row++) {
        for (let col = 0; col < columns; col++) {
            const x = left + col, y = top + row, b = row * columns + col;
            const X = x * pitch, Y = y * pitch;
            if (col) edges.push({ a: b - 1, b, order: priority(x, y, 0, seed), wall: () => [{ X, Y }, { X, Y: Y + pitch }] });
            if (row) edges.push({ a: b - columns, b, order: priority(x, y, 1, seed), wall: () => [{ X, Y }, { X: X + pitch, Y }] });
        }
    }
    return retainedWalls(edges, columns * rows);
}

const turn = 2 * Math.PI;
const sectors = (ring: number) => ring === 0 ? 1 : 6 * 2 ** Math.floor(Math.log2(ring));
const polar = (r: number, angle: number): Point => ({ X: r * Math.cos(angle), Y: r * Math.sin(angle) });

function arc(radius: number, angle: number, sweep: number): Point[] {
    const steps = Math.ceil(sweep / (2 * Math.acos(1 - .02 / radius)));
    return Array.from({ length: steps + 1 }, (_, i) => polar(radius, angle + sweep * i / steps));
}

function circularWalls(box: Bounds, pitch: number, seed: number): Paths {
    const x = box.x + box.w / 2, y = box.y + box.h / 2;
    const w = box.w / 2, h = box.h / 2;
    const near = Math.hypot(Math.max(0, Math.abs(x) - w), Math.max(0, Math.abs(y) - h));
    const far = Math.hypot(Math.abs(x) + w, Math.abs(y) + h);
    const first = Math.max(0, Math.floor(near / (pitch * 4)) * 4 - 1);
    const end = Math.ceil(far / (pitch * 4)) * 4 + 1;
    const base = sectors(first), distance = Math.hypot(x, y), radius = Math.hypot(w, h);
    let from = 0, to = base;
    // For a distant center, generate only the sector wedge that covers the shape.
    if (first > 0 && distance > radius) {
        const angle = Math.atan2(y, x), half = Math.asin(radius / distance), step = turn / base;
        const left = Math.floor((angle - half) / step) - 1, right = Math.ceil((angle + half) / step) + 1;
        if (right - left < base) { from = left; to = right; }
    }
    const fullTurn = to - from === base;
    const edges: Edge[] = [];
    let cellCount = 0;
    let inner: { start: number; count: number; index: number } | undefined;
    for (let ring = first; ring < end; ring++) {
        const count = sectors(ring), scale = count / base;
        const start = from * scale, stop = to * scale, index = cellCount;
        const r = ring * pitch, sweep = turn / count;
        for (let sector = start; sector < stop; sector++) {
            const b = index + sector - start;
            const angle = sweep * sector, key = (sector % count + count) % count;
            if (count > 1 && (sector > start || fullTurn)) {
                const a = sector === start ? index + stop - start - 1 : b - 1;
                edges.push({ a, b, order: priority(ring, key, 2, seed), wall: () => [polar(r, angle), polar(r + pitch, angle)] });
            }
            if (inner) {
                const parentSector = Math.floor(sector * inner.count / count);
                const a = inner.index + parentSector - inner.start;
                edges.push({ a, b, order: priority(ring, key, 3, seed), wall: () => arc(r, angle, sweep) });
            }
        }
        cellCount += stop - start;
        inner = { start, count, index };
    }
    return retainedWalls(edges, cellCount);
}

export function mazeWalls(box: Bounds, origin: Point, pitch: number, width: number, style: MazeStyle, seed: number): Paths {
    const domain = { x: box.x - origin.X - width, y: box.y - origin.Y - width, w: box.w + 2 * width, h: box.h + 2 * width };
    const walls = style === 'rectangular' ? rectangularWalls(domain, pitch, seed) : circularWalls(domain, pitch, seed);
    const left = domain.x, right = left + domain.w, top = domain.y, bottom = top + domain.h;
    return walls.filter(wall => !wall.every(p => p.X < left) && !wall.every(p => p.X > right) &&
        !wall.every(p => p.Y < top) && !wall.every(p => p.Y > bottom))
        .map(wall => wall.map(p => ({ X: p.X + origin.X, Y: p.Y + origin.Y })));
}
