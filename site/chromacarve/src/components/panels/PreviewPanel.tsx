import { useEffect, useRef, useState } from 'react';
import { renderPreviewComposite } from '../../pipeline/composite';
import { outputResolution, previewProject, useProjectStore } from '../../state/store';
import { t } from '../../i18n';
import { NumberField, Panel, Toggle } from '../controls';
import { exportColorPng, exportDepthPng, maxExportTextureSize } from '../../io/exportPng';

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
export function MapCanvases() {
  const project = useProjectStore((s) => s.project);
  const assetVersion = useProjectStore((s) => s.assetVersion);
  const reliefVersion = useProjectStore((s) => s.reliefVersion);
  const { width, height } = outputResolution(previewProject(project).output);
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
      <figure className="preview-tile">
        <figcaption>{t("Depth map")}</figcaption>
        <canvas ref={depthRef} role="img" aria-label={t("Depth map")} className="preview-canvas" />
      </figure>
      <figure className="preview-tile">
        <figcaption>{t("Color map")}</figcaption>
        <canvas ref={colorRef} role="img" aria-label={t("Color map")} className="preview-canvas" />
      </figure>
      <p className="muted map-size">{t("Preview: {width} × {height} px", { width, height })}</p>
    </div>
  );
}

export function PreviewSettings({ lighting = false }: { lighting?: boolean }) {
  const output = useProjectStore(s => s.project.output);
  const update = useProjectStore(s => s.update);
  return <>
    <NumberField label="Preview max depth (mm)" value={output.previewMaxDepthMm} min={.1} step={.5}
      onChange={v => { if (v >= .1) update(p => { p.output.previewMaxDepthMm = v; }); }}/>
    <NumberField label="Preview resolution (px / mm)" value={output.previewPixelsPerMm} min={.1} step={.5}
      onChange={v => { if (v >= .1) update(p => { p.output.previewPixelsPerMm = v; }); }}/>
    {lighting && <Toggle label="Rotate light source" checked={output.rotateLight ?? true}
      onChange={v => update(p => { p.output.rotateLight = v; })}/>}
    <p className="muted">{t('These settings only affect the preview.')}</p>
  </>;
}

export function OutputControls({ webgl, hasArtwork }: { webgl: boolean; hasArtwork: boolean }) {
  const project = useProjectStore(s => s.project);
  const update = useProjectStore(s => s.update);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const { output } = project;
  const res = outputResolution(output);
  const maxTex = webgl ? maxExportTextureSize() : 0;
  const maxDensity = maxTex / Math.max(output.widthMm, output.heightMm);
  const overCap = webgl && Math.max(res.width, res.height) > maxTex;
  const disabled = !webgl || !hasArtwork || downloading;

  async function download(save: typeof exportDepthPng) {
    setDownloading(true); setError('');
    try {
      await save(project);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setDownloading(false);
    }
  }

  return <aside className="relief-sidebar" aria-label={t('Export settings')}>
    <section className="output-fields">
      <h2>{t('Export PNG maps')}</h2>
      <NumberField label="Resolution (px / mm)" value={output.pixelsPerMm} min={.1} step={.5}
        onChange={v => { if (v >= .1) update(p => { p.output.pixelsPerMm = v; }); }}/>
      <dl className="output-summary">
        <div><dt>{t('Relief size')}</dt><dd>{output.widthMm} × {output.heightMm} mm</dd></div>
        <div><dt>{t('Image size')}</dt><dd>{res.width} × {res.height} px</dd></div>
      </dl>
      {overCap && <p className="warn">{t('Use {density} px/mm or less for this size on your device.', {
        density: Math.floor(maxDensity * 100) / 100,
      })}</p>}
      <div className="button-stack">
        <button className="suite-button relief-primary" type="button" disabled={disabled}
          onClick={() => void download(exportDepthPng)}>{t('Download depth PNG (16-bit)')}</button>
        <button className="suite-button" type="button" disabled={disabled}
          onClick={() => void download(exportColorPng)}>{t('Download color PNG')}</button>
      </div>
      <p className="muted">{t('Set the physical size and cutting or printing depth in your fabrication software.')}</p>
      {error && <p className="warn" role="alert">{t(error)}</p>}
    </section>
    <Panel title="Map preview" summary={t('Display depth and resolution')}><PreviewSettings/></Panel>
  </aside>;
}
