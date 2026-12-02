import { cubicPoints, taperedStroke } from './curves';
import { seededRange } from './patternRandom';
import type { Paths, Point, SnowflakeTip } from './model';

export function snowflakeArms(branches: number, width: number, tip: SnowflakeTip, seed: number): Paths {
    const vary = seededRange(seed), half = width / 2;
    const shaft: Point[] = [
        { X: 0, Y: -half }, { X: .87, Y: -half },
        { X: 1, Y: tip === 'pointed' ? 0 : -half },
    ];
    if (tip === 'forked') shaft.push({ X: .88, Y: 0 });
    if (tip !== 'pointed') shaft.push({ X: 1, Y: half });
    shaft.push({ X: .87, Y: half }, { X: 0, Y: half });
    const arm = [shaft];
    for (let i = 0; i < branches; i++) {
        const t = (i + 1) / (branches + 1);
        const start = .25 + .53 * t + vary(-.016, .016);
        const reach = (.27 - .14 * t) * vary(.89, 1.12);
        const angle = vary(.79, 1.01), c = Math.cos(angle), s = Math.sin(angle);
        const w = half * .67;
        for (const sign of [-1, 1]) {
            const branch: Point[] = [
                { X: start + w * s, Y: -w * c },
                { X: start + reach * c + w * .48 * s, Y: reach * s - w * .48 * c },
                { X: start + reach * c - w * .48 * s, Y: reach * s + w * .48 * c },
                { X: start - w * s, Y: w * c },
            ].map(({ X, Y }) => ({ X, Y: Y * sign }));
            arm.push(sign < 0 ? branch.reverse() : branch);
        }
    }

    return Array.from({ length: 6 }, (_, i) => {
        const angle = i * Math.PI / 3 - Math.PI / 2, c = Math.cos(angle), s = Math.sin(angle);
        return arm.map(path => path.map(({ X, Y }) => ({ X: X * c - Y * s, Y: X * s + Y * c })));
    }).flat();
}

export function bellOutline(flare: number): Point[] {
    const rim = .35 + flare * .48;
    const crown = { X: 0, Y: 0 }, shoulder = { X: .31, Y: .34 };
    const lip = { X: rim, Y: .83 }, floor = { X: 0, Y: .96 };
    const side = [
        ...cubicPoints(crown, { X: .19, Y: 0 }, { X: .30, Y: .11 }, shoulder, 24),
        ...cubicPoints(shoulder, { X: .32, Y: .59 }, { X: rim - .13, Y: .72 }, lip, 24).slice(1),
        ...cubicPoints(lip, { X: rim + .12, Y: .93 }, { X: rim * .77, Y: .96 }, floor, 20).slice(1),
    ];
    return [...side, ...side.slice(1, -1).reverse().map(({ X, Y }) => ({ X: -X, Y }))];
}

export function scallopedOutline(count: number, depth: number): Point[] {
    const samples = 16 * count;
    return Array.from({ length: samples }, (_, i) => {
        const angle = 2 * Math.PI * i / samples;
        const radius = 1 - depth * (1 - Math.cos(count * angle)) / 2;
        return { X: radius * Math.sin(angle), Y: -radius * Math.cos(angle) };
    });
}

const point = (X: number, Y: number): Point => ({ X, Y });

function curvedPath(start: Point, curves: [Point, Point, Point][], steps = 18) {
    const path = [start];
    for (const [a, b, end] of curves) path.push(...cubicPoints(path[path.length - 1], a, b, end, steps).slice(1));
    return path;
}

function oval(x: number, y: number, width: number, height: number, samples = 40) {
    return Array.from({ length: samples }, (_, i) => {
        const angle = 2 * Math.PI * i / samples;
        return point(x + width * Math.cos(angle), y + height * Math.sin(angle));
    });
}

