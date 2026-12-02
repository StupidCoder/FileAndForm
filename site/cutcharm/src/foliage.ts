import { cubicPoints, curvedPath, distanceSquaredToSegment, taperedStroke } from './curves';
import type { Bounds, Paths, Point } from './model';
import { seededRange } from './patternRandom';
import { voronoiCells } from './voronoi';

type Site = Point & { flower: boolean };
type Cell = { site: Site; boundary: Point[]; guides: Paths; tips: Point[] };
type Layout = { vines: { path: Point[]; taper: boolean }[]; cells: Cell[] };
type Node = { point: Point; edges: number[] };
type Edge = { a: number; b: number; owners: number[] };

const point = (X: number, Y: number): Point => ({ X, Y });
const distance = (a: Point, b: Point) => Math.hypot(a.X - b.X, a.Y - b.Y);
const mix = (a: Point, b: Point, t: number) => point(a.X + (b.X - a.X) * t, a.Y + (b.Y - a.Y) * t);
const key = (p: Point) => `${Math.round(p.X * 1000)},${Math.round(p.Y * 1000)}`;
const spans = (paths: Paths) => paths.flatMap(path => path.map((a, i) => ({ a, b: path[(i + 1) % path.length] })));

// Use horizontal slices to sample even very narrow tips or shapes with holes.
function sampleSites(region: Paths, box: Bounds, count: number, flowerShare: number, seed: number): Site[] {
    const vary = seededRange(seed);
    const boundary = spans(region);
    const flowerCount = Math.round(count * flowerShare);
    const sites: Site[] = [];
    for (let i = 0; i < count; i++) {
        let best: Point | undefined, separation = -1;
        for (let attempt = 0; attempt < 28; attempt++) {
            const Y = vary(box.y, box.y + box.h);
            const intersections = boundary.flatMap(({ a, b }) => (a.Y > Y) === (b.Y > Y)
                ? [] : [a.X + (b.X - a.X) * (Y - a.Y) / (b.Y - a.Y)]).sort((a, b) => a - b);
            const intervals = [];
            let total = 0;
            for (let j = 0; j + 1 < intersections.length; j += 2) {
                const start = intersections[j], length = intersections[j + 1] - start;
                intervals.push({ start, length, offset: total });
                total += length;
            }
            if (total <= .002) continue;
            const across = vary(0, total);
            const interval = intervals.find(({ offset, length }) => across < offset + length)!;
            const sample = point(interval.start + across - interval.offset, Y);
            let clear = Infinity;
            for (const site of sites) clear = Math.min(clear, distance(site, sample) / (site.flower ? 1.23 : 1));
            if (clear > separation) { best = sample; separation = clear; }
        }
        if (best) sites.push({ ...best, flower: i < flowerCount });
    }
    return sites;
}

function sharedEdges(cells: Paths) {
    const edges = new Map<string, { a: Point; b: Point; owners: number[] }>();
    cells.forEach((cell, index) => {
        for (const { a, b } of spans([cell])) {
            const from = key(a), to = key(b);
            if (from === to) continue;
            const id = from < to ? `${from}/${to}` : `${to}/${from}`;
            const previous = edges.get(id);
            if (previous) previous.owners.push(index);
            else edges.set(id, { a, b, owners: [index] });
        }
    });
    return [...edges.values()].filter(edge => edge.owners.length === 2);
}

function smoothPath(nodes: Point[], vary: ReturnType<typeof seededRange>): Paths {
    const path = [nodes[0]];
    for (let i = 1; i < nodes.length; i++) {
        const a = nodes[i - 1], b = nodes[i], middle = mix(a, b, .5);
        const amount = vary(.09, .16) * (i % 2 ? 1 : -1);
        path.push(point(middle.X - (b.Y - a.Y) * amount, middle.Y + (b.X - a.X) * amount), b);
    }
    const tangents = path.map((p, index) => {
        const before = path[Math.max(0, index - 1)], after = path[Math.min(path.length - 1, index + 1)];
        const limit = .30 * Math.min(index ? distance(before, p) : Infinity,
            index + 1 < path.length ? distance(p, after) : Infinity);
        const length = distance(before, after);
        const scale = length > 0 ? limit / length : 0;
        return point((after.X - before.X) * scale, (after.Y - before.Y) * scale);
    });
    const segments = path.slice(1).map((end, i) => {
        const start = path[i], a = tangents[i], b = tangents[i + 1];
        return cubicPoints(start, point(start.X + a.X, start.Y + a.Y), point(end.X - b.X, end.Y - b.Y), end, 6);
    });
    return nodes.slice(1).map((_, i) => [...segments[i * 2], ...segments[i * 2 + 1].slice(1)]);
}

