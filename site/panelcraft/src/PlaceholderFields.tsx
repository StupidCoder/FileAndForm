import {NumberField} from '../../shared/NumberField';
import {t} from './i18n';
import type {Part, ScrewHead} from './model';

const hexRatio = Math.sqrt(3) / 2;
// DIN 933 screw-head heights and DIN 934 nut thicknesses, with their common wrench sizes.
const metricHexSizes = [
  {thread: 3, flats: 5.5, head: 2, nut: 2.4},
  {thread: 4, flats: 7, head: 2.8, nut: 3.2},
  {thread: 5, flats: 8, head: 3.5, nut: 4},
  {thread: 6, flats: 10, head: 4, nut: 5},
  {thread: 7, flats: 11, head: 4.8, nut: 5.5},
  {thread: 8, flats: 13, head: 5.3, nut: 6.5},
  {thread: 10, flats: 17, head: 6.4, nut: 8},
  {thread: 12, flats: 19, head: 7.5, nut: 10},
  {thread: 14, flats: 22, head: 8.8, nut: 11},
];

export function metricPreset(part: Part, thread: number): Partial<Part> {
  const size = metricHexSizes.find(row => row.thread === thread);
  if (!size) return {};
  if (part.fastener === 'nut') return {width: size.flats / hexRatio, height: size.flats, thickness: size.nut};
  if (part.fastener === 'screw') return {width: size.thread, height: size.thread, screwHead: {
    shape: 'hex', diameter: size.flats / hexRatio, thickness: size.head,
  }};
  return {};
}

export function PlaceholderFields({part, edit, presets = false}: {
  part: Part;
  edit: (fields: Partial<Part>) => void;
  presets?: boolean;
}) {
  const {fastener, screwHead} = part;
  const nut = fastener === 'nut';
  const hexHead = screwHead?.shape === 'hex';
  const flats = Number((part.width * hexRatio).toFixed(3));
  const headSize = screwHead && (hexHead ? Number((screwHead.diameter * hexRatio).toFixed(3)) : screwHead.diameter);
  const preset = metricHexSizes.find(size => nut
    ? size.flats === flats && size.nut === part.thickness
    : hexHead && size.thread === part.width && size.flats === headSize && size.head === screwHead.thickness);

  function number(label: string, value: number, min: number, change: (value: number) => void, max = 600) {
    return <NumberField label={t(label)} value={value} min={min} max={max} step={0.1}
      onChange={next => {if (min <= next && next <= max && next !== value) change(next);}} />;
  }
  return <>
    {screwHead && (
      <label className="field">{t('Head shape')}
        <select aria-label={t('Head shape')} value={screwHead.shape}
          onChange={event => edit({screwHead: {...screwHead, shape: event.target.value as ScrewHead['shape']}})}>
          <option value="round">{t('Round')}</option>
          <option value="hex">{t('Hex')}</option>
        </select>
      </label>
    )}
    {presets && (nut || hexHead) && (
      <label className="field">{t('Metric size')}
        <select aria-label={t('Metric size')} value={preset?.thread ?? ''} onChange={event => edit(metricPreset(part, Number(event.target.value)))}>
          <option value="" disabled={!!preset}>{t('Custom')}</option>
          <optgroup label={nut ? 'DIN 934' : 'DIN 933'}>
            {metricHexSizes.map(({thread}) => <option key={thread} value={thread}>M{thread}</option>)}
          </optgroup>
        </select>
      </label>
    )}
    {nut ? number('Across flats (mm)', flats, 1, height => edit({width: height / hexRatio, height}), 519.6)
      : part.kind === 'cylinder' && part.width === part.height
        ? number(fastener === 'screw' ? 'Thread diameter (mm)' : 'Diameter (mm)', part.width, 1,
          diameter => edit({width: diameter, height: diameter}))
        : <>
          {number('Width (mm)', part.width, 1, width => edit({width}))}
          {number('Depth (mm)', part.height, 1, height => edit({height}))}
        </>}
    {number(fastener === 'screw' ? 'Thread length (mm)' : fastener === 'dowel' ? 'Length (mm)'
      : nut ? 'Thickness (mm)' : 'Placeholder height (mm)', part.thickness, 0.5, thickness => edit({thickness}))}
    {screwHead && headSize !== undefined && <>
      {number(hexHead ? 'Head across flats (mm)' : 'Head diameter (mm)', headSize, 1, size =>
        edit({screwHead: {...screwHead, diameter: hexHead ? size / hexRatio : size}}), hexHead ? 519.6 : 600)}
      {number('Head thickness (mm)', screwHead.thickness, 0.5, thickness => edit({screwHead: {...screwHead, thickness}}))}
    </>}
  </>;
}
