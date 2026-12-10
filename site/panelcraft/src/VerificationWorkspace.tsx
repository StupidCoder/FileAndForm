import {useEffect, useMemo, useRef, useState} from 'react';
import {verificationGroupColors, verificationPieces, type AssemblyPlan, type AssemblyStep} from './assemblyVerification';
import {VerificationOrbit} from './Views';
import type {Project, Scene} from './model';
import {t} from './i18n';
import {ProjectButton} from '../../shared/ProjectButton';

const statusText = {
  verified: 'Verified for straight slides',
  blocked: 'No straight-slide sequence found',
  limit: 'The assembly search reached its limit.',
  unsupported: 'Straight-slide checks currently require flat panels with connected cut outlines.',
  empty: 'Add cut panels to check the assembly.',
};
const idle: AssemblyStep = {scope: '', scopeParts: [], label: '', placed: [], moving: [], offset: [0, 0, 0]};
const duration = 1100;
const colorPreference = 'panelcraft.verificationJointColors';

export function AssemblyVerification({project, scene}: {project: Project; scene: Scene}) {
  const [plan, setPlan] = useState<AssemblyPlan>();
  const [error, setError] = useState(false);
  const [index, setIndex] = useState(0);
  const [progress, setProgress] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [showFinished, setShowFinished] = useState(true);
  const [colorGroups, setColorGroups] = useState(() => {
    try {
      return localStorage.getItem(colorPreference) !== 'false';
    } catch {
      return true;
    }
  });
  const [fitRevision, setFitRevision] = useState(0);
  const progressRef = useRef(0);
  progressRef.current = progress;
  const pieces = useMemo(() => verificationPieces(scene), [scene]);
  const colors = useMemo(() => verificationGroupColors(scene), [scene]);
  const pieceNames = useMemo(() => new Map(pieces.map(piece => [piece.part.id, piece.part.name])), [pieces]);

  useEffect(() => {
    setPlan(undefined);
    setShowFinished(true);
    setError(false);
    setPlaying(false);
    setIndex(0);
    setProgress(0);
    const worker = new Worker(new URL('./assemblyVerification.worker.ts', import.meta.url), {type: 'module'});
    worker.onmessage = (event: MessageEvent<AssemblyPlan>) => setPlan(event.data);
    worker.onerror = () => setError(true);
    // Finishes and inlay images do not affect the geometry being checked.
    worker.postMessage({...project, parts: project.parts.map(part => ({...part, inlays: undefined}))});
    return () => worker.terminate();
  }, [project]);

  const count = plan?.steps.length ?? 0;
  const step = plan?.steps[index] ?? idle;
  const stop = step.stop ?? 1;
  const previewPlaced = useMemo(() => pieces.map(piece => piece.part.id), [pieces]);

  useEffect(() => {
    if (!playing || !count) return;
    let frame = 0;
    let start: number | undefined;
    const elapsed = progressRef.current * duration;
    function tick(time: number) {
      start ??= time - elapsed;
      const raw = (time - start) / duration;
      setProgress(Math.min(stop, raw));
      if (raw < stop + 0.3) {
        frame = requestAnimationFrame(tick);
      } else if (index + 1 < count) {
        setIndex(index + 1);
        setProgress(0);
      } else setPlaying(false);
    }
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [count, index, playing, stop]);

  function seek(next: number) {
    setShowFinished(false);
    setPlaying(false);
    setIndex(next);
    setProgress(plan?.steps[next]?.stop ?? 1);
  }
  function toggle() {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (showFinished) {
      setShowFinished(false);
      setIndex(0);
      setProgress(0);
    } else if (progress >= stop) {
      setIndex(index === count - 1 ? 0 : index + 1);
      setProgress(0);
    }
    setPlaying(true);
  }

  function toggleColors() {
    const next = !colorGroups;
    setColorGroups(next);
    try {
      localStorage.setItem(colorPreference, String(next));
    } catch { /* The toggle still works without storage. */ }
  }

  const preview = showFinished || !count;
  return (
    <div className="scene-views verification-workspace">
      <div className="scene-tools verification-controls">
        <button type="button" disabled={!count} onClick={toggle}>{t(playing ? 'Pause' : 'Play')}</button>
        <button type="button" disabled={index === 0} onClick={() => seek(index - 1)}>{t('Previous step')}</button>
        <button type="button" disabled={index + 1 >= count} onClick={() => seek(index + 1)}>{t('Next step')}</button>
        {count > 0 && (
          <input type="range" min={1} max={count} value={index + 1} disabled={count < 2}
            aria-label={t('Assembly step')} onChange={event => seek(Number(event.target.value) - 1)} />
        )}
        {!preview && <span>{t('Step {step} of {total}', {step: index + 1, total: count})}</span>}
        {count > 0 && <button type="button" aria-pressed={showFinished} onClick={() => {
          setPlaying(false);
          setShowFinished(!showFinished);
        }}>{t('Finished assembly')}</button>}
        <button type="button" aria-pressed={colorGroups} onClick={toggleColors}>
          {t('Joint colors')}
        </button>
        <ProjectButton icon="fitViews" label={t('Fit views')}
          tooltip={t('Center and zoom each view to fit the assembly.')}
          onClick={() => setFitRevision(value => value + 1)} />
      </div>
      <VerificationOrbit model={scene} pieces={pieces} colors={colorGroups ? colors : undefined} placed={preview ? previewPlaced : step.placed}
        moving={preview ? idle.moving : step.moving} blockers={preview ? idle.moving : step.blockers ?? idle.moving}
        offset={step.offset} progress={Math.min(progress, stop)}
        frameParts={preview ? previewPlaced : step.scopeParts} fitRevision={fitRevision} />
      <div className="scene-hint verification-summary">
        <p role="status">{t(error ? 'Could not check the assembly.' : plan ? statusText[plan.status] : 'Checking assembly…')}</p>
        {!preview && step.label && <p>{t(step.scope)} · {step.stop === undefined ? t('Place {name}', {name: t(step.label)})
          : t('Trying to place {name}', {name: t(step.label)})}</p>}
        {!preview && !!step.blockers?.length && <p>{t('Blocked by {parts}', {
          parts: step.blockers.map(id => t(pieceNames.get(id) ?? id)).join(', '),
        })}</p>}
      </div>
    </div>
  );
}
