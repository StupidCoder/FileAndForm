import { describe, expect, it } from 'vitest';
import { foliageLayout } from '../foliage';
import { area, boolean, bounds, circle, clipLines, compile, components, cutLayout, layerOutline, offset, pathData, rect, solid, staggeredHoles, stroke, suggestBridges, svgExport, transform } from '../geometry';
import { DEFAULT_WASTE_RELIEF, initial, parseProject, scoreLayer, shapeLayer, woodLayer, FILL_PATTERNS, LEAF_STYLES, PACKED_SHAPES, SHAPES, TREE_CROWNS, type Bridge, type Layer, type Project } from '../model';
import nested from '../../examples/nested.ornament.json';
import snowman from '../../examples/snowman.ornament.json';
import spiral from '../../examples/spiral.ornament.json';
import sunburst from '../../examples/sunburst.ornament.json';

const project = (layers: Layer[]) => ({ ...initial(layers), hanger: false });

it('cuts staggered circular holes on a rotated 60° grid and clips them to the layer', () => {
    const stock = { ...shapeLayer('rectangle'), size: 40 };
    const grille = { ...shapeLayer('circle'), size: 21, design: 'cut' as const, pattern: 'staggered-holes' as const,
        holeDiameter: 2, holeGap: .8, patternRotation: 10 };
    const mask = layerOutline(grille);
    const holes = staggeredHoles(mask, grille);
    expect(holes.some(hole => area(hole) > 0 && area(hole) < 2)).toBe(true);
    const centers = holes.filter(hole => area(hole) > 3).map(hole => {
        const { x, y, w, h } = bounds([hole]);
        return { x: x + w / 2, y: y + h / 2 };
    });
    const nearest = centers.filter(({ x, y }) => Math.abs(Math.hypot(x, y) - 2.8) < .005);
    expect(nearest).toHaveLength(6);
    expect(nearest.every(({ x, y }) => {
        const heading = Math.atan2(y, x) * 180 / Math.PI;
        return Math.abs(Math.sin((heading - 10) * Math.PI / 60)) < .004;
    })).toBe(true);
    const reloaded = parseProject(JSON.stringify(project([stock, grille])));
    expect(compile(reloaded).material).toEqual(boolean(layerOutline(stock), holes, 'difference'));
});
const withBridges = (p: Project, bridges: Bridge[]): Project => ({ ...p, woods: [{ ...p.woods[0], bridges }] });
const hasWood = (material: ReturnType<typeof compile>['material'], x: number, y: number) =>
    boolean(material, [rect(x - .02, y - .02, .04, .04)], 'intersection').length > 0;

describe('manufacturing geometry', () => {
    it('subdivides the waste around scrollwork without changing the cut contours', () => {
        const layer = { ...shapeLayer('circle'), size: 110, design: 'outlined' as const, pattern: 'branching-scrollwork' as const };
        const p = initial([layer]);
        const wasteRelief = { ...DEFAULT_WASTE_RELIEF, enabled: true };
        const saved = parseProject(JSON.stringify({ ...p, wasteRelief }));
        const baseline = compile(p), result = compile(saved), [wood] = result.woods;
        expect(wood.material).toEqual(baseline.woods[0].material);
        expect(wood.parts).toEqual(baseline.woods[0].parts);
        expect(wood.wasteCuts.length).toBeGreaterThan(10);
        expect(clipLines(wood.wasteCuts, offset(wood.material, -.003))).toEqual([]);
        const cutouts = wood.parts[0].slice(1).map(solid);
        const kerfs = boolean(wood.wasteCuts.flatMap(line => stroke(line, .025)));
        const scrap = components(boolean(cutouts, kerfs, 'difference'));
        expect(scrap.length).toBeGreaterThan(cutouts.length);
        for (const piece of scrap) {
            const box = bounds(piece);
            expect(Math.max(box.w, box.h)).toBeLessThanOrEqual(wasteRelief.spacing + .005);
        }

        const svg = svgExport(saved, result);
        expect(svg).toContain(`<g id="waste-relief" fill="none" stroke="${wasteRelief.color}" stroke-width="0.01"><path d="${pathData(wood.wasteCuts, false)}"/>`);
        expect(svg.indexOf('id="waste-relief"')).toBeLessThan(svg.indexOf('id="cut"'));
        expect(svgExport(p, baseline)).not.toContain('id="waste-relief"');
        expect(() => svgExport({ ...saved, cutColor: wasteRelief.color }, result)).toThrow('different color for waste relief');
        expect(() => parseProject(JSON.stringify({ ...saved, wasteRelief: { ...wasteRelief, spacing: 0 } }))).toThrow('numeric');
    });

    it('clips each sheet independently and omits spans already cut along a retained island', () => {
        const paths = boolean([rect(-40, -35, 80, 70)], [rect(-25, -20, 50, 40), rect(-34, 24, 4, 4)], 'difference');
        const frame = { ...shapeLayer('svg'), size: 80, paths };
        const island = { ...shapeLayer('rectangle'), size: 20, aspect: .5, y: 5 };
        const backing = woodLayer('Backing', [{ ...shapeLayer('rectangle'), size: 80, aspect: .875 }]);
        const face = woodLayer('Face', [frame, island]);
        const p = { ...project([]), woods: [backing, face], wasteRelief: { ...DEFAULT_WASTE_RELIEF, enabled: true, spacing: 20 } };
        const result = compile(p);
        const [back, front] = result.woods;
        expect(result.parts).toHaveLength(1);
        expect(back.wasteCuts).toEqual([]);
        expect(front.wasteCuts).toHaveLength(6);
        for (const [a, b] of front.wasteCuts) {
            if (a.X === b.X) expect(b.Y <= 0 || a.Y >= 10).toBe(true);
            else expect(b.X <= -10 || a.X >= 10).toBe(true);
        }
        const svg = svgExport(p, result);
        expect(svg).not.toContain('id="material-1-backing-waste-relief"');
        expect(svg).toContain('id="material-2-face-waste-relief"');
        expect(svg.indexOf('id="material-2-face-waste-relief"')).toBeLessThan(svg.indexOf('id="material-2-face-cut"'));
        expect(() => svgExport({ ...p, scoreColor: p.wasteRelief.color }, result)).toThrow('different color for waste relief');
    });

    it('preserves holes and winding through union and offsets', () => {
        const ring = boolean([circle(40)], [circle(30)], 'difference');
        expect(components(ring)).toHaveLength(1);
        expect(ring).toHaveLength(2);
        expect(area(ring[0]) * area(ring[1])).toBeLessThan(0);
        expect(offset(ring, -6)).toHaveLength(0);
    });

    it('reports point-touching pieces separately', () => {
        expect(components(boolean([rect(0, 0, 10, 10)], [rect(10, 10, 10, 10)]))).toHaveLength(2);
    });

    it('clips scores at holes and exterior', () => {
        const ring = boolean([circle(40)], [circle(20)], 'difference');
        const paths = clipLines([[{ X: -50, Y: 0 }, { X: 50, Y: 0 }]], ring);
        expect(paths).toHaveLength(2);
        expect(paths.flat().every(point => Math.abs(point.X) <= 40.001 && Math.abs(point.X) >= 19.99)).toBe(true);
    });

    it('repairs loose layers and revalidates movement', () => {
        const center = { ...shapeLayer('circle'), size: 20 };
        const ring = { ...shapeLayer('circle'), design: 'outlined' as const, size: 140 };
        const p = project([ring, center]);
        expect(compile(p).parts).toHaveLength(2);
        expect(() => svgExport(p)).toThrow('Connect');
        const bridges = suggestBridges(p);
        expect(compile(withBridges(p, bridges)).parts).toHaveLength(1);
        const moved = compile(withBridges(project([ring, { ...center, x: -30, y: -25 }]), bridges));
        expect(moved.parts).toHaveLength(2);
        expect(moved.detachedBridgeIds).toEqual(bridges.map(bridge => bridge.id));
    });

    it('exports millimetres and separate operations', () => {
        const p = project([{ ...shapeLayer('circle'), size: 140 }]);
        expect(bounds(compile(p).material).w).toBeCloseTo(140, 2);
        const svg = svgExport(p);
        expect(svg).toContain('width="140mm"');
        expect(svg).toContain('id="score"');
        expect(svg).toContain('stroke="#ff0000"');
    });

    it('keeps an empty design editable and blocks empty export', () => {
        const p = initial([]);
        p.woods[0].bridges = [{ id: 'leftover', a: { X: 0, Y: 0 }, b: { X: 10, Y: 0 }, width: 2 }];
        expect(compile(p)).toMatchObject({ material: [], parts: [], hanging: null });
        expect(() => svgExport(p)).toThrow('Add retained material');
    });

    it('rejects unsupported files and invalid dimensions', () => {
        expect(() => parseProject(JSON.stringify({ ...initial(), version: 1 }))).toThrow('shape editor');
        expect(() => parseProject(JSON.stringify(project([{ ...shapeLayer('circle'), size: -4 }])))).toThrow('numeric');
    });

    it('unifies saved circles and ellipses without changing their dimensions', () => {
        const legacy = project([]);
        const layers = [
            { ...shapeLayer('circle'), size: 100, aspect: .65, uniformScaling: undefined },
            { ...shapeLayer('circle'), shape: 'ellipse', size: 100, aspect: .5, uniformScaling: undefined },
        ];
        const migrated = parseProject(JSON.stringify({ ...legacy, woods: [{ ...legacy.woods[0], layers }] }));
        const [round, oval] = migrated.woods[0].layers;
        expect(round).toMatchObject({ shape: 'circle', aspect: 1, uniformScaling: true });
        expect(oval).toMatchObject({ shape: 'circle', aspect: .5, uniformScaling: false });
        expect(bounds(layerOutline(round))).toMatchObject({ w: 100, h: 100 });
        expect(bounds(layerOutline(oval))).toMatchObject({ w: 100, h: 50 });
        expect(parseProject(JSON.stringify(migrated))).toEqual(migrated);
    });

    it('opens and exports the example projects', () => {
        for (const example of [nested, snowman, spiral, sunburst]) {
            const p = parseProject(JSON.stringify(example));
            expect(compile(p).parts).toHaveLength(1);
            expect(svgExport(p)).toContain('id="cut"');
        }
    });
});

