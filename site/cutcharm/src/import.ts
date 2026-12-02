import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js';
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js';
import fontData from 'three/examples/fonts/helvetiker_regular.typeface.json';
import { type Paths } from './model';
import { boolean, bounds, fit, solid } from './geometry';
const font = new FontLoader().parse(fontData);
export function textPaths(text: string, single = false): Paths {
    if (single)
        return singleText(text);
    for (const character of text)
        if (!font.data.glyphs[character])
            throw Error(`The outline font does not contain “${character}”. Choose another character.`);
    const paths: Paths = [];
    for (const shape of font.generateShapes(text, 12)) {
        paths.push(solid(shape.getPoints(12).map(p => ({ X: p.x, Y: -p.y }))));
        for (const hole of shape.holes)
            paths.push(solid(hole.getPoints(12).map(p => ({ X: p.x, Y: -p.y }))).reverse());
    }
    const b = bounds(paths);
    return paths.map(p => [...p, p[0]].map(v => ({ X: v.X - b.x - b.w / 2, Y: v.Y - b.y - b.h / 2 })));
}
// Original compact single-stroke lettering. Coordinates are a 4 x 6 drafting grid.
const letters: Record<string, string> = { A: '0,6 2,0 4,6|1,3 3,3', B: '0,6 0,0 3,0 4,1 3,3 0,3|3,3 4,4 4,5 3,6 0,6', C: '4,0 1,0 0,1 0,5 1,6 4,6', D: '0,6 0,0 2,0 4,2 4,4 2,6 0,6', E: '4,0 0,0 0,6 4,6|0,3 3,3', F: '4,0 0,0 0,6|0,3 3,3', G: '4,1 3,0 1,0 0,1 0,5 1,6 4,6 4,3 2,3', H: '0,0 0,6|4,0 4,6|0,3 4,3', I: '0,0 4,0|2,0 2,6|0,6 4,6', J: '0,0 4,0 4,5 3,6 1,6 0,5', K: '0,0 0,6|4,0 0,3 4,6', L: '0,0 0,6 4,6', M: '0,6 0,0 2,3 4,0 4,6', N: '0,6 0,0 4,6 4,0', O: '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0', P: '0,6 0,0 3,0 4,1 4,2 3,3 0,3', Q: '1,0 3,0 4,1 4,5 3,6 1,6 0,5 0,1 1,0|2,4 4,6', R: '0,6 0,0 3,0 4,1 4,2 3,3 0,3|2,3 4,6', S: '4,0 1,0 0,1 0,2 4,4 4,5 3,6 0,6', T: '0,0 4,0|2,0 2,6', U: '0,0 0,5 1,6 3,6 4,5 4,0', V: '0,0 2,6 4,0', W: '0,0 1,6 2,3 3,6 4,0', X: '0,0 4,6|4,0 0,6', Y: '0,0 2,3 4,0|2,3 2,6', Z: '0,0 4,0 0,6 4,6', '0': '0,0 4,0 4,6 0,6 0,0|0,6 4,0', '1': '1,1 2,0 2,6', '2': '0,0 4,0 4,3 0,6 4,6', '3': '0,0 4,0 2,3 4,3 4,6 0,6', '4': '0,0 0,3 4,3|3,0 3,6', '5': '4,0 0,0 0,3 4,3 4,6 0,6', '6': '4,0 0,0 0,6 4,6 4,3 0,3', '7': '0,0 4,0 1,6', '8': '0,0 4,0 4,6 0,6 0,0|0,3 4,3', '9': '4,6 4,0 0,0 0,3 4,3', '-': '0,3 4,3', '.': '2,5.8 2,6' };
function singleText(text: string): Paths { const result: Paths = []; for (const [i, c] of [...text.toUpperCase()].entries()) {
    if (c === ' ')
        continue;
    if (!letters[c])
        throw Error('Single-line font supports A–Z, 0–9, spaces, periods and hyphens.');
    for (const line of letters[c].split('|'))
        result.push(line.split(' ').map(pair => { const [x, y] = pair.split(',').map(Number); return { X: (x + i * 6 - text.length * 3) * 1.6, Y: (y - 3) * 1.6 }; }));
} return result; }
export function importSVG(source: string, score: boolean, targetSize: number): Paths {
    if (/<!DOCTYPE|<!ENTITY/i.test(source))
        throw Error('SVG document declarations are not supported.');
    if (source.length > 500000)
        throw Error('SVG exceeds the 500 KB limit.');
    const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
    if (doc.querySelector('parsererror') || doc.documentElement.localName !== 'svg')
        throw Error('Invalid SVG document.');
    const allowed = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'polygon', 'polyline', 'line', 'title', 'desc']);
    let count = 0;
    for (const el of doc.querySelectorAll('*')) {
        if (!allowed.has(el.localName))
            throw Error(`Unsupported SVG element: ${el.localName}. Convert text, clones and effects to paths first.`);
        if (++count > 500)
            throw Error('SVG has too many elements.');
        for (const attr of el.attributes) {
            if (/^on/i.test(attr.name) || /href|filter|mask|clip-path/i.test(attr.name) || /url\s*\(|javascript:|@import/i.test(attr.value))
                throw Error('SVG external resources, masks and active content are not supported.');
        }
        for (const property of ['opacity', 'fill-opacity', 'stroke-opacity'])
            if (el.hasAttribute(property) && el.getAttribute(property) !== '1')
                throw Error('Convert transparent artwork to explicit cut or score paths first.');
        if (el.getAttribute('display') === 'none' || el.getAttribute('visibility') === 'hidden')
            el.remove();
    }
    const parsed = new SVGLoader().parse(new XMLSerializer().serializeToString(doc));
    let paths: Paths = [];
    for (const path of parsed.paths) {
        if (score) {
            for (const s of path.subPaths) {
                const pts = s.getPoints(16).map(v => ({ X: v.x, Y: v.y }));
                if (s.autoClose && pts.length)
                    pts.push(pts[0]);
                paths.push(pts);
            }
        }
        else {
            const style = path.userData?.style;
            if (style?.fill === 'none')
                throw Error('Cut artwork must contain filled silhouettes. Expand strokes to outlines, or import as scoring.');
            for (const shape of SVGLoader.createShapes(path)) {
                const group = [solid(shape.getPoints(16).map(v => ({ X: v.x, Y: v.y }))), ...shape.holes.map(h => solid(h.getPoints(16).map(v => ({ X: v.x, Y: v.y }))).reverse())];
                paths = boolean(paths, group);
            }
        }
    }
    if (!paths.length || paths.flat().length > 20000)
        throw Error('SVG is empty or exceeds 20,000 sampled vertices.');
    if (paths.flat().some(v => !Number.isFinite(v.X) || !Number.isFinite(v.Y)))
        throw Error('SVG contains invalid coordinates.');
    return fit(paths, targetSize);
}
