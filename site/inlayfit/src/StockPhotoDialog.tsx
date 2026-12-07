import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { ImportDialog } from '../../shared/ImportDialog';
import { NumberField } from '../../shared/NumberField';
import { readPixels, validateImage } from '../../shared/bitmap-import';
import type { BitmapPixels } from '../../shared/bitmap-pixels';
import type { Stock } from './model';
import { rectifyPhoto, wholePhoto, type Corner } from './photo';
import { t } from './i18n';

const clamp = (n: number) => Math.min(1, Math.max(0, n));

export function StockPhotoDialog({ file, stock, max, fixedSize, onClose, onUse }: {
  file: File; stock: Stock; max: number; fixedSize?: boolean; onClose: () => void;
  onUse: (patch: Pick<Stock, 'photo' | 'width' | 'height'>) => void;
}) {
  const [dimensions, setDimensions] = useState({ width: stock.width, height: stock.height });
  const [corners, setCorners] = useState(wholePhoto);
  const [source, setSource] = useState<{ pixels: BitmapPixels; url: string }>();
  const [preview, setPreview] = useState('');
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const drag = useRef<number | undefined>(undefined);
  const svg = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const url = URL.createObjectURL(file);
    let cancel = false;
    void validateImage(file).then(() => readPixels(url, 1600)).then(pixels => {
      if (!cancel) setSource({ pixels, url });
    }).catch(error => { if (!cancel) setError(error.message); });
    return () => { cancel = true; URL.revokeObjectURL(url); };
  }, [file]);

  useEffect(() => {
    if (!source || dragging) return;
    try {
      setPreview(rectifyPhoto(source.pixels, corners, dimensions.width, dimensions.height));
      setError('');
    } catch (error) {
      setPreview('');
      setError((error as Error).message);
    }
  }, [source, corners, dimensions, dragging]);

  function updateCorner(index: number, x: number, y: number) {
    setCorners(points => points.map((point, i): Corner => i === index ? { x: clamp(x), y: clamp(y) } : point));
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    if (drag.current === undefined || !svg.current || !source) return;
    const ctm = svg.current.getScreenCTM();
    if (!ctm) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(ctm.inverse());
    updateCorner(drag.current, point.x / source.pixels.width, point.y / source.pixels.height);
  }

  function finish() { drag.current = undefined; setDragging(false); }
  return <ImportDialog title={t('Photograph stock')} fileName={file.name} closeLabel={t('Close')} onClose={onClose}
    source={<figure><figcaption>{t('Mark the four corners')}</figcaption><div className="bitmap-sheet stock-photo-sheet">
      {source && <svg ref={svg} aria-label={t('Stock photo corners')} viewBox={`0 0 ${source.pixels.width} ${source.pixels.height}`}
        onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}>
        <image href={source.url} width={source.pixels.width} height={source.pixels.height}/>
        <polygon points={corners.map(p => `${p.x * source.pixels.width},${p.y * source.pixels.height}`).join(' ')}
          fill="#9ad7c333" stroke="#fef8de" strokeWidth="2" vectorEffect="non-scaling-stroke" pointerEvents="none"/>
        {corners.map((p, index) => {
          const radius = Math.max(source.pixels.width, source.pixels.height) * .023;
          return <circle key={index} cx={p.x * source.pixels.width} cy={p.y * source.pixels.height} r={radius}
            className="photo-corner" role="button" aria-label={t('Corner {number}', { number: index + 1 })} tabIndex={0}
            onPointerDown={event => {
              drag.current = index; setDragging(true);
              event.currentTarget.setPointerCapture(event.pointerId);
            }} onKeyDown={event => {
              const step = event.shiftKey ? .05 : .005;
              const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
              if (!move) return;
              event.preventDefault(); updateCorner(index, p.x + move[0], p.y + move[1]);
            }}/>;
        })}
      </svg>}
    </div></figure>}
    output={<figure><figcaption>{t('Straightened stock')}</figcaption><div className="bitmap-sheet">
      {preview && <img src={preview} alt={t('Straightened stock')}/>}
    </div></figure>}
    settings={<>
      {!fixedSize && <><NumberField label={t('Width (mm)')} value={dimensions.width} min={10} max={max} step={.1}
        onChange={width => { if (width >= 10 && width <= max) setDimensions({ ...dimensions, width }); }}/>
      <NumberField label={t('Height (mm)')} value={dimensions.height} min={10} max={max} step={.1}
        onChange={height => { if (height >= 10 && height <= max) setDimensions({ ...dimensions, height }); }}/></>}
      <button type="button" className="suite-button" onClick={() => setCorners(wholePhoto)}>{t('Reset corners')}</button>
      <p className="inlay-hint">{t(fixedSize ? 'Start at the top-left corner and follow the stock clockwise.' : 'Start at the top-left corner and follow the stock clockwise. Enter its measured dimensions.')}</p>
    </>}
    footer={<><p role="status">{t(error || (!source ? 'Loading photo…' : 'The top-left corner becomes the stock origin.'))}</p>
      <div><button type="button" className="suite-button" onClick={onClose}>{t('Cancel')}</button>
        <button type="button" className="suite-button primary" disabled={!preview || dragging}
          onClick={() => onUse({ ...dimensions, photo: preview })}>{t('Use stock photo')}</button></div></>}/>;
}
