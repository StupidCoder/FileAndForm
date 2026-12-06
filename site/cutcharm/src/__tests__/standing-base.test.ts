import { describe, expect, it } from 'vitest';
import { boolean, bounds, compile, components, cutLayout, pathData, rect, svgExport } from '../geometry';
import { DEFAULT_STAND, initial, parseProject, shapeLayer, woodLayer } from '../model';

function project() {
    const p = initial();
    const middle = woodLayer('Tab stock', [{ ...shapeLayer('circle'), size: 120, design: 'outlined' }]);
    middle.thickness = 2;
    const front = woodLayer('Front', [{ ...shapeLayer('circle'), size: 118 }]);
    front.thickness = 4;
    const base = woodLayer('Base stock');
    base.thickness = 5;
    p.woods.push(middle, front, base);
    return { ...p, hanger: false, stand: { ...DEFAULT_STAND, enabled: true, tabLayer: middle.id, baseLayer: base.id } };
}

describe('standing base', () => {
    it('matches nominal stock dimensions and keeps a base-only sheet out of the upright stack', () => {
        const p = project();
        Object.assign(p.stand, { tabWidth: 10, allowance: -.1, endClearance: .15 });
        const r = compile(parseProject(JSON.stringify(p)));
        expect(r.standError).toBe('');
        expect(r.hanging).toBeNull();
        expect(r.woods).toHaveLength(3);
        expect(r.parts).toHaveLength(1);
        const s = r.stand!;
        expect(bounds(s.slot).w).toBeCloseTo(10.3, 5);
        expect(bounds(s.slot).h).toBeCloseTo(1.9, 5);
        expect(s.zCenter).toBe(4);
        expect(s.slotCenter.Y).toBe(-.5);
        const tenon = [rect(s.tabX - 5, s.seat, 10, 5)];
        expect(boolean(tenon, r.woods[1].material, 'difference')).toEqual([]);
        expect(boolean(tenon, r.woods[0].material, 'intersection')).toEqual([]);
        expect(bounds(s.plate)).toMatchObject({ w: 65, h: 38 });
        const layout = cutLayout(p.woods, r);
        expect(layout.sections).toHaveLength(4);
        const sheet = layout.sections[3];
        expect(components(sheet.material)[0]).toHaveLength(2);
        expect(svgExport(p, r, layout)).toContain(pathData(sheet.material));
    });

    it('lays out the separate plate alongside the upright on the same stock', () => {
        const p = project();
        p.stand.baseLayer = p.stand.tabLayer;
        const r = compile(p);
        const sheet = cutLayout(p.woods, r).sections[1];
        const [upright, base] = components(sheet.material);
        expect(bounds([base[0]]).x - bounds([upright[0]]).x - bounds([upright[0]]).w).toBeCloseTo(10);
        expect(bounds([base[1]]).h).toBe(2);
    });

    it('rejects a slot outside solid plate material, an unattached tab, and hidden stock', () => {
        const p = project();
        p.stand.slotX = 36;
        expect(() => svgExport(p)).toThrow('inside the base');
        p.stand.slotX = 0;
        Object.assign(p.stand, { outline: [rect(-10,-10,20,20), rect(-1,-1,2,2).reverse()] });
        expect(() => svgExport(p)).toThrow('inside the base');
        p.stand.tabOffset = 100;
        expect(() => svgExport(p)).toThrow('under the ornament');
        p.woods[1].visible = false;
        expect(() => svgExport(p)).toThrow('visible material');
    });
});
