import { useEffect, useMemo, useState } from 'react';
import type { Font, PathCommand } from 'opentype.js';
import { Path } from 'three';
import { boolean, bounds, fit } from '../cutcharm/src/geometry';
import type { Paths } from '../cutcharm/src/model';
import { singleText } from '../cutcharm/src/single-line-text';

export const outlineFonts = [
  { id: 'barlow', label: 'Barlow Bold', file: 'barlow/Barlow-Bold.ttf' },
  { id: 'dmserifdisplay', label: 'DM Serif Display', file: 'dmserifdisplay/DMSerifDisplay-Regular.ttf' },
  { id: 'pacifico', label: 'Pacifico', file: 'pacifico/Pacifico-Regular.ttf' },
] as const;
export type FontChoice = typeof outlineFonts[number]['id'] | 'custom' | 'single';

function glyphContours(commands: PathCommand[]): Paths {
  const contours: Paths = [];
  let contour = new Path();
  function finishContour() {
    const points = contour.getPoints(6);
    if (points.length >= 3) contours.push(points.map(({ x, y }) => ({ X: x, Y: y })));
  }
  // Positioned TrueType paths can omit close commands. Every move starts a
  // new contour, and the polygon union closes the paths implicitly.
  for (const command of commands) {
    switch (command.type) {
      case 'M':
        finishContour();
        contour = new Path().moveTo(command.x, command.y);
        break;
      case 'L':
        contour.lineTo(command.x, command.y);
        break;
      case 'Q':
        contour.quadraticCurveTo(command.x1, command.y1, command.x, command.y);
        break;
      case 'C':
        contour.bezierCurveTo(command.x1, command.y1, command.x2, command.y2, command.x, command.y);
        break;
    }
  }
  finishContour();
  return contours;
}

export function useShapeFont(choice: FontChoice | undefined, custom: File | undefined, text: string) {
  const [loaded, setLoaded] = useState<{ source: FontChoice | File; font?: Font; error?: string }>();
  const source = choice === 'custom' ? custom : choice;
  useEffect(() => {
    if (!source || source === 'single') return;
    const request = new AbortController();
    const { signal } = request;
    async function load() {
      try {
        let bytes: ArrayBuffer;
        if (typeof source !== 'string') {
          if (!source) return;
          if (source.size > 12e6) {
            setLoaded({ source, error: 'Choose a font smaller than 12 MB.' });
            return;
          }
          bytes = await source.arrayBuffer();
        } else {
          const font = outlineFonts.find(font => font.id === source)!;
          const response = await fetch(`${import.meta.env.BASE_URL}assets/fonts/shapes/${font.file}`, { signal });
          if (!response.ok) throw Error();
          bytes = await response.arrayBuffer();
        }
        const { parse } = await import('opentype.js');
        if (!signal.aborted) setLoaded({ source, font: parse(bytes) });
      } catch {
        if (source && !signal.aborted) setLoaded({ source, error: 'This TrueType font could not be opened.' });
      }
    }
    void load();
    return () => request.abort();
  }, [source]);

  const font = loaded?.source === source ? loaded?.font : undefined;
  const outline = useMemo(() => {
    if (!text.trim()) return {};
    try {
      if (choice === 'single') return { paths: singleText(text) };
      if (!font) return {};
      const normalized = text.normalize('NFC');
      if (font.stringToGlyphs(normalized).some(glyph => glyph.index === 0))
        return { error: 'This font is missing a character in your text. Choose another font or edit the text.' };
      // Resolve each glyph's winding first, then join overlaps between glyphs.
      const contours = font.getPaths(normalized, 0, 0, 100, { kerning: true })
        .map(path => boolean(glyphContours(path.commands))).filter(paths => paths.length);
      const paths = contours.flat();
      if (!paths.length || paths.reduce((total, path) => total + path.length, 0) > 20_000)
        return { error: 'This text could not be outlined. Try shorter text or another font.' };
      const frame = bounds(paths);
      return { paths: fit(boolean(paths), 100, frame), glyphContours: fit(paths, 100, frame),
        glyphPathCounts: contours.map(group => group.length) };
    } catch {
      return { error: 'This text could not be outlined. Try shorter text or another font.' };
    }
  }, [choice, font, text]);
  return { ...outline, loading: !!source && source !== 'single' && loaded?.source !== source,
    error: (loaded?.source === source ? loaded?.error : undefined) ?? outline.error };
}
