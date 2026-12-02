import{it,expect}from'vitest';
import{textPaths}from'../import';
import{bounds,boolean,circle}from'../geometry';
it('creates outlined lettering with real holes',()=>{const ps=textPaths('O');expect(ps.length).toBe(2);expect(boolean(ps,[circle(.3)],'intersection')).toHaveLength(0);expect(bounds(ps).w).toBeGreaterThan(1);});
it('creates actual open stroke text rather than thin outlines',()=>{const ps=textPaths('TEST 123',true);expect(ps.length).toBeGreaterThan(7);expect(ps.every(p=>p.length>=2)).toBe(true);expect(()=>textPaths('Ä',true)).toThrow('supports');});
