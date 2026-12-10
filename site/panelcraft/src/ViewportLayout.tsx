import {useEffect, useState} from 'react';
import {t} from './i18n';

export const constructionViews = ['Orbit', 'Top', 'Left', 'Front', 'Design'] as const;
export type ConstructionView = typeof constructionViews[number];
export const viewportLayouts = ['One view', 'Two views', 'Four views'] as const;
export type ViewportLayout = typeof viewportLayouts[number];

type Preferences = {
  layout: ViewportLayout;
  views: Record<ViewportLayout, ConstructionView[]>;
  split: Record<'width' | 'height', number>;
};

const storageKey = 'panelcraft.viewports';
const defaults: Preferences['views'] = {
  'One view': ['Orbit'],
  'Two views': ['Orbit', 'Design'],
  'Four views': ['Orbit', 'Top', 'Front', 'Left'],
};

function limit(value: number) {
  return Math.min(80, Math.max(20, value));
}

function initialPreferences(): Preferences {
  const fallback: Preferences = {
    layout: matchMedia('(max-width: 760px)').matches ? 'One view' : 'Four views',
    views: {...defaults},
    split: {width: 50, height: 50},
  };
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null') as Preferences | null;
    if (saved && viewportLayouts.includes(saved.layout)) {
      for (const layout of viewportLayouts) {
        const choices = saved.views?.[layout];
        if (Array.isArray(choices) && choices.length === defaults[layout].length &&
          choices.every(view => constructionViews.includes(view))) fallback.views[layout] = choices;
      }
      for (const axis of ['width', 'height'] as const) {
        const value = saved.split?.[axis];
        if (Number.isFinite(value)) fallback.split[axis] = limit(value);
      }
      fallback.layout = saved.layout;
    } else {
      const previous = localStorage.getItem('panelcraft.view');
      const view = previous === 'Side' ? 'Left' : previous as ConstructionView;
      if (constructionViews.includes(view)) {
        fallback.layout = 'One view';
        fallback.views['One view'] = [view];
      } else if (previous === 'Four views') fallback.layout = previous;
    }
  } catch { /* Optional display preferences. */ }
  return fallback;
}

export function useViewportLayout() {
  const [preferences, setPreferences] = useState(initialPreferences);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [designRequest, setDesignRequest] = useState(0);
  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(preferences));
    } catch { /* Optional display preferences. */ }
  }, [preferences]);
  return {
    ...preferences, expanded, setExpanded, designRequest,
    showDesign: () => {
      setExpanded(null);
      setDesignRequest(request => request + 1);
      setPreferences(value => {
        if (value.views[value.layout].includes('Design')) return value;
        return {...value, layout: 'Two views', views: {
          ...value.views,
          'Two views': value.views['Two views'].includes('Design')
            ? value.views['Two views'] : [value.views['Two views'][0], 'Design'],
        }};
      });
    },
    setLayout: (layout: ViewportLayout) => setPreferences(value => value.layout === layout ? value : {...value, layout}),
    setView: (index: number, view: ConstructionView) => setPreferences(value => ({
      ...value,
      views: {...value.views, [value.layout]: value.views[value.layout].map((previous, i) => i === index ? view : previous)},
    })),
    setSplit: (axis: 'width' | 'height', fraction: number) => setPreferences(value => ({
      ...value, split: {...value.split, [axis]: limit(fraction)},
    })),
  };
}

export function ViewportDivider({axis, value, change}: {
  axis: 'width' | 'height';
  value: number;
  change: (value: number) => void;
}) {
  const vertical = axis === 'width';
  return <div
    className={'viewport-divider ' + (vertical ? 'vertical' : 'horizontal')}
    role="separator" tabIndex={0} aria-orientation={vertical ? 'vertical' : 'horizontal'}
    aria-label={t(vertical ? 'Resize viewport columns' : 'Resize viewport rows')}
    aria-valuemin={20} aria-valuemax={80} aria-valuenow={Math.round(value)}
    onPointerDown={event => {
      if (event.button !== 0) return;
      event.currentTarget.focus();
      event.currentTarget.setPointerCapture(event.pointerId);
    }}
    onPointerMove={event => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const bounds = event.currentTarget.parentElement!.getBoundingClientRect();
      const position = vertical ? event.clientX - bounds.left : event.clientY - bounds.top;
      change(100 * position / bounds[axis]);
    }}
    onDoubleClick={() => change(50)}
    onKeyDown={event => {
      const keys = vertical ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
      const index = keys.indexOf(event.key);
      if (index < 0 && event.key !== 'Home' && event.key !== 'End') return;
      event.preventDefault();
      change(event.key === 'Home' ? 20 : event.key === 'End' ? 80 : value + (index === 0 ? -2 : 2));
    }}
  />;
}
