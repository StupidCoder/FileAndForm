import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

type Point = { x: number; y: number };

const fitted = { zoom: 1, x: 0, y: 0 };
const center = { x: .5, y: .5 };
const minZoom = .5, maxZoom = 1024;
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const eventPoint = (event: MouseEvent | PointerEvent<SVGSVGElement>): Point => ({ x: event.clientX, y: event.clientY });

/** The camera tracks offsets as fractions of the fitted view box. This keeps
 * its position stable when the geometry is recomputed or the panel resizes. */
export function useSectionView() {
  const ref = useRef<SVGSVGElement>(null);
  const [camera, setCamera] = useState(fitted);
  const pointers = useRef(new Map<number, Point>());
  const suppressClick = useRef(false);
  const [dragging, setDragging] = useState(false);

  const move = useCallback((factor: number, from = center, to = from) => {
    setCamera(view => {
      const zoom = Math.max(minZoom, Math.min(maxZoom, view.zoom * factor));
      return { zoom, x: view.x + from.x / view.zoom - to.x / zoom, y: view.y + from.y / view.zoom - to.y / zoom };
    });
  }, []);

  const relative = useCallback(({ x, y }: Point): Point => {
    const svg = ref.current;
    const transform = svg?.getScreenCTM();
    if (!svg || !transform) return center;
    const p = new DOMPoint(x, y).matrixTransform(transform.inverse());
    const box = svg.viewBox.baseVal;
    return { x: (p.x - box.x) / box.width, y: (p.y - box.y) / box.height };
  }, []);

  useEffect(() => {
    const svg = ref.current!;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      if (pointers.current.size) return;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? svg.clientHeight : 1;
      const delta = Math.max(-1, Math.min(1, -event.deltaY * unit * .002));
      move(Math.exp(delta), relative(eventPoint(event)));
    };
    svg.addEventListener('wheel', wheel, { passive: false });
    return () => svg.removeEventListener('wheel', wheel);
  }, [move, relative]);

  function onPointerDown(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0 || pointers.current.size >= 2) return;
    if (!pointers.current.size) suppressClick.current = false;
    pointers.current.set(event.pointerId, eventPoint(event));
    // Capture on the hit element so an ordinary tap still selects its piece.
    (event.target as Element).setPointerCapture(event.pointerId);
    if (pointers.current.size === 2) {
      suppressClick.current = true;
      setDragging(true);
    }
  }

  function onPointerMove(event: PointerEvent<SVGSVGElement>) {
    const previous = pointers.current.get(event.pointerId);
    if (!previous) return;
    const next = eventPoint(event);
    const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
    if (!other && !suppressClick.current && distance(previous, next) < 4) return;
    suppressClick.current = true;
    setDragging(true);
    pointers.current.set(event.pointerId, next);
    if (!other) {
      move(1, relative(previous), relative(next));
      return;
    }
    const factor = Math.max(1, distance(other, next)) / Math.max(1, distance(other, previous));
    move(factor, relative(midpoint(other, previous)), relative(midpoint(other, next)));
  }

  function endPointer(event: PointerEvent<SVGSVGElement>) {
    pointers.current.delete(event.pointerId);
    if (!pointers.current.size) setDragging(false);
  }

  function focus(point: Point, magnification: number) {
    const zoom = Math.max(1, Math.min(maxZoom, magnification));
    setCamera({ zoom, x: point.x - .5 / zoom, y: point.y - .5 / zoom });
  }

  const fit = () => setCamera(fitted);

  function onKeyDown(event: KeyboardEvent<SVGSVGElement>) {
    switch (event.key) {
      case '+': case '=': move(1.5); break;
      case '-': move(1 / 1.5); break;
      case '0': fit(); break;
      case 'ArrowLeft': move(1, center, { x: .6, y: .5 }); break;
      case 'ArrowRight': move(1, center, { x: .4, y: .5 }); break;
      case 'ArrowUp': move(1, center, { x: .5, y: .6 }); break;
      case 'ArrowDown': move(1, center, { x: .5, y: .4 }); break;
      default: return;
    }
    event.preventDefault();
  }

  return {
    camera, fit, focus, move, canZoomIn: camera.zoom < maxZoom, canZoomOut: camera.zoom > minZoom,
    svgProps: {
      ref, onPointerDown, onPointerMove, onPointerUp: endPointer, onPointerCancel: endPointer,
      onLostPointerCapture: endPointer, onKeyDown, tabIndex: 0,
      onClickCapture: (event: React.MouseEvent<SVGSVGElement>) => {
        if (suppressClick.current && event.detail) event.stopPropagation();
      },
      'data-dragging': dragging,
    },
  };
}
