import {ImportDialog} from '../../shared/ImportDialog';
import {PickerStrip} from '../../shared/PickerStrip';
import '../../shared/model-selector.css';
import '../../shared/shape-picker.css';
import {t} from './i18n';

const shapes = [
  {id: 'box', label: 'Box', path: 'm3 7 9-4.5L21 7l-9 4.5zM3 7v9.5l9 5 9-5V7m-9 4.5v10'},
  {id: 'cylinder', label: 'Cylinder', path: 'M20 6a8 3.5 0 1 1-16 0 8 3.5 0 1 1 16 0zM4 6v12a8 3.5 0 0 0 16 0V6'},
] as const;

export function PlaceholderPicker({close, add}: {
  close: () => void;
  add: (shape: typeof shapes[number]['id']) => void;
}) {
  return <ImportDialog title={t('Add placeholder')} fileName="" closeLabel={t('Close')} onClose={close}
    className="model-picker-dialog shape-picker-dialog placeholder-picker"
    body={<div className="model-source-panel">
      <PickerStrip choices={shapes.map(({id, label, path}) => ({
        id, label: t(label), select: () => add(id),
        preview: <svg className="shape-card-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>,
      }))} previous={t('Previous options')} next={t('More options')} />
    </div>} />;
}
