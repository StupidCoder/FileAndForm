import type { Bounds, Paths, Point } from './model';
import { seededRange } from './patternRandom';

type Edge = { a: Point; dx: number; dy: number; lengthSquared: number };
type Contact = { point: Point; distance: number };
type Root = Contact & { width: number; turn: number };
type Scroll = { points: Point[]; width: number; turn: number; join: number };
type Stem = { edges: Edge[]; width: number; turn: number };
type Gap = { point: Point; wall: Contact; clearance: number; weight: number };

const tau = 2 * Math.PI;
const distance = (a: Point, b: Point) => Math.hypot(a.X - b.X, a.Y - b.Y);

function edges(points: Point[], closed = false): Edge[] {
    return points.slice(0, closed ? points.length : -1).map((a, i) => {
        const b = points[(i + 1) % points.length];
        const dx = b.X - a.X, dy = b.Y - a.Y;
        return { a, dx, dy, lengthSquared: dx * dx + dy * dy };
    }).filter(edge => edge.lengthSquared > 0);
}

function nearest(p: Point, segments: Edge[]): Contact {
    let best = Infinity, X = p.X, Y = p.Y;
    for (const segment of segments) {
        const dx = p.X - segment.a.X, dy = p.Y - segment.a.Y;
        const t = Math.max(0, Math.min(1, (dx * segment.dx + dy * segment.dy) / segment.lengthSquared));
        const x = t * segment.dx, y = t * segment.dy;
        const d = (dx - x) ** 2 + (dy - y) ** 2;
        if (d < best) {
            best = d;
            X = segment.a.X + x;
            Y = segment.a.Y + y;
        }
    }
    return { point: { X, Y }, distance: Math.sqrt(best) };
}

function inside(p: Point, rim: Edge[]) {
    let odd = false;
    for (const { a, dx, dy } of rim) {
        if ((a.Y > p.Y) !== (a.Y + dy > p.Y) && a.X + (p.Y - a.Y) * dx / dy > p.X) odd = !odd;
    }
    return odd;
}

function rayContact(p: Point, angle: number, rim: Edge[]): Contact | undefined {
    const x = Math.cos(angle), y = Math.sin(angle);
    let hit: Contact | undefined;
    for (const edge of rim) {
        const { a, dx, dy } = edge;
        const cross = x * dy - y * dx;
        if (Math.abs(cross) < 1e-8) continue;
        const ax = a.X - p.X, ay = a.Y - p.Y;
        const t = (ax * dy - ay * dx) / cross, u = (ax * y - ay * x) / cross;
        if (t > 0 && u >= 0 && u <= 1 && (!hit || t < hit.distance))
            hit = { point: { X: p.X + x * t, Y: p.Y + y * t }, distance: t };
    }
    return hit;
}

function traceCurl(center: Point, root: Root, radius: number, pitch: number, sweep: number, turn: number): Point[] {
    const startAngle = Math.atan2(root.point.Y - center.Y, root.point.X - center.X) +
        turn * Math.acos(Math.min(1, radius / root.distance));
    const slope = pitch / tau;
    const arc = (delta: number) => ({
        X: center.X + (radius - delta * slope) * Math.cos(startAngle + turn * delta),
        Y: center.Y + (radius - delta * slope) * Math.sin(startAngle + turn * delta),
    });
    const start = root.point, end = arc(0), lead = distance(start, end);
    const c = Math.cos(startAngle), s = Math.sin(startAngle);
    const vx = -turn * radius * s - slope * c, vy = turn * radius * c - slope * s;
    const tangent = Math.hypot(vx, vy);
    const toward = root.width ? end : center;
    const dx = toward.X - start.X, dy = toward.Y - start.Y;
    const straight = Math.hypot(dx, dy);
    const a = { X: start.X + dx * lead * .36 / straight, Y: start.Y + dy * lead * .36 / straight };
    const b = { X: end.X - vx * lead * .27 / tangent, Y: end.Y - vy * lead * .27 / tangent };
    const points = [start];
    for (let i = 1; i <= 12; i++) {
        const t = i / 12, u = 1 - t;
        points.push({
            X: u ** 3 * start.X + 3 * u ** 2 * t * a.X + 3 * u * t ** 2 * b.X + t ** 3 * end.X,
            Y: u ** 3 * start.Y + 3 * u ** 2 * t * a.Y + 3 * u * t ** 2 * b.Y + t ** 3 * end.Y,
        });
    }
    const steps = Math.ceil(sweep * 11);
    for (let i = 1; i <= steps; i++) points.push(arc(sweep * i / steps));
    return points;
}

