import { getImageAsset } from '../../assets/assetStore';
import { t } from '../../i18n';
import { useProjectStore } from '../../state/store';
import { NumberField, Panel } from '../controls';
import { BackgroundControls, describeModel, ForegroundControls, FrameControls } from './PartPanels';

export type ReliefPart = 'foreground' | 'background' | 'frame';

export function SettingsPanel({ part, onSelect }: {
  part: ReliefPart; onSelect: (part: ReliefPart) => void;
}) {
  const { foreground, background, border, output } = useProjectStore(s => s.project);
  const update = useProjectStore(s => s.update);
  useProjectStore(s => s.assetVersion);
  const backgroundSource = background.type === 'solid' ? t('Color or material') :
    background.type === 'model' ? describeModel(background.model) :
      getImageAsset(background.image.assetRef) ? background.image.assetRef :
        t(background.image.assetRef ? 'Image needs reopening' : 'No image selected');
  const parts: { id: ReliefPart; label: string; summary: string; enabled: boolean }[] = [
    { id: 'foreground', label: 'Foreground', summary: describeModel(foreground.model), enabled: foreground.enabled },
    { id: 'background', label: 'Background', summary: backgroundSource ?? '', enabled: background.enabled },
    { id: 'frame', label: 'Frame', summary: t('{width} mm wide', { width: border.widthMm }), enabled: border.enabled },
  ];

  return <aside className="relief-sidebar" aria-label={t('Relief settings')}>
    <Panel title="Relief size" summary={`${output.widthMm} × ${output.heightMm} mm`}>
      <div className="row">
        <NumberField label="Width (mm)" value={output.widthMm} min={1} onChange={v => { if (v >= 1) update(p => { p.output.widthMm = v; }); }}/>
        <NumberField label="Height (mm)" value={output.heightMm} min={1} onChange={v => { if (v >= 1) update(p => { p.output.heightMm = v; }); }}/>
      </div>
    </Panel>
    <section className="relief-parts" aria-labelledby="relief-parts">
      <h2 id="relief-parts">{t('Relief parts')}</h2>
      <div className="part-list" role="group" aria-labelledby="relief-parts">
        {parts.map(({ id, label, summary, enabled }) => <button key={id} type="button" className="part-choice"
          id={`relief-part-${id}`} aria-pressed={part === id} aria-controls="relief-part-controls"
          aria-label={t(label)} aria-describedby={`relief-summary-${id}`} onClick={() => onSelect(id)}>
          <span>{t(label)}</span>
          <span className="part-summary" id={`relief-summary-${id}`} title={enabled ? summary : undefined}>{enabled ? summary : t('Off')}</span>
        </button>)}
      </div>
      <div id="relief-part-controls" role="region" aria-labelledby={`relief-part-${part}`}>
        {part === 'foreground' && <ForegroundControls/>}
        {part === 'background' && <BackgroundControls/>}
        {part === 'frame' && <FrameControls/>}
      </div>
    </section>
  </aside>;
}