describe('wood stacks', () => {
    it('saves independent cuts, scores, colors and thicknesses for each wood', () => {
        const stock = { ...shapeLayer('circle'), size: 120 };
        const mark = scoreLayer('svg', [[{ X: -20, Y: 0 }, { X: 20, Y: 0 }]]);
        const face = { ...shapeLayer('circle'), size: 70 };
        const hole = { ...shapeLayer('circle'), size: 30, design: 'cut' as const };
        const rear = { ...woodLayer('Maple', [stock, mark]), thickness: 4 };
        const front = { ...woodLayer('Walnut', [face, hole]), color: '#735038', thickness: 2 };
        const saved = parseProject(JSON.stringify({ ...project([]), woods: [rear, front] }));
        const result = compile(saved);
        const [back, top] = result.woods;
        expect(result.parts).toHaveLength(1);
        expect(result.depth).toBe(6);
        expect(top).toMatchObject({ elevation: 4, thickness: 2, color: front.color });
        expect(hasWood(back.material, 0, 0)).toBe(true);
        expect(hasWood(top.material, 0, 0)).toBe(false);
        expect(back.scores).toHaveLength(1);
        expect(top.scores).toHaveLength(0);
        const layout = cutLayout(saved.woods, result);
        const [backSection, frontSection] = layout.sections;
        expect(backSection.bounds).toMatchObject({ w: 120, h: 120 });
        expect(frontSection.bounds).toMatchObject({ w: 70, h: 70 });
        expect(frontSection.bounds.x).toBeGreaterThan(backSection.bounds.x + backSection.bounds.w);
        expect(bounds(backSection.scores).w).toBe(40);
        expect(bounds(frontSection.material)).toEqual(frontSection.bounds);
        expect(layout.dividers).toHaveLength(1);
        expect(bounds(backSection.label).y + bounds(backSection.label).h).toBeLessThan(backSection.bounds.y);

        const svg = svgExport(saved, result, layout);
        expect(svg).toContain('width="206mm" height="134mm" viewBox="0 0 206 134"');
        expect(svg).toContain('id="material-1-maple" inkscape:groupmode="layer" inkscape:label="Maple"');
        expect(svg).toContain('id="material-2-walnut" inkscape:groupmode="layer" inkscape:label="Walnut"');
        expect(svg).toContain(`d="${pathData(frontSection.material)}"`);
        expect(svg).toContain(`d="${pathData(backSection.scores, false)}"`);
        expect(svg).not.toContain('id="layout-guides"');
    });

    it('exports layout guides separately and escapes material names', () => {
        const layer = { ...shapeLayer('circle'), size: 60 };
        const before = woodLayer('Birch & <felt>', [layer]);
        const after = woodLayer('Wölfe "foam"', [{ ...layer, id: 'foam-shape' }]);
        const hidden = { ...woodLayer('Hidden', [{ ...layer, id: 'hidden-shape' }]), visible: false };
        const empty = woodLayer('Empty');
        const projectWithGuides = { ...project([]), woods: [before, after, hidden, empty], includeLayoutGuides: true, cutColor: '#7a7a7a' };
        const saved = parseProject(JSON.stringify(projectWithGuides));
        const layout = cutLayout(saved.woods, compile(saved));
        expect(layout.sections.map(section => section.name)).toEqual([before.name, after.name]);
        expect(layout.sections.every(section => section.label.length > 0)).toBe(true);
        const svg = svgExport(saved);
        expect(svg).toContain('inkscape:label="Birch &amp; &lt;felt&gt;"');
        expect(svg).toContain('inkscape:label="Wölfe &quot;foam&quot;"');
        expect(svg).toContain('id="layout-guides" inkscape:groupmode="layer" inkscape:label="Layout guides" fill="none" stroke="#8a6e58"');
        expect(svg).toContain(`d="${pathData(layout.dividers, false)}"`);
        expect(svg).toContain(`d="${pathData(layout.sections[1].label, false)}"`);
        expect(() => parseProject(JSON.stringify({ ...saved, includeLayoutGuides: 'yes' }))).toThrow('layout guide');
    });

    it('allows separate cutouts to be glued to backing and detects gaps between wood faces', () => {
        const base = woodLayer('Backing', [{ ...shapeLayer('circle'), size: 120 }]);
        const left = { ...shapeLayer('circle'), size: 20, x: -30 };
        const right = { ...shapeLayer('circle'), size: 20, x: 30 };
        const face = woodLayer('Inlays', [left, right]);
        const glued = compile({ ...project([]), woods: [base, face] });
        expect(glued.woods[1].parts).toHaveLength(2);
        expect(glued.parts).toHaveLength(1);
        expect(glued.assembly[0].materialIds).toEqual([base.id, face.id]);
        const middle = woodLayer('Spacer', [{ ...shapeLayer('circle'), size: 20, x: -30 }]);
        const floating = compile({ ...project([]), woods: [base, middle, face] });
        expect(floating.parts).toHaveLength(2);
        expect(floating.assembly.map(group => group.materialIds)).toEqual([[base.id, middle.id, face.id], [face.id]]);
        expect(compile({ ...project([]), woods: [base, { ...middle, visible: false }, face] }).parts).toHaveLength(1);
    });

    it('migrates a version 2 project to one wood with its stock settings', () => {
        const shape = shapeLayer('heart');
        const { woods, ...settings } = project([shape]);
        const legacy = { ...settings, version: 2, layers: woods[0].layers, bridges: [], thickness: 7, wood: '#815137' };
        const migrated = parseProject(JSON.stringify(legacy));
        expect(migrated.version).toBe(3);
        expect(migrated.woods).toHaveLength(1);
        expect(migrated.woods[0]).toMatchObject({ color: '#815137', thickness: 7, layers: [{ id: shape.id, shape: 'heart' }] });
    });
});

describe('adjustable hearts', () => {
    it.each([20, 45, 90, 150])('keeps the cut tip at %i degrees for every side curvature', angle => {
        for (const curvature of [-100, 0, 100]) {
            const shape = { ...shapeLayer('heart'), heartTipAngle: angle, heartSideCurvature: curvature };
            const [ring] = layerOutline(shape);
            const tipIndex = ring.reduce((lowest, p, i) => p.Y > ring[lowest].Y ? i : lowest, 0);
            const tip = ring[tipIndex], next = ring[tipIndex - 1], previous = ring[tipIndex + 1];
            expect(next.X - tip.X).toBeCloseTo(tip.X - previous.X);
            expect(2 * Math.atan2(next.X - tip.X, tip.Y - next.Y) * 180 / Math.PI).toBeCloseTo(angle, 6);
            const straightX = (y: number) => tip.X + (tip.Y - y) * Math.tan(angle * Math.PI / 360);
            if (curvature) {
                const midSide = ring[tipIndex - 16];
                expect(Math.sign(midSide.X - straightX(midSide.Y))).toBe(Math.sign(curvature));
            } else {
                // Both points adjacent to the tip are the shoulders: a single cut per straight wall.
                expect(Math.hypot(next.X - tip.X, next.Y - tip.Y)).toBeGreaterThan(shape.size / 4);
            }
            expect(components(boolean([ring]))).toHaveLength(1);
        }
    });
    it('round-trips both settings and preserves the outline of an older project', () => {
        const shape = { ...shapeLayer('heart'), heartSideCurvature: -40, heartTipAngle: 55 };
        const load = (s: typeof shape) => parseProject(JSON.stringify(project([s]))).woods[0].layers[0];
        expect(layerOutline(load(shape))).toEqual(layerOutline(shape));
        const legacy = shapeLayer('heart');
        delete legacy.heartTipAngle;
        delete legacy.heartSideCurvature;
        const saved = parseProject(JSON.stringify(project([legacy]))).woods[0].layers[0];
        expect(layerOutline(saved)[0]).toHaveLength(144);
        expect(layerOutline(saved)).toEqual(layerOutline(legacy));
        const restored = { ...shape, heartProfile: 'classic' as const };
        expect(layerOutline(load(restored))).toEqual(layerOutline(saved));
        expect(layerOutline(shapeLayer('heart'))).toEqual(layerOutline(saved));
        expect(layerOutline({ ...restored, heartProfile: 'adjustable' })).toEqual(layerOutline(shape));
    });
});

