import type {Part, Project} from './model';

export const finishes = {
  Birch: '#e5c592',
  MDF: '#b89265',
  Pine: '#648978',
  Cherry: '#c08458',
  Walnut: '#836149',
  Snow: '#eae2cd',
};

export type Stock = Pick<Part, 'stock' | 'thickness'>;
export type StockFit = Stock & {allowance: number};
export const defaultStock: Stock = {stock: 'Birch', thickness: 3};

export function stockKey({stock, thickness}: Stock) {
  return stock + ':' + thickness;
}

export function projectStocks(project: Project): Stock[] {
  const stocks = new Map<string, Stock>();
  for (const part of project.parts) {
    if (part.kind === 'panel' || part.kind === 'shelf') stocks.set(stockKey(part), part);
  }
  for (const fit of project.stockFits ?? []) stocks.set(stockKey(fit), fit);
  return [...stocks.values()];
}

export function stockAllowance(project: Project, stock: Stock) {
  return project.stockFits?.find((fit) => stockKey(fit) === stockKey(stock))?.allowance ?? 0;
}

export function withStockFit(project: Project, {stock, thickness}: Stock, allowance: number): Project {
  project = migrateStockFits(project);
  const key = stockKey({stock, thickness});
  const fits = project.stockFits ?? [];
  if (fits.some((fit) => stockKey(fit) === key && fit.allowance === allowance)) return project;
  return {...project, stockFits: [...fits.filter((fit) => stockKey(fit) !== key), {stock, thickness, allowance}]};
}

export function validStockFits(fits: StockFit[]) {
  return Array.isArray(fits) && fits.every((fit) => fit && typeof fit.stock === 'string' && Object.hasOwn(finishes, fit.stock) &&
    Number.isFinite(fit.thickness) && fit.thickness >= 0.5 && fit.thickness <= 20 &&
    Number.isFinite(fit.allowance) && fit.allowance >= -0.4 && fit.allowance <= 2) &&
    new Set(fits.map(stockKey)).size === fits.length;
}

export function migrateStockFits(project: Project): Project {
  if (project.allowance === undefined) return project;
  const {allowance, ...current} = project;
  const stockFits = [...(current.stockFits ?? [])];
  if (allowance !== 0) {
    const stocks = projectStocks(current);
    // Older empty scenes only recorded the fit, with no material or gauge.
    for (const {stock, thickness} of stocks.length ? stocks : [defaultStock]) {
      if (!stockFits.some((fit) => stockKey(fit) === stockKey({stock, thickness}))) {
        stockFits.push({stock, thickness, allowance});
      }
    }
  }
  return {...current, stockFits};
}
