import { distanceSquaredToSegment } from './curves';
import { area, boolean, bounds, components } from './geometry';
import type { Bounds, Paths, Point } from './model';
import { traceMask } from './potrace';

export const TRACE_RESOLUTION = 720;
const vertexLimit = 20_000;

import type { BitmapPixels } from '../../shared/bitmap-pixels';
export type { BitmapPixels } from '../../shared/bitmap-pixels';
export type BitmapSettings = {
    background: 'auto' | 'alpha' | 'border' | 'dark' | 'light';
    tolerance: number;
    threshold: number;
    size: number;
    detail: number;
    details: 'none' | 'tones' | 'edges';
    bands: number;
    contrast: number;
};
export type BitmapTrace = {
    frame: Bounds;
    silhouette: Paths;
    tones: { index: number; paths: Paths }[];
    edges: Paths;
    pieces: number;
    background: Exclude<BitmapSettings['background'], 'auto'>;
};

const luminance = (r: number, g: number, b: number) => (54 * r + 183 * g + 19 * b) >> 8;
type Grid = { width: number; height: number };
type Color = [number, number, number];

function border({ width, height }: Grid) {
    const pixels = [];
    for (let x = 0; x < width; x++) pixels.push(x, (height - 1) * width + x);
    for (let y = 1; y < height - 1; y++) pixels.push(y * width, y * width + width - 1);
    return pixels;
}

function visitNeighbors(i: number, width: number, size: number, visit: (pixel: number) => void) {
    const x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < size - width) visit(i + width);
}

function colorDistance(a: Color, b: Color) {
    return Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
}

function edgePalette(data: Uint8ClampedArray, edge: number[], tolerance: number) {
    const bins = new Map<number, { count: number; total: Color }>();
    for (const i of edge) {
        const r = data[4 * i], g = data[4 * i + 1], b = data[4 * i + 2];
        const key = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4);
        let entry = bins.get(key);
        if (!entry) {
            entry = { count: 0, total: [0, 0, 0] };
            bins.set(key, entry);
        }
        entry.count++;
        entry.total[0] += r;
        entry.total[1] += g;
        entry.total[2] += b;
    }
    const colors: Color[] = [];
    for (const { count, total } of [...bins.values()].sort((a, b) => b.count - a.count)) {
        if (colors.length >= 3 || (colors.length && count < edge.length * .055)) break;
        const color: Color = [total[0] / count, total[1] / count, total[2] / count];
        if (colors.every(previous => colorDistance(previous, color) > Math.max(15, tolerance))) colors.push(color);
    }
    return colors;
}

function foreground(image: BitmapPixels, light: Uint8Array, settings: BitmapSettings, mode: BitmapTrace['background']) {
    const { width, data } = image;
    if (mode === 'alpha') return light.map((_, i) => Number(data[4 * i + 3] >= 128));
    if (mode === 'dark') return light.map((value, i) => Number(value <= settings.threshold && data[4 * i + 3] >= 128));
    if (mode === 'light') return light.map((value, i) => Number(value >= settings.threshold && data[4 * i + 3] >= 128));

    const edge = border(image);
    const palette = edgePalette(data, edge, settings.tolerance);
    const mask = new Uint8Array(light.length);
    mask.fill(1);
    const queue = new Int32Array(mask.length);
    let end = 0;
    const add = (i: number) => {
        if (!mask[i]) return;
        const index = i * 4;
        if (data[index + 3] >= 128 && !palette.some(color =>
            Math.max(Math.abs(data[index] - color[0]), Math.abs(data[index + 1] - color[1]), Math.abs(data[index + 2] - color[2])) <= settings.tolerance
        )) return;
        mask[i] = 0;
        queue[end++] = i;
    };
    for (const i of edge) add(i);
    for (let start = 0; start < end; start++) visitNeighbors(queue[start], width, mask.length, add);
    // Unconnected transparent pixels can be holes in an otherwise opaque subject.
    for (let i = 0; i < mask.length; i++) if (data[4 * i + 3] < 128) mask[i] = 0;
    return mask;
}