describe('bridge attachments', () => {
    it('keeps the selected bridge width as it enters a star tip', () => {
        const spiral = { ...shapeLayer('circle'), size: 120, design: 'outlined' as const, pattern: 'spiral' as const };
        const disk = { ...shapeLayer('circle'), design: 'outlined' as const };
        const star = { ...shapeLayer('star'), size: 46.82146850056206, y: -0.03769064491341112, points: 5,
            design: 'outlined' as const, border: 2, pattern: 'rays' as const, count: 15, width: 1 };
        const bridge = { id: 'tip', a: { X: 0, Y: -23.476 }, b: { X: 0, Y: -29.499 }, width: 1 };
        const result = compile(withBridges(initial([spiral, disk, star]), [bridge]));
        expect(result.parts).toHaveLength(1);
        expect(result.detachedBridgeIds).toEqual([]);
        for (const depth of [.4, .6, .75]) {
            const Y = bridge.a.Y + depth;
            const joint = clipLines([[{ X: -.9, Y }, { X: .9, Y }]], result.material);
            expect(bounds(joint).w).toBeCloseTo(bridge.width, 2);
        }
    });

    it('keeps joined bridges and prunes a chain when it loses an attachment', () => {
        const left = { ...shapeLayer('circle'), size: 16, x: -20 };
        const right = { ...shapeLayer('circle'), size: 16, x: 20 };
        const bridges = [
            { id: 'left', a: { X: -12, Y: 0 }, b: { X: 0, Y: 0 }, width: 2 },
            { id: 'right', a: { X: 0, Y: 0 }, b: { X: 12, Y: 0 }, width: 2 },
        ];
        const connected = compile(withBridges(project([left, right]), bridges));
        expect(connected.parts).toHaveLength(1);
        expect(connected.detachedBridgeIds).toEqual([]);
        const detached = compile(withBridges(project([left, { ...right, y: 15 }]), bridges));
        expect(detached.parts).toHaveLength(2);
        expect(detached.detachedBridgeIds).toEqual(['left', 'right']);
        expect(detached.material).toEqual(compile(project([left, { ...right, y: 15 }])).material);
    });
});

