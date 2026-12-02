import { lazy, Suspense, useCallback, useState } from 'react';
import { Quaternion, Vector3 } from 'three';
import { ImportDialog } from '../../shared/ImportDialog';
import type { ModelView } from '../../shared/ModelPreview';
import { cameraQuaternion } from '../../shared/model-preview';
import { DEFAULT_SLICE_SETUP } from './geometry/types';
import { t } from './i18n';
import type { SlicesDocument } from './storage';
import { importSlicesModel, useSlicesStore } from './store';

const ModelPreview = lazy(() => import('../../shared/ModelPreview'));
const webglMessage = 'Model import needs WebGL. You can still import a bitmap.';

export type SliceInputFile = { file: File; materialFiles?: File[]; editing?: SlicesDocument };

export function SliceImport({ input, thickness, minimumFeatureMm, onApply, onClose }: {
  input: SliceInputFile;
  thickness: number;
  minimumFeatureMm?: number;
  onApply: () => void;
  onClose: () => void;
}) {
  const { file, materialFiles, editing } = input;
  const setup = editing?.setup ?? { ...DEFAULT_SLICE_SETUP, thicknessMm: thickness, minimumFeatureMm };
  const [selection, setSelection] = useState<ModelView>();
  const [projecting, setProjecting] = useState(true);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const fallback = error === webglMessage;
  const initialView = {
    direction: editing ? new Vector3(0, 0, 1).applyQuaternion(new Quaternion(...editing.viewQuaternion)) :
      new Vector3(1, .6, 1.3).normalize(),
    pose: { index: editing?.pose.animationIndex ?? -1, seconds: editing?.pose.animationTime ?? 0 },
    smoothing: editing?.smoothing ?? { enabled: false, segments: 4, strength: 1 },
  };
  const onPending = useCallback(() => setProjecting(true), []);
  const onError = useCallback((message: string) => {
    setError(message);
    if (message) setProjecting(false);
  }, []);
  const onPixels = useCallback((_: unknown, view: ModelView) => {
    setError('');
    setSelection(view);
    setProjecting(false);
  }, []);

  const canApply = !importing && (fallback || (!!selection && !projecting && !error));
  async function apply() {
    if (!canApply) return;
    setImporting(true);
    await importSlicesModel(file, selection?.materialFiles ?? materialFiles, {
      pose: selection ? { animationIndex: selection.pose.index, animationTime: selection.pose.seconds } : editing?.pose,
      setup,
      viewQuaternion: selection ? cameraQuaternion(selection.direction) : editing?.viewQuaternion,
      smoothing: selection?.smoothing ?? editing?.smoothing,
      editing,
    });
    const error = useSlicesStore.getState().error;
    if (error) {
      setError(error);
      setImporting(false);
    } else onApply();
  }

  return <ImportDialog title={t('Import 3D model')} fileName={file.name} closeLabel={t('Close')}
    onClose={() => { if (!importing) onClose(); }}
    source={<Suspense fallback={<p role="status">{t('Opening model…')}</p>}>
      <ModelPreview file={file} materialFiles={materialFiles} initialView={initialView}
        onPixels={onPixels} onPending={onPending} onError={onError} t={t}/>
    </Suspense>}
    footer={<>
      <p aria-live="polite">{t(fallback ? '3D preview needs WebGL. You can still generate cross-sections.' :
        error || (importing ? 'Opening model…' : projecting ? 'Updating preview…' : ''))}</p>
      <div>
        <button type="button" className="suite-button" disabled={importing} onClick={onClose}>{t('Cancel')}</button>
        <button type="button" className="suite-button" disabled={!canApply} onClick={() => void apply()}>{t('Use model')}</button>
      </div>
    </>}/>
}
