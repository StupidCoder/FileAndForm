import type { LeafStyle, Point } from './model';
import { seededRange } from './patternRandom';

type Knot = [angle: number, radius: number];

// Each profile goes from the crown to the stem. Peaks form lobes and teeth,
// and dips between them form the notches.
const profiles: Record<'ivy' | 'maple', Knot[]> = {
    ivy: [[0, 1], [14, .80], [30, .71], [49, .49], [61, .65], [74, .94], [84, .83], [105, .69],
        [126, .62], [138, .68], [151, .62], [164, .42], [180, .29]],
    maple: [[0, 1], [9, .86], [16, .91], [23, .72], [29, .77], [37, .49], [49, .81], [55, .75], [62, .85],
        [71, .67], [79, .76], [88, .53], [97, .87], [104, .68], [114, .75], [124, .46], [135, .60],
        [143, .49], [152, .59], [161, .41], [171, .45], [180, .32]],
};

function roundedLeaf(heart: boolean, seed: number): Point[] {
    const vary = seededRange(seed);
    const width = (heart ? .45 : .36) * vary(.88, 1.12);
    const shoulderY = vary(.57, .66);
    const baseY = vary(.92, .99);
    const rootY = heart ? baseY - vary(.13, .18) : baseY;
    const rootWidth = vary(.027, .036);
    const stemWidth = rootWidth * vary(.54, .69);
    const stemEnd = baseY + vary(.085, .14);
    const side: Point[] = [{ X: 0, Y: 0 }];
    const curve = (controlA: Point, controlB: Point, end: Point, steps = 32) => {
        const start = side[side.length - 1];
        for (let i = 1; i <= steps; i++) {
            const t = i / steps, u = 1 - t;
            side.push({
                X: u ** 3 * start.X + 3 * u ** 2 * t * controlA.X + 3 * u * t ** 2 * controlB.X + t ** 3 * end.X,
                Y: u ** 3 * start.Y + 3 * u ** 2 * t * controlA.Y + 3 * u * t ** 2 * controlB.Y + t ** 3 * end.Y,
            });
        }
    };

    // The blade tapers to a point, with joined tangents around the shoulder and base.
    curve({ X: width * .30, Y: .13 }, { X: width, Y: shoulderY - .25 }, { X: width, Y: shoulderY });
    const root = { X: rootWidth, Y: rootY };
    if (heart) {
        const lobe = { X: width * .49, Y: baseY };
        curve({ X: width, Y: shoulderY + .19 }, { X: width * .79, Y: baseY }, lobe);
        curve({ X: width * .27, Y: baseY }, { X: width * .16, Y: rootY }, root);
    } else {
        curve({ X: width, Y: shoulderY + .21 }, { X: width * .58, Y: rootY }, root);
    }

    curve({ X: stemWidth, Y: rootY }, { X: stemWidth, Y: stemEnd - .045 }, { X: stemWidth, Y: stemEnd }, 16);
    curve({ X: stemWidth, Y: stemEnd + stemWidth * .55 }, { X: stemWidth * .55, Y: stemEnd + stemWidth },
        { X: 0, Y: stemEnd + stemWidth }, 8);
    return [...side, ...side.slice(1, -1).reverse().map(({ X, Y }) => ({ X: -X, Y }))];
}

function bladeSide(knots: Knot[], direction: number, width: number, limit: number, toothed: boolean) {
    const slopes = knots.slice(1).map(([angle, radius], i) => (radius - knots[i][1]) / (angle - knots[i][0]));
    const tangents = [slopes[0], ...slopes.slice(1).map((right, i) => {
        const left = slopes[i];
        return left * right > 0 ? 2 * left * right / (left + right) : 0;
    }), 0];
    const side: Point[] = [{ X: 0, Y: -1 }];

    for (let i = 0; i < knots.length - 1; i++) {
        const [start, r0] = knots[i], [end, r1] = knots[i + 1];
        const span = end - start, sweep = Math.min(end, limit) - start;
        if (sweep <= 0) break;
        const steps = Math.ceil(sweep / 3);
        for (let step = 1; step <= steps; step++) {
            const degrees = sweep * step / steps, angle = (start + degrees) * Math.PI / 180;
            const t = degrees / span;
            // Smooth lobes share tangents. Teeth keep a corner at each peak.
            const ease = toothed ? t + (r1 > r0 ? -.8 : .8) * t * (1 - t) : t * t * (3 - 2 * t);
            const correction = toothed ? 0 : span * t * (1 - t) * ((1 - t) * tangents[i] - t * tangents[i + 1]);
            const radius = r0 + (r1 - r0) * ease + correction;
            side.push({ X: direction * width * radius * Math.sin(angle), Y: -radius * Math.cos(angle) });
        }
    }
    return side;
}

export function leafOutline(style: LeafStyle, seed: number): Point[] {
    if (style === 'smooth' || style === 'heart-shaped') return roundedLeaf(style === 'heart-shaped', seed);

    const vary = seededRange(seed);
    const width = vary(.87, 1.14), lean = vary(-.14, .14);
    const stemAngle = 180 - vary(5.5, 7.5);
    const profile = profiles[style].map(([angle, radius]): Knot =>
        [angle, angle === 0 ? radius : radius * vary(.94, 1.06)]);
    const side = (direction: number) => bladeSide(profile.map(([angle, radius]): Knot =>
        [angle === 0 || angle === 180 ? angle : angle + vary(-1.5, 1.5),
            angle === 0 ? radius : radius * vary(.96, 1.04)]), direction, width, stemAngle, style === 'maple');
    const right = side(1), left = side(-1);
    const rightRoot = right[right.length - 1], leftRoot = left[left.length - 1];
    const stemEnd = Math.max(...right.map(p => p.Y), ...left.map(p => p.Y)) + vary(.10, .22);
    const bend = Math.min(rightRoot.X, -leftRoot.X) * vary(-.68, .68);
    const taper = vary(.42, .58);
    const stem = (root: Point) => Array.from({ length: 8 }, (_, i) => {
        const t = (i + 1) / 8;
        return { X: root.X * (1 - taper * t) + bend * t * t, Y: root.Y + (stemEnd - root.Y) * t };
    });

    // The stem occupies the wedge left between the two sides of the blade.
    return [...right, ...stem(rightRoot), ...stem(leftRoot).reverse(), ...left.slice(1).reverse()]
        .map(({ X, Y }) => ({ X: X + lean * Y, Y }));
}
