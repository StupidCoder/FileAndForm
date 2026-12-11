import { lazy, Suspense, useId, useMemo, useRef, useState, type ChangeEvent, type ComponentProps } from 'react';
import { ProceduralShapeFields, ShapeFillFields } from '../cutcharm/src/EditorControls';
import { bounds, components, filledShapeOutline, layerOutline, pathData } from '../cutcharm/src/geometry';
import { importSVG, importSvgRegions } from '../cutcharm/src/import';
import { label, shapeLayer, SHAPES, MIN_SHAPE_SIZE, MAX_SHAPE_SIZE, type FillOptions, type Paths, type ShapeLayer } from '../cutcharm/src/model';
import { composePanel, type PanelShape } from '../panelcraft/src/panelDesign';
import { artworkShape, type FillColors } from './artwork-shape';
import { ImportDialog } from './ImportDialog';
import type { createTranslator } from './locale';
import type { ModelSelection } from './model-recipe';
import { NumberField } from './NumberField';
import { PickerStrip } from './PickerStrip';
import { outlineFonts, useShapeFont, type FontChoice } from './shape-fonts';
import { shapeIcons } from './shape-icons';
import { useBitmapSource, useTraceControls, type TracedArtwork, type VectorizationSettings } from './TraceDialog';
import { WorkspaceTabs } from './WorkspaceTabs';
import './model-selector.css';
import './shape-picker.css';

const ModelSelector = lazy(() => import('./ModelSelector'));
const CustomShapeEditor = lazy(() => import('./CustomShapeEditor'));
const tabs = [
  { id: 'file', label: 'File' }, { id: 'procedural', label: 'Procedural' },
  { id: 'text', label: 'Text' }, { id: 'custom', label: 'Custom' },
] as const;
const imports = {
  bitmap: { label: 'Bitmap (PNG, JPG)', accept: 'image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp' },
  svg: { label: 'Vector (SVG)', accept: 'image/svg+xml,.svg' },
  scoring: { label: 'Vector as scoring (SVG)', accept: 'image/svg+xml,.svg' },
} as const;
type ImportKind = keyof typeof imports;
type ShapeChoice = typeof tabs[number]['id'];
type Source = { kind: 'bitmap'; file: File } | {
  kind: 'svg' | 'scoring'; file: File; artwork: TracedArtwork;
};

function OutlinePreview({ regions, scoring, title, hint, colors, framePaths }: { regions: Paths[]; scoring: boolean; title: string; hint: string; colors?: FillColors; framePaths?: Paths }) {
  const paths = framePaths ?? regions.flat();
  const frame = paths.length ? bounds(paths) : undefined;
  const pad = frame ? Math.max(frame.w, frame.h, 1) * .075 : 0;
  return <figure><figcaption>{title}</figcaption><div className="bitmap-sheet vector-sheet shape-outline" style={{ backgroundColor: colors?.base }}>
    {frame ? <svg role="img" aria-label={title} viewBox={`${frame.x - pad} ${frame.y - pad} ${frame.w + 2 * pad} ${frame.h + 2 * pad}`}>
      {regions.map((region, index) => <path key={index} d={pathData(region, !scoring)}
        style={!scoring && colors ? { fill: colors.insert } : undefined} data-scoring={scoring} fillRule="evenodd" vectorEffect="non-scaling-stroke"/>)}
    </svg> : <p className="hint">{hint}</p>}
  </div></figure>;
}

