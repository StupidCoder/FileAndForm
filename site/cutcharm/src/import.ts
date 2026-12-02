import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js';
import { FontLoader } from 'three/examples/jsm/loaders/FontLoader.js';
import fontData from 'three/examples/fonts/helvetiker_regular.typeface.json';
import { type Paths } from './model';
import { singleText } from './single-line-text';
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
function readSVG(source: string) {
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
    return new SVGLoader().parse(new XMLSerializer().serializeToString(doc));
}

function filledPaths(path: ReturnType<typeof readSVG>['paths'][number]) {
    const groups = SVGLoader.createShapes(path).map(shape => [
        solid(shape.getPoints(16).map(v => ({ X: v.x, Y: v.y }))),
        ...shape.holes.map(h => solid(h.getPoints(16).map(v => ({ X: v.x, Y: v.y }))).reverse()),
    ]);
    return groups.reduce((all, group) => boolean(all, group), [] as Paths);
}

export function importSVG(source: string, score: boolean, targetSize: number): Paths {
    const parsed = readSVG(source);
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
            paths = boolean(paths, filledPaths(path));
        }
    }
    if (!paths.length || paths.flat().length > 20000)
        throw Error('SVG is empty or exceeds 20,000 sampled vertices.');
    if (paths.flat().some(v => !Number.isFinite(v.X) || !Number.isFinite(v.Y)))
        throw Error('SVG contains invalid coordinates.');
    return fit(paths, targetSize);
}


/** Keep the drawing order and shared coordinates of independently filled SVG elements. */
export function importSvgRegions(source: string) {
    const regions = readSVG(source).paths.flatMap(path => {
        if (path.userData?.style?.fill === 'none') return [];
        const paths = filledPaths(path);
        return paths.length ? [paths] : [];
    });
    const combined = regions.flat();
    if (!combined.length || combined.flat().length > 20000 ||
        combined.flat().some(p => !Number.isFinite(p.X) || !Number.isFinite(p.Y)))
        throw Error('SVG is empty or exceeds 20,000 sampled vertices.');
    const frame = bounds(combined);
    // Rebase SVG files with arbitrary document coords so project dimensions can
    // be validated using the same bounds as traced images.
    const normalizedFrame = { x: 0, y: 0, w: 1000 * frame.w / Math.max(frame.w, frame.h), h: 1000 * frame.h / Math.max(frame.w, frame.h) };
    const scale = 1000 / Math.max(frame.w, frame.h);
    return { frame: normalizedFrame, regions: regions.map(paths => paths.map(ring =>
        ring.map(({ X, Y }) => ({ X: (X - frame.x) * scale, Y: (Y - frame.y) * scale })))) };
}