export function foliageLayout(region: Paths, box: Bounds, origin: Point, options: {
    count: number; flowerShare: number; seed: number; clip: (line: Point[]) => Paths;
}): Layout {
    const { count, flowerShare, seed, clip } = options;
    const sites = sampleSites(region, box, count, flowerShare, seed);
    const { x, y, w, h } = box;
    // Pad the tessellation so its outer edges lie beyond the artwork.
    const boundaries = voronoiCells([
        point(x - 1, y - 1), point(x + w + 1, y - 1),
        point(x + w + 1, y + h + 1), point(x - 1, y + h + 1),
    ], sites);
    const cells = sites.map((site, i): Cell => ({ site, boundary: boundaries[i], guides: [], tips: [] }));
    const edges: Edge[] = [], nodes: Node[] = [], nodeIds = new Map<string, number>();
    const nodeId = (point: Point) => {
        const id = key(point);
        let index = nodeIds.get(id);
        if (index === undefined) {
            index = nodes.length;
            nodeIds.set(id, index);
            nodes.push({ point, edges: [] });
        }
        return index;
    };
    for (const { a, b, owners } of sharedEdges(boundaries)) {
        for (const segment of clip([a, b])) {
            const start = segment[0], end = segment[segment.length - 1];
            if (distance(start, end) < .02) continue;
            const from = nodeId(start), to = nodeId(end);
            nodes[from].edges.push(edges.length);
            nodes[to].edges.push(edges.length);
            edges.push({ a: from, b: to, owners });
        }
    }

    // Start from the outline when possible, and continue along the gentlest turn.
    const contours = region.map(path => spans([path]));
    const starters = nodes.map(({ point }, id) => ({
        id, contour: contours.findIndex(edges => edges.some(({ a, b }) => distanceSquaredToSegment(point, a, b) < .003 ** 2)),
        distance: distance(point, origin),
    })).sort((a, b) => Number(b.contour >= 0) - Number(a.contour >= 0) || a.distance - b.distance);
    const boundary = new Set(starters.filter(start => start.contour >= 0).map(start => start.id));
    const anchors = new Set<number>();
    const anchoredContours = new Set<number>();
    for (const { id, contour } of starters) {
        if (contour < 0 || anchoredContours.has(contour)) continue;
        // An inner outline needs its own connection to the vines.
        anchors.add(id);
        anchoredContours.add(contour);
    }
    const anchorTargets = [...boundary].filter(id => !anchors.has(id));
    const anchorCount = Math.max(2, Math.round(Math.sqrt(count)));
    while (anchors.size < anchorCount && anchorTargets.length) {
        const separation = (id: number) => Math.min(...[...anchors].map(anchor => distance(nodes[id].point, nodes[anchor].point)));
        const farthest = anchorTargets.reduce((best, id) => separation(id) > separation(best) ? id : best);
        anchors.add(farthest);
        anchorTargets.splice(anchorTargets.indexOf(farthest), 1);
    }
    const otherEnd = (edge: number, node: number) => edges[edge].a === node ? edges[edge].b : edges[edge].a;
    const visited = new Set<number>();
    const children: number[][] = nodes.map(() => []);
    function walk(node: number, incoming?: number) {
        visited.add(node);
        const p = nodes[node].point;
        const previous = incoming === undefined ? origin : nodes[incoming].point;
        const heading = Math.atan2(p.Y - previous.Y, p.X - previous.X);
        const turn = (edge: number) => {
            const next = nodes[otherEnd(edge, node)].point;
            return Math.cos(Math.atan2(next.Y - p.Y, next.X - p.X) - heading);
        };
        for (const edge of [...nodes[node].edges].sort((a, b) => turn(b) - turn(a))) {
            const next = otherEnd(edge, node);
            if (visited.has(next)) continue;
            children[node].push(edge);
            walk(next, node);
        }
    }

    const vines: Layout['vines'] = [];
    const bend = seededRange(seed ^ 0x7d7a29b3);
    function route(root: number, first: number) {
        const path = [nodes[root].point], links: number[] = [];
        let node = root, edge: number | undefined = first;
        while (edge !== undefined) {
            links.push(edge);
            node = otherEnd(edge, node);
            path.push(nodes[node].point);
            for (const side of children[node].slice(1)) route(node, side);
            edge = children[node][0];
        }
        const taper = !anchors.has(node);
        if (taper && boundary.has(node)) {
            const end = path.length - 1;
            path[end] = mix(path[end - 1], path[end], .72);
        }
        const segments = smoothPath(path, bend);
        for (const [i, section] of segments.entries()) {
            for (const owner of edges[links[i]].owners) cells[owner].guides.push(section);
        }
        if (taper) for (const owner of edges[links[links.length - 1]].owners) cells[owner].tips.push(path[path.length - 1]);
        vines.push({ path: segments.flatMap((section, i) => i ? section.slice(1) : section), taper });
    }
    for (const { id } of starters) {
        if (visited.has(id)) continue;
        if (boundary.has(id)) anchors.add(id);
        walk(id);
        for (const branch of children[id]) route(id, branch);
    }
    return { vines, cells };
}

