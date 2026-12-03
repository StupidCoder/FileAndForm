import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';

export function PickerStrip({ choices, selected, previous, next }: {
  choices: { id: string; label: string; preview: ReactNode; select: () => void }[];
  selected?: string;
  previous: string;
  next: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [back, setBack] = useState(false);
  const [forward, setForward] = useState(false);
  const checkScroll = useCallback(() => {
    const node = list.current!;
    setBack(node.scrollLeft > 1);
    setForward(node.scrollLeft + node.clientWidth < node.scrollWidth - 1);
  }, []);

  useEffect(() => {
    const node = list.current!;
    checkScroll();
    const observer = new ResizeObserver(checkScroll);
    observer.observe(node);
    return () => observer.disconnect();
  }, [checkScroll]);

  useEffect(() => {
    const node = list.current!;
    const active = node.querySelector('[aria-pressed="true"]');
    if (!active) return;
    const viewport = node.getBoundingClientRect();
    const card = active.getBoundingClientRect();
    if (card.left < viewport.left) node.scrollLeft += card.left - viewport.left;
    if (card.right > viewport.right) node.scrollLeft += card.right - viewport.right;
    checkScroll();
  }, [checkScroll, selected]);

  const scroll = (direction: number) => {
    const node = list.current!;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollBy({ left: direction * node.clientWidth * .72, behavior: reduced ? 'instant' : 'smooth' });
  };
  return <div className="model-strip">
    <button type="button" className="suite-button model-strip-arrow" disabled={!back} aria-label={previous} onClick={() => scroll(-1)}>‹</button>
    <div className="model-sample-list" ref={list} onScroll={checkScroll}>
      {choices.map(choice => <button key={choice.id} type="button" className="suite-button"
        aria-pressed={selected === choice.id} onClick={choice.select}>
        {choice.preview}<span>{choice.label}</span>
      </button>)}
    </div>
    <button type="button" className="suite-button model-strip-arrow" disabled={!forward} aria-label={next} onClick={() => scroll(1)}>›</button>
  </div>;
}
