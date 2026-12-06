import { renderBand, type AtlasBand } from './surface-atlas';

self.onmessage = ({ data }: MessageEvent<AtlasBand>) => {
  let last = 0;
  const pixels = renderBand(data, fraction => {
    if (fraction - last < .02) return;
    last = fraction;
    self.postMessage(fraction);
  });
  self.postMessage(pixels, { transfer: [pixels.buffer] });
};
