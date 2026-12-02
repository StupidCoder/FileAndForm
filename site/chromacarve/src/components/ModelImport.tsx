import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { ImportDialog } from '../../../shared/ImportDialog';
import type { ModelView } from '../../../shared/ModelPreview';
import type { BitmapPixels } from '../../../shared/bitmap-pixels';
import { getSourceModel, loadModelFile } from '../assets/assetStore';
import { t } from '../i18n';
import type { ModelSettings } from '../state/store';
import { Slider } from './controls';

const ModelPreview = lazy(() => import('../../../shared/ModelPreview'));
export type ModelInput = { file: File; materialFiles?: File[] };

type ImportSettings = Pick<ModelSettings, 'rotationQuat' | 'scale' | 'roll' | 'animationIndex' |
  'animationTime' | 'smoothGeometry' | 'smoothingSegments' | 'smoothingStrength' | 'assetRef' | 'source' | 'useModelColors'>;

export function ModelImport({ input, model, aspect, onImport, onClose }: {
  input: ModelInput;
  model: ModelSettings;
  aspect: number;
  onImport: (settings: ImportSettings) => void;
  onClose: () => void;
}) {
  const reattach = model.source === 'obj' && model.assetRef === input.file.name;
  const [scale, setScale] = useState(reattach ? model.scale : 1);
  const [roll, setRoll] = useState(reattach ? model.roll ?? 0 : 0);
  const [result, setResult] = useState<{ pixels: BitmapPixels; view: ModelView }>();
  const [pending, setPending] = useState(true);
  const [error, setError] = useState('');
  const request = useRef<AbortController>(undefined);
  const [importing, setImporting] = useState(false);
  const output = useRef<HTMLCanvasElement>(null);
  const initialView = reattach ? {
    direction: new Vector3(0, 0, 1).applyQuaternion(new Quaternion(...model.rotationQuat)),
    pose: { index: model.animationIndex ?? -1, seconds: model.animationTime ?? 0 },
    smoothing: { enabled: model.smoothGeometry ?? false, segments: model.smoothingSegments ?? 4, strength: model.smoothingStrength ?? 1 },
  } : undefined;
  const width = Math.max(1, Math.round(420 * Math.min(1, aspect)));
  const height = Math.max(1, Math.round(420 / Math.max(1, aspect)));

  const onPending = useCallback(() => setPending(true), []);
  const onError = useCallback((message: string) => {
    setError(message);
    if (message) setPending(false);
  }, []);
  const onPixels = useCallback((pixels: BitmapPixels, view: ModelView) => {
    setError('');
    setResult({ pixels, view });
    setPending(false);
  }, []);

  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    const canvas = output.current;
    const context = canvas?.getContext('2d');
    if (!result || !canvas || !context) return;
    const { width: w, height: h, data } = result.pixels;
    const bitmap = document.createElement('canvas');
    bitmap.width = w;
    bitmap.height = h;
    bitmap.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(data), w, h), 0, 0);
    const size = Math.min(width, height) * scale;
    context.clearRect(0, 0, width, height);
    context.save();
    context.translate(width / 2, height / 2);
    context.rotate(roll * Math.PI / 180);
    context.drawImage(bitmap, -size / 2, -size / 2, size, size);
    context.restore();
  }, [result, width, height, scale, roll]);

  async function apply() {
    if (!result || pending || error || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setImporting(true);
    try {
      const { view } = result;
      const assetRef = await loadModelFile(input.file, view.materialFiles, controller.signal);
      const quat = new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(view.direction, new Vector3(), new Vector3(0, 1, 0)));
      quat.multiply(new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), roll * Math.PI / 180));
      onImport({ source: 'obj', assetRef, rotationQuat: [quat.x, quat.y, quat.z, quat.w], scale, roll,
        animationIndex: view.pose.index, animationTime: view.pose.seconds,
        smoothGeometry: view.smoothing.enabled, smoothingSegments: view.smoothing.segments, smoothingStrength: view.smoothing.strength,
        useModelColors: reattach && model.useModelColors !== undefined ? model.useModelColors : !!getSourceModel(assetRef)?.hasModelColors });
    } catch (error) {
      if (!controller.signal.aborted) {
        setError(error instanceof Error ? error.message : String(error));
        setImporting(false);
      }
    } finally { request.current = undefined; }
  }

  return <ImportDialog title={t('Import 3D model')} fileName={input.file.name} closeLabel={t('Close')} onClose={onClose}
    source={<Suspense fallback={<p role="status">{t('Opening model…')}</p>}>
      <ModelPreview file={input.file} materialFiles={input.materialFiles} initialView={initialView}
        onPixels={onPixels} onPending={onPending} onError={onError} t={t}/>
    </Suspense>}
    output={<figure>
      <figcaption>{t('Color preview')}</figcaption>
      <div className="bitmap-sheet relief-import-sheet" aria-busy={pending}>
        <canvas ref={output} width={width} height={height} role="img" aria-label={t('Projected color')}/>
      </div>
    </figure>}
    settings={<div className="relief-import-controls">
      <Slider label="Scale" value={scale} min={.1} max={5} step={.05} onChange={setScale}/>
      <Slider label="Roll" value={roll} min={-180} max={180} step={1} format={v => `${v}°`} onChange={setRoll}/>
      <p className="muted">{t('The editor applies these settings to both maps.')}</p>
    </div>}
    footer={<>
      <p aria-live="polite">{t(error || (importing ? 'Opening model…' : pending ? 'Updating preview…' : ''))}</p>
      <div>
        <button type="button" className="suite-button" onClick={onClose}>{t('Cancel')}</button>
        <button type="button" className="suite-button" disabled={!result || pending || importing || !!error}
          onClick={() => void apply()}>{t('Use model')}</button>
      </div>
    </>}/>
}
