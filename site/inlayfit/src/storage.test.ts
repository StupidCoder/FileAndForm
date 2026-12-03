import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { shapeLayer } from '../../cutcharm/src/model';
import { newProject } from './model';
import { restoreInlay, saveInlay } from './storage';

it('restores a working copy larger than the CutCharm project file limit', async () => {
  const project = newProject();
  const outline = Array.from({ length: 10_000 }, (_, i) => {
    const theta = i / 10_000 * Math.PI * 2;
    return { X: 25 * Math.cos(theta), Y: 25 * Math.sin(theta) };
  });
  project.regions = Array.from({ length: 5 }, () => ({
    shape: { ...shapeLayer('svg'), paths: [outline] },
    stockId: project.stocks[0].id,
    grain: 0, stockX: 50, stockY: 50,
  }));
  expect(JSON.stringify(project).length).toBeGreaterThan(2e6);
  await saveInlay(project, []);
  const recovered = await restoreInlay();
  expect(recovered.projectInvalid).toBe(false);
  expect(recovered.project?.regions).toHaveLength(5);
  expect(recovered.project?.regions[0].shape.paths?.[0]).toHaveLength(10_000);
});
