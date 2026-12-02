import { useEffect, useMemo, useState } from 'react';
import { parse, type Font } from 'opentype.js';
import { ImportDialog } from '../../shared/ImportDialog';
import { bounds, pathData } from '../../cutcharm/src/geometry';
import { importSVG, textPaths } from '../../cutcharm/src/import';
import type { Paths } from '../../cutcharm/src/model';
import { t } from './i18n';

export function GlyphDialog({ file, onUse, onClose }: {
  file?: File; onUse: (paths: Paths, name: string) => void; onClose: () => void;
}) {
  const [text, setText] = useState(file ? 'A' : 'Inlay');
  const [font, setFont] = useState<Font>();
  const [error, setError] = useState('');
  useEffect(() => {
    if (!file) return;
    let cancel = false;
    if (file.size > 12e6) { setError('Choose a font smaller than 12 MB.'); return; }
    void file.arrayBuffer().then(buffer => { if (!cancel) setFont(parse(buffer)); })
      .catch(() => { if (!cancel) setError('This TrueType font could not be opened.'); });
    return () => { cancel = true; };
  }, [file]);
  const { paths, issue } = useMemo((): { paths?: Paths; issue?: string } => {
    if (!text.trim() || (file && !font)) return {};
    try {
      if (!font) return { paths: textPaths(text) };
      const glyph = font.charToGlyph([...text][0]);
      const path = glyph.index && glyph.getPath(0, 0, 200).toPathData(4);
      if (!path) return { issue: 'Choose a character with an outline in this font.' };
      return { paths: importSVG(`<svg xmlns="http://www.w3.org/2000/svg"><path d="${path}"/></svg>`, false, 65) };
    } catch { return { issue: 'Choose a character with an outline in this font.' }; }
  }, [file, font, text]);
  const frame = paths && bounds(paths);
  return <ImportDialog title={t(file ? 'TrueType glyph' : 'Outline text')} fileName={file?.name ?? ''} closeLabel={t('Close')} onClose={onClose}
    source={<figure><figcaption>{t('Outline preview')}</figcaption><div className="bitmap-sheet vector-sheet">
      {paths && frame && <svg role="img" aria-label={t('Outline preview')}
        viewBox={`${frame.x - 4} ${frame.y - 4} ${frame.w + 8} ${frame.h + 8}`}>
        <path d={pathData(paths)} fill="#875637" fillRule="evenodd"/>
      </svg>}
    </div></figure>}
    settings={<label className="field">{t(file ? 'Character' : 'Text')}<input value={text} onChange={event => {
      const value = event.currentTarget.value;
      setText(file ? [...value].slice(-1).join('') : value.slice(0, 30));
    }}/></label>}
    footer={<><p role="status">{t(error || issue || '')}</p><div>
      <button type="button" className="suite-button" onClick={onClose}>{t('Cancel')}</button>
      <button type="button" className="suite-button primary" disabled={!paths} onClick={() => paths && onUse(paths, text)}>{t('Add region')}</button>
    </div></>}/>;
}
