import { cubicPoints, curvedPath, taperedStroke } from './curves';
import type { Paths, Point } from './model';
import { seededRange } from './patternRandom';

const point = (X: number, Y: number): Point => ({ X, Y });
const along = (curve: Point[], fraction: number) => curve[Math.round((curve.length - 1) * fraction)];

function leaf(start: Point, end: Point, breadth: number, oppositeSideScale = 1): Point[] {
    const dx = end.X - start.X, dy = end.Y - start.Y;
    const length = Math.hypot(dx, dy);
    const at = (t: number, n: number) => point(
        start.X + dx * t - dy / length * breadth * n,
        start.Y + dy * t + dx / length * breadth * n,
    );
    return curvedPath(start, [
        [at(.28, 1.1), at(.65, 1.05), end],
        [at(.65, -1.05 * oppositeSideScale), at(.28, -1.1 * oppositeSideScale), start],
    ]).slice(0, -1);
}

export function floralFiligree(origin: Point, options: {
    radius: number; reach: number; axes: number; width: number; minimum: number; seed: number;
}): Paths {
    const { radius, reach, axes, width, minimum, seed } = options;
    const vary = seededRange(seed);
    const transverse = radius * Math.min(1.46, Math.tan(Math.PI / axes) / Math.tan(Math.PI / 6));
    const at = (x: number, y: number) => point(x * radius, y * transverse);
    const mainWidth = Math.max(minimum, width);
    const fine = Math.max(minimum, width * .55);
    const hub = at(0, 0), fork = at(.37, 0), end = point(reach, 0);
    const spine = taperedStroke([fork, end], mainWidth, fine);
    const petal = cubicPoints(hub, at(.105, .112), at(.27, vary(.105, .125)), fork, 28);
    const half: Paths = [taperedStroke(petal, mainWidth * 1.03, mainWidth)];
    const axial: Paths = [spine];

    // Keep the rosette and spines when the sector is too narrow for secondary branches.
    if (transverse > 8 * fine && radius > 5 * mainWidth) {
        const innerCurl = curvedPath(fork, [
            [at(.438, .017), at(.536, .077), at(.508, .154)],
            [at(.489, .207), at(.412, .216), at(.399, .159)],
            [at(.391, .123), at(.422, .113), at(.438, .137)],
        ]);
        half.push(taperedStroke(innerCurl, mainWidth, fine));

        const sweep = curvedPath(along(petal, .54), [
            [at(.318, .096), at(.332, .183), at(.458, .224)],
            [at(.557, .263), at(.625, .236), at(.744, .297)],
            [at(.861, .349), at(.939, .411), at(1.045, .436)],
        ]);
        half.push(taperedStroke(sweep, mainWidth, fine));
        const outerCurl = curvedPath(along(sweep, .59), [
            [at(.709, .245), at(.847, .294), at(.828, .366)],
            [at(.804, .415), at(.730, .410), at(.721, .355)],
            [at(.714, .323), at(.755, .325), at(.762, .355)],
        ]);
        half.push(taperedStroke(outerCurl, Math.max(fine, mainWidth * .84), fine));

        const reachVariation = vary(-.022, .027);
        const tip = at(.705 + reachVariation, .136);
        const sprig = cubicPoints(at(.54, 0), at(.574, .084), at(.652, .091), tip, 22);
        const sideBud = at(.624 + reachVariation, .164);
        half.push(taperedStroke(sprig, Math.max(fine, mainWidth * .68), fine));
        half.push(taperedStroke(cubicPoints(along(sprig, .45), at(.572, .107), at(.618, .112), sideBud, 12), fine, fine));
        const budRadius = Math.max(fine * .68, Math.min(radius * .025, transverse * .033)) * vary(.94, 1.06);
        for (const bud of [tip, sideBud]) {
            half.push(Array.from({ length: 32 }, (_, i) => {
                const angle = 2 * Math.PI * i / 32;
                return point(bud.X + budRadius * Math.cos(angle), bud.Y + budRadius * Math.sin(angle));
            }));
        }

        const breadth = Math.max(fine, transverse * vary(.064, .084));
        half.push(leaf(at(.727, 0), at(.904 + reachVariation, .214), breadth, .86));
        axial.push(leaf(at(.81, 0), at(1.01, 0), breadth * .8));
    }

    const motif = [...axial, ...half, ...half.map(path => path.map(({ X, Y }) => point(X, -Y)))];
    return Array.from({ length: axes }, (_, axis) => {
        const angle = axis * 2 * Math.PI / axes - Math.PI / 2;
        const c = Math.cos(angle), s = Math.sin(angle);
        return motif.map(path => path.map(({ X, Y }) =>
            point(origin.X + X * c - Y * s, origin.Y + X * s + Y * c)));
    }).flat();
}
