import {roundCorners} from '../../shared/round-corners';
import C, { type PolyNode } from '../../shared/vendor/clipper.js';
import {
    DEFAULT_MAZE_DENSITY, DEFAULT_VORONOI_DENSITY, DEFAULT_SCROLL_COUNT, DEFAULT_MIN_PATTERN_FEATURE, DEFAULT_FILIGREE_AXES,
    DEFAULT_FOLIAGE_DENSITY, DEFAULT_FOLIAGE_FLOWERS, DEFAULT_HEART_TIP_ANGLE,
    DEFAULT_SNOWFLAKE_BRANCHES, DEFAULT_SNOWFLAKE_WIDTH, DEFAULT_CRESCENT_THICKNESS, DEFAULT_BELL_FLARE,
    DEFAULT_SCALLOPS, DEFAULT_SCALLOP_DEPTH, DEFAULT_FLOWER_RINGS, DEFAULT_LATTICE_TILE, DEFAULT_HEXAGON_TILE, DEFAULT_TRUCHET_TILE,
    DEFAULT_VEIN_PAIRS,
    DEFAULT_CLOUD_PUFFS, DEFAULT_TREE_TRUNK_WIDTH, DEFAULT_TREE_BRANCH_PAIRS,
    DEFAULT_GUILLOCHE_LOBES, DEFAULT_GUILLOCHE_OVERLAP, DEFAULT_GUILLOCHE_SPACING,
    DEFAULT_TWIST_COUNT, DEFAULT_SQUARE_TWIST, DEFAULT_STAR_TWIST, DEFAULT_TWIST_POINTS, DEFAULT_TWIST_DEPTH,
    DEFAULT_MIN_MOTIF_SIZE, DEFAULT_MAX_MOTIF_SIZE, DEFAULT_WASTE_RELIEF, layerFillPattern, heartProfile,
    HOLE_DIAMETER, HOLE_GAP, type StaggeredHoleOptions,
    type FillPattern, type Paths, type Point, type Project, type Layer, type ShapeLayer, type Bridge, type WoodLayer,
} from './model';
import { mazeWalls } from './maze';
import { seededRange } from './patternRandom';
import { perimeter } from './perimeter';
import { singleText } from './single-line-text';
import { voronoiOpenings } from './voronoi';
import { growScrollwork } from './scrollwork';
import { floralFiligree } from './floralFiligree';
import { foliageLayout, foliageMotifs } from './foliage';
import { taperedStroke } from './curves';
import { leafOutline } from './leaf';
import { bellOutline, butterflyProfile, cloudParts, cloverParts, flowerProfile, ghostProfile, gingerbreadProfile, scallopedOutline, snowflakeArms, treeParts } from './ornamentShapes';
import { leaflessTreeParts, reshapeTree } from './treeShapes';
import { easterEggBands, guillochePaths, hexagonOpenings, starLattice, truchetLines } from './geometricFills';
import { taperedVein, veinFork, veinGuides } from './leafVeins';
const S = 1000;
const ints = (ps: Paths) => ps.map(p => p.map(v => ({ X: Math.round(v.X * S), Y: Math.round(v.Y * S) })));
const floats = (ps: Paths) => ps.map(p => p.map(v => ({ X: v.X / S, Y: v.Y / S })));
export function boolean(a: Paths, b: Paths = [], op: 'union' | 'difference' | 'intersection' = 'union'): Paths {
    const c = new C.Clipper(), out: Paths = [];
    c.AddPaths(ints(a), C.PolyType.ptSubject, true);
    c.AddPaths(ints(b), C.PolyType.ptClip, true);
    c.Execute(op === 'union' ? C.ClipType.ctUnion : op === 'difference' ? C.ClipType.ctDifference : C.ClipType.ctIntersection, out, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
    return floats(out);
}
export function offset(a: Paths, amount: number, join: 'round' | 'miter' = 'round'): Paths {
    const o = new C.ClipperOffset(2, .03 * S), out: Paths = [];
    o.AddPaths(ints(a), join === 'miter' ? C.JoinType.jtMiter : C.JoinType.jtRound, C.EndType.etClosedPolygon);
    o.Execute(out, amount * S);
    return floats(out);
}
export function area(p: Point[]) { return p.reduce((a, v, i) => { const n = p[(i + 1) % p.length]; return a + v.X * n.Y - n.X * v.Y; }, 0) / 2; }
export const solid = (p: Point[]) => area(p) < 0 ? [...p].reverse() : p;
export const circle = (r: number, x = 0, y = 0, steps = 96): Point[] =>
    Array.from({ length: steps }, (_, i) => ({ X: x + r * Math.cos(i * 2 * Math.PI / steps), Y: y + r * Math.sin(i * 2 * Math.PI / steps) }));
export function star(r: number, n: number, depth: number): Point[] { return Array.from({ length: n * 2 }, (_, i) => { const a = i * Math.PI / n - Math.PI / 2, rr = r * (i % 2 ? depth : 1); return { X: rr * Math.cos(a), Y: rr * Math.sin(a) }; }); }
export const rect = (x: number, y: number, w: number, h: number): Point[] => [{ X: x, Y: y }, { X: x + w, Y: y }, { X: x + w, Y: y + h }, { X: x, Y: y + h }];
function classicHeart(samples = 144): Point[] {
    return Array.from({ length: samples }, (_, i) => {
        const a = i * 2 * Math.PI / samples;
        return { X: 16 * Math.sin(a) ** 3, Y: -13 * Math.cos(a) + 5 * Math.cos(2 * a) + 2 * Math.cos(3 * a) + Math.cos(4 * a) };
    });
}

// Build one half from the point up to the cleft. At 90° the straight-sided
// profile is a square with a semicircle on each of its two upper edges.
function adjustableHeart(tipAngle: number, curvature: number): Point[] {
    const halfAngle = tipAngle * Math.PI / 360;
    const tipY = 1 / Math.tan(halfAngle);
    const half: Point[] = [{ X: 0, Y: tipY }];
    if (curvature !== 0) {
        const steps = 32;
        for (let i = 1; i < steps; i++) {
            const t = i / steps;
            // Keep the first cut segment on the exact tip tangent. The bow
            // also eases into the shoulder so it meets the circular lobe smoothly.
            const u = (i - 1) / (steps - 2);
            const bow = 16 * u ** 2 * (1 - u) ** 2;
            half.push({ X: t + .22 * (curvature / 100) * bow, Y: tipY * (1 - t) });
        }
    }
    half.push({ X: 1, Y: 0 });

    const cleftAngle = -3 * Math.PI / 4;
    const radius = 1 / (Math.cos(halfAngle) - Math.cos(cleftAngle));
    const cx = 1 - radius * Math.cos(halfAngle), cy = -radius * Math.sin(halfAngle);
    const arcSteps = Math.ceil((halfAngle - cleftAngle) / (Math.PI / 90));
    for (let i = 1; i < arcSteps; i++) {
        const a = halfAngle + (cleftAngle - halfAngle) * i / arcSteps;
        half.push({ X: cx + radius * Math.cos(a), Y: cy + radius * Math.sin(a) });
    }
    half.push({ X: 0, Y: cy + radius * Math.sin(cleftAngle) });
    return [...half].reverse().concat(half.slice(1, -1).map(({ X, Y }) => ({ X: -X, Y })));
}

const classicChristmasTree = [
    [0, -1], [.36, -.43], [.21, -.43], [.52, .12], [.34, .12], [.71, .69], [.15, .69], [.15, 1],
    [-.15, 1], [-.15, .69], [-.71, .69], [-.34, .12], [-.52, .12], [-.21, -.43], [-.36, -.43],
].map(([X, Y]) => ({ X, Y }));

function detailedChristmasTree(seed: number, trunk: boolean): Point[] {
    const vary = seededRange(seed);
    const halfWidth = vary(.41, .48);
    const groupHeights = [.12, .21, .37, .55, .73, .9];
    let root = { X: 0, Y: 0 };
    const side = [root];

    for (const [group, height] of groupHeights.entries()) {
        const branches = group === 0 ? 1 : group === groupHeights.length - 1 ? 2 : Math.floor(vary(2, 4));
        const startY = height + vary(-.012, .012);
        const spacing = vary(.023, .034);
        const reach = halfWidth * vary(.96, 1.04);
        for (let branch = 0; branch < branches; branch++) {
            const Y = startY + branch * spacing;
            const tip = { X: reach * Y * (branch === 0 ? 1 : vary(.89, .99)), Y };
            const bend = branch === 0 ? vary(.42, .78) : vary(.18, .48);
            const steps = branch === 0 ? 12 : 6;

            // Sweep out toward the tip, then curve inward along the underside.
            for (let i = 1; i <= steps; i++) {
                const t = i / steps;
                side.push({ X: root.X + (tip.X - root.X) * (t - bend * t * (1 - t)), Y: root.Y + (tip.Y - root.Y) * t });
            }
            const inset = branch === branches - 1 ? vary(.62, .77) : vary(.77, .87);
            root = { X: tip.X * inset, Y: tip.Y + vary(.005, .012) };
            for (let i = 1; i <= 4; i++) {
                const t = i / 4;
                side.push({ X: tip.X + (root.X - tip.X) * t, Y: tip.Y + (root.Y - tip.Y) * t ** 2 });
            }
        }
    }

    side.push({ X: root.X + halfWidth * .15, Y: 1 });
    if (trunk) {
        for (let i = 0; i <= 8; i++) {
            const t = i / 8;
            side.push({ X: halfWidth * (.17 - .025 * t - .016 * Math.sin(Math.PI * t)), Y: 1 + .1 * t });
        }
    }
    return [...side, ...side.slice(1).reverse().map(({ X, Y }) => ({ X: -X, Y }))];
}

function egg(): Point[] {
    return Array.from({ length: 96 }, (_, i) => {
        const angle = i * Math.PI / 48 - Math.PI / 2;
        const Y = Math.sin(angle);
        return { X: .7 * (1 + .21 * Y) * Math.cos(angle), Y };
    });
}
export function stroke(points: Point[], w: number, join = C.JoinType.jtRound, arcTolerance = .03): Paths {
    const o = new C.ClipperOffset(2, arcTolerance * S), out: Paths = [];
    o.AddPath(ints([points])[0], join, C.EndType.etOpenRound);
    o.Execute(out, w * S / 2);
    return floats(out);
}
export function bounds(paths: Paths) {
    let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
    for (const path of paths) {
        for (const point of path) {
            x = Math.min(x, point.X);
            y = Math.min(y, point.Y);
            right = Math.max(right, point.X);
            bottom = Math.max(bottom, point.Y);
        }
    }
    return x === Infinity ? { x: -1, y: -1, w: 2, h: 2 } : { x, y, w: right - x, h: bottom - y };
}

const intersectionRings = new WeakMap<Paths, {ring: Point[]; box: ReturnType<typeof bounds>; sign: number}[]>();
export function hasAreaOverlap(subject: Paths, material: Paths) {
    if (!subject.length || !material.length) return false;
    let rings = intersectionRings.get(material);
    if (!rings) {
        rings = ints(material).map(ring => ({ ring, box: bounds([ring]), sign: Math.sign(area(ring)) }));
        intersectionRings.set(material, rings);
    }
    const b = bounds(subject);
    const minX = Math.round(b.x * S), maxX = Math.round((b.x + b.w) * S);
    const minY = Math.round(b.y * S), maxY = Math.round((b.y + b.h) * S);
    const nearby = rings.filter(({ box }) =>
        minX <= box.x + box.w && box.x <= maxX && minY <= box.y + box.h && box.y <= maxY);
    if (!nearby.length) return false;
    // A vertex strictly inside the material proves an overlap. Test a few
    // boundary points before asking Clipper to construct the full intersection.
    const ring = subject.find(ring => ring.length >= 3);
    if (!ring) return false;
    for (const index of [0, Math.floor(ring.length / 2)]) {
        const { X, Y } = ring[index];
        const p = { X: Math.round(X * S), Y: Math.round(Y * S) };
        let winding = 0, onBoundary = false;
        for (const { ring, box, sign } of nearby) {
            if (p.X < box.x || p.X > box.x + box.w || p.Y < box.y || p.Y > box.y + box.h) continue;
            const hit = C.Clipper.PointInPolygon(p, ring);
            if (hit === -1) { onBoundary = true; break; }
            if (hit) winding += sign;
        }
        if (!onBoundary && winding) return true;
    }
    return boolean(subject, material, 'intersection').length > 0;
}

export function fit(paths: Paths, size: number, b = bounds(paths)): Paths {
    const scale = size / Math.max(b.w, b.h);
    if (!Number.isFinite(scale)) throw Error('The SVG needs a path with measurable dimensions.');
    return paths.map(path => path.map(point => ({ X: (point.X - b.x - b.w / 2) * scale, Y: (point.Y - b.y - b.h / 2) * scale })));
}

export function transform(paths: Paths, l: Pick<Layer, 'x' | 'y' | 'rotation'> & { scale?: number }): Paths {
    const a = l.rotation * Math.PI / 180, scale = l.scale ?? 1, c = Math.cos(a) * scale, s = Math.sin(a) * scale;
    return paths.map(path => path.map(point => ({ X: point.X * c - point.Y * s + l.x, Y: point.X * s + point.Y * c + l.y })));
}

export function gearProfile(layer: ShapeLayer) {
    const teeth = Math.round(layer.points), pitch = 2 * Math.PI / teeth;
    const rootHalf = 3 * pitch / 8;
    const root = { X: layer.depth * Math.sin(rootHalf), Y: layer.depth * Math.cos(rootHalf) };
    const wallAngle = (tipHalf: number) => Math.atan2(root.X - Math.sin(tipHalf), Math.cos(tipHalf) - root.Y) * 180 / Math.PI;
    // Keep each tip narrower than one pitch and leave a small flat at its crest.
    const min = wallAngle(rootHalf), max = wallAngle(pitch / 40);
    const angle = Math.max(min, Math.min(max, layer.toothWallAngle ?? wallAngle(pitch / 8)));
    return { teeth, pitch, root, min, max, angle };
}

function gearOutline(layer: ShapeLayer): Point[] {
    const { teeth, pitch, root, angle } = gearProfile(layer);
    const radians = angle * Math.PI / 180;
    const dx = -Math.sin(radians), dy = Math.cos(radians);
    const dot = root.X * dx + root.Y * dy;
    // Intersect the right flank with the unit tip circle, then mirror it.
    const length = Math.sqrt(dot * dot + 1 - layer.depth ** 2) - dot;
    const tip = { X: root.X + dx * length, Y: root.Y + dy * length };
    const tooth = [{ X: -root.X, Y: root.Y }, { X: -tip.X, Y: tip.Y }, tip, root];
    // Older projects used a crest centered an eighth of a pitch clockwise from the right.
    const phase = layer.gearToothAtTop ? 0 : Math.PI / 2 + pitch / 8;
    return Array.from({ length: teeth }, (_, i) => {
        const a = phase + i * pitch, c = Math.cos(a), s = Math.sin(a);
        return tooth.map(({ X, Y }) => ({ X: (X * c + Y * s) * layer.size / 2, Y: (X * s - Y * c) * layer.size / 2 }));
    }).flat();
}

function fitProfile(outline: Point[], openings: Paths, size: number): Paths {
    const [rim, ...holes] = fit([outline, ...openings], size);
    return holes.length ? boolean([rim], holes, 'difference') : [rim];
}

export function localOutline(l: ShapeLayer): Paths {
    return roundCorners(rawLocalOutline(l), l.cornerRadius);
}

function rawLocalOutline(l: ShapeLayer): Paths {
    const r = l.size / 2, n = Math.round(l.points);
    switch (l.shape) {
        case 'svg': {
            const paths = fit(l.paths ?? [], l.size, l.svgViewBox);
            return l.glyphPathCounts ? boolean(paths) : paths;
        }
        case 'rectangle': return [rect(-r, -r * l.aspect, l.size, l.size * l.aspect)];
        case 'circle': return [circle(r).map(point => ({ X: point.X, Y: point.Y * l.aspect }))];
        case 'polygon':
            return [Array.from({ length: n }, (_, i) => {
                const a = i * 2 * Math.PI / n - Math.PI / 2;
                return { X: r * Math.cos(a), Y: r * Math.sin(a) };
            })];
        case 'star': return [star(r, n, l.depth)];
        case 'heart': {
            const contour = heartProfile(l) === 'classic'
                ? classicHeart() : adjustableHeart(l.heartTipAngle ?? DEFAULT_HEART_TIP_ANGLE, l.heartSideCurvature ?? 0);
            return fit([contour], l.size);
        }
        case 'gear': return [gearOutline(l)];
        case 'leaf': return fit([leafOutline(l.leafStyle ?? 'smooth', l.leafSeed ?? 0)], l.size);
        case 'christmas-tree': return fit([l.treeStyle === 'detailed' ? detailedChristmasTree(l.treeSeed ?? 0, l.treeTrunk ?? false) : classicChristmasTree], l.size);
        case 'egg': return fit([egg()], l.size);
        case 'clover': return boolean(fit(cloverParts(l.cloverLeaflets ?? 3, l.shapeSeed ?? 0, l.cloverStem ?? true), l.size).map(solid));
        case 'cloud': return boolean(fit(cloudParts(Math.round(l.cloudPuffs ?? DEFAULT_CLOUD_PUFFS),
            l.cloudFlatBase ?? false, l.shapeSeed ?? 0), l.size).map(solid));
        case 'tree': {
            const width = (l.trunkWidth ?? DEFAULT_TREE_TRUNK_WIDTH) / 100, seed = l.shapeSeed ?? 0;
            const parts = l.treeLeafless
                ? leaflessTreeParts(width, Math.round(l.treeBranchPairs ?? DEFAULT_TREE_BRANCH_PAIRS), seed)
                : treeParts(width, seed, l.treeSideBranches ?? true);
            const outline = boolean(fit(reshapeTree(parts, l.treeCrown ?? 'rounded', (l.treeTrunkLength ?? 100) / 100), l.size).map(solid));
            // Overlapping leafless twigs can enclose slivers. The winter silhouette uses only outer contours.
            return l.treeLeafless ? outline.filter(path => area(path) > 0) : outline;
        }
        case 'snowflake': {
            const arms = snowflakeArms(Math.round(l.snowflakeBranches ?? DEFAULT_SNOWFLAKE_BRANCHES),
                (l.snowflakeWidth ?? DEFAULT_SNOWFLAKE_WIDTH) / 100, l.snowflakeTip ?? 'pointed', l.snowflakeSeed ?? 0);
            return fit(boolean(arms), l.size);
        }
        case 'crescent-moon': {
            const shift = l.size * (l.crescentThickness ?? DEFAULT_CRESCENT_THICKNESS) / 100;
            const crescent = boolean([circle(r)], [circle(r, shift)], 'difference');
            const round = Math.min(r * .13, shift * .20);
            return fit(l.crescentBlunt ? offset(offset(crescent, -round), round) : crescent, l.size);
        }
        case 'bell': {
            const bell = bellOutline((l.bellFlare ?? DEFAULT_BELL_FLARE) / 100);
            return fit(l.bellClapper === false ? [bell] : boolean([bell, circle(.125, 0, .99)]), l.size);
        }
        case 'scalloped-medallion':
            return fit([scallopedOutline(Math.round(l.scallops ?? DEFAULT_SCALLOPS),
                (l.scallopDepth ?? DEFAULT_SCALLOP_DEPTH) / 100)], l.size);
        case 'ghost': {
            const { outline, openings } = ghostProfile(l.shapeSeed ?? 0);
            return fitProfile(outline, l.ghostFace === false ? [] : openings, l.size);
        }
        case 'gingerbread-man': {
            const { outline, openings } = gingerbreadProfile();
            return fitProfile(outline, l.gingerbreadIcing === false ? [] : openings, l.size);
        }
        case 'flower': {
            const { outline, openings } = flowerProfile(Math.round(l.flowerRings ?? DEFAULT_FLOWER_RINGS), l.shapeSeed ?? 0);
            return fitProfile(outline, openings, l.size);
        }
        case 'butterfly': {
            const { outline, antennae } = butterflyProfile(l.shapeSeed ?? 0);
            const stalks = l.butterflyAntennae === false ? [] : antennae.flatMap(line => stroke(line, .070, undefined, .001));
            return fit(stalks.length ? boolean([outline], stalks) : [outline], l.size);
        }
    }
}

export function layerOutline(l: Layer): Paths {
    return l.type === 'shape' ? transform(localOutline(l), l) : roundCorners(transform(l.paths, l), l.cornerRadius, false);
}

function radialExtent(paths: Paths, origin: Point = { X: 0, Y: 0 }) {
    let radius = 0;
    for (const ring of paths)
        for (const point of ring) radius = Math.max(radius, Math.hypot(point.X - origin.X, point.Y - origin.Y));
    return radius;
}

export function patternOrigin(layer: ShapeLayer): Point {
    return { X: layer.patternX ?? 0, Y: layer.patternY ?? 0 };
}

function strokePattern(paths: Paths, width: number, end: typeof C.EndType.etOpenSquare | typeof C.EndType.etClosedLine): Paths {
    const offsetter = new C.ClipperOffset(2, .03 * S), out: Paths = [];
    offsetter.AddPaths(ints(paths), C.JoinType.jtMiter, end);
    offsetter.Execute(out, width * S / 2);
    return floats(out);
}

function rayDistance(path: Point[], direction: Point): number {
    let distance = Infinity;
    for (let i = 0; i < path.length; i++) {
        const a = path[i], b = path[(i + 1) % path.length];
        const dx = b.X - a.X, dy = b.Y - a.Y;
        const cross = direction.X * dy - direction.Y * dx;
        if (Math.abs(cross) < 1e-10) continue;
        const position = (a.X * direction.Y - a.Y * direction.X) / cross;
        const reach = (a.X * dy - a.Y * dx) / cross;
        if (position >= -1e-8 && position <= 1 + 1e-8 && reach > 0) distance = Math.min(reach, distance);
    }
    return distance;
}

function twistedShapes(layer: ShapeLayer, origin: Point, nominalRadius: number, reach: number, minRadius: number): Paths {
    const count = Math.round(layer.twistCount ?? DEFAULT_TWIST_COUNT);
    const useStar = layer.twistShape === 'star';
    const points = Math.round(layer.twistPoints ?? DEFAULT_TWIST_POINTS);
    const twist = useStar ? Math.min(layer.starTwist ?? DEFAULT_STAR_TWIST, 180 / points) : layer.squareTwist ?? DEFAULT_SQUARE_TWIST;
    const angle = twist * Math.PI / 180;
    const half = Math.SQRT1_2;
    const base = useStar ? star(1, points, layer.twistDepth ?? DEFAULT_TWIST_DEPTH) : rect(-half, -half, 2 * half, 2 * half);
    const [turned] = transform([base], { x: 0, y: 0, rotation: twist });
    // The farthest relative reach occurs along a ray through a corner of either polygon.
    const growth = useStar ? Math.max(...[...base, ...turned].map(ray => rayDistance(turned, ray) / rayDistance(base, ray))) : Math.cos(angle) + Math.sin(angle);
    const inradius = Math.min(...base.map((p, i) => distanceToSegment({ X: 0, Y: 0 }, p, base[(i + 1) % base.length])));
    const outer = Math.max(0, Math.ceil(Math.log(reach / (nominalRadius * inradius)) / Math.log(growth)));
    const lines: Paths = [];
    for (let i = -outer; i < count; i++) {
        const scale = nominalRadius / growth ** i;
        if (scale < minRadius || scale * inradius <= layer.width / 2) break;
        lines.push(...transform([base], { x: origin.X, y: origin.Y, rotation: i * twist, scale }));
    }
    return strokePattern(lines, layer.width, C.EndType.etClosedLine);
}

function sampleFraction(index: number, base: number) {
    let fraction = 0, place = 1 / base;
    for (let i = index; i; i = Math.floor(i / base), place /= base) fraction += (i % base) * place;
    return fraction;
}

type MotifPose = { x: number; y: number; rotation: number };

function cornerSeeds(cavity: Paths, size: number, maxRadius: number, phase: number): MotifPose[][] {
    const reach = Math.min(size, 8 * maxRadius);
    const corners = cavity.filter(ring => area(ring) > 0).flatMap(ring => ring.flatMap((p, i) => {
        const a = ring[(i + ring.length - 1) % ring.length], b = ring[(i + 1) % ring.length];
        const ax = a.X - p.X, ay = a.Y - p.Y, bx = b.X - p.X, by = b.Y - p.Y;
        if (ax * by - ay * bx >= 0) return [];
        const al = Math.hypot(ax, ay), bl = Math.hypot(bx, by);
        if (Math.min(al, bl) < size * .035 || (ax * bx + ay * by) / (al * bl) < -.08) return [];
        const direction = Math.atan2(ay / al + by / bl, ax / al + bx / bl);
        const rotation = direction * 180 / Math.PI - 90;
        const seeds = [.055, .085, .115].map(depth => ({ x: p.X + Math.cos(direction) * reach * depth,
            y: p.Y + Math.sin(direction) * reach * depth, rotation }));
        return [{ seeds, span: Math.min(al, bl) }];
    })).sort((a, b) => b.span - a.span);
    const start = Math.floor(phase * corners.length);
    return [...corners.slice(start), ...corners.slice(0, start)].slice(0, 24).map(corner => corner.seeds);
}

function packedShapes(layer: ShapeLayer, shape: Paths, origin: Point): Paths {
    const box = bounds(shape), size = Math.max(box.w, box.h);
    const minRadius = (layer.minMotifSize ?? DEFAULT_MIN_MOTIF_SIZE) / 2;
    const maxRadius = Math.min(size, (layer.maxMotifSize ?? DEFAULT_MAX_MOTIF_SIZE) / 2);
    if (minRadius > maxRadius) return [];
    const margin = layer.design === 'outlined' ? layer.border : Math.min(layer.width, Math.min(box.w, box.h) * .07);
    const cavity = offset(shape, -margin);
    if (!cavity.length) return [];
    const safe = offset(shape, -.025);
    const overlap = Math.min(margin * .8, layer.width * .75);
    const preferredRadius = Math.max(minRadius, Math.min(maxRadius, size * .135));
    const kind = layer.packedShape ?? 'star';
    const round = kind === 'circle';
    const tipOffset = kind === 'square' ? 45 : kind === 'heart' ? 180 : 0;
    const preferredClearance = round ? preferredRadius - Math.min(overlap, preferredRadius * .33) * .6 : preferredRadius * (kind === 'square' ? .76 : .63);
    const wrap = (value: number) => value - Math.floor(value);
    const seed = layer.patternSeed ?? 0;
    const phaseX = sampleFraction(Math.imul(seed, 0x9e3779b1) >>> 0, 2);
    const phaseY = sampleFraction(Math.imul(seed, 0x85ebca77) >>> 0, 3);
    const tips = cornerSeeds(cavity, size, maxRadius, phaseX);
    const seeds = [origin, ...Array.from({ length: 384 }, (_, i) => ({
        X: box.x + box.w * wrap(sampleFraction(i + 1, 2) + origin.X / box.w + phaseX),
        Y: box.y + box.h * wrap(sampleFraction(i + 1, 3) + origin.Y / box.h + phaseY),
    }))];
    const rim = boolean(shape, cavity, 'difference');
    let free = cavity, connected = rim;
    let work = 2_000_000, freeVertices = free.reduce((sum, ring) => sum + ring.length, 0);
    type Fit = { pose: MotifPose; radius: number; grown: Paths; material: Paths };
    const placements: { fit: Fit; template: Paths }[] = [];
    const fitPose = (pose: MotifPose, motif: Paths, minimum: number): Fit | undefined => {
        if (work <= 0) return;
        const pad = maxRadius + .01;
        const local = freeVertices > 120 ? boolean(free, [rect(pose.x - pad, pose.y - pad, 2 * pad, 2 * pad)], 'intersection') : free;
        work -= freeVertices;
        const localVertices = local.reduce((sum, ring) => sum + ring.length, 0);
        if (!localVertices) return;
        const outline = (scale: number) => transform(motif, { ...pose, scale });
        const fits = (scale: number) => {
            work -= localVertices + motif[0].length;
            return !boolean(outline(scale), local, 'difference').length;
        };
        let low = Math.max(minimum - overlap, minimum / 1.33), high = maxRadius;
        if (!fits(low)) return;
        // Grow until the full contour first reaches a previous star or the rim.
        for (let probe = 0; minRadius !== maxRadius && probe < 13 && high - low > .01; probe++) {
            const middle = (low + high) / 2;
            if (!fits(middle)) high = middle;
            else low = middle;
        }
        // Overlap the point of contact to create a joint and keep the entire motif inside.
        const radius = minRadius === maxRadius ? maxRadius : Math.min(maxRadius, low + Math.min(overlap, low * .33));
        if (radius + 1e-8 < minimum) return;
        const grown = outline(radius);
        work -= freeVertices;
        if (boolean(grown, safe, 'difference').length) return;
        const material = boolean(grown, offset(grown, -layer.width), 'difference');
        if (!boolean(material, connected, 'intersection').length) return;
        return { pose, radius, grown, material };
    };
    const bestFit = (poses: MotifPose[], shape: Paths, preferredRadius = Infinity, starting?: Fit) => {
        const quality = (radius: number) => Math.min(radius, preferredRadius) - .85 * Math.max(0, radius - preferredRadius);
        return poses.reduce((best, pose) => {
            const attempt = fitPose(pose, shape, best ? Math.max(minRadius, quality(best.radius)) : minRadius);
            return attempt && (!best || quality(attempt.radius) > quality(best.radius)) ? attempt : best;
        }, starting);
    };
    const place = (fit: Fit, template: Paths) => {
        const { grown, material } = fit;
        placements.push({ fit, template });
        connected = boolean(connected, material);
        free = boolean(free, grown, 'difference');
        freeVertices = free.reduce((sum, ring) => sum + ring.length, 0);
    };
    const half = Math.SQRT1_2;
    let templates: Point[][];
    switch (kind) {
        case 'circle': templates = [circle(1).filter((_, i) => maxRadius > 18 || i % 2 === 0)]; break;
        case 'square': templates = [rect(-half, -half, 2 * half, 2 * half)]; break;
        case 'heart': {
            const outline = fit([classicHeart(72)], 2);
            templates = transform(outline, { x: 0, y: 0, rotation: 0, scale: 1 / radialExtent(outline) });
            break;
        }
        default: templates = [star(1, 5, .5), star(1, 6, .5)];
    }
    const motif = () => [templates[placements.length % templates.length]];
    // Reserve the acute tips before larger motifs can close them off.
    for (const poses of tips) {
        const shape = motif();
        let best: Fit | undefined;
        for (const pose of poses) {
            const attempt = fitPose({ ...pose, rotation: round ? 0 : pose.rotation + tipOffset }, shape, minRadius);
            if (!attempt) continue;
            if (attempt.radius >= Math.min(maxRadius, size * .038)) { best = attempt; break; }
            if (!best || attempt.radius > best.radius) best = attempt;
        }
        if (best) place(best, shape);
    }
    const tipCount = placements.length;
    // Bound dense searches by polygon work. Spend remaining samples in other gaps after a placement.
    const usedSeeds = new Set<number>();
    while (free.length && work > 0) {
        const rings = ints(free);
        const edges = free.flatMap(ring => ring.map((a, i) => [a, ring[(i + 1) % ring.length]] as const));
        const candidates = seeds.flatMap((seed, index) => {
            if (usedSeeds.has(index)) return [];
            const p = { X: Math.round(seed.X * S), Y: Math.round(seed.Y * S) };
            if (rings.filter(ring => C.Clipper.PointInPolygon(p, ring) > 0).length % 2 === 0) return [];
            let distanceSquared = Infinity, nearestX = seed.X, nearestY = seed.Y;
            for (const [a, b] of edges) {
                const t = segmentFraction(seed, a, b);
                const x = a.X + t * (b.X - a.X), y = a.Y + t * (b.Y - a.Y);
                const distance = (x - seed.X) ** 2 + (y - seed.Y) ** 2;
                if (distance < distanceSquared) { distanceSquared = distance; nearestX = x; nearestY = y; }
            }
            const clearance = Math.sqrt(distanceSquared);
            if (clearance < minRadius * .32) return [];
            // Bring seeds that cannot reach any wood into range of the closest rim or motif.
            if (clearance > maxRadius) {
                const reach = round ? preferredClearance : preferredRadius - Math.min(overlap, preferredRadius * .33) * .4;
                const fraction = reach / clearance;
                const point = { X: nearestX + (seed.X - nearestX) * fraction, Y: nearestY + (seed.Y - nearestY) * fraction };
                const rotation = Math.atan2(nearestY - seed.Y, nearestX - seed.X) * 180 / Math.PI + 90 + tipOffset;
                return [{ point, index, rank: preferredClearance * .96, rotation }];
            }
            return [{ point: seed, index, rank: clearance - 1.2 * Math.max(0, clearance - preferredClearance), rotation: index * 137.508 + phaseY * 360 }];
        }).sort((a, b) => b.rank - a.rank);
        const shape = motif();
        const poses = candidates.slice(0, 10).flatMap(({ point, rotation }) => (round ? [0] : [rotation, rotation + 27])
            .map(rotation => ({ x: point.X, y: point.Y, rotation })));
        const best = bestFit(poses, shape, preferredRadius);
        if (!best) break;
        usedSeeds.add(candidates.find(({ point }) => point.X === best.pose.x && point.Y === best.pose.y)!.index);
        // Move and turn the best candidate to use the gap on either side of its seed.
        const { pose, radius } = best;
        const step = radius * .24;
        const moves = [[step, 0, 0], [-step, 0, 0], [0, step, 0], [0, -step, 0]];
        if (!round) moves.push([0, 0, 12], [0, 0, -12]);
        const shifted = moves.map(([dx, dy, turn]) => ({ x: pose.x + dx, y: pose.y + dy, rotation: pose.rotation + turn }));
        place(bestFit(shifted, shape, preferredRadius, best) ?? best, shape);
    }
    // Once the gaps are filled, let smaller motifs slide and grow into space missed by their seeds.
    work = 450_000;
    const movable = placements.slice(tipCount).sort((a, b) => a.fit.radius - b.fit.radius);
    for (const item of movable) {
        if (work <= 0 || item.fit.radius + .025 >= maxRadius) break;
        const neighbors = placements.filter(other => other !== item);
        free = boolean(cavity, neighbors.flatMap(other => other.fit.grown), 'difference');
        freeVertices = free.reduce((sum, ring) => sum + ring.length, 0);
        connected = boolean(rim, neighbors.flatMap(other => other.fit.material));
        work -= freeVertices;
        for (const factor of [.85, .42, .21]) {
            const { pose, radius } = item.fit;
            const minimum = radius + .025;
            if (work <= 0 || minimum > maxRadius) break;
            const step = radius * factor;
            const poses = Array.from({ length: 8 }, (_, i) => ({
                ...pose, x: pose.x + step * Math.cos(i * Math.PI / 4), y: pose.y + step * Math.sin(i * Math.PI / 4),
            }));
            if (factor === .85) poses.push(pose);
            if (!round) poses.push({ ...pose, rotation: pose.rotation - 12 }, { ...pose, rotation: pose.rotation + 12 });
            const candidates = poses.flatMap(point => {
                const attempt = fitPose(point, item.template, minimum);
                return attempt ? [attempt] : [];
            }).sort((a, b) => b.radius - a.radius);
            const best = candidates.find(candidate => {
                const parts = components(boolean(connected, candidate.material));
                return parts.length === 1 || parts.every(part => boolean(part, rim, 'intersection').length > 0);
            });
            if (best) item.fit = best;
        }
    }
    return boolean(placements.flatMap(item => item.fit.material));
}

function leafVeinStrips(layer: ShapeLayer, shape: Paths, origin: Point, box: ReturnType<typeof bounds>): Paths {
    const minimum = layer.veinMinFeature ?? DEFAULT_MIN_PATTERN_FEATURE;
    const width = Math.max(layer.width, minimum);
    const cavity = layer.design === 'outlined' ? offset(shape, -layer.border) : shape;
    if (!cavity.length) return [];
    const { midrib, branches, pitch } = veinGuides(box, origin, Math.round(layer.veinPairs ?? DEFAULT_VEIN_PAIRS), width);
    const strips = clipLines([midrib], cavity).flatMap(path => stroke(path, width));
    for (const branch of branches) {
        const direction = Math.sign(branch[branch.length - 1].X - branch[0].X);
        for (const path of clipLines([branch], cavity)) {
            if ((path[path.length - 1].X - path[0].X) * direction < 0) path.reverse();
            const vein = taperedVein(path, Math.max(minimum, width * .74), Math.max(minimum, width * .29));
            if (vein.length) strips.push(solid(vein));
            if (pitch < width * 3) continue;
            const fork = veinFork(path, pitch);
            if (!fork.length) continue;
            for (const shoot of clipLines([fork], cavity)) {
                if (Math.hypot(shoot[0].X - fork[0].X, shoot[0].Y - fork[0].Y) > .005) shoot.reverse();
                if (Math.hypot(shoot[0].X - fork[0].X, shoot[0].Y - fork[0].Y) > .005) continue;
                const tip = taperedVein(shoot, Math.max(minimum, width * .43), minimum);
                if (tip.length) strips.push(solid(tip));
            }
        }
    }
    return boolean(strips);
}

function foliageStrips(l: ShapeLayer, shape: Paths, origin: Point): Paths {
    const cut = l.design === 'outlined';
    const cavity = cut ? offset(shape, -l.border) : boolean(shape);
    const minimum = l.foliageMinFeature ?? DEFAULT_MIN_PATTERN_FEATURE;
    const width = Math.max(l.width, minimum);
    const surface = cavity.reduce((sum, path) => sum + area(path), 0);
    const density = Math.round(l.foliageDensity ?? DEFAULT_FOLIAGE_DENSITY);
    const count = Math.min(density, Math.floor(surface / (3.4 * width) ** 2));
    if (count < 2) return [];
    const seed = l.patternSeed ?? 0;
    const { vines, cells } = foliageLayout(cavity, bounds(cavity), origin, {
        count, flowerShare: (l.foliageFlowers ?? DEFAULT_FOLIAGE_FLOWERS) / 100, seed,
        smoothing: Math.max(width * 1.4, Math.sqrt(surface / count) * .34),
        clip: line => clipLines([line], cavity),
    });
    const stems = boolean(vines.flatMap(({ path, taper }) => taper
        ? [solid(taperedStroke(path, width, Math.max(minimum, width * .50)))] : stroke(path, width)));
    if (!stems.length) return [];

    const occupied = offset(stems, minimum);
    const safeArea = offset(cavity, -minimum);
    const ornament: Paths = [];
    const hasArea = (paths: Paths) => paths.some(path => area(path) > .001);
    for (const [index, cell] of cells.entries()) {
        if (!cell.guides.length) continue;
        const room = boolean([cell.boundary], safeArea, 'intersection');
        if (!room.length) continue;
        const blocked = boolean(occupied, room, 'intersection');
        for (const { root, parts } of foliageMotifs(cell, width, minimum, seed ^ Math.imul(index + 1, 0x9e3779b1))) {
            const motif = boolean(parts.map(solid));
            const junction = [circle(width / 2 + minimum * 1.6, root.X, root.Y)];
            const free = boolean(motif, junction, 'difference');
            if (!free.length || hasArea(boolean(free, room, 'difference')) ||
                hasArea(boolean(free, blocked, 'intersection')) ||
                hasArea(boolean(motif, ornament, 'intersection')) ||
                !hasArea(boolean(motif, stems, 'intersection'))) continue;
            ornament.push(...motif);
            occupied.push(...offset(motif, minimum));
            break;
        }
    }

    const filled = boolean(stems, ornament);
    if (!cut) return filled;
    // Every retained vine in openwork must reach the rim after clipping.
    const rim = boolean(shape, cavity, 'difference');
    return components(boolean(filled, shape, 'intersection'))
        .filter(part => boolean(part, rim, 'intersection').length).flat();
}

function patternStrips(l: ShapeLayer, pattern: FillPattern, shape: Paths, rotation: number): Paths {
    const count = Math.round(l.count);
    const inverse = { x: 0, y: 0, rotation: -rotation };
    const center = patternOrigin(l);
    const origin = rotation ? transform([[center]], inverse)[0][0] : center;
    const patternSpace = rotation ? transform(shape, inverse) : shape;
    const box = bounds(patternSpace);
    if (pattern === 'flowering-vines') return foliageStrips(l, patternSpace, origin);
    if (pattern === 'floral-filigree') {
        const size = rotation ? bounds(shape) : box;
        const minimum = l.filigreeMinFeature ?? DEFAULT_MIN_PATTERN_FEATURE;
        const parts = floralFiligree(origin, {
            radius: Math.min(size.w, size.h) / 2,
            reach: radialExtent(patternSpace, origin) + Math.max(l.width, minimum),
            axes: Math.round(l.filigreeAxes ?? DEFAULT_FILIGREE_AXES), width: l.width, minimum, seed: l.patternSeed ?? 0,
        });
        return boolean(parts.map(solid));
    }
    if (pattern === 'easter-egg') {
        const { lines, dotLines, dotCenters, dotRadius } = easterEggBands(box, rotation ? bounds(shape) : box, origin, count, l.width);
        const strokes = strokePattern(lines, l.width, C.EndType.etOpenSquare);
        const dots = dotCenters.map(({ X, Y }) => circle(dotRadius, X, Y));
        if (l.design === 'scoring') return boolean(strokes, dots);
        // Perforate a continuous band to keep the dots from becoming loose pieces.
        const bands = strokePattern(dotLines, 2 * (dotRadius + l.width), C.EndType.etOpenSquare);
        const safeDots = offset(patternSpace, -(l.border + l.width / 2));
        const holes = dots.filter(dot => !boolean([dot], safeDots, 'difference').length);
        return boolean(boolean(strokes, bands), holes, 'difference');
    }
    if (pattern === 'star-and-cross' || pattern === 'truchet') {
        const defaultSize = pattern === 'star-and-cross' ? DEFAULT_LATTICE_TILE : DEFAULT_TRUCHET_TILE;
        const pitch = Math.max(l.tileSize ?? defaultSize, 4 * l.width, Math.max(box.w, box.h) / 40);
        if (pattern === 'star-and-cross')
            return strokePattern(starLattice(box, origin, pitch), l.width, C.EndType.etClosedLine);
        const lines = truchetLines(box, origin, pitch, l.patternSeed ?? 0, l.design === 'outlined');
        return strokePattern(lines, l.width, C.EndType.etOpenSquare);
    }
    if (pattern === 'leaf-veins') return leafVeinStrips(l, patternSpace, origin, box);
    if (pattern === 'maze') {
        const density = Math.round(l.mazeDensity ?? DEFAULT_MAZE_DENSITY);
        const size = rotation ? bounds(shape) : box;
        const pitch = Math.max(2 * l.width, Math.max(size.w, size.h) / (2 * density));
        const walls = mazeWalls(box, origin, pitch, l.width, l.mazeStyle ?? 'circular', l.patternSeed ?? 0);
        return strokePattern(walls, l.width, C.EndType.etOpenSquare);
    }
    if (pattern === 'voronoi' || pattern === 'hexagon-grid') {
        const domain = { x: box.x - l.width, y: box.y - l.width, w: box.w + 2 * l.width, h: box.h + 2 * l.width };
        let openings: Paths;
        if (pattern === 'hexagon-grid') {
            const pitch = Math.max(l.tileSize ?? DEFAULT_HEXAGON_TILE, 2 * l.width, Math.max(box.w, box.h) / 40);
            openings = hexagonOpenings(domain, origin, pitch, l.width);
        } else {
            const density = Math.round(l.voronoiDensity ?? DEFAULT_VORONOI_DENSITY);
            const size = rotation ? bounds(shape) : box;
            const nominalArea = Math.max(size.w * size.h, Math.max(size.w, size.h) ** 2 / 16);
            const pitch = Math.max(2 * l.width, Math.sqrt(nominalArea / density));
            openings = voronoiOpenings(domain, origin, pitch, l.width, l.patternSeed ?? 0);
        }
        return boolean([rect(domain.x, domain.y, domain.w, domain.h)], openings, 'difference');
    }
    if (pattern === 'packed-shapes') return packedShapes(l, patternSpace, origin);
    if (pattern === 'branching-scrollwork') {
        const cavity = l.design === 'outlined' ? offset(patternSpace, -l.border) : patternSpace;
        if (!cavity.length) return [];
        const minimum = l.scrollMinFeature ?? DEFAULT_MIN_PATTERN_FEATURE;
        const stems: Paths = [];
        growScrollwork(cavity, bounds(cavity), origin, {
            maxWidth: l.width, minimum, count: Math.round(l.scrollCount ?? DEFAULT_SCROLL_COUNT), seed: l.patternSeed ?? 0,
        }, ({ points, width, join }) => {
            const root = points[0];
            const clearance = stroke(points, width + 2 * minimum + .04, C.JoinType.jtRound, .004);
            const freeStem = boolean(clearance, [circle(join, root.X, root.Y)], 'difference');
            if (boolean(freeStem, cavity, 'difference').length || boolean(freeStem, stems, 'intersection').length) return false;
            stems.push(...stroke(points, width + .02, C.JoinType.jtRound, .004));
            return true;
        });
        return boolean(stems);
    }
    const nominalRadius = radialExtent(shape) + l.width;
    const reach = radialExtent(patternSpace, origin) + l.width;
    // Leave out copies or segments wholly before a shape with an off-center pattern.
    const dx = Math.max(0, box.x - origin.X, origin.X - box.x - box.w);
    const dy = Math.max(0, box.y - origin.Y, origin.Y - box.y - box.h);
    const minRadius = Math.max(0, Math.hypot(dx, dy) - l.width);
    if (pattern === 'guilloche') {
        const pitch = Math.max(l.guillocheSpacing ?? DEFAULT_GUILLOCHE_SPACING, l.width * 1.8, Math.max(box.w, box.h) / 45);
        const { rings, links } = guillochePaths(origin, minRadius, reach, pitch,
            Math.round(l.guillocheLobes ?? DEFAULT_GUILLOCHE_LOBES), (l.guillocheOverlap ?? DEFAULT_GUILLOCHE_OVERLAP) / 100,
            l.width, l.design === 'outlined');
        return boolean(strokePattern(rings, l.width, C.EndType.etClosedLine), strokePattern(links, l.width, C.EndType.etOpenSquare));
    }
    if (pattern === 'twisted-shapes') return twistedShapes(l, origin, nominalRadius, reach, minRadius);
    const at = (X: number, Y: number) => ({ X: X + origin.X, Y: Y + origin.Y });
    const strips: Paths = [];
    if (pattern === 'grid') {
        const pitch = nominalRadius / count;
        const left = box.x - l.width, right = box.x + box.w + l.width;
        const top = box.y - l.width, bottom = box.y + box.h + l.width;
        for (let i = Math.ceil((top - origin.Y) / pitch); i <= Math.floor((bottom - origin.Y) / pitch); i++) {
            const Y = origin.Y + i * pitch;
            strips.push(...stroke([{ X: left, Y }, { X: right, Y }], l.width));
        }
        for (let i = Math.ceil((left - origin.X) / pitch); i <= Math.floor((right - origin.X) / pitch); i++) {
            const X = origin.X + i * pitch;
            strips.push(...stroke([{ X, Y: top }, { X, Y: bottom }], l.width));
        }
    } else {
        const spiral = pattern === 'spiral';
        const steps = spiral ? Math.ceil(96 * l.turns * (reach - minRadius) / nominalRadius) + 1 : 1;
        for (let i = 0; i < count; i++) {
            const start = i * 2 * Math.PI / count - Math.PI / 2;
            const points = Array.from({ length: steps + 1 }, (_, j) => {
                const r = minRadius + (reach - minRadius) * j / steps;
                const angle = start + (spiral ? 2 * Math.PI * l.turns * r / nominalRadius : 0);
                return at(r * Math.cos(angle), r * Math.sin(angle));
            });
            strips.push(...stroke(points, l.width));
        }
    }
    return boolean(strips);
}

function staggeredHoleGrid(outline: Paths, {
    holeDiameter = HOLE_DIAMETER.initial, holeGap = HOLE_GAP.initial,
    patternRotation: rotation = 0, patternX: x = 0, patternY: y = 0,
}: StaggeredHoleOptions) {
    const placement = { x, y, rotation };
    const { x: left, y: top, w, h } = bounds(transform(outline, { x: 0, y: 0, rotation: -rotation }));
    const pitch = holeDiameter + holeGap, rowPitch = pitch * Math.sqrt(3) / 2, radius = holeDiameter / 2;
    const origin = transform([[{ X: x, Y: y }]], { x: 0, y: 0, rotation: -rotation })[0][0];
    const lo = Math.ceil((top - origin.Y - radius) / rowPitch);
    const hi = Math.floor((top + h - origin.Y + radius) / rowPitch);
    const tooDense = (hi - lo + 1) * Math.ceil((w + 2 * radius) / pitch + 1) > 6000;
    return { placement, origin, left, w, pitch, rowPitch, radius, lo, hi, tooDense };
}

export function staggeredHolesTooDense(outline: Paths, options: StaggeredHoleOptions) {
    return staggeredHoleGrid(outline, options).tooDense;
}

/** Circular openings on an equilateral triangular lattice, clipped to their mask. */
export function staggeredHoles(outline: Paths, options: StaggeredHoleOptions = {}): Paths {
    if (!outline.length) return [];
    const { placement, origin, left, w, pitch, rowPitch, radius, lo, hi, tooDense } = staggeredHoleGrid(outline, options);
    if (tooDense) return [];
    const holes: Paths = [];
    // Sample small holes economically, keeping the chord error below 0.006 mm.
    const steps = 4 * Math.ceil(Math.max(16, Math.PI / Math.acos(1 - .006 / radius)) / 4);
    for (let row = lo; row <= hi; row++) {
        const stagger = (row % 2) * pitch / 2;
        const start = Math.ceil((left - origin.X - stagger - radius) / pitch);
        const end = Math.floor((left + w - origin.X - stagger + radius) / pitch);
        for (let col = start; col <= end; col++)
            holes.push(circle(radius, col * pitch + stagger, row * rowPitch, steps));
    }
    return boolean(transform(holes, placement), outline, 'intersection');
}

function orientedPattern(l: ShapeLayer, pattern: FillPattern, shape: Paths): Paths {
    if (pattern === 'staggered-holes') return staggeredHoles(shape, l);
    // Generate against bounds in the fill's orientation so rotated walls still reach the rim.
    const rotation = (l.patternRotation ?? 0) % 360;
    const fill = patternStrips(l, pattern, shape, rotation);
    return rotation ? transform(fill, { x: 0, y: 0, rotation }) : fill;
}

function letterGroups(layer: ShapeLayer) {
    if (layer.patternOriginMode !== 'letter' || !layer.glyphPathCounts || !layer.paths) return undefined;
    const paths = fit(layer.paths, layer.size, layer.svgViewBox);
    let start = 0;
    return layer.glyphPathCounts.map(count => {
        const glyph = paths.slice(start, start + count);
        start += count;
        const box = bounds(glyph);
        return { glyph: roundCorners(glyph, layer.cornerRadius), x: box.x + box.w / 2, y: box.y + box.h / 2 };
    });
}

export function patternCenters(layer: ShapeLayer): Point[] {
    const origin = patternOrigin(layer);
    const centers = letterGroups(layer)?.map(({ x, y }) => ({ X: x + origin.X, Y: y + origin.Y })) ?? [origin];
    return transform([centers], layer)[0];
}

function fillPattern(layer: ShapeLayer, pattern: FillPattern, outline: Paths): Paths {
    const groups = letterGroups(layer);
    if (!groups) return orientedPattern(layer, pattern, outline);

    const marks: Paths = [];
    for (const { glyph, x, y } of groups) {
        const local = transform(glyph, { x: -x, y: -y, rotation: 0 });
        const clipped = boolean(local, orientedPattern(layer, pattern, local), 'intersection');
        marks.push(...transform(clipped, { x, y, rotation: 0 }));
    }
    return boolean(marks);
}

export function shapeScores(l: Pick<ShapeLayer, 'scoreStyle' | 'scoreAngle' | 'scoreSpacing'>, shape: Paths): Paths {
    if (l.scoreStyle === 'outline') return shape.map(path => [...path, path[0]]);
    const radius = radialExtent(shape) + l.scoreSpacing;
    const lines: Paths = [];
    for (let y = 0; y <= radius; y += l.scoreSpacing) {
        lines.push([{ X: -radius, Y: y }, { X: radius, Y: y }]);
        if (y > 0) lines.push([{ X: -radius, Y: -y }, { X: radius, Y: -y }]);
    }
    const hatch = (rotation: number) => transform(lines, { x: 0, y: 0, rotation });
    return clipLines([...hatch(l.scoreAngle), ...hatch(l.scoreAngle + 90)], shape);
}

function outlineCutouts(l: ShapeLayer, shape: Paths): Paths {
    const inside = offset(shape, -l.border);
    const pattern = layerFillPattern(l);
    if (!inside.length || !pattern) return inside;
    if (pattern === 'staggered-holes') return boolean(inside, fillPattern(l, pattern, inside), 'intersection');
    const cutouts = boolean(inside, fillPattern(l, pattern, shape), 'difference');
    if (pattern !== 'floral-filigree' && pattern !== 'flowering-vines') return cutouts;
    // Drop openings too small to contain even one feature of the requested width.
    const minimum = (pattern === 'flowering-vines' ? l.foliageMinFeature : l.filigreeMinFeature) ?? DEFAULT_MIN_PATTERN_FEATURE;
    return components(cutouts).filter(part => offset(part, -minimum / 2).length).flat();
}

/** Nominal material before placement, kerf or fit clearance is applied. */
export function filledShapeOutline(layer: ShapeLayer): Paths {
    const shape = localOutline(layer);
    if (layer.design !== 'outlined' || layer.pattern === 'none') return transform(shape, layer);
    const openings = outlineCutouts(layer, shape);
    return transform(layer.inlayBackground ? openings : boolean(shape, openings, 'difference'), layer);
}

export function clipLines(lines: Paths, material: Paths, subtract = false): Paths {
    if (!lines.length || !material.length)
        return subtract ? lines : [];
    const c = new C.Clipper(), tree = new C.PolyTree();
    c.AddPaths(ints(lines), C.PolyType.ptSubject, false);
    c.AddPaths(ints(material), C.PolyType.ptClip, true);
    c.Execute(subtract ? C.ClipType.ctDifference : C.ClipType.ctIntersection, tree, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
    return floats(C.Clipper.OpenPathsFromPolyTree(tree));
}
export function components(paths: Paths): Paths[] {
    const c = new C.Clipper(), tree = new C.PolyTree();
    c.AddPaths(ints(paths), C.PolyType.ptSubject, true);
    c.Execute(C.ClipType.ctUnion, tree, C.PolyFillType.pftNonZero, C.PolyFillType.pftNonZero);
    const result: Paths[] = [];
    const walk = (node: PolyNode) => { for (const child of node.Childs()) {
        if (!child.IsHole())
            result.push(floats([child.Contour(), ...child.Childs().filter(n => n.IsHole()).map(n => n.Contour())]));
        walk(child);
    } };
    walk(tree);
    return result.sort((a, b) => Math.abs(area(b[0])) - Math.abs(area(a[0])));
}

function wasteGridCuts(material: Paths, parts: Paths[], spacing: number): Paths {
    const holes = parts.flatMap(part => part.slice(1).map(solid));
    if (!holes.length) return [];
    // A cutout can contain solid islands that are glued to another sheet.
    const regions = parts.length === 1 ? holes.map(hole => [hole]) : components(boolean(holes, material, 'difference'));
    const pitch = Math.round(spacing * S);
    const cuts: Paths = [];
    for (const region of regions) {
        const { x, y, w, h } = bounds(region);
        for (const axis of ['X', 'Y'] as const) {
            const across = axis === 'X' ? 'Y' : 'X';
            const start = axis === 'X' ? x : y, span = axis === 'X' ? w : h;
            const lo = axis === 'X' ? y : x, hi = lo + (axis === 'X' ? h : w);
            const count = Math.ceil(Math.round(span * S) / pitch) - 1;
            if (count < 1) continue;

            const point = (at: number, along: number) => axis === 'X' ? { X: at, Y: along } : { X: along, Y: at };
            const grid: Paths = Array.from({ length: count }, (_, i) => {
                const at = Math.round((start + span / 2) * S + (i - (count - 1) / 2) * pitch) / S;
                return [point(at, lo - 1), point(at, hi + 1)];
            });

            // Open-path clipping can return segments along a boundary.
            // The contour already cuts those spans, so leave them out of the relief pass.
            const boundary = new Map<number, [number, number][]>();
            for (const ring of region) {
                for (let i = 0; i < ring.length; i++) {
                    const a = ring[i], b = ring[(i + 1) % ring.length];
                    if (a[axis] !== b[axis]) continue;
                    const intervals = boundary.get(a[axis]) ?? [];
                    intervals.push([Math.min(a[across], b[across]), Math.max(a[across], b[across])]);
                    boundary.set(a[axis], intervals);
                }
            }
            for (const intervals of boundary.values()) intervals.sort((a, b) => a[0] - b[0]);

            for (const line of clipLines(grid, region)) {
                const a = line[0], b = line[line.length - 1], at = a[axis];
                let from = Math.min(a[across], b[across]);
                const to = Math.max(a[across], b[across]);
                for (const [low, high] of boundary.get(at) ?? []) {
                    if (low >= to) break;
                    if (low > from) cuts.push([point(at, from), point(at, low)]);
                    from = Math.max(from, high);
                }
                if (from < to) cuts.push([point(at, from), point(at, to)]);
            }
        }
    }
    return cuts;
}

// Clipper winds retained contours and holes in opposite directions, so holes subtract mass.
export function centerOfGravity(material: Paths): Point {
    let twiceArea = 0, xMoment = 0, yMoment = 0;
    for (const ring of material) {
        for (let i = 0; i < ring.length; i++) {
            const a = ring[i], b = ring[(i + 1) % ring.length];
            const cross = a.X * b.Y - b.X * a.Y;
            twiceArea += cross;
            xMoment += (a.X + b.X) * cross;
            yMoment += (a.Y + b.Y) * cross;
        }
    }
    return { X: xMoment / (3 * twiceArea), Y: yMoment / (3 * twiceArea) };
}

function hangingAngle(pivot: Point, center: Point): number {
    // SVG y points down. In Three.js this rotation puts the center below the pivot.
    return Math.atan2(pivot.X - center.X, center.Y - pivot.Y);
}

function stackCenter(woods: { thickness: number; material: Paths }[]): Point {
    if (woods.length === 1) return centerOfGravity(woods[0].material);
    let mass = 0, X = 0, Y = 0;
    for (const wood of woods) {
        if (!wood.material.length) continue;
        const weight = wood.material.reduce((sum, path) => sum + area(path), 0) * wood.thickness;
        const center = centerOfGravity(wood.material);
        mass += weight;
        X += center.X * weight;
        Y += center.Y * weight;
    }
    return { X: X / mass, Y: Y / mass };
}

function addHangingLoop(body: ReturnType<typeof composeWood>[], layerIndex: number, boundary: Point[], project: Project) {
    const radius = project.hole / 2;
    // Offset the hole center by its radius to give the hole clearance and the rim overlap.
    const trackRing = components(offset([boundary], radius))[0][0];
    const top = trackRing.reduce((best, point, index) => point.Y < trackRing[best].Y ||
        (point.Y === trackRing[best].Y && point.X < trackRing[best].X) ? index : best, 0);
    const track = [...trackRing.slice(top), ...trackRing.slice(0, top)];
    const path = perimeter(track);
    const stock = body[layerIndex];
    // The tab sits below the shapes on its sheet. Keep their openings clear when adding it.
    const openings = boolean(boolean(stock.footprints), stock.material, 'difference');
    const evaluate = (pivot: Point, position: number) => {
        const tab = circle(radius + project.rim, pivot.X, pivot.Y);
        const hole = circle(radius, pivot.X, pivot.Y);
        const clippedTab = boolean([tab], openings, 'difference');
        const woods = body.map((wood, index) => ({ ...wood, material: boolean(
            index === layerIndex ? boolean(wood.material, clippedTab) : wood.material, [hole], 'difference') }));
        const center = stackCenter(woods);
        return { woods, hanging: { pivot, position, center, angle: hangingAngle(pivot, center), track } };
    };
    if (project.hangerMode === 'manual') {
        const position = project.hangerPosition ?? 0;
        return evaluate(path.at(position), position);
    }

    const bodyCenter = stackCenter(body);
    let targetX = bodyCenter.X;
    let best: ReturnType<typeof evaluate> | undefined;
    // The tab and its hole shift the centroid. Refine against the resulting cut geometry.
    for (let i = 0; i < 8; i++) {
        const candidate = path.highestAt(targetX);
        if (!candidate) break;
        const next = evaluate(candidate.pivot, candidate.position);
        if (!best || Math.abs(next.hanging.angle) < Math.abs(best.hanging.angle)) best = next;
        const correctedX = next.hanging.center.X;
        if (Math.abs(correctedX - targetX) < 1 / S) break;
        targetX = correctedX;
    }
    if (best && Math.abs(best.hanging.angle) < Math.PI / 1800) return best;

    // A deep notch can leave no attachment directly above the center. Compare a shallower tilt.
    const nearestUpright = track.reduce((best, point) =>
        Math.abs(hangingAngle(point, bodyCenter)) < Math.abs(hangingAngle(best, bodyCenter)) ? point : best);
    const fallback = evaluate(nearestUpright, path.nearest(nearestUpright));
    return best && Math.abs(best.hanging.angle) < Math.abs(fallback.hanging.angle) ? best : fallback;
}

function segmentFraction(p: Point, a: Point, b: Point) {
    const dx = b.X - a.X, dy = b.Y - a.Y;
    return Math.max(0, Math.min(1, ((p.X - a.X) * dx + (p.Y - a.Y) * dy) / (dx * dx + dy * dy || 1)));
}

function distanceToSegment(p: Point, a: Point, b: Point) {
    const t = segmentFraction(p, a, b);
    return Math.hypot(p.X - a.X - t * (b.X - a.X), p.Y - a.Y - t * (b.Y - a.Y));
}

function bridgeFootprint(bridge: Bridge, stock: Paths): Paths {
    const radius = bridge.width / 2;
    const extend = (end: Point, other: Point) => {
        const length = Math.hypot(end.X - other.X, end.Y - other.Y);
        const dx = (end.X - other.X) / length, dy = (end.Y - other.Y) / length;
        const reach = bridge.width * 1.5;
        const run = [end, { X: end.X + dx * (reach + radius), Y: end.Y + dy * (reach + radius) }];
        const along = (point: Point) => (point.X - end.X) * dx + (point.Y - end.Y) * dy;
        let extra = 0;
        for (const path of clipLines([run], stock)) {
            const distances = path.map(along);
            if (Math.min(...distances) < radius) extra = Math.max(extra, Math.max(...distances) - radius);
        }
        // Carry the straight sides into the stock before tapering to the round cap.
        const overlap = Math.min(reach, extra);
        return { X: end.X + dx * overlap, Y: end.Y + dy * overlap };
    };
    return stroke([extend(bridge.a, bridge.b), extend(bridge.b, bridge.a)], bridge.width);
}

function applyBridges(stock: Paths, bridges: Bridge[]) {
    if (!bridges.length) return { material: stock, detachedBridgeIds: [] };
    const outlines = ints(stock).map((ring, i) => ({ ring, box: bounds([stock[i]]) }));
    const touchesStock = (point: Point, radius: number) => {
        const pt = { X: Math.round(point.X * S), Y: Math.round(point.Y * S) };
        let inside = false;
        for (const [i, { ring, box }] of outlines.entries()) {
            if (point.X < box.x - radius || point.X > box.x + box.w + radius ||
                point.Y < box.y - radius || point.Y > box.y + box.h + radius) continue;
            const location = C.Clipper.PointInPolygon(pt, ring);
            if (location < 0) return true;
            if (location > 0) inside = !inside;
            const path = stock[i];
            if (path.some((v, j) => distanceToSegment(point, v, path[(j + 1) % path.length]) < radius - 1 / S)) return true;
        }
        return inside;
    };
    const supports = bridges.map((bridge, i) => [bridge.a, bridge.b].map(point => ({
        wood: touchesStock(point, bridge.width / 2),
        links: bridges.flatMap((other, j) => i !== j && distanceToSegment(point, other.a, other.b) <
            (bridge.width + other.width) / 2 - 1 / S ? [j] : []),
    })));
    const active = new Set(bridges.flatMap(({ a, b }, i) => Math.hypot(a.X - b.X, a.Y - b.Y) >= 1 / S ? [i] : []));
    let removed;
    do {
        removed = false;
        for (const i of active) {
            if (supports[i].every(end => end.wood || end.links.some(j => active.has(j)))) continue;
            active.delete(i);
            removed = true;
        }
    } while (removed);

    // Floating groups of bridges can touch one another without any tether to the stock.
    const rooted = new Set([...active].filter(i => supports[i].some(end => end.wood)));
    const adjacent = bridges.map(() => new Set<number>());
    for (const i of active) {
        for (const j of supports[i].flatMap(end => end.links).filter(j => active.has(j))) {
            adjacent[i].add(j);
            adjacent[j].add(i);
        }
    }
    for (const i of rooted) for (const j of adjacent[i]) rooted.add(j);
    return {
        material: rooted.size ? boolean(stock, [...rooted].flatMap(i => bridgeFootprint(bridges[i], stock))) : stock,
        detachedBridgeIds: bridges.filter((_, i) => !rooted.has(i)).map(bridge => bridge.id),
    };
}

function composeWood(wood: WoodLayer, collectFootprints: boolean) {
    let material: Paths = [], scores: Paths = [], scoreFills: Paths = [];
    const footprints: Paths = [];
    for (const layer of wood.layers) {
        if (!layer.visible) continue;
        if (layer.type === 'score') {
            scores.push(...layerOutline(layer));
            continue;
        }
        const shape = localOutline(layer);
        if (layer.design === 'scoring') {
            const pattern = layerFillPattern(layer);
            if (pattern) {
                const marks = boolean(shape, fillPattern(layer, pattern, shape), 'intersection');
                scoreFills = boolean(scoreFills, transform(marks, layer));
            } else if (layer.scoreStyle === 'solid') scoreFills = boolean(scoreFills, transform(shape, layer));
            else scores.push(...transform(shapeScores(layer, shape), layer));
            continue;
        }
        const cut = layer.design === 'cut';
        const hasOpenings = layer.shape === 'svg' || (shape.length > 1 && shape.some(path => area(path) < 0));
        const mask = !cut && hasOpenings ? components(shape).map(part => part[0]) : shape;
        const footprint = transform(cut && layerFillPattern(layer) === 'staggered-holes'
            ? fillPattern(layer, 'staggered-holes', shape) : mask, layer);
        if (collectFootprints) footprints.push(...footprint);
        if (cut) material = boolean(material, footprint, 'difference');
        else {
            const cutouts = hasOpenings ? boolean(mask, shape, 'difference') : [];
            if (layer.design === 'outlined') cutouts.push(...outlineCutouts(layer, shape));
            // Add the footprint once, then open the holes. Cutting and replacing its outer edge
            // would let independently rounded vertices leave hairline gaps at the layer seam.
            material = boolean(material, footprint);
            if (cutouts.length) material = boolean(material, transform(cutouts, layer), 'difference');
        }
        scores = clipLines(scores, footprint, true);
        if (scoreFills.length) scoreFills = boolean(scoreFills, footprint, 'difference');
    }
    return { id: wood.id, thickness: wood.thickness, color: wood.color, scores, scoreFills, footprints, ...applyBridges(material, wood.bridges) };
}

function assemblyParts(woods: { id: string; parts: Paths[]; thickness: number }[]) {
    if (woods.length < 2) return woods.flatMap(wood => wood.parts.map(paths => ({ paths, materialIds: [wood.id] })));
    type Part = { paths: Paths; materialId: string; box: ReturnType<typeof bounds>; weight: number; links: Part[] };
    const levels = woods.map(wood => wood.parts.map((paths): Part => ({ paths, box: bounds(paths),
        materialId: wood.id, weight: paths.reduce((sum, path) => sum + area(path), 0) * wood.thickness, links: [] })));
    // A glue joint needs an overlapping face on the two neighboring wood layers.
    for (let i = 1; i < levels.length; i++) {
        for (const lower of levels[i - 1]) for (const upper of levels[i]) {
            const a = lower.box, b = upper.box;
            if (a.x >= b.x + b.w || b.x >= a.x + a.w || a.y >= b.y + b.h || b.y >= a.y + a.h) continue;
            if (!boolean(lower.paths, upper.paths, 'intersection').length) continue;
            lower.links.push(upper);
            upper.links.push(lower);
        }
    }
    const visited = new Set<Part>();
    const connected: { paths: Paths; materialIds: string[]; weight: number }[] = [];
    for (const start of levels.flat()) {
        if (visited.has(start)) continue;
        const group = new Set([start]);
        let weight = 0;
        const paths: Paths = [];
        for (const part of group) {
            visited.add(part);
            for (const neighbor of part.links) group.add(neighbor);
            paths.push(...part.paths);
            weight += part.weight;
        }
        const materialIds = [...new Set([...group].map(part => part.materialId))];
        connected.push({ paths: group.size > 1 ? boolean(paths) : paths, materialIds, weight });
    }
    return connected.sort((a, b) => b.weight - a.weight).map(({ paths, materialIds }) => ({ paths, materialIds }));
}

export function mountingTab(material: Paths, seat: number, tabOffset: number, tabWidth: number, insertion: number) {
    const cb = bounds(material);
    const bottom = cb.y + cb.h;
    // Prefer the middle of the lowest continuous edge (typically the trunk).
    const contact = clipLines([[{ X: cb.x - 1, Y: bottom - .01 }, { X: cb.x + cb.w + 1, Y: bottom - .01 }]], material)
        .sort((a, b) => bounds([b]).w - bounds([a]).w)[0];
    const foot = contact ? bounds([contact]) : cb;
    const tabX = foot.x + foot.w / 2 + tabOffset;
    const left = tabX - tabWidth / 2;
    const strip = boolean(material, [rect(left, cb.y - 1, tabWidth, cb.h + 2)], 'intersection');
    const local = bounds(strip);
    const root = local.y + local.h - Math.min(2, local.h);
    const shoulder = Math.min(2, tabWidth / 4);
    const tab = strip.length ? boolean([rect(left - shoulder, root, tabWidth + 2 * shoulder, seat - root)],
        [rect(left, seat, tabWidth, insertion)]) : [];
    return { tab, tabX };
}

function standingBase(p: Project, body: ReturnType<typeof composeWood>[]) {
    const s = p.stand;
    if (!s?.enabled) return null;
    const upright = body.filter(w => w.material.length);
    const carrier = s.tabLayer ? upright.find(w => w.id === s.tabLayer) : upright[0];
    const stock = s.baseLayer ? body.find(w => w.id === s.baseLayer) : carrier;
    if (!carrier || !stock) return { error: 'Choose visible material for the tab and base.', geometry: null };
    const contour = s.outline ?? [circle(1)];
    const b = bounds(contour);
    if (!b.w || !b.h) return { error: 'Choose a connected base shape.', geometry: null };
    const outline = contour.map(path => path.map(v => ({
        X: ((v.X - b.x) / b.w - .5) * s.width, Y: ((v.Y - b.y) / b.h - .5) * s.depth,
    })));
    const stack = upright.reduce((sum, w) => sum + w.thickness, 0);
    const behind = upright.slice(0, upright.indexOf(carrier)).reduce((sum, w) => sum + w.thickness, 0);
    // In plan, the near face of the upright is towards the bottom of the drawing.
    const slotCenter = { X: s.slotX, Y: s.slotY + behind + carrier.thickness / 2 - stack / 2 };
    const length = s.tabWidth + 2 * s.endClearance, width = carrier.thickness + s.allowance;
    const slot = [rect(slotCenter.X - length / 2, slotCenter.Y - width / 2, length, width)];
    const plate = boolean(outline, slot, 'difference');
    const materialBox = bounds(upright.flatMap(w => w.material));
    const seat = materialBox.y + materialBox.h;
    const { tab, tabX } = mountingTab(carrier.material, seat, s.tabOffset, s.tabWidth, stock.thickness);
    const error = !tab.length ? 'Move the tab under the ornament.' :
        components(outline).length !== 1 ? 'Choose a connected base shape.' :
        boolean(offset(slot, .01), outline, 'difference').length ? 'Move the slot inside the base or enlarge the base.' : '';
    return { error, geometry: { plate, outline, wasteCuts: p.wasteRelief?.enabled ? wasteGridCuts(plate, components(plate), p.wasteRelief.spacing) : [], slot, slotCenter, tab, tabX, seat, carrierId: carrier.id,
        stockId: stock.id, color: stock.color, thickness: stock.thickness, zCenter: behind + carrier.thickness / 2 } };
}

export function compile(p: Project) {
    const body = p.woods.filter(wood => wood.visible).map(wood =>
        composeWood(wood, p.hanger && (p.hangerLayerId === undefined || wood.id === p.hangerLayerId)));
    const loopLayer = body.findIndex(wood => wood.material.length && (p.hangerLayerId === undefined || wood.id === p.hangerLayerId));
    const loop = p.hanger && loopLayer >= 0 && addHangingLoop(body, loopLayer, components(body[loopLayer].material)[0][0], p);
    const standing = standingBase(p, body);
    const stand = standing?.geometry;
    let depth = 0;
    const woods = body.flatMap((wood, index) => {
        const material = stand?.carrierId === wood.id ? boolean(wood.material, stand.tab) : loop ? loop.woods[index].material : wood.material;
        if (!material.length) return [];
        const parts = components(material);
        const elevation = depth;
        depth += wood.thickness;
        return [{ id: wood.id, thickness: wood.thickness, color: wood.color, elevation, material, parts,
            scores: clipLines(wood.scores, material), scoreFills: components(boolean(wood.scoreFills, material, 'intersection')),
            wasteCuts: p.wasteRelief?.enabled ? wasteGridCuts(material, parts, p.wasteRelief.spacing) : [],
            bounds: bounds(material) }];
    });
    const material = woods.length > 1 ? boolean(woods.flatMap(wood => wood.material)) : woods[0]?.material ?? [];
    const assembly = assemblyParts(woods);
    return { woods, depth, material, parts: assembly.map(part => part.paths), assembly, bounds: bounds(material),
        scores: woods.flatMap(wood => wood.scores), scoreFills: woods.flatMap(wood => wood.scoreFills),
        stand, standError: standing?.error ?? '',
        hanging: loop ? loop.hanging : null,
        detachedBridgeIds: body.flatMap(wood => wood.detachedBridgeIds) };
}

export function suggestBridges(p: Project, woodId = p.woods[0].id): Bridge[] {
    const wood = p.woods.find(wood => wood.id === woodId);
    if (!wood) return [];
    let result = compile(p).woods.find(wood => wood.id === woodId);
    const bridges: Bridge[] = [];
    for (let tries = 0; result && result.parts.length > 1 && tries < 30; tries++) {
        let best = Infinity, a: Point | undefined, b: Point | undefined;
        const main = result.parts[0].flat();
        for (const part of result.parts.slice(1))
            for (const v of part[0])
                for (const w of main) {
                    const d = Math.hypot(v.X - w.X, v.Y - w.Y);
                    if (d < best) {
                        best = d;
                        a = v;
                        b = w;
                    }
                }
        if (!a || !b)
            break;
        const bridge = { id: `auto-${tries}-${Date.now()}`, a, b, width: p.bridgeWidth };
        const next = compile({ ...p, woods: p.woods.map(item => item === wood ? { ...wood, bridges: [...wood.bridges, ...bridges, bridge] } : item) })
            .woods.find(wood => wood.id === woodId);
        if (!next || next.parts.length >= result.parts.length)
            break;
        bridges.push(bridge);
        result = next;
    }
    return bridges;
}
const f = (v: number) => String(+v.toFixed(3));
export const pathData = (paths: Paths, closed = true) => paths.map(p => p.length ? `M${p.map(v => `${f(v.X)},${f(v.Y)}`).join('L')}${closed ? 'Z' : ''}` : '').join('');
type Compiled = ReturnType<typeof compile>;
type CutSection = Pick<Compiled['woods'][number], 'id' | 'color' | 'bounds' | 'material' | 'scores' | 'scoreFills' | 'wasteCuts'> & {
    name: string;
    label: Paths;
};

export function cutLayout(materials: WoodLayer[], result: Compiled) {
    const gap = 10, padding = 3, labelHeight = 5, cutTop = padding + labelHeight + 3;
    const sheets = materials.flatMap(stock => {
        const wood = result.woods.find(w => w.id === stock.id);
        const stand = result.stand;
        if (!stand || stand.stockId !== stock.id) return wood ? [wood] : [];
        const b = bounds(stand.plate);
        const placement = { rotation: 0,
            x: wood ? wood.bounds.x + wood.bounds.w + gap - b.x : 0, y: wood ? wood.bounds.y - b.y : 0 };
        const shifted = transform(stand.plate, placement);
        const material = [...(wood?.material ?? []), ...shifted];
        return [{ id: stock.id, color: stock.color, scores: wood?.scores ?? [], scoreFills: wood?.scoreFills ?? [],
            wasteCuts: [...(wood?.wasteCuts ?? []), ...transform(stand.wasteCuts, placement)], material, bounds: bounds(material) }];
    });
    const multi = sheets.length > 1;
    let x = padding;
    const dividers: Paths = [];
    const height = multi ? cutTop + Math.max(...sheets.map(wood => wood.bounds.h)) + padding : 0;
    const sections: CutSection[] = sheets.map((wood, index) => {
        const name = materials.find(material => material.id === wood.id)?.name.trim() || `Material ${index + 1}`;
        if (!multi) return { ...wood, name, label: [] };
        if (index > 0) dividers.push([{ X: x - gap / 2, Y: padding }, { X: x - gap / 2, Y: height - padding }]);

        const { bounds: b } = wood;
        const dx = x - b.x, dy = cutTop - b.y;
        const shift = (paths: Paths) => paths.map(path => path.map(({ X, Y }) => ({ X: X + dx, Y: Y + dy })));
        // The group name keeps the full material name. The guides use the single-stroke alphabet.
        const letters = name.toUpperCase().normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^A-Z0-9 .-]/g, ' ').trim();
        const text = singleText(/[A-Z0-9]/.test(letters) ? letters : `Material ${index + 1}`);
        const textBox = bounds(text);
        const scale = Math.min(labelHeight / textBox.h, b.w / textBox.w);
        const label = text.map(path => path.map(({ X, Y }) => ({
            X: x + (b.w - textBox.w * scale) / 2 + (X - textBox.x) * scale,
            Y: padding + (Y - textBox.y) * scale,
        })));
        const section = {
            id: wood.id, name, color: wood.color, label, bounds: { x, y: cutTop, w: b.w, h: b.h },
            material: shift(wood.material), scores: shift(wood.scores), scoreFills: wood.scoreFills.map(shift),
            wasteCuts: shift(wood.wasteCuts),
        };
        x += b.w + gap;
        return section;
    });
    const layoutBounds = multi ? { x: 0, y: 0, w: x - gap + padding, h: height } : sections[0]?.bounds;
    return { sections, dividers, bounds: layoutBounds };
}