export default function ShapePicker({ t, destination, outlineOnly = false, output, slots, shapeSize = 65, maxImportSize = 400, colors, onClose, onShape, onArtwork, onSingleLine, onModel, customOutline }: {
  t: ReturnType<typeof createTranslator>;
  destination?: string;
  outlineOnly?: boolean;
  output: 'scoring' | 'inlays';
  slots: number;
  shapeSize?: number;
  maxImportSize?: number;
  colors?: FillColors;
  onClose: () => void;
  customOutline?: {
    apply: (outline: PanelShape, paths: Paths) => void;
    submitLabel?: string;
    maxSize: number;
  };
  onShape: (layer: ShapeLayer) => void;
  onArtwork: (artwork: TracedArtwork) => void;
  onSingleLine?: (text: string, paths: Paths, size: number) => void;
  onModel: (selection: ModelSelection, artwork: TracedArtwork, configuration: VectorizationSettings) => void;
}) {
  const prefix = useId();
  const [tab, setTab] = useState<ShapeChoice>('procedural');
  const activeCustom = tab === 'custom';
  const [customVisited, setCustomVisited] = useState(false);
  const [customShapes, setCustomShapes] = useState<PanelShape[]>([]);
  const customPaths = useMemo(() => composePanel([], customShapes, true), [customShapes]);
  const customFrame = bounds(customPaths);
  const customSize = Math.max(customFrame.w, customFrame.h);
  const minCustomSize = customOutline ? 1 : MIN_SHAPE_SIZE;
  const maxCustomSize = customOutline?.maxSize ?? Math.min(maxImportSize, MAX_SHAPE_SIZE);
  const customProblem = useMemo(() => {
    if (!customPaths.length || components(customPaths).length !== 1) return 'Draw one connected outline.';
    if (customSize < minCustomSize || customSize > maxCustomSize || Math.min(customFrame.w, customFrame.h) < 1)
      return 'Use an outline from {min} to {max} mm, with both dimensions at least 1 mm.';
    if (customPaths.flat().length > 20000) return 'Choose a simpler closed outline.';
    return '';
  }, [customPaths, customSize, minCustomSize, maxCustomSize, customFrame.w, customFrame.h]);
  const [fill, setFill] = useState<FillOptions>({});
  const [textFill, setTextFill] = useState<FillOptions>({ border: .5, width: .6 });
  const [svgTemplate] = useState(() => shapeLayer('svg'));
  const [shape, setShape] = useState<ShapeLayer>();
  const [source, setSource] = useState<Source>();
  const [fileError, setFileError] = useState('');
  const [filePending, setFilePending] = useState(false);
  const [model, setModel] = useState(false);
  const [mobilePreview, setMobilePreview] = useState<'model' | 'vector'>('vector');
  const [font, setFont] = useState<FontChoice>('barlow');
  const [customFont, setCustomFont] = useState<File>();
  const [text, setText] = useState(() => t('Text'));
  const [textSize, setTextSize] = useState(shapeSize);
  const [textScoring, setTextScoring] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const fontInput = useRef<HTMLInputElement>(null);
  const pendingKind = useRef<ImportKind>('svg');
  const request = useRef(0);
  const scoringAllowed = output === 'scoring';
  const glyphs = useShapeFont(tab === 'text' ? font : undefined, customFont, text);
  const bitmap = useBitmapSource(source?.kind === 'bitmap' ? source.file : undefined);
  const shapePaths = useMemo(() => shape ? filledShapeOutline({ ...shape, ...fill }) : [], [shape, fill]);
  const artwork = source?.kind !== 'bitmap' ? source?.artwork : undefined;
  const name = source?.file.name.replace(/\.[^.]+$/, '').slice(0, 62) || t('Bitmap');
  const trace = useTraceControls({
    image: tab === 'file' ? bitmap?.loaded?.pixels : undefined, model: false, name, slots, output, t,
    allowFill: !outlineOnly, applyLabel: outlineOnly ? 'Use base shape' : undefined, readError: bitmap?.error, onClose, onImport: onArtwork, maxImportSize, colors,
  });
  const tracing = tab === 'file' && source?.kind === 'bitmap';
  const addLabel = t(outlineOnly ? 'Use base shape' : 'Add shape');
  const vectorTitle = t('Vector preview');

  function applyCustom() {
    const outline = customShapes[0];
    if (!outline || customProblem || slots < 1) return;
    if (customOutline) customOutline.apply(outline, customPaths);
    else onShape({ ...shapeLayer('svg'), name: outline.name, paths: customPaths, size: customSize });
  }

  function chooseFile(kind: ImportKind) {
    pendingKind.current = kind;
    const input = fileInput.current!;
    input.accept = imports[kind].accept;
    input.click();
  }

  async function loadFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    const kind = pendingKind.current;
    const revision = ++request.current;
    setSource(undefined);
    setFileError('');
    setFilePending(kind !== 'bitmap');
    if (kind === 'bitmap') {
      setSource({ kind, file });
      setMobilePreview('vector');
      return;
    }
    try {
      if (file.size > 500000) throw Error('SVG exceeds the 500 KB limit.');
      const svg = await file.text();
      if (request.current !== revision) return;
      const name = file.name.replace(/\.svg$/i, '').slice(0, 62);
      if (output === 'inlays') {
        const { frame, regions } = importSvgRegions(svg);
        setSource({ kind, file, artwork: { frame, size: 100, regions: regions.map((paths, i) => ({
          key: String(i), kind: 'silhouette', paths, name: regions.length === 1 ? name : `${name} ${i + 1}`,
        })) } });
      } else {
        const paths = importSVG(svg, kind === 'scoring', 90);
        setSource({ kind, file, artwork: { frame: bounds(paths), size: 90, regions: [{
          key: 'svg', kind: kind === 'scoring' ? 'edges' : 'silhouette', name, paths,
        }] } });
      }
    } catch (error) {
      if (request.current === revision) setFileError((error as Error).message);
    } finally {
      if (request.current === revision) setFilePending(false);
    }
  }

  const fileChoices = (['bitmap', 'svg', ...(scoringAllowed ? ['scoring' as const] : [])] as const).map(kind => ({
    id: kind, label: t(imports[kind].label), select: () => chooseFile(kind),
    preview: <svg className="shape-card-icon" viewBox="0 0 24 24" aria-hidden="true">{shapeIcons[kind]}</svg>,
  }));
  const fontChoices: ComponentProps<typeof PickerStrip>['choices'] = outlineFonts.map(face => ({
    id: face.id, label: face.label, select: () => setFont(face.id),
    preview: <span className="shape-font-sample" data-font={face.id} aria-hidden="true">Aa</span>,
  }));
  if (onSingleLine) fontChoices.push({ id: 'single', label: t('Single-line scoring'), select: () => setFont('single'),
    preview: <span className="shape-font-sample shape-single-sample" aria-hidden="true">Aa</span> });
  fontChoices.push({ id: 'custom', label: t('Load font (TTF)'), select: () => fontInput.current!.click(),
    preview: <span className="shape-font-sample shape-upload-font" aria-hidden="true">+Aa</span> });

  const picks = tab === 'file' ? {
    selected: source?.kind, choices: [...fileChoices, { id: 'model', label: t('Vector from 3D model'),
      select: () => setModel(true), preview: <svg className="shape-card-icon" viewBox="0 0 24 24" aria-hidden="true">{shapeIcons.model}</svg> }],
  } : tab === 'procedural' ? {
    selected: shape?.shape, choices: SHAPES.filter(shape => shape !== 'svg').map(id => ({
      id, label: t(label(id)), preview: <svg className="shape-card-icon" viewBox="0 0 24 24" aria-hidden="true">{shapeIcons[id]}</svg>,
      select: () => setShape({ ...shapeLayer(id), name: t(label(id)), size: shapeSize }),
    })),
  } : { selected: font, choices: fontChoices };

  const sizeField = (size: number, change: (size: number) => void) =>
    <NumberField label={t('Size (mm)')} min={8} max={400} step={1} value={size}
      onChange={value => { if (value >= 8 && value <= 400) change(value); }}/>;
  const glyphPaths = glyphs.paths ?? [];
  const textIsScoring = font === 'single' || (scoringAllowed && textScoring);
  const textShape = useMemo(() => glyphs.glyphContours && ({
    ...svgTemplate, ...textFill, name: text.trim(), size: Math.min(textSize, maxImportSize),
    paths: glyphs.glyphContours, glyphPathCounts: glyphs.glyphPathCounts,
    svgViewBox: bounds(glyphPaths),
  }), [svgTemplate, textFill, text, textSize, maxImportSize, glyphs.glyphContours, glyphs.glyphPathCounts, glyphPaths]);
  const previewFrame = useMemo(() => {
    if (tab === 'procedural' && shape) return layerOutline(shape);
    if (tab === 'text' && textShape && !textIsScoring) return layerOutline(textShape);
    if (tab === 'file' && artwork && source?.kind === 'svg')
      return artwork.regions.flatMap(region => layerOutline(artworkShape({ ...artwork, size: Math.min(artwork.size, maxImportSize) }, region)));
  }, [tab, shape, textShape, textIsScoring, source, artwork, maxImportSize]);
  const textRegions = useMemo(() => textShape && !textIsScoring ? [filledShapeOutline(textShape)] : [glyphPaths],
    [textShape, textIsScoring, glyphPaths]);
  const svgRegions = useMemo(() => artwork?.regions.map(region => region.kind === 'edges' ? region.paths :
    filledShapeOutline(artworkShape({ ...artwork, size: Math.min(artwork.size, maxImportSize), fill }, region))) ?? [],
    [artwork, fill, maxImportSize]);
  const preview = <OutlinePreview title={vectorTitle} colors={colors} framePaths={previewFrame}
    regions={tab === 'text' ? textRegions : tab === 'file' ? svgRegions : [shapePaths]}
    scoring={tab === 'text' ? textIsScoring : tab === 'file' && source?.kind === 'scoring'}
    hint={t(tab === 'text' ? (glyphs.loading ? 'Loading font…' : 'Type text to preview it here.') :
      tab === 'file' ? 'Choose a file to preview it here.' : 'Choose a shape to preview it here.')}/>;
  const settings = tracing ? trace.settings :
    tab === 'procedural' ? shape && <ProceduralShapeFields layer={shape} onChange={setShape}/> :
    tab === 'file' ? artwork && sizeField(artwork.size, size => {
      if (source && source.kind !== 'bitmap') setSource({ ...source, artwork: { ...artwork, size } });
    }) : <>
      {font === 'custom' && customFont && <p className="shape-font-name">{customFont.name}</p>}
      <label className="field">{t('Text')}<textarea value={text} rows={3} maxLength={80}
        onChange={event => setText(event.currentTarget.value.replace(/[\r\n]+/g, ' '))}/></label>
      {sizeField(textSize, setTextSize)}
      {scoringAllowed && font !== 'single' && <label className="check"><input type="checkbox" checked={textScoring}
        onChange={event => setTextScoring(event.currentTarget.checked)}/>{t('Add text as scoring')}</label>}
    </>;

  const count = tab === 'file' ? artwork?.regions.length ?? 0 : tab === 'text' ? Number(glyphPaths.length > 0) : Number(!!shape);
  const problem = tab === 'file' ? fileError || (filePending ? 'Opening vector…' : '') : tab === 'text' ? glyphs.error : undefined;
  const limit = scoringAllowed ? 'This project has room for {count} more layers.' : 'This project has room for {count} more regions.';
  function apply() {
    if (!count || count > slots || problem) return;
    if (tab === 'procedural' && shape) onShape({ ...shape, ...fill });
    if (tab === 'file' && artwork) onArtwork({ ...artwork, fill });
    if (tab === 'text' && glyphPaths.length) {
      if (font === 'single' && onSingleLine) onSingleLine(text, glyphPaths, textSize);
      else onArtwork({ size: textSize, frame: bounds(glyphPaths), fill: textIsScoring ? undefined : textFill, regions: [{
        key: 'text', kind: textIsScoring ? 'edges' : 'silhouette', name: text.trim(),
        paths: textIsScoring ? glyphPaths.map(path => [...path, path[0]]) : glyphs.glyphContours!,
        glyphPathCounts: textIsScoring ? undefined : glyphs.glyphPathCounts,
      }] });
    }
  }

  if (model) return <Suspense><ModelSelector t={t} onClose={onClose}
    vector={{ slots, output, allowFill: !outlineOnly, onApply: onModel, maxImportSize, colors }}/></Suspense>;

  const fillLayer = tab === 'text' ? !textIsScoring && textShape :
    tab === 'procedural' ? shape && { ...shape, ...fill } :
    artwork && source?.kind === 'svg' && { ...svgTemplate, ...fill };
  return <ImportDialog title={t(outlineOnly ? 'Base outline' : 'Add shape')} fileName={[destination, tab === 'file' ? source?.file.name : undefined].filter(Boolean).join(' · ')}
    closeLabel={t('Close')} onClose={onClose} className="model-picker-dialog shape-picker-dialog"
    body={<div className="model-picker-body">
      <input type="file" ref={fileInput} hidden onChange={event => void loadFile(event)}/>
      <input type="file" ref={fontInput} accept=".ttf,font/ttf" hidden onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        if (file) { setCustomFont(file); setFont('custom'); }
      }}/>
      <div className="model-source-controls">
        <WorkspaceTabs prefix={prefix} label={t('Shape source')} active={tab} onSelect={id => {
          setTab(id);
          if (id === 'custom') setCustomVisited(true);
        }} tabs={tabs.map(({ id, label }) => ({ id, label: t(label) }))}/>
        {!activeCustom && <div className="model-source-panel" id={`${prefix}-panel`} role="tabpanel" aria-labelledby={`${prefix}-tab-${tab}`}>
          <PickerStrip key={tab} {...picks} previous={t('Previous options')} next={t('More options')}/>
        </div>}
      </div>
      {customVisited && <div className="shape-custom-workspace" hidden={!activeCustom}
        id={activeCustom ? `${prefix}-panel` : undefined} role="tabpanel" aria-labelledby={`${prefix}-tab-custom`}>
        <Suspense fallback={<p role="status">{t('Loading…')}</p>}>
          <CustomShapeEditor t={t} shapes={customShapes} update={setCustomShapes}/>
        </Suspense>
      </div>}
      {tracing && <div className="model-picker-preview-switch" role="group" aria-label={t('Preview')}>
        <button type="button" className="suite-button" aria-pressed={mobilePreview === 'model'}
          onClick={() => setMobilePreview('model')}>{t('Original')}</button>
        <button type="button" className="suite-button" aria-pressed={mobilePreview === 'vector'}
          onClick={() => setMobilePreview('vector')}>{vectorTitle}</button>
      </div>}
      {!activeCustom && <div className="model-picker-workspace" data-tracing={tracing} data-mobile-preview={mobilePreview}>
        {tracing ? <>
          <div className="model-picker-pane model-picker-3d"><figure><figcaption>{t('Original')}</figcaption><div className="bitmap-sheet">
            {bitmap?.loaded && <img src={bitmap.loaded.url} alt={t('Original bitmap')}/>}
          </div></figure></div>
          <div className="model-picker-pane model-picker-vector">{trace.output}</div>
        </> : <div className="model-picker-pane">{preview}</div>}
        <div className="model-picker-inspector">{settings}
          {!outlineOnly && fillLayer && <details className="shape-fill-options"><summary>{t('Fill pattern')}</summary>
            <ShapeFillFields layer={fillLayer} inlays={!scoringAllowed}
              onChange={patch => (tab === 'text' ? setTextFill : setFill)(current => ({ ...current, ...patch }))}/>
          </details>}
        </div>
      </div>}
    </div>}
    footer={activeCustom ? <>
      <p role="status">{customShapes.length > 0 && (customProblem
        ? t(customProblem, {min: minCustomSize, max: maxCustomSize})
        : t('{width} × {height} mm', {width: Number(customFrame.w.toFixed(2)), height: Number(customFrame.h.toFixed(2))}))}</p>
      <div>
        <button type="button" className="suite-button" onClick={onClose}>{t('Cancel')}</button>
        <button type="button" className="suite-button model-picker-apply" disabled={!customShapes.length || !!customProblem || slots < 1}
          onClick={applyCustom}>{customOutline?.submitLabel ? t(customOutline.submitLabel) : addLabel}</button>
      </div>
    </> : tracing ? trace.footer : <>
      <p role="status">{problem ? t(problem) : count > slots ? t(limit, { count: slots }) : ''}</p>
      <div>
        <button type="button" className="suite-button" onClick={onClose}>{t('Cancel')}</button>
        <button type="button" className="suite-button model-picker-apply" disabled={!count || count > slots || !!problem}
          onClick={apply}>{addLabel}</button>
      </div>
    </>}/>
}
