import { initial, shapeLayer, uid, validateProject, type Paths, type ShapeLayer } from '../../cutcharm/src/model';

export const finishes = ['maple', 'walnut', 'oak', 'cherry', 'solid'] as const;
export type Finish = typeof finishes[number];

export interface Stock {
  id: string;
  name: string;
  finish: Finish;
  color: string;
  width: number;
  height: number;
  thickness: number;
  kerf: number;
  photo?: string;
}

export interface Region {
  shape: ShapeLayer;
  stockId: string;
  grain: number;
  stockX: number;
  stockY: number;
}

export interface InlayProject {
  panelOutline?: Paths; // Panel face in board coordinates, with intentional openings.
  version: 1;
  name: string;
  base: Stock;
  stocks: Stock[];
  regions: Region[];
  clearance: number;
  mode: 'laser' | 'cnc';
  depth: number;
  guide: boolean;
}

export interface FitProfile {
  id: string;
  name: string;
  stock: string;
  thickness: number;
  kerf: number;
  baseStock: string;
  baseThickness: number;
  baseKerf: number;
  clearance: number;
  settings: string;
}

export const palette: Record<Finish, string> = {
  maple: '#ddb888', walnut: '#76513a', oak: '#ba935d', cherry: '#b97951', solid: '#648380',
};

export function newStock(finish: Finish = 'walnut', name = 'Walnut'): Stock {
  return { id: uid(), name, finish, color: palette[finish], width: 180, height: 115, thickness: 3, kerf: 0 };
}

export function newProject(example = false): InlayProject {
  const base = { ...newStock('maple', 'Maple'), width: 164, height: 112 };
  const walnut = newStock();
  const cherry = newStock('cherry', 'Cherry');
  const motifs: [ShapeLayer['shape'], string, Stock, number, number, number, number][] = [
    ['crescent-moon', 'Crescent', walnut, 65, 53, 78, -21],
    ['flower', 'Blossom', cherry, 111, 66, 45, 10],
    ['star', 'North star', walnut, 110, 31, 18, 12],
    ['circle', 'Dot', walnut, 129, 44, 8, 0],
    ['circle', 'Small dot', cherry, 91, 22, 8, 0],
    ['circle', 'Center', walnut, 111, 66, 12, 0],
  ];
  return {
    version: 1, name: example ? 'Moon garden' : 'Untitled inlay', base, stocks: [walnut, cherry],
    regions: example ? motifs.map(([kind, name, stock, x, y, size, rotation]) => ({
      shape: { ...shapeLayer(kind), name, x, y, size, rotation, crescentBlunt: true, flowerRings: 1 },
      stockId: stock.id, grain: kind === 'crescent-moon' ? -23 : 0, stockX: x, stockY: y,
    })) : [],
    clearance: .08, mode: 'laser', depth: 2, guide: false,
  };
}

const finite = (value: number, min: number, max: number) => Number.isFinite(value) && value >= min && value <= max;
const name = (value: unknown) => typeof value === 'string' && value.length <= 80;
function validStock(stock: Stock, max: number, min = 10) {
  return !!stock && typeof stock.id === 'string' && /^[a-z0-9-]{1,60}$/i.test(stock.id) && name(stock.name) &&
    finishes.includes(stock.finish) && /^#[0-9a-f]{6}$/i.test(stock.color) &&
    finite(stock.width, min, max) && finite(stock.height, min, max) &&
    finite(stock.thickness, .1, 100) && finite(stock.kerf, 0, 2) &&
    (stock.photo === undefined || (typeof stock.photo === 'string' && stock.photo.length <= 2e6 && /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(stock.photo)));
}

export function parseInlayProject(source: string): InlayProject {
  if (source.length > 18e6) throw Error('Inlay project is larger than 18 MB.');
  return validateInlayProject(JSON.parse(source));
}

export function validateInlayProject(project: InlayProject): InlayProject {
  if (!project || project.version !== 1 || !name(project.name) || !validStock(project.base, project.panelOutline ? 2400 : 400, project.panelOutline ? .001 : 10) ||
      !Array.isArray(project.stocks) || project.stocks.length < 1 || project.stocks.length > 6 ||
      !project.stocks.every(stock => validStock(stock, 1000)) ||
      new Set([project.base.id, ...project.stocks.map(stock => stock.id)]).size !== project.stocks.length + 1 ||
      !Array.isArray(project.regions) || project.regions.length > 40 ||
      !finite(project.clearance, -.3, 1) || !finite(project.depth, .1, 50) ||
      !['laser', 'cnc'].includes(project.mode) || typeof project.guide !== 'boolean') throw Error('Choose a valid InlayFit project.');
  if (project.panelOutline !== undefined) {
    const paths = project.panelOutline;
    if (!Array.isArray(paths) || !paths.length || paths.length > 20000 ||
      !paths.every(r => Array.isArray(r) && r.length >= 3 && r.every(p => p &&
        finite(p.X, -.001, project.base.width + .001) && finite(p.Y, -.001, project.base.height + .001))) ||
      paths.reduce((sum,r)=>sum+r.length,0)>200000) throw Error('Invalid panel outline.');
  }
  for (const region of project.regions) {
    if (!region || !region.shape || region.shape.type !== 'shape' || !project.stocks.some(stock => stock.id === region.stockId) ||
        !finite(region.stockX, -1000, 2000) || !finite(region.stockY, -1000, 2000) ||
        !finite(region.grain, -180, 180)) throw Error('The project contains an invalid region.');
  }
  // Reuse CutCharm's validation for shape parameters and imported paths. Photo
  // data is validated separately and stays outside the shape payload.
  const shapes = validateProject(initial(project.regions.map(region => region.shape)), project.panelOutline ? 2400 : 400).woods[0].layers as ShapeLayer[];
  if (shapes.some(shape => !/^[a-z0-9-]{1,60}$/i.test(shape.id))) throw Error('The project contains an invalid region.');
  return { ...project, regions: project.regions.map((region, index) => ({ ...region, shape: shapes[index] })) };
}