function pinches(points: Point[], clearance: number) {
    const segments = edges(points);
    const lengths = [0];
    for (const segment of segments) lengths.push(lengths[lengths.length - 1] + Math.sqrt(segment.lengthSquared));
    // Consecutive sections of the same stem intentionally form one stroke.
    for (let i = 0; i < segments.length; i++) {
        const p = segments[i].a;
        const separation = clearance + .5 * Math.sqrt(segments[i].lengthSquared);
        for (let j = 0; j < i && lengths[i] - lengths[j + 1] > clearance * 2.45; j++) {
            const segment = segments[j];
            const dx = p.X - segment.a.X, dy = p.Y - segment.a.Y;
            const t = Math.max(0, Math.min(1, (dx * segment.dx + dy * segment.dy) / segment.lengthSquared));
            if ((dx - t * segment.dx) ** 2 + (dy - t * segment.dy) ** 2 < separation ** 2) return true;
        }
    }
    const last = points[points.length - 1];
    const remote = segments.filter((_, j) => lengths[lengths.length - 1] - lengths[j + 1] > clearance * 2.45);
    return remote.length > 0 && nearest(last, remote).distance < clearance;
}

export function growScrollwork(
    cavity: Paths, box: Bounds, origin: Point,
    options: { maxWidth: number; minimum: number; count: number; seed: number },
    place: (scroll: Scroll) => boolean,
) {
    const { minimum, maxWidth, count, seed } = options;
    const rim = cavity.flatMap(path => edges(path, true));
    if (!rim.length) return;
    const vary = seededRange(seed), phase = vary(0, tau);
    const span = Math.max(box.w, box.h);
    const step = Math.max(span / 42, minimum * 1.25);
    const columns = Math.max(1, Math.ceil(box.w / step)), rows = Math.max(1, Math.ceil(box.h / step));
    const gaps: Gap[] = [];
    for (let y = 0; y < rows; y++) {
        for (let x = 0; x < columns; x++) {
            const point = { X: box.x + (x + vary(.33, .67)) * box.w / columns, Y: box.y + (y + vary(.33, .67)) * box.h / rows };
            if (!inside(point, rim)) continue;
            const wall = nearest(point, rim);
            if (wall.distance > 2.5 * minimum) gaps.push({ point, wall, clearance: wall.distance, weight: vary(.95, 1.05) });
        }
    }
    const stems: Stem[] = [];
    for (let attempt = 0; attempt < count * 9 && stems.length < count; attempt++) {
        let best: Gap | undefined;
        let rank = 0;
        for (const gap of gaps) {
            if (gap.clearance <= 2.5 * minimum) continue;
            const score = gap.clearance * gap.weight / (1 + distance(gap.point, origin) / span * .19);
            if (score > rank) { best = gap; rank = score; }
        }
        if (!best) break;
        const { point, clearance, wall } = best;
        const width = Math.max(minimum, Math.min(maxWidth, clearance * .20));
        const parents = stems.map(stem => ({ ...nearest(point, stem.edges), width: stem.width, turn: stem.turn }))
            .filter(parent => parent.distance < clearance * 1.85 + maxWidth)
            .sort((a, b) => a.distance - b.distance).slice(0, 3);
        const rimTurn = vary(0, 1) < .5 ? 1 : -1;
        const fromRim = Array.from({ length: 4 }, (_, i) => rayContact(point, phase + i * tau / 4, rim))
            .filter((contact): contact is Contact => contact !== undefined && contact.distance <= clearance * 1.65 + width);
        const roots = [...parents, ...[...fromRim, wall].map(contact => ({ ...contact, width: 0, turn: rimTurn }))];
        let accepted: Scroll | undefined;
        for (const root of roots) {
            const turn = -root.turn;
            for (const scale of [.96, .79]) {
                const radius = (clearance - width / 2 - minimum - .04) * scale;
                const pitch = Math.max(.56 * radius, (width + minimum) * 1.48);
                const stop = Math.max(radius * .20, (width + minimum) * .57);
                const sweep = Math.min(tau * 1.42, (radius - stop) / pitch * tau);
                if (sweep < 3.55) continue;
                const points = traceCurl(point, root, radius, pitch, sweep, turn);
                if (pinches(points, width + minimum + .02)) continue;
                const scroll = { points, width, turn, join: (width / 2 + root.width / 2 + minimum) * 1.85 };
                if (place(scroll)) { accepted = scroll; break; }
            }
            if (accepted) break;
        }
        if (!accepted) {
            best.clearance = 0;
            continue;
        }
        const stem = { edges: edges(accepted.points), width, turn: accepted.turn };
        stems.push(stem);
        for (const gap of gaps) {
            if (gap.clearance > 2.5 * minimum)
                gap.clearance = Math.min(gap.clearance, nearest(gap.point, stem.edges).distance - width / 2);
        }
    }
}