export function gingerbreadProfile() {
    const side = curvedPath(point(0, -1), [
        [point(.23, -1), point(.36, -.87), point(.36, -.67)],
        [point(.36, -.56), point(.29, -.48), point(.20, -.43)],
        [point(.40, -.46), point(.62, -.52), point(.76, -.43)],
        [point(.90, -.35), point(.91, -.18), point(.77, -.12)],
        [point(.63, -.06), point(.42, -.14), point(.31, -.12)],
        [point(.29, .20), point(.40, .42), point(.51, .65)],
        [point(.59, .82), point(.49, .92), point(.36, .92)],
        [point(.18, .92), point(.18, .63), point(.11, .53)],
        [point(.07, .46), point(.035, .43), point(0, .43)],
    ]);
    const outline = [...side, ...side.slice(1, -1).reverse().map(({ X, Y }) => point(-X, Y))];
    const smile = cubicPoints(point(-.13, -.64), point(-.075, -.55), point(.075, -.55), point(.13, -.64), 20);
    const openings = [
        oval(-.12, -.77, .043, .048), oval(.12, -.77, .043, .048),
        taperedStroke(smile, .052, .052),
        ...[-.21, 0, .21].map(y => oval(0, y, .056, .056)),
    ];
    return { outline, openings };
}

export function cloverParts(leaflets: 3 | 4, seed: number): Paths {
    const vary = seededRange(seed);
    const angles = leaflets === 3 ? [-90, -7, 187] : [-135, -45, 45, 135];
    const leaves = angles.map(direction => {
        const angle = (direction + vary(-7, 7)) * Math.PI / 180;
        const c = Math.cos(angle), s = Math.sin(angle);
        const reach = vary(.88, 1.10);
        const notch = point(vary(.79, .85), 0);
        const root = point(-.10, 0);
        const left = vary(.31, .40), right = vary(.31, .40);
        return curvedPath(root, [
            [point(.17, -left * .30), point(.39, -left * .96), point(.67, -left)],
            [point(1.02, -left * 1.15), point(1.07, -left * .35), notch],
            [point(1.07, right * .35), point(1.02, right * 1.15), point(.67, right)],
            [point(.39, right * .96), point(.17, right * .30), root],
        ]).slice(0, -1).map(({ X, Y }) => point(X * reach * c - Y * s, X * reach * s + Y * c));
    });
    const bend = (vary(0, 1) < .5 ? -1 : 1) * vary(.20, .52);
    const length = (leaflets === 3 ? 1 : 1.25) * vary(.91, 1.13);
    const stem = cubicPoints(point(0, -.035), point(bend * .08, length * .31),
        point(bend * .34, length * .78), point(bend, length), 28);
    return [...leaves, taperedStroke(stem, .16, .105)];
}

export function cloudParts(puffs: number, flatBase: boolean, seed: number): Paths {
    const vary = seededRange(seed);
    const shoulder = .74;
    const parts: Paths = [
        oval(-shoulder, .03, .25, .27, 64),
        oval(shoulder, .03, .25, .27, 64),
        oval(0, .015, .82, .25, 64),
    ];
    const spacing = 1.24 / (puffs - 1);
    const peak = vary(-.32, .32);
    const tallest = Math.round((peak + .62) / spacing);
    for (let i = 0; i < puffs; i++) {
        const x = -.62 + i * spacing + spacing * vary(-.09, .09);
        const rise = Math.max(0, 1 - ((x - peak) / .86) ** 2);
        const crown = i === tallest ? .11 / Math.sqrt(puffs) : 0;
        const y = -.07 - .18 * rise - crown + vary(-.04, .035);
        parts.push(oval(x, y, spacing * vary(.54, .69) + .05 + crown / 2, vary(.23, .30) + .05 * rise + crown / 2, 64));
    }

    if (flatBase) {
        parts.push([point(-shoulder, .03), point(shoulder, .03), point(shoulder, .3), point(-shoulder, .3)]);
    } else {
        const lobes = Math.min(5, puffs);
        const stride = 1.25 / (lobes - 1);
        for (let i = 0; i < lobes; i++) {
            const x = -.625 + stride * (i + vary(-.08, .08));
            parts.push(oval(x, vary(.12, .17), stride * vary(.54, .64) + .055, vary(.23, .29), 64));
        }
    }
    return parts;
}

