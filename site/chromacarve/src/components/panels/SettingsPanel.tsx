import { useMemo, useState, type RefObject } from 'react';
import { t } from '../../i18n';
import { exportColorPng, exportDepthPng, maxExportTextureSize } from '../../io/exportPng';
import { outputResolution, useProjectStore } from '../../state/store';
import { NumberField } from '../controls';
import { BackgroundTab, ForegroundTab, FrameTab } from './PartPanels';

function ProjectTab() {
  const output = useProjectStore((s) => s.project.output);
  const update = useProjectStore((s) => s.update);
  return <div className="tab-body">
    <div className="row">
      <NumberField label="Width (mm)" value={output.widthMm} min={1}
        onChange={(v) => update((p) => void (p.output.widthMm = v))}/>
      <NumberField label="Height (mm)" value={output.heightMm} min={1}
        onChange={(v) => update((p) => void (p.output.heightMm = v))}/>
    </div>
    <p className="muted">{t('Canvas size for the exported depth and color maps.')}</p>
  </div>;
}

function ExportTab({ webgl }: { webgl: boolean }) {
  const output = useProjectStore((s) => s.project.output);
  const update = useProjectStore((s) => s.update);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');
  const res = outputResolution(output);
  const maxTex = useMemo(() => webgl ? maxExportTextureSize() : 0, [webgl]);
  const maxPxPerMm = maxTex / Math.max(output.widthMm, output.heightMm, 1);
  const overCap = webgl && Math.max(res.width, res.height) > maxTex;

  async function download(exportPng: typeof exportDepthPng) {
    setError('');
    setDownloading(true);
    try { await exportPng(useProjectStore.getState().project); }
    catch (error) { setError(error instanceof Error ? error.message : String(error)); }
    finally { setDownloading(false); }
  }

  return <div className="tab-body">
    <NumberField label="Resolution (px / mm)" value={output.pixelsPerMm} min={0.1}
      max={webgl ? maxPxPerMm : undefined} step={0.5}
      onChange={(v) => update((p) => void (p.output.pixelsPerMm = v))}/>
    <p className={overCap ? 'warn' : 'muted'}>{t('Output: {width} × {height} px', res)}</p>
    {overCap && <p className="warn">{t('Export resolution will be capped at {limit} px on the longest side.', { limit: maxTex })}</p>}
    <div className="button-stack">
      <button type="button" onClick={() => void download(exportDepthPng)} disabled={!webgl || downloading}>{t('Download depth PNG (16-bit)')}</button>
      <button type="button" onClick={() => void download(exportColorPng)} disabled={!webgl || downloading}>{t('Download color PNG')}</button>
    </div>
    {error && <p className="warn" role="alert">{t(error)}</p>}
    <p className="muted">{t('Project JSON stores settings. Reopen any referenced images or models after loading a project.')}</p>
  </div>;
}

const tabs = [
  { id: 'project', label: 'Project' },
  { id: 'foreground', label: 'Foreground' },
  { id: 'background', label: 'Background' },
  { id: 'frame', label: 'Frame' },
  { id: 'export', label: 'Export' },
] as const;
export type EditorTab = typeof tabs[number]['id'];

export function SettingsPanel({ active, onSelect, panelRef, webgl }: {
  active: EditorTab;
  onSelect: (tab: EditorTab) => void;
  panelRef: RefObject<HTMLElement | null>;
  webgl: boolean;
}) {
  return <aside className="relief-panel relief-settings" ref={panelRef} aria-label={t('Relief settings')}>
    <div className="tab-bar" role="tablist" aria-label={t('Relief settings')} onKeyDown={event => {
      const index = tabs.findIndex(tab => tab.id === active);
      const next = event.key === 'ArrowLeft' ? (index + tabs.length - 1) % tabs.length :
        event.key === 'ArrowRight' ? (index + 1) % tabs.length :
        event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : -1;
      if (next === -1) return;
      event.preventDefault();
      onSelect(tabs[next].id);
      document.getElementById(`relief-tab-${tabs[next].id}`)?.focus();
    }}>
      {tabs.map(({ id, label }) => <button key={id} type="button" role="tab" id={`relief-tab-${id}`}
        aria-selected={id === active} aria-controls="relief-settings-panel" tabIndex={id === active ? 0 : -1}
        className="tab" onClick={() => onSelect(id)}>{t(label)}</button>)}
    </div>
    <div className="relief-panel-body" role="tabpanel" id="relief-settings-panel" aria-labelledby={`relief-tab-${active}`} key={active}>
      {active === 'project' && <ProjectTab/>}
      {active === 'foreground' && <ForegroundTab/>}
      {active === 'background' && <BackgroundTab/>}
      {active === 'frame' && <FrameTab/>}
      {active === 'export' && <ExportTab webgl={webgl}/>}
    </div>
  </aside>;
}