describe('shape layers', () => {
    it('defaults new stars to five points and preserves saved point counts', () => {
        const star = shapeLayer('star');
        expect(star.points).toBe(5);
        expect(layerOutline(star)[0]).toHaveLength(10);
        const saved = parseProject(JSON.stringify(project([{ ...star, points: 6 }])));
        expect(layerOutline(saved.woods[0].layers[0])[0]).toHaveLength(12);
        expect(shapeLayer('polygon').points).toBe(6);
        expect(shapeLayer('gear')).toMatchObject({ points: 8, depth: .7, toothWallAngle: 15 });
    });

    it.each([
        ['snowflake', { snowflakeBranches: 4, snowflakeWidth: 13, snowflakeTip: 'forked', snowflakeSeed: 77 }],
        ['crescent-moon', { crescentThickness: 19, crescentBlunt: true }],
        ['bell', { bellFlare: 50, bellClapper: false }],
        ['scalloped-medallion', { scallops: 9, scallopDepth: 17 }],
    ] as const)('saves and cuts a customized %s as a single silhouette', (shape, settings) => {
        const base = { ...shapeLayer(shape), size: 96 };
        const layer = { ...base, ...settings };
        const saved = parseProject(JSON.stringify(project([layer])));
        expect(saved.woods[0].layers[0]).toMatchObject(settings);
        const result = compile(saved);
        expect(result.parts).toHaveLength(1);
        expect(result.material).toHaveLength(1);
        expect(Math.max(result.bounds.w, result.bounds.h)).toBeCloseTo(layer.size, 2);
        expect(result.material).not.toEqual(compile(project([base])).material);
        expect(svgExport(saved, result)).toContain(`d="${pathData(result.material)}"`);
    });

    it('repeats seeded snowflake arms with sixfold symmetry', () => {
        const layer = { ...shapeLayer('snowflake'), size: 106, snowflakeSeed: 172 };
        const outline = layerOutline(layer);
        const turned = layerOutline({ ...layer, rotation: 60 });
        expect(boolean(turned, offset(outline, .1), 'difference')).toEqual([]);
        expect(layerOutline({ ...layer, snowflakeSeed: 23 })).not.toEqual(outline);
    });

    it.each(['leaf', 'christmas-tree', 'egg'] as const)('exports a closed %s silhouette at its configured size', shape => {
        const layer = { ...shapeLayer(shape), size: 90 };
        const p = parseProject(JSON.stringify(project([layer])));
        const result = compile(p);
        expect(result.parts).toHaveLength(1);
        expect(result.material).toHaveLength(1);
        expect(result.bounds.h).toBeCloseTo(90);
        expect(result.bounds.w).toBeLessThan(90);
        expect(svgExport(p, result)).toContain(`d="${pathData(result.material)}"`);
    });

    it('saves seeded Christmas tree silhouettes and preserves the classic tree geometry', () => {
        const tree = { ...shapeLayer('christmas-tree'), size: 90 };
        const classic = layerOutline({ ...tree, treeStyle: undefined, treeTrunk: undefined });
        expect(layerOutline({ ...tree, treeStyle: 'classic', treeSeed: 17 })).toEqual(classic);

        const outlines = [0, 17, 0xffffffff].map(treeSeed => {
            const detailed = { ...tree, treeStyle: 'detailed' as const, treeSeed };
            const p = parseProject(JSON.stringify(project([detailed])));
            const outline = layerOutline(p.woods[0].layers[0]);
            const result = compile(p);
            expect(outline).toEqual(layerOutline(detailed));
            expect(outline[0].length).toBeGreaterThan(classic[0].length);
            expect(result.parts).toHaveLength(1);
            expect(result.material).toHaveLength(1);
            expect(result.bounds.h).toBeCloseTo(90);
            expect(result.bounds.w).toBeLessThan(90);
            expect(svgExport(p, result)).toContain(`d="${pathData(result.material)}"`);
            return pathData(outline);
        });
        expect(new Set(outlines).size).toBe(outlines.length);
        expect(() => parseProject(JSON.stringify(project([{ ...tree, treeSeed: -1 }])))).toThrow('Invalid tree seed');
    });

    it('adds a centered, tapered trunk to the detailed Christmas tree', () => {
        const tree = { ...shapeLayer('christmas-tree'), size: 90, treeStyle: 'detailed' as const };
        const p = parseProject(JSON.stringify(project([{ ...tree, treeTrunk: true }])));
        const outline = layerOutline(p.woods[0].layers[0]);
        const result = compile(p);
        const bare = bounds(layerOutline({ ...tree, treeTrunk: false }));
        const b = bounds(outline);
        const bottom = outline[0].filter(point => point.Y === b.y + b.h);
        expect(result.parts).toHaveLength(1);
        expect(b.h).toBeCloseTo(bare.h);
        expect(b.w).toBeLessThan(bare.w);
        expect(bottom).toHaveLength(2);
        expect(bottom[0].X + bottom[1].X).toBeCloseTo(0);
        expect(Math.abs(bottom[0].X - bottom[1].X)).toBeLessThan(b.w / 4);
    });

    it.each(LEAF_STYLES)('exports connected %s leaves with reproducible seeds', leafStyle => {
        const leaf = { ...shapeLayer('leaf'), leafStyle };
        const outlines = [0, 17, 0xffffffff].map(leafSeed => {
            const layer = { ...leaf, leafSeed };
            const p = parseProject(JSON.stringify(project([layer])));
            const outline = layerOutline(p.woods[0].layers[0]);
            const result = compile(p);
            expect(outline).toEqual(layerOutline(layer));
            expect(result.parts).toHaveLength(1);
            expect(result.material).toHaveLength(1);
            expect(svgExport(p, result)).toContain(`d="${pathData(result.material)}"`);
            return pathData(outline);
        });
        expect(new Set(outlines).size).toBe(outlines.length);
    });

    it.each(['smooth', 'heart-shaped'] as const)('builds a symmetric %s leaf with one wide shoulder per side', leafStyle => {
        for (const leafSeed of [0, 17, 0xffffffff]) {
            const [outline] = layerOutline({ ...shapeLayer('leaf'), leafStyle, leafSeed });
            const side = outline.slice(0, outline.length / 2 + 1);
            const maxX = Math.max(...side.map(point => point.X));
            const widest = side.findIndex(point => point.X === maxX);
            expect(widest).toBeGreaterThan(0);
            expect(widest).toBeLessThan(side.length - 1);
            for (let i = 1; i < side.length; i++) {
                expect(side[i].X).toBeCloseTo(-outline[outline.length - i].X, 9);
                expect(side[i].Y).toBeCloseTo(outline[outline.length - i].Y, 9);
                const change = side[i].X - side[i - 1].X;
                expect(i <= widest ? change : -change).toBeGreaterThanOrEqual(-1e-9);
            }
        }
    });

    it('opens older leaves as Smooth', () => {
        const leaf = { ...shapeLayer('leaf'), leafStyle: undefined };
        const p = project([leaf]);
        const [wood] = p.woods;
        for (const leafStyle of [undefined, 'original']) {
            const saved = parseProject(JSON.stringify({ ...p, woods: [{ ...wood, layers: [{ ...leaf, leafStyle }] }] }));
            expect(saved.woods[0].layers[0]).toMatchObject({ leafStyle: 'smooth' });
        }
        expect(() => parseProject(JSON.stringify(project([{ ...leaf, leafSeed: 1.5 }])))).toThrow('Invalid leaf seed');
    });

    it('centers a gear tooth at the top and applies the specified flank angle', () => {
        const gear = shapeLayer('gear');
        const [outline] = layerOutline(gear);
        const [, left, right] = outline;
        expect(left.X).toBeCloseTo(-right.X);
        expect(left.Y).toBe(Math.min(...outline.map(point => point.Y)));
        expect(right.Y).toBe(left.Y);

        const tipWidths = [0, 15].map(toothWallAngle => {
            const [[, leftTip, rightTip, rightRoot]] = layerOutline({ ...gear, toothWallAngle });
            const flank = Math.atan2(rightRoot.X - rightTip.X, rightRoot.Y - rightTip.Y) * 180 / Math.PI;
            expect(flank).toBeCloseTo(toothWallAngle);
            return rightTip.X - leftTip.X;
        });
        expect(tipWidths[1]).toBeLessThan(tipWidths[0]);
    });

    it('preserves the tooth profile and rotation of a saved gear without the new settings', () => {
        const gear = { ...shapeLayer('gear'), gearToothAtTop: undefined, toothWallAngle: undefined, points: 7, depth: .72 };
        const saved = parseProject(JSON.stringify(project([gear])));
        const [outline] = layerOutline(saved.woods[0].layers[0]);
        expect(outline).toHaveLength(gear.points * 4);
        for (let i = 0; i < outline.length; i++) {
            const point = outline[(i + 1) % outline.length];
            const radius = (i % 4 < 2 ? 1 : gear.depth) * gear.size / 2;
            const angle = i * Math.PI / (gear.points * 2);
            expect(point.X).toBeCloseTo(radius * Math.cos(angle));
            expect(point.Y).toBeCloseTo(radius * Math.sin(angle));
        }
    });

    it('keeps the seam between a patterned star and surrounding solid wood intact', () => {
        const spiral = { ...shapeLayer('circle'), size: 120, design: 'outlined' as const, pattern: 'spiral' as const };
        const disk = shapeLayer('circle');
        const star = { ...shapeLayer('star'), size: 46.82146850056206, y: -0.03769064491341112, points: 5,
            design: 'outlined' as const, border: 2, pattern: 'rays' as const, count: 15, width: 1 };
        const p = initial([spiral, disk, star]);
        const result = compile(p);
        const outline = layerOutline(star);
        const seam = boolean(offset(outline, .2), offset(outline, -.2), 'difference');
        expect(result.parts).toHaveLength(1);
        expect(boolean(seam, result.material, 'difference')).toEqual([]);
        expect(hasWood(result.material, 0, 0)).toBe(true);
        expect(result.material).toHaveLength(25);
    });

    it('gives the entire higher footprint priority over a solid shape', () => {
        const disk = { ...shapeLayer('circle'), size: 110 };
        const star = { ...shapeLayer('star'), design: 'outlined' as const, pattern: 'spiral' as const, size: 80 };
        const ring = { ...shapeLayer('circle'), design: 'outlined' as const, size: 130 };
        const underStar = compile(project([disk, star])).material;
        expect(hasWood(underStar, 0, 0)).toBe(true);
        const bareStar = compile(project([{ ...star, pattern: 'none' }, disk])).material;
        expect(hasWood(bareStar, 4, 8)).toBe(true);
        expect(hasWood(compile(project([disk, { ...star, pattern: 'none' }])).material, 4, 8)).toBe(false);

        const combined = compile(project([disk, star, ring]));
        expect(combined.material).toEqual(compile(project([ring])).material);
        expect(combined.parts).toHaveLength(1);
        expect(hasWood(combined.material, 0, 0)).toBe(false);
    });

    it('keeps lower material outside a translated or hidden footprint', () => {
        const disk = { ...shapeLayer('circle'), size: 140 };
        const rectangle = { ...shapeLayer('rectangle'), design: 'outlined' as const, size: 70, rotation: 30, x: 20 };
        const result = compile(project([disk, rectangle]));
        expect(hasWood(result.material, 20, 0)).toBe(false);
        expect(hasWood(result.material, -60, 0)).toBe(true);
        expect(compile(project([disk, { ...rectangle, visible: false }])).material).toEqual(compile(project([disk])).material);
    });

    it('cuts only the wood beneath a Cut layer and saves the mode', () => {
        const disk = { ...shapeLayer('circle'), size: 100 };
        const cut = { ...shapeLayer('circle'), size: 40, x: 38, design: 'cut' as const };
        const saved = parseProject(JSON.stringify(project([disk, cut])));
        const { material, parts } = compile(saved);
        expect(parts).toHaveLength(1);
        expect(hasWood(material, 38, 0)).toBe(false);
        expect(hasWood(material, 55, 0)).toBe(false);
        expect(hasWood(material, 0, 0)).toBe(true);
        expect(compile(project([cut])).material).toEqual([]);
        expect(compile(project([cut, disk])).material).toEqual(compile(project([disk])).material);
    });

    it('subtracts only the filled region of an imported Cut shape', () => {
        const disk = { ...shapeLayer('circle'), size: 100 };
        const paths = boolean([circle(25)], [circle(8)], 'difference');
        const cut = { ...shapeLayer('svg'), size: 50, paths, design: 'cut' as const };
        const { material } = compile(project([disk, cut]));
        expect(hasWood(material, 0, 0)).toBe(true);
        expect(hasWood(material, 15, 0)).toBe(false);
        expect(hasWood(material, 40, 0)).toBe(true);
    });

    it('preserves imported holes and clears underlying material inside them', () => {
        const disk = { ...shapeLayer('circle'), size: 100 };
        const paths = boolean([circle(25)], [circle(8)], 'difference');
        const overlay = { ...shapeLayer('svg'), size: 50, paths };
        const result = compile(project([disk, overlay]));
        expect(hasWood(result.material, 0, 0)).toBe(false);
        expect(hasWood(result.material, 15, 0)).toBe(true);
        expect(result.parts).toHaveLength(1);
    });

    it.each(['ghost', 'flower', 'butterfly', 'cloud', 'tree'] as const)('saves and rerolls a connected %s', shape => {
        const layer = { ...shapeLayer(shape), shapeSeed: 1735 };
        const saved = parseProject(JSON.stringify(project([layer])));
        const paths = layerOutline(saved.woods[0].layers[0]);
        expect(paths).toEqual(layerOutline(layer));
        expect(paths).not.toEqual(layerOutline({ ...layer, shapeSeed: 818 }));
        const result = compile(saved);
        expect(result.parts).toHaveLength(1);
        expect(Math.max(result.bounds.w, result.bounds.h)).toBeCloseTo(layer.size, 2);
        expect(svgExport(saved, result)).toContain('id="cut"');
        expect(() => parseProject(JSON.stringify(project([{ ...layer, shapeSeed: -1 }])))).toThrow('Invalid shape seed');
    });

    it('builds a cloud with a straight or scalloped base and adjustable puffs', () => {
        const cloud = { ...shapeLayer('cloud'), size: 100, cloudPuffs: 6, cloudFlatBase: true };
        const saved = parseProject(JSON.stringify(project([cloud])));
        expect(saved.woods[0].layers[0]).toMatchObject({ cloudPuffs: 6, cloudFlatBase: true });
        const flat = layerOutline(cloud);
        const box = bounds(flat);
        const floor = flat[0].filter(point => Math.abs(point.Y - box.y - box.h) < .001);
        expect(bounds([floor]).w).toBeGreaterThan(box.w / 2);
        expect(layerOutline({ ...cloud, cloudFlatBase: false })).not.toEqual(flat);
        expect(layerOutline({ ...cloud, cloudPuffs: 3 })).not.toEqual(flat);
    });

    it('joins the canopy and flared trunk while keeping the tree forks open', () => {
        for (const shapeSeed of [0, 7, 37, 818, 2101771714, 461240179, 739632625, 782795523]) {
            for (const trunkWidth of [12, 18, 32]) {
                const tree = { ...shapeLayer('tree'), size: 100, shapeSeed, trunkWidth };
                const saved = parseProject(JSON.stringify(project([tree])));
                expect(saved.woods[0].layers[0]).toMatchObject({ trunkWidth });
                const outline = layerOutline(tree);
                expect(outline.filter(path => area(path) > 0)).toHaveLength(1);
                expect(outline.filter(path => area(path) < 0)).toHaveLength(2);
                const box = bounds(outline);
                const roots = outline.flat().filter(point => Math.abs(point.Y - box.y - box.h) < .001);
                expect(bounds([roots]).w / box.w).toBeCloseTo(trunkWidth / 100, 2);
            }
        }
    });

    it('saves a tree with its side branches switched off', () => {
        const tree = { ...shapeLayer('tree'), shapeSeed: 818 };
        const branched = layerOutline(tree);
        const saved = parseProject(JSON.stringify(project([{ ...tree, treeSideBranches: false }])));
        expect(saved.woods[0].layers[0]).toMatchObject({ treeSideBranches: false });
        const branchless = layerOutline(saved.woods[0].layers[0]);
        expect(branched).toHaveLength(3);
        expect(branchless).toHaveLength(1);
        expect(bounds(branchless)).toEqual(bounds(branched));
        expect(compile(saved).parts).toHaveLength(1);
    });

    it('changes the crown proportions and trunk length while preserving the default leafy tree', () => {
        const tree = { ...shapeLayer('tree'), size: 100, shapeSeed: 818 };
        const proportions = (layer: Layer) => {
            const box = bounds(layerOutline(layer));
            return box.w / box.h;
        };
        expect(layerOutline({ ...tree, treeLeafless: false, treeCrown: 'rounded', treeTrunkLength: 100 })).toEqual(layerOutline(tree));
        expect(proportions({ ...tree, treeCrown: 'spreading' })).toBeGreaterThan(proportions(tree));
        expect(proportions({ ...tree, treeCrown: 'tall' })).toBeLessThan(proportions(tree));
        expect(proportions({ ...tree, treeTrunkLength: 55 })).toBeGreaterThan(proportions(tree));
        expect(proportions({ ...tree, treeTrunkLength: 155 })).toBeLessThan(proportions(tree));
        for (const treeCrown of TREE_CROWNS) {
            expect(layerOutline({ ...tree, treeCrown })).toHaveLength(3);
            expect(layerOutline({ ...tree, treeCrown, treeSideBranches: false })).toHaveLength(1);
        }
    });

    it('exports leafless tree crowns as a single piece and saves their seeded branch settings', () => {
        const tree = { ...shapeLayer('tree'), size: 100, treeLeafless: true, treeTrunkLength: 128, shapeSeed: 818 };
        for (const treeCrown of TREE_CROWNS) {
            const sparse = { ...tree, treeCrown, treeBranchPairs: 3 };
            const dense = { ...tree, treeCrown, treeBranchPairs: 6 };
            const p = parseProject(JSON.stringify(project([dense])));
            expect(p.woods[0].layers[0]).toMatchObject({
                shapeSeed: 818, treeLeafless: true, treeTrunkLength: 128, treeCrown, treeBranchPairs: 6,
            });
            expect(layerOutline(p.woods[0].layers[0])).toEqual(layerOutline(dense));
            expect(layerOutline(dense)).not.toEqual(layerOutline(sparse));
            expect(layerOutline(dense)).not.toEqual(layerOutline({ ...dense, shapeSeed: 8181 }));
            const result = compile(p);
            expect(result.parts).toHaveLength(1);
            expect(result.parts[0]).toHaveLength(1);
            expect(Math.max(result.bounds.w, result.bounds.h)).toBeCloseTo(tree.size, 2);
            expect(svgExport(p, result)).toContain('id="cut"');
        }
    });

    it('keeps ghost faces and flower petal openings over a lower layer', () => {
        const backing = { ...shapeLayer('circle'), size: 125 };
        for (const shape of ['ghost', 'flower'] as const) {
            const layer = shapeLayer(shape);
            const result = compile(project([backing, layer]));
            const openings = layerOutline(layer).filter(path => area(path) < 0);
            expect(openings.length).toBeGreaterThanOrEqual(3);
            expect(result.parts).toHaveLength(1);
            expect(result.parts[0]).toHaveLength(openings.length + 1);
            expect(boolean(result.material, openings.map(solid), 'intersection')).toEqual([]);
        }
    });

    it('changes the petal rings and toggles the face and antennae', () => {
        const rings = [1, 2, 3].map(flowerRings => compile(project([{ ...shapeLayer('flower'), flowerRings }])).parts);
        expect(rings.map(parts => parts.length)).toEqual([1, 1, 1]);
        expect(rings[1][0].length).toBeGreaterThan(rings[0][0].length);
        expect(rings[2][0].length).toBeGreaterThan(rings[1][0].length);
        expect(layerOutline({ ...shapeLayer('ghost'), ghostFace: false })).toHaveLength(1);
        const butterfly = shapeLayer('butterfly');
        expect(layerOutline(butterfly)).not.toEqual(layerOutline({ ...butterfly, butterflyAntennae: false }));
    });

    it('cuts the gingerbread outline as one piece with optional icing details', () => {
        const layer = { ...shapeLayer('gingerbread-man'), size: 95 };
        const decorated = compile(project([layer]));
        expect(decorated.parts).toHaveLength(1);
        expect(decorated.parts[0]).toHaveLength(7);
        const saved = parseProject(JSON.stringify(project([{ ...layer, gingerbreadIcing: false }])));
        const plain = compile(saved);
        expect(plain.parts).toHaveLength(1);
        expect(plain.parts[0]).toHaveLength(1);
        expect(plain.bounds).toEqual(decorated.bounds);
        expect(svgExport(saved, plain)).toContain('id="cut"');
    });

    it.each([3, 4] as const)('saves and cuts a seeded %i-leaf clover as a single piece', cloverLeaflets => {
        const layer = { ...shapeLayer('clover'), shapeSeed: 17, cloverLeaflets };
        const saved = parseProject(JSON.stringify(project([layer])));
        const restored = saved.woods[0].layers[0];
        expect(restored).toMatchObject({ cloverLeaflets, shapeSeed: 17 });
        const outline = layerOutline(layer);
        expect(layerOutline(restored)).toEqual(outline);
        expect(layerOutline({ ...layer, shapeSeed: 818 })).not.toEqual(outline);
        expect(layerOutline({ ...layer, cloverLeaflets: cloverLeaflets === 3 ? 4 : 3 })).not.toEqual(outline);
        const cut = compile(saved);
        expect(cut.parts).toHaveLength(1);
        expect(cut.parts[0]).toHaveLength(1);
    });

    it('keeps Easter Egg dots in connected cut bands and marks them in scoring mode', () => {
        const egg = { ...shapeLayer('egg'), size: 100 };
        const outline = { ...egg, design: 'outlined' as const, pattern: 'easter-egg' as const };
        const saved = parseProject(JSON.stringify(project([outline])));
        const cut = compile(saved);
        expect(cut.parts).toHaveLength(1);
        expect(hasWood(cut.material, 0, -22)).toBe(false);
        expect(hasWood(cut.material, 0, -25)).toBe(true);
        expect(hasWood(cut.material, 0, -37)).toBe(true);

        const turned = compile(project([{ ...outline, patternRotation: 37, patternX: 5, patternY: -9, count: 6 }]));
        expect(turned.parts).toHaveLength(1);
        expect(turned.material).not.toEqual(cut.material);
        const scoring = { ...egg, id: crypto.randomUUID(), design: 'scoring' as const, scoreStyle: 'easter-egg' as const };
        const scored = compile(project([egg, scoring]));
        expect(hasWood(scored.scoreFills.flat(), 0, -22)).toBe(true);
        expect(hasWood(scored.scoreFills.flat(), 0, -25)).toBe(false);
        expect(scored.material).toEqual(compile(project([egg])).material);
    });

    it.each([6, 8])('preserves %i axes of symmetry in a connected Floral Filigree circle', filigreeAxes => {
        const layer = { ...shapeLayer('circle'), size: 110, design: 'outlined' as const, pattern: 'floral-filigree' as const,
            filigreeAxes, filigreeMinFeature: .8, patternSeed: 47 };
        const p = project([layer]);
        const saved = parseProject(JSON.stringify(p));
        const result = compile(saved);
        const { material } = result;
        expect(result.parts).toHaveLength(1);
        const tolerant = offset(material, .012);
        const rotated = transform(material, { x: 0, y: 0, rotation: 360 / filigreeAxes });
        const reflected = material.map(path => [...path].reverse().map(({ X, Y }) => ({ X: -X, Y })));
        expect(boolean(rotated, tolerant, 'difference')).toEqual([]);
        expect(boolean(reflected, tolerant, 'difference')).toEqual([]);
        expect(compile(p).material).toEqual(material);
        expect(compile(project([{ ...layer, patternSeed: 107 }])).material).not.toEqual(material);
        const cutouts = material.filter(path => area(path) < 0).map(solid);
        expect(cutouts.length).toBeGreaterThan(10);
        expect(cutouts.every(path => offset([path], -.39).length > 0)).toBe(true);
    });

    it('smooths short bends in a dense circular Flowering vines layout', () => {
        const cavity = [circle(30.5, 0, 0)];
        const { vines } = foliageLayout(cavity, bounds(cavity), { X: 0, Y: 0 }, {
            count: 30, flowerShare: .30, seed: 0, smoothing: 3.35, clip: line => clipLines([line], cavity),
        });
        const turns = vines.flatMap(({ path }) => path.slice(1, -1).map((b, i) => {
            const a = path[i], c = path[i + 2];
            const incoming = Math.atan2(b.Y - a.Y, b.X - a.X), outgoing = Math.atan2(c.Y - b.Y, c.X - b.X);
            return Math.acos(Math.cos(outgoing - incoming)) * 180 / Math.PI;
        }));
        expect(vines.length).toBeGreaterThan(10);
        expect(Math.max(...turns)).toBeLessThan(28);
    });

    it('fits seeded Flowering vines around a hole and into a concave outline', () => {
        const outer = boolean([rect(-60, -45, 120, 90)], [rect(16, 5, 50, 45)], 'difference');
        const paths = boolean(outer, [circle(9, -17, -10)], 'difference');
        const layer = { ...shapeLayer('svg'), size: 120, paths, design: 'outlined' as const, pattern: 'flowering-vines' as const,
            foliageDensity: 30, foliageFlowers: 36, foliageMinFeature: .7, patternSeed: 91, patternX: 10, patternRotation: 29 };
        const p = project([layer]);
        const saved = parseProject(JSON.stringify(p));
        const cut = compile(saved);
        const bare = compile(project([{ ...layer, pattern: 'none' }]));
        const vines = boolean(cut.material, bare.material, 'difference');
        expect(cut.parts).toHaveLength(1);
        expect(vines.reduce((sum, path) => sum + area(path), 0)).toBeGreaterThan(100);
        expect(hasWood(cut.material, -17, -10)).toBe(false);
        expect(hasWood(cut.material, 40, 20)).toBe(false);
        expect(boolean(cut.material, offset(layerOutline(layer), .005), 'difference')).toEqual([]);
        expect(compile(p).material).toEqual(cut.material);
        expect(compile(project([{ ...layer, patternSeed: 92 }])).material).not.toEqual(cut.material);
        expect(compile(project([{ ...layer, foliageFlowers: 0 }])).material).not.toEqual(cut.material);
        expect(svgExport(saved, cut)).toContain('id="cut"');
    });

    it.each(SHAPES.filter(name => name !== 'svg'))('computes all fills for a %s', shape => {
        for (const pattern of FILL_PATTERNS) {
            const result = compile(project([{ ...shapeLayer(shape), design: 'outlined', pattern }]));
            expect(result.material.length).toBeGreaterThan(0);
            expect(result.material.flat().every(point => Number.isFinite(point.X) && Number.isFinite(point.Y))).toBe(true);
        }
    });

    it.each([
        ['star-and-cross', { tileSize: 22 }],
        ['leaf-veins', { veinPairs: 8, veinMinFeature: .8 }],
        ['truchet', { tileSize: 18, patternSeed: 473 }],
        ['guilloche', { guillocheLobes: 9, guillocheSpacing: 8, guillocheOverlap: 0 }],
        ['floral-filigree', { filigreeAxes: 5, filigreeMinFeature: .65, patternSeed: 47 }],
    ] as const)('joins a rotated %s fill to the rim', (pattern, settings) => {
        const layer = { ...shapeLayer('scalloped-medallion'), size: 110, design: 'outlined' as const,
            pattern, patternRotation: 29, patternX: 6, patternY: -8, ...settings };
        const saved = parseProject(JSON.stringify(project([layer])));
        const result = compile(saved);
        const rim = compile(project([{ ...layer, pattern: 'none' }])).material;
        const fill = boolean(result.material, rim, 'difference');
        expect(result.parts).toHaveLength(1);
        expect(fill.reduce((sum, path) => sum + area(path), 0)).toBeGreaterThan(100);
        expect(boolean(result.material, offset(layerOutline(layer), .005), 'difference')).toEqual([]);
        expect(result.material).toEqual(compile(project([layer])).material);
    });

    it('grows connected scrolls inside a rotated outline and saves their placement', () => {
        const layer = { ...shapeLayer('star'), size: 100, design: 'outlined' as const, pattern: 'branching-scrollwork' as const,
            scrollCount: 14, scrollMinFeature: .8, patternX: 9, patternRotation: 28, patternSeed: 723 };
        const p = project([layer]);
        const result = compile(p);
        const rim = compile(project([{ ...layer, pattern: 'none' }])).material;
        const scrolls = boolean(result.material, rim, 'difference');
        expect(result.parts).toHaveLength(1);
        expect(scrolls.reduce((sum, path) => sum + area(path), 0)).toBeGreaterThan(100);
        expect(boolean(result.material, offset(layerOutline(layer), .005), 'difference')).toEqual([]);
        expect(compile(parseProject(JSON.stringify(p))).material).toEqual(result.material);
        expect(compile(project([{ ...layer, patternSeed: 80 }])).material).not.toEqual(result.material);
    });

    it('gives free scrolls the configured minimum thickness and skips curls that cannot fit', () => {
        const stock = { ...shapeLayer('circle'), size: 100 };
        const curl = { ...stock, id: crypto.randomUUID(), design: 'scoring' as const, scoreStyle: 'branching-scrollwork' as const,
            scrollCount: 1, scrollMinFeature: 1, width: .4 };
        const marks = compile(project([stock, curl])).scoreFills.flat();
        expect(components(marks)).toHaveLength(1);
        // The narrow tube survives erosion just below half its specified width.
        const core = offset(marks, -.47);
        expect(components(core)).toHaveLength(1);
        expect(bounds(core).w).toBeGreaterThan(bounds(marks).w - 4);
        expect(bounds(core).h).toBeGreaterThan(bounds(marks).h - 4);

        const tiny = { ...shapeLayer('circle'), size: 16, border: 2, design: 'outlined' as const };
        const constrained = { ...tiny, pattern: 'branching-scrollwork' as const, scrollMinFeature: 3 };
        expect(compile(project([constrained])).material).toEqual(compile(project([tiny])).material);
    });

    it('joins twisted squares to the star rim and leaves a square opening at the center', () => {
        const layer = { ...shapeLayer('star'), size: 120, points: 5, depth: .46, design: 'outlined' as const,
            pattern: 'twisted-shapes' as const, twistCount: 13, squareTwist: 14 };
        const saved = parseProject(JSON.stringify(project([layer])));
        const result = compile(saved);
        const changed = compile(project([{ ...layer, squareTwist: 22, patternRotation: 11 }]));
        expect(result.parts).toHaveLength(1);
        expect(result.material.length).toBeGreaterThan(10);
        expect(hasWood(result.material, 0, 0)).toBe(false);
        expect(changed.bounds).toEqual(result.bounds);
        expect(changed.parts).toHaveLength(1);
        expect(changed.material).not.toEqual(result.material);
        const legacy = project([]);
        const oldLayer = { ...layer, pattern: 'twisted-squares', twistCount: undefined, squareCount: 13 };
        const migrated = parseProject(JSON.stringify({ ...legacy, woods: [{ ...legacy.woods[0], layers: [oldLayer] }] }));
        expect(compile(migrated).material).toEqual(result.material);
    });

    it('joins twisted star copies and applies their points and inner radius settings', () => {
        const layer = { ...shapeLayer('star'), size: 120, points: 12, depth: .72, design: 'outlined' as const,
            pattern: 'twisted-shapes' as const, twistShape: 'star' as const };
        const original = compile(project([layer]));
        const changed = compile(project([{ ...layer, twistPoints: 9, twistDepth: .62 }]));
        expect(original.parts).toHaveLength(1);
        expect(original.material.length).toBeGreaterThan(20);
        expect(hasWood(original.material, 0, 0)).toBe(false);
        expect(changed.parts).toHaveLength(1);
        expect(changed.material).not.toEqual(original.material);
    });

    it('packs reproducible star motifs into an outline and connects the retained wood', () => {
        const layer = { ...shapeLayer('star'), size: 120, points: 6, design: 'outlined' as const,
            pattern: 'packed-shapes' as const, width: 1.7 };
        const p = project([layer]);
        const packed = compile(p);
        expect(packed.parts).toHaveLength(1);
        expect(packed.material.length).toBeGreaterThan(10);
        expect(packed.material).toEqual(compile(parseProject(JSON.stringify(p))).material);
        const stock = { ...layer, design: 'solid' as const };
        const scoring = { ...layer, id: shapeLayer('star').id, design: 'scoring' as const, scoreStyle: 'packed-shapes' as const };
        const scored = compile(project([stock, scoring]));
        expect(scored.scoreFills.length).toBeGreaterThan(0);
        expect(boolean(scored.scoreFills.flat(), offset(layerOutline(layer), -.005), 'difference')).toEqual([]);
    });

    it('fills all six tips of a narrow star with whole connected motifs', () => {
        const layer = { ...shapeLayer('star'), size: 120, points: 6, depth: .42, design: 'outlined' as const, pattern: 'packed-shapes' as const };
        const result = compile(project([layer]));
        const innerWood = boolean(result.material, offset(layerOutline(layer), -layer.border - .5), 'intersection');
        expect(result.parts).toHaveLength(1);
        for (let tip = 0; tip < 6; tip++) {
            const end = transform([rect(-13, -60, 26, 20)], { x: 0, y: 0, rotation: tip * 60 });
            expect(boolean(innerWood, end, 'intersection').reduce((sum, path) => sum + area(path), 0)).toBeGreaterThan(1);
        }
    });

    it.each(['packed-shapes', 'maze'] as const)('saves and reproduces the seed for %s', pattern => {
        const layer = { ...shapeLayer('circle'), size: 65, design: 'outlined' as const, pattern, minMotifSize: 6, maxMotifSize: 17 };
        const seeded = project([{ ...layer, patternSeed: 3089283884 }]);
        const result = compile(seeded);
        expect(result.material).not.toEqual(compile(project([layer])).material);
        expect(result.parts).toHaveLength(1);
        expect(compile(parseProject(JSON.stringify(seeded))).material).toEqual(result.material);
    });

    it('cuts a connected grid of regular hexagons with an even wall width', () => {
        const layer = { ...shapeLayer('circle'), size: 110, design: 'outlined' as const,
            pattern: 'hexagon-grid' as const, tileSize: 16, width: 2 };
        const result = compile(project([layer]));
        expect(result.parts).toHaveLength(1);
        const centerHole = result.parts[0].slice(1).find(ring => {
            const box = bounds([ring]);
            return Math.abs(box.x + box.w / 2) < .001 && Math.abs(box.y + box.h / 2) < .001;
        });
        expect(centerHole).toHaveLength(6);
        expect(bounds([centerHole!]).h).toBeCloseTo(14);
        expect(hasWood(result.material, 0, 8)).toBe(true);
        expect(hasWood(result.material, 0, 6.9)).toBe(false);
        expect(hasWood(result.material, 0, 9.1)).toBe(false);

        const shifted = project([{ ...layer, patternX: 37, patternY: -31, patternRotation: 23 }]);
        const rotated = compile(shifted);
        expect(rotated.parts).toHaveLength(1);
        expect(rotated.material).not.toEqual(result.material);
        expect(compile(parseProject(JSON.stringify(shifted))).material).toEqual(rotated.material);
    });

    it('keeps a seeded Voronoi fill connected when extended into a rotated leaf', () => {
        const layer = { ...shapeLayer('leaf'), size: 120, design: 'outlined' as const, pattern: 'voronoi' as const,
            patternSeed: 4321, patternX: 17, patternY: -8, patternRotation: 25, voronoiDensity: 24 };
        const p = project([layer]);
        const result = compile(p);
        const denser = compile(project([{ ...layer, voronoiDensity: 56 }]));
        expect(result.parts).toHaveLength(1);
        expect(denser.parts).toHaveLength(1);
        expect(result.material.length).toBeGreaterThan(8);
        expect(denser.material.length).toBeGreaterThan(result.material.length);
        expect(compile(project([{ ...layer, patternSeed: 9876 }])).material).not.toEqual(result.material);
        expect(compile(parseProject(JSON.stringify(p))).material).toEqual(result.material);
    });

    it('packs each motif inside the outline and saves the selected motif and size range', () => {
        const shape = { ...shapeLayer('circle'), size: 65, design: 'outlined' as const, pattern: 'packed-shapes' as const,
            minMotifSize: 6, maxMotifSize: 17 };
        const layouts = PACKED_SHAPES.map(packedShape => {
            const saved = parseProject(JSON.stringify(project([{ ...shape, packedShape }])));
            expect(saved.woods[0].layers[0]).toMatchObject({ packedShape, minMotifSize: 6, maxMotifSize: 17 });
            const result = compile(saved);
            expect(result.parts).toHaveLength(1);
            expect(result.material.length).toBeGreaterThan(2);
            return pathData(result.material);
        });
        expect(new Set(layouts).size).toBe(PACKED_SHAPES.length);
    });

    it('slides packed motifs into nearby gaps and grows them without detaching the ornament', () => {
        const shape = { ...shapeLayer('star'), size: 120, points: 6, depth: .45, design: 'outlined' as const, pattern: 'packed-shapes' as const };
        const result = compile(project([shape]));
        const interior = offset(layerOutline(shape), -shape.border);
        const fill = boolean(result.material, interior, 'intersection');
        expect(result.parts).toHaveLength(1);
        expect(fill.reduce((sum, path) => sum + area(path), 0)).toBeGreaterThan(1670);
    });

    it('obeys an exact diameter and leaves gaps below the minimum unfilled', () => {
        const stock = { ...shapeLayer('circle'), size: 40 };
        const mark = { ...shapeLayer('circle'), size: 12, design: 'scoring' as const, scoreStyle: 'packed-shapes' as const,
            packedShape: 'circle' as const, width: 12 };
        const marks = compile(project([stock, { ...mark, minMotifSize: 9, maxMotifSize: 9 }])).scoreFills.flat();
        expect(marks).toHaveLength(1);
        expect(bounds(marks)).toMatchObject({ w: 9, h: 9 });
        const tooLarge = compile(project([stock, { ...mark, minMotifSize: 14, maxMotifSize: 18 }]));
        expect(tooLarge.scoreFills).toEqual([]);
    });

    it('migrates a saved packed star count to a size range', () => {
        const legacy = project([]);
        const shape = { ...shapeLayer('star'), size: 120, pattern: 'packed-stars', scoreStyle: 'packed-stars', packedStars: 16 };
        const saved = parseProject(JSON.stringify({ ...legacy, woods: [{ ...legacy.woods[0], layers: [shape] }] }));
        expect(saved.woods[0].layers[0]).toMatchObject({ pattern: 'packed-shapes', scoreStyle: 'packed-shapes', maxMotifSize: 33 });
        expect(saved.woods[0].layers[0]).not.toHaveProperty('packedStars');
    });

    it('fills the outline to the rim in both maze styles', () => {
        const layer = { ...shapeLayer('circle'), size: 120, design: 'outlined' as const, pattern: 'maze' as const };
        const interior = offset(layerOutline(layer), -layer.border - 1);
        for (const mazeStyle of ['rectangular', 'circular'] as const) {
            const p = project([{ ...layer, mazeStyle }]);
            const result = compile(p);
            const walls = bounds(boolean(interior, result.material, 'intersection'));
            expect(result.parts).toHaveLength(1);
            expect(result.material.length).toBeGreaterThan(2);
            expect(walls.w).toBeGreaterThan(105);
            expect(walls.h).toBeGreaterThan(105);
            expect(compile(parseProject(JSON.stringify(p))).material).toEqual(result.material);
        }
    });

    it('gives right-angle maze passages junctions and dead ends', () => {
        const layer = { ...shapeLayer('rectangle'), aspect: 1, size: 120, design: 'outlined' as const,
            pattern: 'maze' as const, mazeStyle: 'rectangular' as const, mazeDensity: 5 };
        const { material } = compile(project([layer]));
        const degrees = [];
        for (let x = -42; x <= 42; x += 12) {
            for (let y = -42; y <= 42; y += 12) {
                const sides = [[x - 6, y], [x + 6, y], [x, y - 6], [x, y + 6]];
                degrees.push(sides.filter(([X, Y]) => !hasWood(material, X, Y)).length);
            }
        }
        expect(degrees).toContain(1);
        expect(degrees.some(degree => degree >= 3)).toBe(true);
        expect(material.every(ring => ring.every((point, i) => {
            const next = ring[(i + 1) % ring.length];
            return point.X === next.X || point.Y === next.Y;
        }))).toBe(true);
    });

    it('keeps a concave maze connected when its center moves outside the shape', () => {
        const layer = { ...shapeLayer('star'), size: 120, design: 'outlined' as const, pattern: 'maze' as const };
        for (const mazeStyle of ['rectangular', 'circular'] as const) {
            const centered = compile(project([{ ...layer, mazeStyle }]));
            const moved = compile(project([{ ...layer, mazeStyle, patternX: -300, patternY: 275 }]));
            expect(centered.parts).toHaveLength(1);
            expect(moved.parts).toHaveLength(1);
            expect(moved.bounds).toEqual(centered.bounds);
            expect(moved.material.length).toBeGreaterThan(5);
            expect(moved.material).not.toEqual(centered.material);
        }
    });

    it('opens old labyrinth layers as mazes with their saved style and density', () => {
        const layer = { ...shapeLayer('heart'), design: 'outlined', pattern: 'labyrinth', labyrinthStyle: 'rectangular', labyrinthCourses: 8 };
        const saved = parseProject(JSON.stringify({ ...initial([]), woods: [{ ...woodLayer('Wood'), layers: [layer] }] }));
        expect(saved.woods[0].layers[0]).toMatchObject({ pattern: 'maze', mazeStyle: 'rectangular', mazeDensity: 8 });
        expect(compile(saved).parts).toHaveLength(1);
    });

    it('moves the rays while leaving the outline in place', () => {
        const layer = { ...shapeLayer('circle'), size: 140, design: 'outlined' as const, pattern: 'rays' as const, count: 4 };
        const original = compile(project([layer]));
        const moved = compile(project([{ ...layer, patternX: 8, patternY: 12 }]));
        expect(original.bounds).toEqual(moved.bounds);
        expect(hasWood(original.material, 0, 32)).toBe(true);
        expect(hasWood(moved.material, 0, 32)).toBe(false);
        expect(hasWood(moved.material, 8, 32)).toBe(true);
        expect(moved.parts).toHaveLength(1);
    });

    it('rotates the rays around the saved pattern center without rotating the outline', () => {
        const layer = { ...shapeLayer('circle'), size: 140, design: 'outlined' as const, pattern: 'rays' as const,
            count: 4, patternX: 8, patternY: 12 };
        const original = compile(project([layer]));
        const saved = parseProject(JSON.stringify(project([{ ...layer, patternRotation: 45 }])));
        const rotated = compile(saved);
        expect(rotated.bounds).toEqual(original.bounds);
        expect(rotated.parts).toHaveLength(1);
        expect(hasWood(original.material, 8, 32)).toBe(true);
        expect(hasWood(rotated.material, 8, 32)).toBe(false);
        expect(hasWood(original.material, 22, 26)).toBe(false);
        expect(hasWood(rotated.material, 22, 26)).toBe(true);
    });

    it('extends rotated grid and maze walls to the rim', () => {
        const layer = { ...shapeLayer('rectangle'), size: 120, design: 'outlined' as const,
            patternX: 9, patternY: -12, patternRotation: 34 };
        const box = bounds(layerOutline(layer));
        const inside = offset(layerOutline(layer), -layer.border - 1);
        const fills = [{ pattern: 'grid' }, { pattern: 'maze', mazeStyle: 'rectangular' }, { pattern: 'maze', mazeStyle: 'circular' }] as const;
        for (const fill of fills) {
            const result = compile(project([{ ...layer, ...fill }]));
            const walls = bounds(boolean(inside, result.material, 'intersection'));
            expect(result.parts).toHaveLength(1);
            expect(result.bounds).toEqual(box);
            expect(walls.w).toBeGreaterThan(box.w - 10);
            expect(walls.h).toBeGreaterThan(box.h - 10);
        }
    });
});