function xmlName(name: string) {
    const entities: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
    return name.replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '�')
        .replace(/[&<>"']/g, character => entities[character]);
}

export function svgExport(p: Project, result = compile(p), layout = cutLayout(p.woods, result)): string {
    if (result.standError) throw Error(result.standError);
    if (!layout.bounds) throw Error('Add retained material before exporting.');
    if (result.parts.length !== 1) throw Error('Connect all retained pieces before exporting.');
    if (p.cutColor.toLowerCase() === p.scoreColor.toLowerCase()) throw Error('Choose different colors for cutting and scoring.');
    const reliefColor = (p.wasteRelief ?? DEFAULT_WASTE_RELIEF).color;
    const colors = [p.cutColor.toLowerCase(), p.scoreColor.toLowerCase(), reliefColor.toLowerCase()];
    if (layout.sections.some(section => section.wasteCuts.length) && colors.slice(0, 2).includes(colors[2]))
        throw Error('Choose a different color for waste relief cuts.');

    const multi = layout.sections.length > 1;
    const sheets = layout.sections.map((sheet, index) => {
        const slug = sheet.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
        const groupId = `material-${index + 1}${slug ? '-' + slug : ''}`;
        const prefix = multi ? `${groupId}-` : '';
        const relief = sheet.wasteCuts.length
            ? `<g id="${prefix}waste-relief" fill="none" stroke="${reliefColor}" stroke-width="0.01"><path d="${pathData(sheet.wasteCuts, false)}"/></g>`
            : '';
        const filled = sheet.scoreFills.length
            ? `<g id="${prefix}score-fill"><path d="${pathData(sheet.scoreFills.flat())}" fill="${p.scoreColor}" fill-rule="evenodd" stroke="none"/></g>`
            : '';
        const cut = `<g id="${prefix}cut" fill="none" stroke="${p.cutColor}" stroke-width="0.01"><path d="${pathData(sheet.material)}"/></g>`;
        const score = `<g id="${prefix}score" fill="none" stroke="${p.scoreColor}" stroke-width="0.01"><path d="${pathData(sheet.scores, false)}"/></g>`;
        const paths = relief + cut + score + filled;
        const name = xmlName(sheet.name);
        return multi ? `<g id="${groupId}" inkscape:groupmode="layer" inkscape:label="${name}"><title>${name}</title>${paths}</g>` : paths;
    }).join('');

    let guides = '';
    if (multi && p.includeLayoutGuides) {
        const guideColor = ['#7a7a7a', '#8a6e58', '#7a679b', '#528286'].find(color => !colors.includes(color));
        const guidePaths = [layout.dividers, ...layout.sections.map(sheet => sheet.label)]
            .map(paths => `<path d="${pathData(paths, false)}"/>`).join('');
        guides = `<g id="layout-guides" inkscape:groupmode="layer" inkscape:label="Layout guides" fill="none" stroke="${guideColor}" stroke-width="0.12"><title>Layout guides</title>${guidePaths}</g>`;
    }
    const namespace = multi ? ' xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"' : '';
    const b = layout.bounds;
    return `<svg xmlns="http://www.w3.org/2000/svg"${namespace} width="${f(b.w)}mm" height="${f(b.h)}mm" viewBox="${[b.x, b.y, b.w, b.h].map(f).join(' ')}"><title>CutCharm</title>${sheets}${guides}</svg>`;
}
