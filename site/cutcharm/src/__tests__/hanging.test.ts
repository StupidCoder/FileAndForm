import { describe, expect, it } from 'vitest';
import { boolean, centerOfGravity, circle, compile, cutLayout, pathData, rect, svgExport } from '../geometry';
import { initial, shapeLayer, parseProject, woodLayer } from '../model';
import { perimeter } from '../perimeter';

describe('hanging loop', () => {
    it('defaults to a 2 mm hole and a 2 mm wall', () => {
        expect(initial()).toMatchObject({ hole: 2, rim: 2 });
    });

    it('subtracts offset holes when calculating the center of gravity', () => {
        const material = boolean([rect(0, 0, 20, 10)], [rect(12, 2, 6, 6)], 'difference');
        const center = centerOfGravity(material);
        expect(center.X).toBeCloseTo((200 * 10 - 36 * 15) / 164, 8);
        expect(center.Y).toBeCloseTo(5, 8);
    });

    it('automatically balances asymmetric material and follows changes to bridges', () => {
        const p = initial([
            { ...shapeLayer('circle'), size: 140, design: 'outlined', pattern: 'rays', count: 6 },
            { ...shapeLayer('circle'), size: 53, x: 27 },
        ]);
        const first = compile(p);
        p.woods[0].bridges = [{ id: 'left', a: { X: -68, Y: 2 }, b: { X: -24, Y: 14 }, width: 8 }];
        const second = compile(p);
        expect(second.detachedBridgeIds).toEqual([]);
        for (const result of [first, second]) {
            const { pivot, center, angle } = result.hanging!;
            expect(result.parts).toHaveLength(1);
            expect(pivot.X).toBeGreaterThan(5);
            expect(pivot.X).toBeCloseTo(center.X, 2);
            expect(pivot.Y).toBeLessThan(center.Y);
            expect(Math.abs(angle)).toBeLessThan(.001);
            expect(center).toEqual(centerOfGravity(result.material));
            expect(boolean(result.material, [circle(p.hole * .4, pivot.X, pivot.Y)], 'intersection')).toHaveLength(0);
        }
        expect(second.hanging!.pivot.X).toBeLessThan(first.hanging!.pivot.X - 1);
    });

    it('slides continuously along a flat imported edge', () => {
        const p = initial([{ ...shapeLayer('svg'), size: 100, paths: [rect(-50, -30, 100, 60)] }]);
        const { hanging } = compile(p);
        expect(hanging!.pivot.X).toBeCloseTo(0, 2);
        const track = perimeter(hanging!.track);
        const top = -30 - p.hole / 2;
        for (const X of [-15, -14.5, 20]) {
            const hangerPosition = track.nearest({ X, Y: top });
            const result = compile({ ...p, hangerMode: 'manual', hangerPosition });
            expect(result.hanging!.pivot.X).toBeCloseTo(X, 5);
            expect(result.hanging!.pivot.Y).toBeCloseTo(top, 5);
            expect(result.parts).toHaveLength(1);
        }
    });

    it('balances by stock thickness and keeps the hanging hole clear through the stack', () => {
        const p = initial([{ ...shapeLayer('circle'), size: 120 }]);
        const base = p.woods[0];
        const front = woodLayer('Face', [{ ...shapeLayer('circle'), size: 60, x: 18, y: -46 }]);
        const light = compile({ ...p, woods: [base, { ...front, thickness: 1 }], hangerMode: 'manual', hangerPosition: 0 });
        const heavy = compile({ ...p, woods: [base, { ...front, thickness: 9 }], hangerMode: 'manual', hangerPosition: 0 });
        expect(heavy.parts).toHaveLength(1);
        expect(heavy.hanging!.center.X).toBeGreaterThan(light.hanging!.center.X + 3);
        const { X, Y } = heavy.hanging!.pivot;
        for (const wood of heavy.woods) expect(boolean(wood.material, [circle(p.hole * .4, X, Y)], 'intersection')).toEqual([]);
    });

    it('adds the loop to the chosen middle layer and clears overlapping sheets', () => {
        const back = woodLayer('Back', [{ ...shapeLayer('rectangle'), size: 80, aspect: .6, y: -40 }]);
        const middle = woodLayer('Middle', [{ ...shapeLayer('circle'), size: 120 }]);
        const front = woodLayer('Front', [{ ...shapeLayer('circle'), size: 90, y: -24 }]);
        const p = { ...initial(), woods: [back, middle, front], hangerLayerId: middle.id };
        const before = compile({ ...p, hanger: false });
        const result = compile(parseProject(JSON.stringify(p)));
        expect(result.parts).toHaveLength(1);
        const { pivot, angle } = result.hanging!;
        expect(pivot.Y).toBeCloseTo(-61, 2);
        expect(angle).toBeCloseTo(0, 3);

        const hole = [circle(.4, pivot.X, pivot.Y)];
        const layout = cutLayout(p.woods, result);
        const svg = svgExport(p, result, layout);
        for (const [index, layer] of result.woods.entries()) {
            const original = before.woods[index];
            expect(boolean(layer.material, original.material, 'difference').length > 0).toBe(layer.id === middle.id);
            expect(boolean(layer.material, hole, 'intersection')).toEqual([]);
            expect(svg).toContain(`d="${pathData(layout.sections[index].material)}"`);
        }
        expect(boolean(before.woods[0].material, hole, 'intersection')).not.toEqual([]);
        expect(boolean(before.woods[2].material, hole, 'intersection')).not.toEqual([]);
        expect(compile({ ...p, woods: [front, back, middle] }).hanging!.pivot).toEqual(pivot);
        expect(compile({ ...p, woods: [back, { ...middle, visible: false }, front] }).hanging).toBeNull();
        expect(compile({ ...p, woods: [back, { ...middle, layers: [] }, front] }).hanging).toBeNull();
        expect(() => parseProject(JSON.stringify({ ...p, hangerLayerId: 'missing' }))).toThrow('hanging loop material');
    });

    it('accounts for a large loop on a thin frame when balancing', () => {
        const p = { ...initial([
            { ...shapeLayer('circle'), size: 42, design: 'outlined', pattern: 'rays', border: .5 },
            { ...shapeLayer('rectangle'), size: 12, aspect: .6, x: 8 },
        ]), hole: 15, rim: 10 };
        const { parts, hanging } = compile(p);
        expect(parts).toHaveLength(1);
        const { pivot, center, angle } = hanging!;
        expect(pivot.X).toBeCloseTo(center.X, 2);
        expect(Math.abs(angle)).toBeLessThan(.001);
    });

    it('keeps the outline opening clear when the loop wall is thicker than the rim', () => {
        const egg = { ...shapeLayer('egg'), size: 100, design: 'outlined' as const, pattern: 'easter-egg' as const, border: 1 };
        const p = initial([egg]);
        const cut = compile(p);
        const pivot = cut.hanging!.pivot;
        const intrusion = [rect(pivot.X - .25, -48.9, .5, .4)];
        const outside = [rect(pivot.X - .25, -53.6, .5, .4)];
        expect(cut.parts).toHaveLength(1);
        expect(boolean(cut.material, intrusion, 'intersection')).toEqual([]);
        expect(boolean(cut.material, outside, 'intersection')).not.toEqual([]);
        expect(boolean(cut.material, [circle(.9, pivot.X, pivot.Y)], 'intersection')).toEqual([]);
        expect(svgExport(p, cut)).toContain(`d="${pathData(cut.material)}"`);
    });

    it('places the mass directly below a manually positioned loop at rest', () => {
        const p = { ...initial([{ ...shapeLayer('circle'), size: 140, aspect: .5 }]), hangerMode: 'manual' as const, hangerPosition: .25 };
        const { pivot, center, angle } = compile(p).hanging!;
        const dx = center.X - pivot.X;
        const dy = pivot.Y - center.Y;
        expect(pivot.X).toBeCloseTo(70 + p.hole / 2, 2);
        expect(angle).toBeCloseTo(Math.PI / 2, 3);
        expect(dx * Math.cos(angle) - dy * Math.sin(angle)).toBeCloseTo(0, 6);
        expect(dx * Math.sin(angle) + dy * Math.cos(angle)).toBeLessThan(0);
        expect(compile({ ...p, hanger: false }).hanging).toBeNull();
    });

    it('chooses an elevated attachment when a deep notch prevents an upright hang', () => {
        const paths = [[
            { X: -60, Y: -70 }, { X: -40, Y: -70 }, { X: -40, Y: 55 }, { X: 40, Y: 55 },
            { X: 40, Y: -70 }, { X: 60, Y: -70 }, { X: 60, Y: 70 }, { X: -60, Y: 70 },
        ]];
        const p = initial([{ ...shapeLayer('svg'), size: 140, paths, design: 'outlined' }]);
        const { parts, hanging } = compile(p);
        expect(parts).toHaveLength(1);
        expect(hanging!.pivot.Y).toBeLessThan(hanging!.center.Y);
        expect(Math.abs(hanging!.angle)).toBeGreaterThan(.1);
        expect(Math.abs(hanging!.angle)).toBeLessThan(Math.PI / 4);
    });

    it('validates saved manual positions', () => {
        const edited = { ...initial(), hangerMode: 'manual', hangerPosition: .35 };
        expect(parseProject(JSON.stringify(edited))).toEqual(edited);
        expect(() => parseProject(JSON.stringify({ ...edited, hangerPosition: 2 }))).toThrow('numeric');
        expect(() => parseProject(JSON.stringify({ ...edited, hangerMode: 'unknown' }))).toThrow('settings');
    });
});
