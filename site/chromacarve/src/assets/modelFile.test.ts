import { describe, expect, it, vi } from 'vitest';
import { parseModelFile } from '../../../shared/model-file';
import { getModelInput, loadModelFile } from './assetStore';
import { animatedModelFile } from '../../../shared/__tests__/fixtures/animated-model';

describe('shared model imports', () => {
  it('keeps GLB pose sampling and disposal independent between imports', async () => {
    const file = animatedModelFile();
    const relief = await parseModelFile(file);
    const preview = await parseModelFile(file);
    const original = relief.sample(0, 1);
    expect(original.geometry.boundingBox!.max.x).toBeCloseTo(1.5);
    expect(preview.sample(0, 0).geometry.boundingBox!.max.x).toBeCloseTo(0.5);
    preview.dispose();
    expect(relief.sample(0, 1)).toBe(original);
    relief.dispose();
  });

  it('keeps the original source and its material files when replacement fails', async () => {
    const file = animatedModelFile();
    const materialFiles = [new File([''], 'embedded-material.mtl')];
    await loadModelFile(file, materialFiles);
    const loaded = getModelInput(file.name)!;
    expect(loaded.file).toBe(file);
    expect(loaded.materialFiles).toBe(materialFiles);
    await expect(loadModelFile(new File([''], file.name))).rejects.toThrow('valid GLB');
    expect(getModelInput(file.name)).toBe(loaded);
  });

  it('rejects unsupported formats', async () => {
    await expect(parseModelFile(new File([''], 'model.txt'))).rejects.toThrow('GLB, STL or OBJ');
  });

  it('accepts GLBs up to 512 MB and rejects larger files before reading them', async () => {
    const file = animatedModelFile();
    const size = vi.spyOn(file, 'size', 'get').mockReturnValue(512 * 1024 * 1024);
    const model = await parseModelFile(file);
    model.dispose();

    size.mockReturnValue(512 * 1024 * 1024 + 1);
    const read = vi.spyOn(file, 'arrayBuffer');
    await expect(parseModelFile(file)).rejects.toThrow('Choose a GLB up to 512 MB.');
    expect(read).not.toHaveBeenCalled();
  });
});