describe('scoring designs', () => {
    it('exports each fill pattern as scoring clipped to the shape and the retained wood', () => {
        const stock = { ...shapeLayer('circle'), size: 110 };
        const opening = { ...shapeLayer('circle'), size: 28, design: 'cut' as const };
        const unscored = compile(project([stock, opening]));
        const mark = { ...shapeLayer('circle'), size: 100, x: 16, design: 'scoring' as const,
            patternX: -8, patternY: 10, patternRotation: 28 };
        const scoring = [...FILL_PATTERNS.map(scoreStyle => ({ scoreStyle })), { scoreStyle: 'maze', mazeStyle: 'rectangular' }] as const;
        for (const style of scoring) {
            const saved = parseProject(JSON.stringify(project([stock, opening, { ...mark, ...style }])));
            const result = compile(saved);
            const marks = result.woods[0].scoreFills.flat();
            expect(marks.length).toBeGreaterThan(0);
            expect(result.scores).toEqual([]);
            expect(result.material).toEqual(unscored.material);
            expect(boolean(marks, offset(layerOutline(mark), .005), 'difference')).toEqual([]);
            expect(boolean(marks, offset(unscored.material, .005), 'difference')).toEqual([]);
            expect(svgExport(saved, result)).toContain(`<g id="score-fill"><path d="${pathData(marks)}"`);
        }
    });

    it('uses the scored rays’ width, local center, and rotation', () => {
        const stock = { ...shapeLayer('circle'), size: 140 };
        const mark = { ...shapeLayer('circle'), size: 120, design: 'scoring' as const, scoreStyle: 'rays' as const,
            count: 4, width: 4, patternX: 8, patternY: 12, patternRotation: 45 };
        const marks = compile(project([stock, mark])).scoreFills.flat();
        expect(hasWood(marks, 22, 26)).toBe(true);
        expect(hasWood(marks, 23, 25)).toBe(true);
        expect(hasWood(marks, 24, 24)).toBe(false);
        expect(hasWood(marks, 8, 32)).toBe(false);
    });
    it('clips lower scoring at a Cut layer even across a bridge added later', () => {
        const disk = { ...shapeLayer('circle'), size: 100 };
        const mark = { ...shapeLayer('rectangle'), size: 60, design: 'scoring' as const, scoreStyle: 'solid' as const };
        const line = scoreLayer('svg', [[{ X: -30, Y: 0 }, { X: 30, Y: 0 }]]);
        const cut = { ...shapeLayer('circle'), size: 20, design: 'cut' as const };
        const bridge = { id: 'across-cut', a: { X: -12, Y: 0 }, b: { X: 12, Y: 0 }, width: 2 };
        const result = compile(withBridges(project([disk, mark, line, cut]), [bridge]));
        expect(hasWood(result.material, 0, 0)).toBe(true);
        expect(hasWood(result.scoreFills.flat(), 0, 0)).toBe(false);
        expect(hasWood(result.scoreFills.flat(), 20, 0)).toBe(true);
        expect(result.scores).toHaveLength(2);
        expect(result.scores.flat().every(point => Math.abs(point.X) >= 10)).toBe(true);
    });
    it('exports solid scores as filled paths and uses 2 mm crosshatching by default', () => {
        const stock = { ...shapeLayer('rectangle'), size: 150, aspect: 1 };
        const marking = { ...shapeLayer('rectangle'), size: 40, aspect: 1, design: 'scoring' as const, scoreAngle: 0 };
        const p = project([stock, { ...marking, scoreStyle: 'solid' }]);
        const outlines = compile(project([stock, marking]));
        const solid = compile(p);
        const crosshatch = compile(project([stock, { ...marking, scoreStyle: 'crosshatch' }]));
        expect(outlines.scores).toHaveLength(1);
        expect(solid.scores).toHaveLength(0);
        expect(solid.scoreFills).toHaveLength(1);
        expect(bounds(solid.scoreFills.flat()).w).toBe(40);
        expect(svgExport(p)).toMatch(/<g id="score-fill"><path d="M[^\"]+Z" fill="#0000ff" fill-rule="evenodd" stroke="none"/);
        expect(marking.scoreSpacing).toBe(2);
        expect(crosshatch.scores.length).toBeGreaterThan(30);
        for (const result of [outlines, solid, crosshatch]) {
            expect(result.material).toEqual(compile(project([stock])).material);
            expect(result.scores.flat().every(point => Math.abs(point.X) <= 20.01 && Math.abs(point.Y) <= 20.01)).toBe(true);
        }
        expect(crosshatch.scores.some(line => line[0].Y === line.at(-1)!.Y)).toBe(true);
        expect(crosshatch.scores.some(line => line[0].X === line.at(-1)!.X)).toBe(true);
    });

    it('clips filled scores to wood, keeps holes and respects higher material layers', () => {
        const stock = { ...shapeLayer('circle'), size: 100, design: 'outlined' as const, border: 10 };
        const mark = { ...shapeLayer('circle'), size: 110, design: 'scoring' as const, scoreStyle: 'solid' as const };
        const cover = { ...shapeLayer('rectangle'), size: 20, x: 42 };
        const ring = compile(project([stock, mark]));
        const covered = compile(project([stock, mark, cover]));
        expect(ring.scoreFills[0]).toHaveLength(2);
        expect(hasWood(ring.scoreFills.flat(), 0, 0)).toBe(false);
        expect(hasWood(ring.scoreFills.flat(), 45, 0)).toBe(true);
        expect(hasWood(covered.scoreFills.flat(), 45, 0)).toBe(false);
        expect(hasWood(covered.scoreFills.flat(), 45, 15)).toBe(true);
        expect(hasWood(covered.material, 45, 0)).toBe(true);
        const legacy = { ...project([]), woods: [{ ...woodLayer('Wood'), layers: [stock, { ...mark, scoreStyle: 'area' }] }] };
        expect(compile(parseProject(JSON.stringify(legacy))).scoreFills).toEqual(ring.scoreFills);
    });

    it('clips scoring to retained wood and clears scores covered by higher layers', () => {
        const stock = { ...shapeLayer('circle'), size: 90, design: 'outlined' as const };
        const line = scoreLayer('svg', [[{ X: -70, Y: 0 }, { X: 70, Y: 0 }]]);
        const cover = { ...shapeLayer('rectangle'), size: 45, x: 45 };
        const before = compile(project([stock, line]));
        const after = compile(project([stock, line, cover]));
        expect(before.scores).toHaveLength(2);
        expect(after.scores).toHaveLength(1);
        expect(after.scores[0].every(point => point.X < 0)).toBe(true);
    });
});