export function treeParts(trunkRatio: number, seed: number, sideBranches: boolean): Paths {
    const vary = seededRange(seed);
    const crown = [
        [-.58, -.52, .33, .34], [-.28, -.75, .36, .34],
        [.18, -.74, .40, .37], [.54, -.53, .36, .34],
        [.63, -.25, .35, .34], [.44, -.01, .40, .29],
        [-.03, -.09, .42, .27], [-.48, -.04, .42, .29],
        [-.65, -.26, .33, .31],
    ].map(([x, y, rx, ry]) => ({
        x: x + vary(-.05, .05), y: y + vary(-.05, .05),
        rx: rx * vary(.90, 1.10), ry: ry * vary(.90, 1.10),
    }));
    const parts = crown.map(({ x, y, rx, ry }) => oval(x, y, rx, ry, 64));
    parts.push(oval(0, -.45, .66, .43, 64));
    const width = Math.max(...crown.map(({ x, rx }) => x + rx)) - Math.min(...crown.map(({ x, rx }) => x - rx));
    const trunk = width * trunkRatio;
    const root = vary(-.06, .06), lean = vary(-.09, .09);
    const leftRoot = point(root - trunk / 2, 1.02), rightRoot = point(root + trunk / 2, 1.02);
    parts.push(curvedPath(leftRoot, [
        [point(root - trunk * .29, .72), point(lean - trunk * .28, .52), point(lean - trunk * .31, -.34)],
        [point(lean - trunk * .10, -.37), point(lean + trunk * .15, -.37), point(lean + trunk * .32, -.34)],
        [point(lean + trunk * .25, .51), point(root + trunk * .30, .75), rightRoot],
    ], 32));

    if (!sideBranches) return parts;

    const trunkCenter = (root + lean) / 2;
    for (const side of [-1, 1]) {
        const spread = vary(.88, 1.12), lift = vary(-.05, .05), fork = vary(.51, .65);
        const branch = (x: number, y: number) => point(lean + side * x * spread, y);
        const start = point(trunkCenter, fork);
        parts.push(curvedPath(start, [
            [branch(.26, fork - .03), branch(.64, .37 + lift), branch(.71, -.09 + lift)],
            [branch(.67, -.17 + lift), branch(.62, -.20 + lift), branch(.56, -.20 + lift)],
            [branch(.51, .19 + lift), branch(.25, fork - .16), point(trunkCenter, fork - .14)],
        ], 24));
    }
    return parts;
}

export function ghostProfile(seed: number) {
    const vary = seededRange(seed);
    const lean = vary(-.12, .12);
    const hood = vary(.41, .55), skirt = vary(.57, .70);
    const hemRight = point(lean + skirt, .53 + lean / 2), hemLeft = point(lean - skirt, .53 - lean / 2);
    const top = point(-lean / 2, -.84);
    const outline = curvedPath(top, [
        [point(top.X + hood * .61, top.Y), point(hood, -.63), point(hood, -.26)],
        [point(hood, .06), point(hemRight.X - .18, .32), hemRight],
    ]);

    const scallops = Math.floor(vary(3, 6));
    for (let i = 0; i < scallops; i++) {
        const t = (i + 1) / scallops;
        const next = point(hemRight.X + (hemLeft.X - hemRight.X) * t, hemRight.Y + (hemLeft.Y - hemRight.Y) * t);
        const start = outline[outline.length - 1];
        const drop = vary(.17, .29);
        outline.push(...cubicPoints(start, point(start.X - .054, start.Y + drop),
            point(next.X + .054, next.Y + drop), next, 16).slice(1));
    }

    outline.push(...curvedPath(hemLeft, [
        [point(hemLeft.X + .16, .32), point(-hood, .06), point(-hood, -.26)],
        [point(-hood, -.63), point(top.X - hood * .61, top.Y), top],
    ]).slice(1, -1));

    const faceX = -lean / 2 + vary(-.025, .025), faceY = vary(-.43, -.31);
    const spacing = vary(.124, .169), eyeWidth = vary(.045, .067), eyeHeight = vary(.069, .105);
    return {
        outline,
        openings: [
            oval(faceX - spacing, faceY, eyeWidth, eyeHeight),
            oval(faceX + spacing, faceY + vary(-.02, .02), eyeWidth, eyeHeight),
            oval(faceX, faceY + vary(.23, .28), vary(.050, .082), vary(.055, .095)),
        ],
    };
}