function removeSpecks(mask: Uint8Array, width: number, minArea: number) {
    const seen = new Uint8Array(mask.length);
    const queue = new Int32Array(mask.length);
    let end = 0;
    const add = (i: number) => {
        if (!mask[i] || seen[i]) return;
        seen[i] = 1;
        queue[end++] = i;
    };
    for (let i = 0; i < mask.length; i++) {
        if (!mask[i] || seen[i]) continue;
        end = 0;
        add(i);
        for (let start = 0; start < end; start++) visitNeighbors(queue[start], width, mask.length, add);
        if (end < minArea) for (let j = 0; j < end; j++) mask[queue[j]] = 0;
    }
}

function simplify(path: Point[], tolerance: number) {
    const keep = new Uint8Array(path.length);
    keep[0] = keep[path.length - 1] = 1;
    const pending = [[0, path.length - 1]];
    while (pending.length) {
        const [start, end] = pending.pop()!;
        let largest = tolerance * tolerance, split = 0;
        for (let i = start + 1; i < end; i++) {
            const d = distanceSquaredToSegment(path[i], path[start], path[end]);
            if (d > largest) {
                largest = d;
                split = i;
            }
        }
        if (split > 0) {
            keep[split] = 1;
            pending.push([start, split], [split, end]);
        }
    }
    return path.filter((_, index) => keep[index]);
}

function edgePixels({ width, height, data }: BitmapPixels, mask: Uint8Array, contrast: number) {
    const magnitude = new Float32Array(mask.length);
    const direction = new Uint8Array(mask.length);
    const normals = [1, width + 1, width, width - 1];
    for (let y = 1; y < height - 1; y++) {
        for (let x = 1; x < width - 1; x++) {
            const i = y * width + x, top = (i - width) * 4, bottom = (i + width) * 4, middle = i * 4;
            if (!mask[i] || !mask[i - width] || !mask[i + width] || !mask[i - 1] || !mask[i + 1]) continue;
            for (let channel = 0; channel < 3; channel++) {
                const t = top + channel, b = bottom + channel, m = middle + channel;
                const gx = data[t + 4] - data[t - 4] + 2 * (data[m + 4] - data[m - 4]) + data[b + 4] - data[b - 4];
                const gy = data[b - 4] + 2 * data[b] + data[b + 4] - data[t - 4] - 2 * data[t] - data[t + 4];
                const strength = Math.hypot(gx, gy) / 4;
                if (strength > magnitude[i]) {
                    magnitude[i] = strength;
                    direction[i] = (Math.round(Math.atan2(gy, gx) / (Math.PI / 4)) + 4) % 4;
                }
            }
        }
    }

    const weak = new Uint8Array(mask.length), edges = new Uint8Array(mask.length), queue = new Int32Array(mask.length);
    let end = 0;
    for (let i = 0; i < magnitude.length; i++) {
        const strength = magnitude[i], normal = normals[direction[i]];
        if (strength < contrast * .45 || strength <= magnitude[i + normal] || strength < magnitude[i - normal]) continue;
        weak[i] = 1;
        if (strength >= contrast) {
            edges[i] = 1;
            queue[end++] = i;
        }
    }
    // Keep weak sections that continue a strong edge through antialiased corners.
    for (let start = 0; start < end; start++) {
        const i = queue[start];
        for (let y = -1; y <= 1; y++) {
            for (let x = -1; x <= 1; x++) {
                const j = i + y * width + x;
                if (weak[j] && !edges[j]) {
                    edges[j] = 1;
                    queue[end++] = j;
                }
            }
        }
    }
    return edges;
}