function blade(base: Point, tip: Point, span: number): Point[] {
    const dx = tip.X - base.X, dy = tip.Y - base.Y, length = distance(base, tip);
    const at = (t: number, width: number) =>
        point(base.X + dx * t - dy * span * width / length, base.Y + dy * t + dx * span * width / length);
    return curvedPath(base, [
        [at(.23, .95), at(.69, 1.2), tip],
        [at(.72, -.56), at(.25, -1.08), base],
    ], 16).slice(0, -1);
}

function bloom(center: Point, radius: number, petals: number, phase: number): Point[] {
    return Array.from({ length: 16 * petals }, (_, i) => {
        const angle = 2 * Math.PI * i / (16 * petals);
        const r = radius * (.64 + .36 * ((1 + Math.cos(petals * angle)) / 2) ** .68);
        return point(center.X + r * Math.cos(angle + phase), center.Y + r * Math.sin(angle + phase));
    });
}

export function* foliageMotifs(cell: Cell, width: number, minimum: number, seed: number) {
    const vary = seededRange(seed);
    const { site, boundary, guides, tips } = cell;
    const roots = guides.flatMap(path => [path[3], path[6], path[9]])
        .sort((a, b) => distance(a, site) - distance(b, site)).slice(0, 7);
    const clearance = Math.sqrt(Math.min(...spans([boundary]).map(({ a, b }) => distanceSquaredToSegment(site, a, b))));
    const neck = Math.max(minimum, width * .54);
    const petalCount = Math.round(vary(4.5, 6.5)), phase = vary(0, 2 * Math.PI);
    for (const root of site.flower ? [...tips, ...roots] : []) {
        const length = distance(root, site);
        if (length <= .01) continue;
        const radius = Math.min(clearance * .94, length * .89);
        const branch = taperedStroke([root, site], neck, neck);
        for (const scale of [1, .77, .57]) {
            const size = radius * scale;
            if (size >= neck) yield { root, parts: [branch, bloom(site, size, petalCount, phase)] };
        }
    }
    for (const root of roots) {
        const far = [...boundary].sort((a, b) => distance(root, b) - distance(root, a)).slice(0, 2);
        const targets = [...far.map(corner => mix(site, corner, .78)), site];
        for (const target of targets) {
            for (const scale of [1, .73]) {
                const tip = mix(root, target, scale);
                const length = distance(root, tip);
                if (length < 2.25 * neck) continue;
                const base = mix(root, tip, .16), contact = mix(root, tip, .45);
                const span = Math.min(length * .28, clearance * 1.04) * vary(.89, 1.11);
                if (span < neck * .63) continue;
                yield { root, parts: [taperedStroke([root, contact], neck, neck), blade(base, tip, span)] };
            }
        }
    }
}
