import { useEffect, useRef } from 'react';
import { renderPreviewComposite } from '../../pipeline/composite';
import { outputResolution, previewProject, useProjectStore } from '../../state/store';
import { t } from '../../i18n';
import { NumberField, Toggle } from '../controls';

/** Write composite color (rgba float, bottom-up) into a top-down ImageData. */
function drawColor(ctx: CanvasRenderingContext2D, buf: Float32Array, w: number, h: number) {
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const src = (h - 1 - y) * w * 4;
    const dst = y * w * 4;
    for (let x = 0; x < w * 4; x++) {
      img.data[dst + x] = Math.round(Math.min(1, Math.max(0, buf[src + x])) * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** Write composite depth (r = depth) as normalized grayscale. */
function drawDepth(
  ctx: CanvasRenderingContext2D,
  buf: Float32Array,
  w: number,
  h: number,
  displayMax: number,
) {
  const img = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const srcRow = (h - 1 - y) * w * 4;
    const dstRow = y * w * 4;
    for (let x = 0; x < w; x++) {
      const depth = buf[srcRow + x * 4];
      const g = Math.round(Math.min(1, Math.max(0, depth / displayMax)) * 255);
      const d = dstRow + x * 4;
      img.data[d] = g;
      img.data[d + 1] = g;
      img.data[d + 2] = g;
      img.data[d + 3] = 255; // depth map is fully opaque
    }
  }
  ctx.putImageData(img, 0, 0);
}

/** The Depth + Color map canvases, redrawn from the preview composite. */
function MapCanvases() {
  const project = useProjectStore((s) => s.project);
  const assetVersion = useProjectStore((s) => s.assetVersion);
  const reliefVersion = useProjectStore((s) => s.reliefVersion);
  const depthRef = useRef<HTMLCanvasElement>(null);
  const colorRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const { depth, color, width: w, height: h, displayMax } = renderPreviewComposite(project);

    const depthCanvas = depthRef.current;
    const colorCanvas = colorRef.current;
    if (depthCanvas && (depthCanvas.width !== w || depthCanvas.height !== h)) {
      depthCanvas.width = w;
      depthCanvas.height = h;
    }
    if (colorCanvas && (colorCanvas.width !== w || colorCanvas.height !== h)) {
      colorCanvas.width = w;
      colorCanvas.height = h;
    }

    const depthCtx = depthCanvas?.getContext('2d');
    if (depthCtx) drawDepth(depthCtx, depth, w, h, displayMax);
    const colorCtx = colorCanvas?.getContext('2d');
    if (colorCtx) drawColor(colorCtx, color, w, h);
  }, [project, assetVersion, reliefVersion]);

  return (
    <div className="map-grid">
      <div className="preview-tile">
        <div className="preview-label">{t("Depth map")}</div>
        <canvas ref={depthRef} role="img" aria-label={t("Depth map")} className="preview-canvas" />
      </div>
      <div className="preview-tile">
        <div className="preview-label">{t("Color map")}</div>
        <canvas ref={colorRef} role="img" aria-label={t("Color map")} className="preview-canvas" />
      </div>
    </div>
  );
}

export function PreviewPanel({ showMaps }: { showMaps: boolean }) {
  const project = useProjectStore((s) => s.project);
  const output = project.output;
  const update = useProjectStore((s) => s.update);
  const res = outputResolution(previewProject(project).output);

  return <aside className="relief-panel relief-maps" aria-label={t('Preview maps')}>
    <h2>{t('Preview maps')}</h2>
    <div className="relief-panel-body">
      <div className="tab-body">
        <NumberField label="Preview max depth (mm)" value={output.previewMaxDepthMm} min={0.1} step={0.5}
          onChange={(v) => update((p) => void (p.output.previewMaxDepthMm = v))}/>
        <NumberField label="Preview resolution (px / mm)" value={output.previewPixelsPerMm} min={1} step={1}
          onChange={(v) => update((p) => void (p.output.previewPixelsPerMm = v))}/>
        <p className="muted">{t('Preview: {width} × {height} px', res)}</p>
        <Toggle label="Rotate light source" checked={output.rotateLight ?? true}
          onChange={(v) => update((p) => void (p.output.rotateLight = v))}/>
        {showMaps && <MapCanvases/>}
      </div>
    </div>
  </aside>;
}