export function flowerProfile(rings: number, seed: number) {
    const vary = seededRange(seed);
    const petals = Math.floor(vary(6, 11));
    const phase = -Math.PI / 2 + vary(-.11, .11);
    const pitch = 2 * Math.PI / petals;
    const valley = vary(.68, .75), roundness = vary(1.3, 2.2);
    const outline = Array.from({ length: petals }, (_, petal) => {
        const tip = vary(.93, 1.04);
        return Array.from({ length: 24 }, (_, i) => {
            const t = i / 24 - .5;
            const angle = phase + pitch * (petal + t);
            const radius = valley + (tip - valley) * Math.cos(Math.PI * t) ** roundness;
            return point(radius * Math.cos(angle), radius * Math.sin(angle));
        });
    }).flat();

    const openings: Paths = [];
    const ringWidth = .73 / rings;
    for (let ring = 0; ring < rings; ring++) {
        const inner = .14 + ring * ringWidth + .035;
        const outer = .14 + (ring + 1) * ringWidth - .035;
        const span = outer - inner;
        const fromEdge = rings - ring - 1;
        const count = Math.max(4, petals - 2 * fromEdge);
        const step = 2 * Math.PI / count;
        const angleOffset = fromEdge % 2 ? step / 2 : 0;
        for (let petal = 0; petal < count; petal++) {
            const angle = phase + step * petal + angleOffset + vary(-.045, .045);
            const mid = (inner + outer) / 2;
            const width = Math.min(mid * Math.tan(step * vary(.20, .28)), span * .60);
            const tip = outer - span * vary(0, .085);
            const root = point(inner, 0), end = point(tip, 0);
            const contour = curvedPath(root, [
                [point(inner + span * .33, -width * .20), point(tip - span * .06, -width * 1.65), end],
                [point(tip - span * .06, width * 1.65), point(inner + span * .33, width * .20), root],
            ], 12).slice(0, -1);
            const c = Math.cos(angle), s = Math.sin(angle);
            openings.push(contour.map(({ X, Y }) => point(X * c - Y * s, X * s + Y * c)));
        }
    }
    return { outline, openings };
}

export function butterflyProfile(seed: number) {
    const vary = seededRange(seed);
    const span = vary(.87, 1.03), apex = vary(-.77, -.57);
    const waist = vary(.37, .52), lower = vary(.59, .77);
    const bodyWidth = vary(.052, .082), tail = vary(.58, .69);
    const wing = curvedPath(point(0, -.30), [
        [point(bodyWidth, -.30), point(bodyWidth, -.21), point(bodyWidth, -.125)],
        [point(.26, -.43), point(span - .04, apex - .20), point(span, apex)],
        [point(span + .07, apex + .42), point(span - .13, -.025), point(waist, .085)],
        [point(lower - .03, .15), point(lower + .17, .36), point(lower - .02, .49)],
        [point(lower - .16, .68), point(.24, .69), point(.13, .45)],
        [point(.10, .40), point(.09, .35), point(bodyWidth, .30)],
        [point(bodyWidth * .92, .47), point(.038, tail), point(0, tail)],
    ]);
    const antenna = curvedPath(point(.026, -.24), [[
        point(.045, -.41),
        point(.126, -.51),
        point(vary(.16, .245), vary(-.58, -.47)),
    ]]);
    const mirror = ({ X, Y }: Point) => point(-X, Y);
    return {
        outline: [...wing, ...wing.slice(1, -1).reverse().map(mirror)],
        antennae: [antenna, antenna.map(mirror)],
    };
}
