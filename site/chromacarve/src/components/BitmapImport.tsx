import { useEffect, useRef, useState } from 'react';
import { ImportDialog } from '../../../shared/ImportDialog';
import { decodeBitmap } from '../../../shared/bitmap-import';
import { t } from '../i18n';
import type { BackgroundSettings } from '../state/store';
import { Slider } from './controls';

type Adjustments = Pick<BackgroundSettings['image'], 'brightness' | 'contrast' | 'desaturation'>;

export function BitmapImport({ file, initial, aspect, onImport, onClose }: {
  file: File;
  initial: Adjustments;
  aspect: number;
  onImport: (image: HTMLImageElement, settings: Adjustments) => void;
  onClose: () => void;
}) {
  const [image, setImage] = useState<HTMLImageElement>();
  const [settings, setSettings] = useState<Adjustments>(initial);
  const [error, setError] = useState('');
  const output = useRef<HTMLCanvasElement>(null);
  const width = Math.max(1, Math.round(420 * Math.min(1, aspect)));
  const height = Math.max(1, Math.round(420 / Math.max(1, aspect)));

  useEffect(() => {
    let canceled = false;
    const url = URL.createObjectURL(file);
    void decodeBitmap(url).then(bitmap => { if (!canceled) setImage(bitmap); })
      .catch(error => { if (!canceled) setError(error instanceof Error ? error.message : String(error)); });
    return () => { canceled = true; URL.revokeObjectURL(url); };
  }, [file]);

  useEffect(() => {
    const context = output.current?.getContext('2d', { willReadFrequently: true });
    if (!image || !context) return;
    context.clearRect(0, 0, width, height);
    context.drawImage(image, 0, 0, width, height);
    const bitmap = context.getImageData(0, 0, width, height);
    const { brightness, contrast, desaturation } = settings;
    const color = (channel: number) => (channel - 127.5) * (1 + contrast) + 127.5 + 255 * brightness;
    for (let i = 0; i < bitmap.data.length; i += 4) {
      const r = color(bitmap.data[i]), g = color(bitmap.data[i + 1]), b = color(bitmap.data[i + 2]);
      const gray = r * .299 + g * .587 + b * .114;
      bitmap.data[i] = r + (gray - r) * desaturation;
      bitmap.data[i + 1] = g + (gray - g) * desaturation;
      bitmap.data[i + 2] = b + (gray - b) * desaturation;
    }
    context.putImageData(bitmap, 0, 0);
  }, [image, settings, width, height]);

  return <ImportDialog title={t('Import bitmap')} fileName={file.name} closeLabel={t('Close')} onClose={onClose}
    source={<figure><figcaption>{t('Source image')}</figcaption>
      <div className="bitmap-sheet">{image && <img src={image.src} alt={t('Source image')}/>}</div>
    </figure>}
    output={<figure><figcaption>{t('Color preview')}</figcaption>
      <div className="bitmap-sheet relief-import-sheet"><canvas ref={output} width={width} height={height}
        role="img" aria-label={t('Adjusted image')}/></div>
    </figure>}
    settings={<div className="relief-import-controls">
      <Slider label="Brightness" value={settings.brightness} min={-1} max={1}
        onChange={brightness => setSettings({ ...settings, brightness })}/>
      <Slider label="Contrast" value={settings.contrast} min={-1} max={1}
        onChange={contrast => setSettings({ ...settings, contrast })}/>
      <Slider label="Desaturation" value={settings.desaturation} min={0} max={1}
        onChange={desaturation => setSettings({ ...settings, desaturation })}/>
    </div>}
    footer={<>
      <p aria-live="polite">{t(error || (!image ? 'Opening image…' : ''))}</p>
      <div>
        <button type="button" className="suite-button" onClick={onClose}>{t('Cancel')}</button>
        <button type="button" className="suite-button" disabled={!image || !!error}
          onClick={() => image && onImport(image, settings)}>{t('Use image')}</button>
      </div>
    </>}/>
}
