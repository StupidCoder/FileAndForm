import {SidebarSection} from './SidebarSection';
import {useState} from 'react';
import {NumberField} from '../../shared/NumberField';
import {t} from './i18n';
import {cornerMount, removeMountCenters, type Part, type ScrewMount} from './model';

export function ScrewMountEditor({
  board,
  update,
}: {
  board: Part;
  update: (mount: ScrewMount | undefined) => void;
}) {
  const [selected, select] = useState(0);
  const mount = board.screwMount;
  if (!mount)
    return (
      <SidebarSection title="Mounting holes">
        <button
          onClick={() => {
            select(0);
            update(cornerMount(board.width, board.height));
          }}
        >
          {t('Add four mounting holes')}
        </button>
      </SidebarSection>
    );
  const index = Math.min(selected, mount.centers.length - 1);
  const center = mount.centers[index];
  function field(label: string, value: number, min: number, max: number, change: (n: number) => void) {
    return (
      <NumberField
        label={t(label)}
        value={value}
        min={min}
        max={max}
        step={0.1}
        onChange={(n) => {
          if (n >= min && n <= max) change(n);
        }}
      />
    );
  }
  return (
    <SidebarSection title="Mounting holes">
      <label>
        {t('Hole center')}
        <select aria-label={t('Hole center')} value={index} onChange={(e) => select(Number(e.target.value))}>
          {mount.centers.map((p, i) => (
            <option key={i} value={i}>
              #{i + 1} · ({p.x}, {p.y}) mm
            </option>
          ))}
        </select>
      </label>
      <div className="scene-fields" key={index}>
        {(['x', 'y'] as const).map((axis) => (
          <div key={axis}>
            {field(axis === 'x' ? 'X from center (mm)' : 'Y from center (mm)', center[axis], -600, 600, (n) =>
              update({...mount, centers: mount.centers.map((p, i) => (i === index ? {...p, [axis]: n} : p))})
            )}
          </div>
        ))}
      </div>
      <div className="scene-fields">
        <button
          disabled={mount.centers.length >= 64}
          onClick={() => {
            select(mount.centers.length);
            update({...mount, centers: [...mount.centers, {x: 0, y: 0}]});
          }}
        >
          {t('Add hole')}
        </button>
        <button
          onClick={() => {
            update(removeMountCenters(mount, [index]));
          }}
        >
          {t('Remove hole')}
        </button>
      </div>
      {field('Board hole diameter (mm)', mount.bore, 0.1, 100, (bore) => update({...mount, bore}))}
      <label className="mount-toggle">
        <input
          type="checkbox"
          checked={mount.mounted}
          onChange={(e) => update({...mount, mounted: e.target.checked})}
        />
        {t('Cut screw holes in support')}
      </label>
      {mount.mounted &&
        field('Support hole diameter (mm)', mount.supportBore, 0.1, 100, (supportBore) =>
          update({...mount, supportBore})
        )}
    </SidebarSection>
  );
}
