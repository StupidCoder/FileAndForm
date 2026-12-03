import type { Bounds, Paths, Point } from './model';
import { patternHash } from './patternRandom';

const turn = 2 * Math.PI;

function tiles(box: Bounds, origin: Point, pitch: number) {
    const left = Math.floor((box.x - origin.X) / pitch) - 1;
    const right = Math.ceil((box.x + box.w - origin.X) / pitch) + 1;
    const top = Math.floor((box.y - origin.Y) / pitch) - 1;
    const bottom = Math.ceil((box.y + box.h - origin.Y) / pitch) + 1;
    return { left, right, top, bottom };
}

export function hexagonOpenings(box: Bounds, origin: Point, pitch: number, width: number): Paths {
    // Pitch is the nominal distance across flats. Inset each cell by half the wall width.
    const apothem = (pitch - width) / 2;
    const radius = 2 * apothem / Math.sqrt(3);
    const columnStep = pitch * Math.sqrt(3) / 2;
    const first = Math.ceil((box.x - origin.X - radius) / columnStep);
    const last = Math.floor((box.x + box.w - origin.X + radius) / columnStep);
    const corners = [
        [radius, 0], [radius / 2, apothem], [-radius / 2, apothem],
        [-radius, 0], [-radius / 2, -apothem], [radius / 2, -apothem],
    ];
    const openings: Paths = [];
    for (let column = first; column <= last; column++) {
        const x = origin.X + column * columnStep;
        const offset = origin.Y + Math.abs(column % 2) * pitch / 2;
        const top = Math.ceil((box.y - offset - apothem) / pitch);
        const bottom = Math.floor((box.y + box.h - offset + apothem) / pitch);
        for (let row = top; row <= bottom; row++) {
            const y = offset + row * pitch;
            openings.push(corners.map(([dx, dy]) => ({ X: x + dx, Y: y + dy })));
        }
    }
    return openings;
}

export function starLattice(box: Bounds, origin: Point, pitch: number): Paths {
    const grid = tiles(box, origin, pitch);
    // Two squares at 45 degrees make an eight-pointed star. The spaces
    // between four neighboring stars form the crosses.
    const motif = Array.from({ length: 16 }, (_, i) => {
        const angle = i * Math.PI / 8;
        const radius = pitch * (i % 2 ? Math.sin(Math.PI / 8) : .5);
        return { X: radius * Math.cos(angle), Y: radius * Math.sin(angle) };
    });
    const stars: Paths = [];
    for (let y = grid.top; y < grid.bottom; y++) {
        for (let x = grid.left; x < grid.right; x++) {
            stars.push(motif.map(p => ({ X: p.X + origin.X + x * pitch, Y: p.Y + origin.Y + y * pitch })));
        }
    }
    return stars;
}

export function truchetLines(box: Bounds, origin: Point, pitch: number, seed: number, connect: boolean): Paths {
    const grid = tiles(box, origin, pitch), steps = 18;
    const lines: Paths = [];
    const corners = [[0, 0], [1, 0], [1, 1], [0, 1]];
    const ends = new Map<string, number>();
    const parents: number[] = [];
    const root = (id: number) => {
        while (id !== parents[id]) {
            parents[id] = parents[parents[id]];
            id = parents[id];
        }
        return id;
    };
    const join = (a: number, b: number) => {
        const x = root(a), y = root(b);
        if (x === y) return false;
        parents[x] = y;
        return true;
    };

    for (let y = grid.top; y < grid.bottom; y++) {
        for (let x = grid.left; x < grid.right; x++) {
            const first = patternHash(Math.imul(x, 0x9e3779b1) ^ Math.imul(y, 0x85ebca77) ^ seed) & 1;
            for (const corner of [first, first + 2]) {
                const [cx, cy] = corners[corner];
                const arc = Array.from({ length: steps + 1 }, (_, i) => {
                    const angle = (corner + i / steps) * Math.PI / 2;
                    return { X: origin.X + (x + cx + .5 * Math.cos(angle)) * pitch,
                        Y: origin.Y + (y + cy + .5 * Math.sin(angle)) * pitch };
                });
                const id = lines.length;
                lines.push(arc);
                if (!connect) continue;
                parents.push(id);
                for (const p of [arc[0], arc[steps]]) {
                    const key = `${Math.round(2 * (p.X - origin.X) / pitch)},${Math.round(2 * (p.Y - origin.Y) / pitch)}`;
                    const neighbor = ends.get(key);
                    if (neighbor === undefined) ends.set(key, id);
                    else join(id, neighbor);
                }
            }
        }
    }
    if (connect) {
        // Join only distinct arc networks. A network that extends beyond the
        // clipping boundary will meet the rim wherever it enters the shape.
        const arcCount = lines.length;
        for (let i = 0; i < arcCount; i += 2) {
            if (join(i, i + 1)) lines.push([lines[i][steps / 2], lines[i + 1][steps / 2]]);
        }
    }
    return lines;
}

export function guillochePaths(origin: Point, near: number, far: number, pitch: number, lobes: number,
    overlap: number, width: number, connect: boolean): { rings: Paths; links: Paths } {
    const first = Math.max(1, Math.floor(near / pitch) - 1), last = Math.ceil(far / pitch) + 1;
    const amplitude = (i: number) => Math.min(pitch * overlap, i * pitch * .32);
    const polar = (radius: number, angle: number) =>
        ({ X: origin.X + radius * Math.cos(angle), Y: origin.Y + radius * Math.sin(angle) });
    const rings: Paths = [], links: Paths = [];
    for (let i = first; i <= last; i++) {
        const radius = i * pitch, wave = amplitude(i), phase = i * Math.PI;
        const samples = 2 * lobes * Math.max(8, Math.ceil(Math.sqrt(radius / .025) / lobes));
        rings.push(Array.from({ length: samples }, (_, j) => {
            const angle = j * turn / samples;
            return polar(radius + wave * Math.cos(lobes * angle + phase), angle);
        }));
        const gap = pitch - wave - amplitude(i + 1);
        if (connect && i < last && gap > width * .75) {
            const angle = (turn * ((i * 3) % lobes) - phase) / lobes;
            links.push([polar(radius + wave, angle), polar(radius + pitch - amplitude(i + 1), angle)]);
        }
    }
    return { rings, links };
}

export function easterEggBands(box: Bounds, size: Bounds, origin: Point, count: number, width: number) {
    const pitch = Math.max(size.w / count, width * 3);
    const grid = tiles(box, origin, pitch);
    const left = box.x - width, right = box.x + box.w + width;
    const line = (y: number) => [{ X: left, Y: y }, { X: right, Y: y }];
    const amplitude = Math.min(size.h * .085, pitch * .47);
    const zigzag = Array.from({ length: 2 * (grid.right - grid.left) + 1 }, (_, step) => ({
        X: origin.X + (grid.left + step / 2) * pitch,
        Y: origin.Y + (step % 2 ? amplitude : -amplitude),
    }));
    const stripeLines = [-.37, .37].map(at => line(origin.Y + at * size.h));
    const dotRows = [-.22, .22].map(at => origin.Y + at * size.h);
    const dotCenters = dotRows.flatMap((Y, row) => Array.from({ length: grid.right - grid.left }, (_, i) => ({
        X: origin.X + (grid.left + i + row * .5) * pitch, Y,
    })));
    const dotRadius = Math.min(pitch * .24, size.h * .042);
    return { lines: [zigzag, ...stripeLines], dotLines: dotRows.map(line), dotCenters, dotRadius };
}
