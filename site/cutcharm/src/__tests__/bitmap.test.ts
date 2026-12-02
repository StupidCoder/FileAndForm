/// <reference types="node" />

import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { traceBitmap, type BitmapPixels, type BitmapSettings } from '../bitmap';
import { area, boolean, bounds, compile, rect, svgExport } from '../geometry';
import { initial, shapeLayer } from '../model';

vi.mock('esm-potrace-wasm', async () => {
    // Load the browser build under Node without its CommonJS branch or prototype patch.
    const source = await readFile(createRequire(import.meta.url).resolve('esm-potrace-wasm'), 'utf8');
    const browserGlobals = 'const TextDecoder = class extends global.TextDecoder {}; const globalThis = { TextDecoder };';
    const url = `data:text/javascript;base64,${Buffer.from(browserGlobals + source).toString('base64')}`;
    return import(/* @vite-ignore */ url);
});

const settings: BitmapSettings = {
    background: 'auto', tolerance: 32, threshold: 170, size: 100,
    detail: .65, details: 'tones', bands: 4, contrast: 46,
};

function bitmap(width: number, height: number, paint: (x: number, y: number) => number[]): BitmapPixels {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y++)
        for (let x = 0; x < width; x++) data.set(paint(x, y), (y * width + x) * 4);
    return { width, height, data };
}

describe('bitmap tracing', () => {
    it('smooths the pixel steps of a low-resolution curve', async () => {
        const image = bitmap(40, 40, (x, y) => [0, 0, 0, Math.hypot(x + .5 - 20, y + .5 - 20) < 15 ? 255 : 0]);
        const { silhouette } = await traceBitmap(image, { ...settings, details: 'none' });
        expect(silhouette).toHaveLength(1);
        const contour = silhouette[0];
        expect(contour.length).toBeGreaterThan(32);
        expect(Math.max(...contour.map(({ X, Y }) => Math.abs(Math.hypot(X - 20, Y - 20) - 15)))).toBeLessThan(.7);
    });

    it('keeps foreground pieces separate at diagonal pixel contacts', async () => {
        const image = bitmap(40, 40, (x, y) => {
            const first = x >= 5 && x < 20 && y >= 5 && y < 20;
            const second = x >= 20 && x < 35 && y >= 20 && y < 35;
            return [0, 0, 0, first || second ? 255 : 0];
        });
        const { pieces } = await traceBitmap(image, { ...settings, details: 'none' });
        expect(pieces).toBe(2);
    });

    it('preserves transparent holes and rejects isolated specks', async () => {
        const image = bitmap(100, 100, (x, y) => {
            const outer = x >= 15 && x < 85 && y >= 20 && y < 80;
            const hole = x >= 35 && x < 65 && y >= 40 && y < 60;
            return [20, 20, 20, (outer && !hole) || (x === 2 && y === 2) ? 255 : 0];
        });
        const traced = await traceBitmap(image, { ...settings, detail: 1.5 });
        expect(traced.background).toBe('alpha');
        expect(traced.frame).toEqual({ x: 15, y: 20, w: 70, h: 60 });
        expect(traced.pieces).toBe(1);
        expect(traced.silhouette).toHaveLength(2);
        expect(traced.silhouette.map(area).sort((a, b) => a - b)).toEqual([-600, 4200]);
    });

    it('floods a baked checkerboard from the border, preserving enclosed highlights', async () => {
        const image = bitmap(100, 80, (x, y) => {
            const outer = x >= 20 && x < 85 && y >= 15 && y < 70;
            const inner = x >= 26 && x < 80 && y >= 21 && y < 64;
            const color = outer ? inner ? 252 : 15 : ((Math.floor(x / 5) + Math.floor(y / 5)) % 2 ? 204 : 255);
            return [color, color, color, 255];
        });
        const traced = await traceBitmap(image, settings);
        expect(traced.background).toBe('border');
        expect(traced.frame).toEqual({ x: 20, y: 15, w: 65, h: 55 });
        expect(traced.pieces).toBe(1);
        expect(traced.silhouette).toHaveLength(1);
        expect(traced.tones.map(tone => tone.index)).toEqual([0, 3]);
        expect(bounds(traced.tones[1].paths)).toEqual({ x: 26, y: 21, w: 54, h: 43 });
    });

    it('traces a contrast boundary as a score without tracing background transitions', async () => {
        const image = bitmap(80, 70, (x, y) =>
            x < 10 || x >= 70 || y < 12 || y >= 58 ? [0, 0, 0, 0] : x < 32 ? [35, 46, 39, 255] : [190, 180, 177, 255]);
        const result = await traceBitmap(image, { ...settings, details: 'edges' });
        expect(result.edges).toHaveLength(1);
        const line = result.edges[0];
        expect(line).toHaveLength(2);
        expect(line.every(point => Math.abs(point.X - 32) <= .5)).toBe(true);
        expect(bounds(result.edges).h).toBeGreaterThan(41);
    });

    it('keeps each imported tone on the correct part of the cut silhouette', async () => {
        const image = bitmap(80, 70, (x, y) =>
            x < 10 || x >= 70 || y < 12 || y >= 58 ? [0, 0, 0, 0] : x < 32 ? [25, 25, 25, 255] : [225, 225, 225, 255]);
        const result = await traceBitmap(image, settings);
        const stock = { ...shapeLayer('svg'), paths: result.silhouette, svgViewBox: result.frame, size: 120 };
        const mark = { ...shapeLayer('svg'), paths: result.tones[0].paths, svgViewBox: result.frame, size: 120,
            design: 'scoring' as const, scoreStyle: 'solid' as const };
        const p = { ...initial([stock, mark]), hanger: false };
        const compiled = compile(p);
        expect(compiled.bounds).toEqual({ x: -60, y: -46, w: 120, h: 92 });
        expect(compiled.parts).toHaveLength(1);
        const filled = compiled.scoreFills.flat();
        expect(bounds(filled)).toEqual({ x: -60, y: -46, w: 44, h: 92 });
        expect(boolean(filled, [rect(0, -2, 2, 4)], 'intersection')).toHaveLength(0);
        expect(svgExport(p)).toContain('id="score-fill"');
    });

    it('gives a helpful error when there is no subject', async () => {
        const image = bitmap(25, 25, () => [255, 255, 255, 255]);
        await expect(traceBitmap(image, settings)).rejects.toThrow('No subject found');
    });

    it('fills enclosed highlights in brightness threshold mode', async () => {
        const image = bitmap(40, 40, (x, y) => {
            const outer = x >= 5 && x < 35 && y >= 5 && y < 35;
            const highlight = x >= 15 && x < 25 && y >= 15 && y < 25;
            const value = outer && !highlight ? 0 : 255;
            return [value, value, value, 255];
        });
        const { silhouette } = await traceBitmap(image, { ...settings, background: 'dark', details: 'none' });
        expect(silhouette.map(area)).toEqual([900]);
    });
});
