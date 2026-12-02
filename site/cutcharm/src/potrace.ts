import { init, potrace } from 'esm-potrace-wasm';
import { distanceSquaredToSegment } from './curves';
import type { Paths, Point } from './model';

const midpoint = (a: Point, b: Point) => ({ X: (a.X + b.X) / 2, Y: (a.Y + b.Y) / 2 });

function flattenCubic(path: Point[], start: Point, a: Point, b: Point, end: Point, toleranceSquared: number) {
    if (Math.max(distanceSquaredToSegment(a, start, end), distanceSquaredToSegment(b, start, end)) <= toleranceSquared) {
        path.push(end);
        return;
    }
    const ab = midpoint(a, b), left = midpoint(start, a), right = midpoint(b, end);
    const leftControl = midpoint(left, ab), rightControl = midpoint(ab, right);
    const middle = midpoint(leftControl, rightControl);
    flattenCubic(path, start, left, leftControl, middle, toleranceSquared);
    flattenCubic(path, middle, rightControl, right, end, toleranceSquared);
}

function contourPaths(data: string[], height: number, tolerance: number): Paths {
    const paths: Paths = [];
    for (const commands of data) {
        let current: Point = { X: 0, Y: height };
        let contour: Point[] = [];
        // Potrace emits M/m, l, c and z in tenths of a pixel with the origin at the lower left.
        // A path can include several contours, with a relative move after closing each one.
        for (const [, command, args] of commands.matchAll(/([MmLlCcZz])([^MmLlCcZz]*)/g)) {
            if (command === 'z' || command === 'Z') {
                current = contour[0];
                const last = contour[contour.length - 1];
                if (Math.hypot(last.X - current.X, last.Y - current.Y) < 1e-8) contour.pop();
                if (contour.length >= 3) paths.push(contour);
                contour = [];
                continue;
            }
            const relative = command === command.toLowerCase();
            const values = args.trim().split(/[,\s]+/).map(Number);
            const point = (i: number) => ({
                X: (relative ? current.X : 0) + values[i] / 10,
                Y: (relative ? current.Y : height) - values[i + 1] / 10,
            });
            let i = 0;
            if (command === 'M' || command === 'm') {
                current = point(0);
                contour = [current];
                i = 2;
            }
            while (i < values.length) {
                if (command === 'C' || command === 'c') {
                    const end = point(i + 4);
                    flattenCubic(contour, current, point(i), point(i + 2), end, tolerance ** 2);
                    current = end;
                    i += 6;
                } else {
                    current = point(i);
                    contour.push(current);
                    i += 2;
                }
            }
        }
    }
    return paths;
}

let ready: Promise<void> | undefined;

export async function traceMask(mask: Uint8Array, width: number, height: number, minArea: number, tolerance: number) {
    if (!mask.some(Boolean)) return [];
    const data = new Uint8ClampedArray(mask.length * 4).fill(255);
    for (let i = 0; i < mask.length; i++) {
        if (mask[i]) data[4 * i] = data[4 * i + 1] = data[4 * i + 2] = 0;
    }
    await (ready ??= init());
    const pixels: ImageData = { width, height, data, colorSpace: 'srgb' };
    const paths = await potrace(pixels, {
        pathonly: true,
        extractcolors: false,
        turdsize: minArea - 1,
        turnpolicy: 1, // Prefer connecting background pixels at diagonal contacts.
    });
    return contourPaths(paths, height, tolerance);
}
