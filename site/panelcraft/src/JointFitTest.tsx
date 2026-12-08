import {useMemo, useState, type ReactNode} from 'react';
import {NumberField} from '../../shared/NumberField';
import {downloadFile} from '../../slicestack/src/export/download';
import {pageSvg} from './cutPages';
import {fitAllowances, fitTestSheet} from './fitTest';
import {t} from './i18n';
import type {Project} from './model';
import {stockAllowance, type Stock} from './stockFits';

const recipeKey = 'panelcraft.fitTest.recipe';
function lastSheet() {
  try {
    const saved = JSON.parse(localStorage.getItem(recipeKey) ?? 'null');
    if (
      saved &&
      Number.isFinite(saved.first) &&
      Number.isFinite(saved.step) &&
      saved.step >= 0.01 &&
      saved.step <= 0.25 &&
      fitAllowances(saved.first, saved.step).every((v) => v >= -0.4 && v <= 2)
    ) {
      return {first: Number(saved.first), step: Number(saved.step)};
    }
  } catch {
    /* Use the standard series when preferences are unavailable. */
  }
  return {first: 0, step: 0.05};
}

export function JointGuide() {
  return (
    <div className="material-guide">
      <svg role="img" aria-label={t('Testing a tab in a numbered slot')} viewBox="0 0 165 80">
        <path d="M66 8h87v57H66z" fill="#dcba8c" stroke="#765944" />
        <path d="M85 34h36v5H85z" fill="#584736" />
        <text x="137" y="52" fill="#584736" fontSize="13">
          3
        </text>
        <path d="M6 57h18l12-9h35l-12 9h17l-21 17H-1z" fill="#e5c798" stroke="#765944" />
        <path d="M70 46l12-9m-6 0h6l-1 6" fill="none" stroke="#24675e" strokeWidth="2" />
      </svg>
      <div>
        <p>
          {t(
            'Use your project stock and laser settings. Score the blue numbers first, then cut the red outlines at 100%.',
          )}
        </p>
        <p>
          {t(
            'Slide the base tab into each numbered wall, starting with 1. Choose the wall with the fit you want.',
          )}
        </p>
      </div>
    </div>
  );
}

export function useJointFitSheet(stock: Stock) {
  const {thickness} = stock;
  const [recipe] = useState(lastSheet);
  const [first, setFirst] = useState(recipe.first);
  const [step, setStep] = useState(recipe.step);
  const [wall, selectWall] = useState<{stock: Stock; index: number} | null>(null);
  const selected =
    wall?.stock.stock === stock.stock && wall.stock.thickness === thickness ? wall.index : null;
  const setSelected = (index: number | null) => selectWall(index === null ? null : {stock, index});
  const allowances = useMemo(() => fitAllowances(first, step), [first, step]);
  const sheet = useMemo(
    () =>
      allowances.every((v) => v >= -0.4 && v <= 2) ? fitTestSheet(thickness, allowances, stock.stock) : null,
    [thickness, allowances, stock.stock],
  );
  function download() {
    if (!sheet) return;
    try {
      localStorage.setItem(recipeKey, JSON.stringify({first, step}));
    } catch {
      /* Storage is optional. */
    }
    downloadFile(
      pageSvg(sheet, 0),
      'panelcraft-joint-fit-' + stock.stock.toLowerCase() + '-' + thickness + 'mm.svg',
      'image/svg+xml',
    );
  }
  return {
    sheet,
    selected,
    allowances,
    first,
    step,
    download,
    setSelected,
    setFirst: (value: number) => {
      setSelected(null);
      setFirst(value);
    },
    setStep: (value: number) => {
      setSelected(null);
      setStep(value);
    },
  };
}

export function FitTest({
  project,
  stock,
  stockFields,
  fit,
  apply,
}: {
  project: Project;
  stock: Stock;
  stockFields: ReactNode;
  fit: ReturnType<typeof useJointFitSheet>;
  apply: (stock: Stock, value: number) => void;
}) {
  const {sheet, selected, allowances, first, step, setSelected, setFirst, setStep} = fit;
  return (
    <div className="material-test-body">
      <div className="split-controls">
        <h3>{t('Test settings')}</h3>
        {stockFields}
        <NumberField
          label={t('First slot allowance (mm)')}
          value={first}
          min={-0.4}
          max={2}
          step={0.01}
          onChange={(v) => {
            if (v >= -0.4 && v <= 2) setFirst(Math.round(v * 100) / 100);
          }}
        />
        <NumberField
          label={t('Step toward tighter fit (mm)')}
          value={step}
          min={0.01}
          max={0.25}
          step={0.01}
          onChange={(v) => {
            if (v >= 0.01 && v <= 0.25) setStep(Math.round(v * 100) / 100);
          }}
        />
      </div>
      <div className="split-controls test-results">
        <h3>{t('Test result')}</h3>
        {sheet ? (
          <>
            <label>
              {t('Best-fitting wall')}
              <select
                aria-label={t('Best-fitting wall')}
                value={selected ?? ''}
                onChange={(e) => setSelected(e.target.value === '' ? null : Number(e.target.value))}
              >
                <option value="">{t('Choose a wall…')}</option>
                {allowances.map((v, i) => (
                  <option key={i} value={i}>
                    {i + 1} · {v.toFixed(2)} mm
                  </option>
                ))}
              </select>
            </label>
            {project.stockFits?.some((f) => f.stock === stock.stock && f.thickness === stock.thickness) && (
              <p role="status">
                {t('Saved kerf compensation')} · {stockAllowance(project, stock).toFixed(2)} mm
              </p>
            )}
          </>
        ) : (
          <p role="status">{t('Keep all seven allowances between −0.40 and 2.00 mm.')}</p>
        )}
        <button
          className="primary"
          disabled={!sheet || selected === null}
          onClick={() => {
            if (sheet && selected !== null) apply(stock, allowances[selected]);
          }}
        >
          {t('Save joint fit')}
        </button>
      </div>
    </div>
  );
}