function bitmapEdges(image: BitmapPixels, mask: Uint8Array, contrast: number, minLength: number, tolerance: number) {
    const { width } = image;
    const edges = edgePixels(image, mask, contrast);
    const links = new Uint8Array(edges.length);
    const steps = [1, width + 1, width, width - 1, -1, -width - 1, -width, 1 - width];
    for (let i = 0; i < edges.length; i++) {
        if (!edges[i]) continue;
        for (let direction = 0; direction < 4; direction++) {
            const target = i + steps[direction];
            if (!edges[target]) continue;
            // Avoid an extra diagonal link when the same corner has an orthogonal connection.
            if (direction % 2 && (edges[i + steps[direction - 1]] || edges[i + steps[(direction + 1) % 8]])) continue;
            links[i] |= 1 << direction;
            links[target] |= 1 << (direction + 4);
        }
    }
    const degree = Uint8Array.from(links, bits => {
        let connections = 0;
        for (; bits; bits &= bits - 1) connections++;
        return connections;
    });
    const point = (i: number) => ({ X: i % width + .5, Y: Math.floor(i / width) + .5 });
    const paths: Paths = [];
    const walk = (start: number) => {
        while (links[start]) {
            let at = start;
            const path = [point(at)];
            do {
                const direction = Math.log2(links[at] & -links[at]);
                links[at] &= ~(1 << direction);
                at += steps[direction];
                links[at] &= ~(1 << ((direction + 4) % 8));
                path.push(point(at));
            } while (at !== start && degree[at] === 2 && links[at]);
            if (path.length - 1 >= minLength) {
                const line = simplify(path, tolerance);
                if (line.length > 2 || line[0].X !== line[1].X || line[0].Y !== line[1].Y) paths.push(line);
            }
        }
    };
    for (let i = 0; i < links.length; i++) if (links[i] && degree[i] !== 2) walk(i);
    for (let i = 0; i < links.length; i++) if (links[i]) walk(i);
    checkComplexity(paths);
    return paths;
}

function checkComplexity(paths: Paths) {
    if (paths.reduce((count, path) => count + path.length, 0) > vertexLimit)
        throw Error('This trace has too much detail. Increase Minimum detail or Edge contrast.');
}

function maskExtent(mask: Uint8Array, width: number, height: number) {
    let left = width, top = height, right = -1, bottom = -1;
    for (let i = 0; i < mask.length; i++) {
        if (!mask[i]) continue;
        const x = i % width, y = Math.floor(i / width);
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
    }
    return Math.max(0, right - left + 1, bottom - top + 1);
}

export async function traceBitmap(image: BitmapPixels, settings: BitmapSettings): Promise<BitmapTrace> {
    const { width, height, data } = image;
    if (!width || !height || data.length !== width * height * 4) throw Error('The bitmap pixel data could not be read.');
    const light = Uint8Array.from({ length: width * height }, (_, i) => luminance(data[4 * i], data[4 * i + 1], data[4 * i + 2]));
    let transparent = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 128) transparent++;
    const background = settings.background === 'auto' ? (transparent ? 'alpha' : 'border') : settings.background;
    const mask = foreground(image, light, settings, background);
    const pixelsPerMillimetre = Math.max(width, height) / settings.size;
    const minLength = Math.max(2, settings.detail * pixelsPerMillimetre);
    const minArea = Math.ceil(minLength ** 2);
    removeSpecks(mask, width, minArea);
    const extent = maskExtent(mask, width, height);
    // Sample curves at a 0.04 mm tolerance at the requested size.
    const curveTolerance = Math.min(.25, extent / settings.size * .04);
    const traceRegion = async (region: Uint8Array, fillHoles = false) => {
        const traced = await traceMask(region, width, height, minArea, curveTolerance);
        // After flipping Potrace's y-axis, outer contours have negative signed area.
        const paths = fillHoles ? traced.filter(path => area(path) < 0) : traced;
        checkComplexity(paths);
        const normalized = boolean(paths);
        checkComplexity(normalized);
        return normalized;
    };
    const silhouette = await traceRegion(mask, background === 'dark' || background === 'light');
    if (!silhouette.length) throw Error('No subject found. Try another background setting or a lower Minimum detail.');
    const frame = bounds(silhouette);
    const tones: BitmapTrace['tones'] = [];
    let edges: Paths = [];
    if (settings.details === 'tones') {
        for (let index = 0; index < settings.bands; index++) {
            const band = light.map((value, i) => Number(mask[i] && Math.floor(value * settings.bands / 256) === index));
            removeSpecks(band, width, minArea);
            const paths = await traceRegion(band);
            if (paths.length) tones.push({ index, paths });
        }
    } else if (settings.details === 'edges') {
        const tolerance = Math.max(.7, Math.min(3, pixelsPerMillimetre * .15));
        edges = bitmapEdges(image, mask, settings.contrast, minLength, tolerance);
    }
    return { frame, silhouette, tones, edges, background, pieces: components(silhouette).length };
}
