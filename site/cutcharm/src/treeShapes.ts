import { cubicPoints, taperedStroke } from './curves';
import type { Paths, Point, TreeCrown } from './model';
import { seededRange } from './patternRandom';

const point = (X: number, Y: number): Point => ({ X, Y });

export function reshapeTree(parts: Paths, crown: TreeCrown, trunkScale: number): Paths {
    if (crown === 'rounded' && trunkScale === 1) return parts;
    return parts.map(path => path.map(({ X, Y }) => {
        const crownRise = Math.max(0, .28 - Y);
        const trunkPosition = Math.max(0, Math.min(1, (Y - .32) / .70));
        const trunkExtension = .70 * (trunkScale - 1) * trunkPosition ** 2 * (3 - 2 * trunkPosition);
        if (crown === 'spreading') return point(X * 1.24, Y + .24 * crownRise + trunkExtension);
        if (crown === 'tall') return point(X * (.78 - .24 * Math.min(1, crownRise / 1.35)), Y - .09 * crownRise + trunkExtension);
        return point(X, Y + trunkExtension);
    }));
}

function heightAtX(path: Point[], x: number, side: number) {
    const index = path.findIndex(point => side * (point.X - x) >= 0);
    if (index < 0) return path[path.length - 1].Y;
    if (index === 0) return path[0].Y;
    const a = path[index - 1], b = path[index];
    return a.Y + (b.Y - a.Y) * (x - a.X) / (b.X - a.X);
}

function sprout(path: Point[], root: Point, tipX: number, lift: number, side: number, higher?: Point[]) {
    return Array.from({ length: 21 }, (_, index) => {
        const t = index / 20;
        const x = root.X + (tipX - root.X) * (1 - (1 - t) ** 1.65);
        const y = heightAtX(path, x, side);
        const space = higher ? Math.max(0, y - heightAtX(higher, x, side)) * .65 : Infinity;
        return point(x, y - Math.min(lift * t ** 1.35, space));
    });
}

export function leaflessTreeParts(trunkRatio: number, pairs: number, seed: number): Paths {
    const vary = seededRange(seed);
    const lean = vary(-.055, .055);
    const trunk = 2 * trunkRatio;
    const tip = .021;
    const leftRoot = point(-trunk / 2, 1.02), rightRoot = point(trunk / 2, 1.02);
    const leftTop = point(lean - trunk * .16, -.56), rightTop = point(lean + trunk * .16, -.56);
    const parts: Paths = [[
        ...cubicPoints(leftRoot, point(-trunk * .15, .81), point(lean - trunk * .27, .49), leftTop, 44),
        ...cubicPoints(rightTop, point(lean + trunk * .24, .45), point(trunk * .17, .81), rightRoot, 44),
    ]];

    const stem = cubicPoints(point(lean, -.31), point(lean * .45, -.67),
        point(vary(-.07, .07), -.98), point(vary(-.12, .12), vary(-1.30, -1.20)), 36);
    parts.push(taperedStroke(stem, trunk * .31, tip));
    for (const side of [-1, 1]) {
        const root = stem[side < 0 ? 17 : 22];
        const x = root.X + side * vary(.105, .17);
        parts.push(taperedStroke(cubicPoints(root, point(root.X + side * .06, root.Y - .1),
            point(x - side * .045, root.Y - .19), point(x, root.Y - vary(.24, .33)), 20), .046, tip));
    }

    for (const side of [-1, 1]) {
        const branches = Array.from({ length: pairs }, (_, i) => {
            const level = i / (pairs - 1);
            const root = point(lean * (.32 + .68 * level), .34 - .74 * level + side * .025 + vary(-.05, .05));
            const dx = side * (1.02 - .70 * level ** 1.5) * vary(.88, 1.12);
            const end = point(root.X + dx, -.20 - .87 * level + vary(-.08, .08));
            const path = cubicPoints(root, point(root.X + dx * (.42 - .23 * level), root.Y - vary(.04, .13) - .08 * level),
                point(root.X + dx * vary(.91, .98), end.Y + vary(.18, .32)), end, 32);
            const width = Math.max(.058, trunk * (.41 - .22 * level));
            parts.push(taperedStroke(path, width, tip));
            return { path, width };
        });

        for (const [index, { path, width }] of branches.entries()) {
            const higher = branches[index + 1]?.path;
            // Each twig stays in the space above its branch and below the one above it.
            for (const [start, limit] of [[9, 21], [20, 32]]) {
                const root = path[start + Math.round(vary(-2, 2))];
                const x = root.X + (path[limit].X - root.X) * vary(.65, .94);
                const y = heightAtX(path, x, side);
                const room = higher ? y - heightAtX(higher, x, side) : .42;
                const rise = Math.min(vary(.15, .34), room * .65);
                if (Math.abs(x - root.X) < .07 || Math.abs(x - lean) < .19 || rise < .075) continue;
                parts.push(taperedStroke(sprout(path, root, x, rise, side, higher), Math.max(.035, width * .44), tip));
            }
        }

        const low = branches[0].path, root = low[16];
        const x = low[27].X;
        parts.push(taperedStroke(sprout(low, root, x, -vary(.17, .23), side), .050, tip));
    }
    return parts;
}
