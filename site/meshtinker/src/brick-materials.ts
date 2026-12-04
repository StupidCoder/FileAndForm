import { Color, SRGBColorSpace, type Material, type Texture } from 'three';
import type { BrickMaterialSample } from './brickify';

export function sampleBrickMaterials(materials: Material[], limit = 256): BrickMaterialSample[] {
  const images = new Map<Texture, BrickMaterialSample['map']>();
  function readTexture(texture: Texture): BrickMaterialSample['map'] {
    if (images.has(texture)) return images.get(texture);
    const image = texture.image;
    if (!image?.width || !image.height) return undefined;
    const scale = Math.min(1, limit / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    const width = canvas.width = Math.max(1, Math.round(image.width * scale));
    const height = canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    let map: BrickMaterialSample['map'];
    try {
      if (context) {
        if (image.data instanceof Uint8Array || image.data instanceof Uint8ClampedArray) {
          if (image.data.length !== image.width * image.height * 4) return undefined;
          const source = document.createElement('canvas');
          source.width = image.width;
          source.height = image.height;
          source.getContext('2d')?.putImageData(new ImageData(Uint8ClampedArray.from(image.data), image.width, image.height), 0, 0);
          context.drawImage(source, 0, 0, width, height);
        } else context.drawImage(image, 0, 0, width, height);
        if (texture.matrixAutoUpdate) texture.updateMatrix();
        map = { pixels: context.getImageData(0, 0, width, height).data, width, height, channel: texture.channel,
          matrix: texture.matrix.toArray(), wrapS: texture.wrapS, wrapT: texture.wrapT, flipY: texture.flipY,
          srgb: texture.colorSpace === SRGBColorSpace };
      }
    } catch { /* The base color still works with a texture the canvas cannot read. */ }
    images.set(texture, map);
    return map;
  }

  return materials.map(material => {
    const source = material as Material & { color?: Color; map?: Texture | null; vertexColors?: boolean };
    return {
      color: source.color ? [source.color.r, source.color.g, source.color.b] : [1, 1, 1],
      vertexColors: source.vertexColors ?? false,
      map: source.map ? readTexture(source.map) : undefined,
    };
  });
}
