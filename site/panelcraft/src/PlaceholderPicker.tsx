import {useState} from 'react';
import {ImportDialog} from '../../shared/ImportDialog';
import {PickerStrip} from '../../shared/PickerStrip';
import '../../shared/model-selector.css';
import '../../shared/shape-picker.css';
import {t} from './i18n';
import {makePlaceholder, type Part} from './model';
import {metricPreset, PlaceholderFields} from './PlaceholderFields';
import {PlaceholderOrbit} from './Views';

const shapes = [
  {id: 'box', label: 'Box', path: 'm3 7 9-4.5L21 7l-9 4.5zM3 7v9.5l9 5 9-5V7m-9 4.5v10'},
  {id: 'cylinder', label: 'Cylinder', path: 'M20 6a8 3.5 0 1 1-16 0 8 3.5 0 1 1 16 0zM4 6v12a8 3.5 0 0 0 16 0V6'},
  {id: 'screw', label: 'Screw', path: 'M6 3h12v5H6zM9 8v11l3 2 3-2V8M9 11l6 2m-6 2 6 2'},
  {id: 'dowel', label: 'Dowel', path: 'M16.5 5a4.5 2 0 1 1-9 0 4.5 2 0 1 1 9 0zm-9 0v14a4.5 2 0 0 0 9 0V5'},
  {id: 'nut', label: 'Hex nut', path: 'M8 4h8l5 8-5 8H8l-5-8zM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0z'},
] as const;

export function PlaceholderPicker({close, add}: {
  close: () => void;
  add: (part: Part) => void;
}) {
  const [part, setPart] = useState<Part>();
  const selected = part?.fastener ?? part?.kind;
  return <ImportDialog title={t('Add placeholder')} fileName="" closeLabel={t('Close')} onClose={close}
    className="model-picker-dialog shape-picker-dialog placeholder-picker"
    body={<div className="model-picker-body">
      <div className="model-source-controls"><div className="model-source-panel">
        <PickerStrip selected={selected} choices={shapes.map(({id, label, path}) => ({
          id, label: t(label), select: () => {
            if (id === selected) return;
            const next = makePlaceholder(id, null);
            setPart({...next, ...metricPreset(next, 3), cutPanels: true, cutClearance: 0.2});
          },
          preview: <svg className="shape-card-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>,
        }))} previous={t('Previous options')} next={t('More options')} />
      </div></div>
      <div className="model-picker-workspace">
        <div className="model-picker-pane">
          <figure>
            <figcaption>{t('3D preview')}</figcaption>
            {part ? <PlaceholderOrbit part={part} /> : <div className="bitmap-sheet">
              <p className="hint">{t('Choose a shape to preview it here.')}</p>
            </div>}
          </figure>
        </div>
        <div className="model-picker-inspector">
          {part && <div className="model-parameters">
            <PlaceholderFields key={part.id} part={part} presets edit={patch => setPart({...part, ...patch})} />
          </div>}
        </div>
      </div>
    </div>}
    footer={<div>
      <button type="button" className="suite-button" onClick={close}>{t('Cancel')}</button>
      <button type="button" className="suite-button model-picker-apply" disabled={!part}
        onClick={() => part && add(part)}>{t('Add to scene')}</button>
    </div>} />;
}
