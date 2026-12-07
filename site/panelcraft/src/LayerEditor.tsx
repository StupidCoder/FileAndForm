import {SidebarSection} from './SidebarSection';
import {deletionBlock, deletePart} from './sceneParts';
import {useState} from 'react';
import {NumberField} from '../../shared/NumberField';
import {t} from './i18n';
import {arrangeLayers, orderedLayers, type PanelLayer, type StackPattern} from './layers';
import {appendPanelLayer, type Project, type Part, type Scene} from './model';

export function LayerEditor({
  project,
  editPanel,
  model,
  stack,
  selected,
  change,
  select,
}: {
  project: Project;
  model: Scene;
  editPanel?: (id: string) => void;
  stack: Part;
  selected: Part;
  change: (project: Project) => void;
  select: (id: string) => void;
}) {
  const [picked, setPicked] = useState(0);
  const pattern = stack.stack!;
  const layers = orderedLayers(project, stack.id);
  const backing = layers[0];
  const layer = layers.find((p) => p.id === selected.id) ?? backing;
  const config = layer.layer!;
  const index = layers.indexOf(layer);
  const centerIndex = Math.min(picked, pattern.centers.length - 1);
  const center = pattern.centers[centerIndex];
  function patch(id: string, values: Partial<Part>) {
    change({...project, parts: project.parts.map((p) => (p.id === id ? {...p, ...values} : p))});
  }
  function updatePattern(delta: Partial<StackPattern>) {
    patch(stack.id, {stack: {...pattern, ...delta}});
  }
  function updateLayer(delta: Partial<PanelLayer>) {
    patch(layer.id, {layer: {...config, ...delta}});
  }
  function number(label: string, value: number, min: number, max: number, set: (n: number) => void) {
    return (
      <NumberField
        key={label}
        label={t(label)}
        value={value}
        min={min}
        max={max}
        step={0.1}
        onChange={(n) => {
          if (n >= min && n <= max) set(n);
        }}
      />
    );
  }
  function shift(step: number) {
    const order = [...layers];
    [order[index], order[index + step]] = [order[index + step], order[index]];
    change(arrangeLayers(project, stack, order));
  }
  function remove() {
    const remaining = layers.filter((p) => p.id !== layer.id);
    change(deletePart(project, layer));
    select(remaining[Math.max(0, index - 1)]?.id ?? stack.id);
  }
  return (
    <>
      <SidebarSection title="Panel layers">
        <label>
          {t('Layer order (back to front)')}
          <select
            aria-label={t('Layer order (back to front)')}
            value={layer.id}
            onChange={(e) => select(e.target.value)}
          >
            {layers.map((l, i) => (
              <option key={l.id} value={l.id}>
                {i + 1} · {t(l.name)}
              </option>
            ))}
          </select>
        </label>
        <span>
          {t('Stack thickness')} · {Number(layers.reduce((mm, l) => mm + l.thickness, 0).toFixed(2))} mm
        </span>
        <div className="scene-fields">
          <button
            disabled={project.parts.length >= 60}
            onClick={() => {
              const front = model.byId.get(layers.at(-1)!.id)!.part;
              const added = appendPanelLayer(
                project,
                stack,
                front.width,
                front.kind === 'shelf' ? (model.byId.get(front.id)!.span ?? front.height) : front.height,
                t('Panel layer')
              );
              change(added.project);
              select(added.part.id);
            }}
          >
            {t('Add layer')}
          </button>
          <button disabled={!!deletionBlock(project, layer)} onClick={remove}>
            {t('Remove layer')}
          </button>
          <button disabled={index <= 1} onClick={() => shift(-1)}>
            {t('Toward back')}
          </button>
          <button disabled={index === 0 || index === layers.length - 1} onClick={() => shift(1)}>
            {t('Toward front')}
          </button>
        </div>
        <label>
          {t('Layer screw holes')}
          <select
            aria-label={t('Layer screw holes')}
            value={config.fastener}
            onChange={(e) => updateLayer({fastener: e.target.value as PanelLayer['fastener']})}
          >
            <option value="round">{t('Round bore')}</option>
            <option value="hex">{t('Hexagonal head recess')}</option>
            <option value="none">{t('None')}</option>
          </select>
        </label>
        {editPanel && <button onClick={() => editPanel(layer.id)}>{t('Edit panel design')}</button>}
      </SidebarSection>
      <SidebarSection title="Shared screw pattern">
        <div className="scene-fields">
          {number('Bore diameter (mm)', pattern.bore, 0.1, 100, (n) => updatePattern({bore: n}))}
          {number('Hex across flats (mm)', pattern.acrossFlats, 0.1, 100, (n) =>
            updatePattern({acrossFlats: n})
          )}
        </div>
        {center && (
          <>
            <label>
              {t('Screw center')}
              <select
                aria-label={t('Screw center')}
                value={centerIndex}
                onChange={(e) => setPicked(Number(e.target.value))}
              >
                {pattern.centers.map((c, i) => (
                  <option key={i} value={i}>
                    #{i + 1} · ({Number(c.x.toFixed(2))}, {Number(c.y.toFixed(2))}) mm
                  </option>
                ))}
              </select>
            </label>
            <div className="scene-fields" key={centerIndex}>
              {(['x', 'y'] as const).map((axis) =>
                number(axis === 'x' ? 'Screw X (mm)' : 'Screw Y (mm)', center[axis], -1200, 1200, (n) =>
                  updatePattern({
                    centers: pattern.centers.map((c, i) => (i === centerIndex ? {...c, [axis]: n} : c)),
                  })
                )
              )}
            </div>
          </>
        )}
        <div className="scene-fields">
          <button
            disabled={pattern.centers.length >= 64}
            onClick={() => {
              setPicked(pattern.centers.length);
              updatePattern({centers: [...pattern.centers, {x: 0, y: 0}]});
            }}
          >
            {t('Add screw')}
          </button>
          <button
            disabled={!center}
            onClick={() => updatePattern({centers: pattern.centers.filter((_, i) => i !== centerIndex)})}
          >
            {t('Remove screw')}
          </button>
        </div>
      </SidebarSection>
    </>
  );
}
