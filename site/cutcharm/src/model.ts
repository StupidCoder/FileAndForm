import { validModelTrace, type ModelTrace } from './ModelTrace';

export type Point = { X: number; Y: number };
export type Paths = Point[][];
export type Bounds = { x: number; y: number; w: number; h: number };
export const SHAPES = [
    'circle', 'rectangle', 'polygon', 'star', 'heart', 'gear', 'leaf', 'christmas-tree', 'egg',
    'snowflake', 'crescent-moon', 'bell', 'scalloped-medallion', 'gingerbread-man', 'ghost', 'flower', 'butterfly', 'cloud', 'tree', 'clover', 'svg',
] as const;
export type Shape = typeof SHAPES[number];
export const MIN_SHAPE_SIZE = 8;
export const MAX_SHAPE_SIZE = 400;
export const MIN_ASPECT = .2;
export const MAX_ASPECT = 2;
export const MODES = ['solid', 'outlined', 'cut', 'scoring'] as const;
export const FILL_PATTERNS = [
    'rays', 'spiral', 'grid', 'hexagon-grid', 'maze', 'twisted-shapes', 'packed-shapes', 'voronoi', 'branching-scrollwork',
    'floral-filigree', 'flowering-vines', 'star-and-cross', 'leaf-veins', 'truchet', 'guilloche', 'easter-egg', 'staggered-holes',
] as const;
export type FillPattern = typeof FILL_PATTERNS[number];
export const PATTERNS = ['none', ...FILL_PATTERNS] as const;
export type Pattern = typeof PATTERNS[number];
export const SCORE_STYLES = ['outline', 'solid', 'crosshatch', ...FILL_PATTERNS] as const;
export const MAZE_STYLES = ['circular', 'rectangular'] as const;
export type MazeStyle = typeof MAZE_STYLES[number];
export const TREE_STYLES = ['classic', 'detailed'] as const;
export type TreeStyle = typeof TREE_STYLES[number];
export const TREE_CROWNS = ['rounded', 'spreading', 'tall'] as const;
export type TreeCrown = typeof TREE_CROWNS[number];
export const LEAF_STYLES = ['smooth', 'heart-shaped', 'ivy', 'maple'] as const;
export type LeafStyle = typeof LEAF_STYLES[number];
export const SNOWFLAKE_TIPS = ['pointed', 'flat', 'forked'] as const;
export type SnowflakeTip = typeof SNOWFLAKE_TIPS[number];
export const DEFAULT_MAZE_DENSITY = 5;
export const DEFAULT_VORONOI_DENSITY = 24;
export const DEFAULT_SCROLL_COUNT = 24;
export const DEFAULT_MIN_PATTERN_FEATURE = .5;
export const DEFAULT_FILIGREE_AXES = 6;
export const MIN_FILIGREE_AXES = 3;
export const MAX_FILIGREE_AXES = 12;
export const DEFAULT_FOLIAGE_DENSITY = 24;
export const DEFAULT_FOLIAGE_FLOWERS = 30;
export const DEFAULT_TWIST_COUNT = 13;
export const DEFAULT_SQUARE_TWIST = 14;
export const DEFAULT_STAR_TWIST = 4;
export const DEFAULT_TWIST_POINTS = 12;
export const DEFAULT_TWIST_DEPTH = .72;
export const DEFAULT_MIN_MOTIF_SIZE = 3;
export const DEFAULT_MAX_MOTIF_SIZE = 32;
export const DEFAULT_SNOWFLAKE_BRANCHES = 3;
export const DEFAULT_SNOWFLAKE_WIDTH = 11;
export const DEFAULT_CRESCENT_THICKNESS = 26;
export const DEFAULT_HEART_TIP_ANGLE = 90;
export const MIN_HEART_TIP_ANGLE = 20;
export const MAX_HEART_TIP_ANGLE = 150;
export const DEFAULT_BELL_FLARE = 36;
export const DEFAULT_SCALLOPS = 12;
export const DEFAULT_SCALLOP_DEPTH = 12;
export const DEFAULT_FLOWER_RINGS = 2;
export const DEFAULT_CLOUD_PUFFS = 4;
export const DEFAULT_TREE_TRUNK_WIDTH = 18;
export const DEFAULT_TREE_BRANCH_PAIRS = 4;
export const DEFAULT_LATTICE_TILE = 24;
export const DEFAULT_HEXAGON_TILE = 16;
export const DEFAULT_TRUCHET_TILE = 18;
export const DEFAULT_VEIN_PAIRS = 7;
export const DEFAULT_GUILLOCHE_LOBES = 12;
export const DEFAULT_GUILLOCHE_OVERLAP = 72;
export const DEFAULT_GUILLOCHE_SPACING = 7;
export const HOLE_DIAMETER = { min: .2, max: 100, initial: 2 };
export const HOLE_GAP = { min: .1, max: 100, initial: .8 };
export type StaggeredHoleOptions = {
    holeDiameter?: number;
    holeGap?: number;
    patternRotation?: number;
    patternX?: number;
    patternY?: number;
};
export const PACKED_SHAPES = ['star', 'circle', 'square', 'heart'] as const;
export type PackedShape = typeof PACKED_SHAPES[number];

interface LayerBase {
    cornerRadius?: number;
    id: string;
    name: string;
    visible: boolean;
    x: number;
    y: number;
    rotation: number;
}

export interface ShapeFill extends StaggeredHoleOptions {
    design: typeof MODES[number];
    border: number;
    pattern: Pattern;
    count: number;
    width: number;
    turns: number;
    patternSeed?: number;
    mazeStyle?: MazeStyle;
    mazeDensity?: number;
    voronoiDensity?: number;
    scrollCount?: number;
    scrollMinFeature?: number;
    filigreeAxes?: number;
    filigreeMinFeature?: number;
    foliageDensity?: number;
    foliageFlowers?: number;
    foliageMinFeature?: number;
    tileSize?: number;
    veinPairs?: number;
    veinMinFeature?: number;
    guillocheLobes?: number;
    guillocheOverlap?: number;
    guillocheSpacing?: number;
    twistShape?: 'square' | 'star';
    twistCount?: number;
    twistPoints?: number;
    twistDepth?: number;
    squareTwist?: number;
    starTwist?: number;
    packedShape?: PackedShape;
    minMotifSize?: number;
    maxMotifSize?: number;
    patternOriginMode?: 'word' | 'letter';
    inlayBackground?: boolean;
}

export type FillOptions = Partial<ShapeFill>;

export interface ShapeLayer extends LayerBase, ShapeFill {
    type: 'shape';
    shape: Shape;
    size: number;
    aspect: number;
    uniformScaling?: boolean;
    points: number;
    depth: number;
    heartProfile?: 'classic' | 'adjustable';
    heartSideCurvature?: number;
    heartTipAngle?: number;
    gearToothAtTop?: boolean;
    toothWallAngle?: number;
    treeStyle?: TreeStyle;
    treeSeed?: number;
    treeTrunk?: boolean;
    leafStyle?: LeafStyle;
    leafSeed?: number;
    snowflakeBranches?: number;
    snowflakeWidth?: number;
    snowflakeTip?: SnowflakeTip;
    snowflakeSeed?: number;
    crescentThickness?: number;
    crescentBlunt?: boolean;
    bellFlare?: number;
    bellClapper?: boolean;
    scallops?: number;
    scallopDepth?: number;
    shapeSeed?: number;
    ghostFace?: boolean;
    gingerbreadIcing?: boolean;
    cloverLeaflets?: 3 | 4;
    cloverStem?: boolean;
    flowerRings?: number;
    butterflyAntennae?: boolean;
    cloudPuffs?: number;
    cloudFlatBase?: boolean;
    trunkWidth?: number;
    treeSideBranches?: boolean;
    treeCrown?: TreeCrown;
    treeTrunkLength?: number;
    treeLeafless?: boolean;
    treeBranchPairs?: number;
    scoreStyle: typeof SCORE_STYLES[number];
    scoreSpacing: number;
    scoreAngle: number;
    paths?: Paths;
    svgViewBox?: Bounds;
    // Contiguous runs of contours from the font, one run per positioned glyph.
    glyphPathCounts?: number[];
}

export interface ScoreLayer extends LayerBase {
    type: 'score';
    source: 'svg' | 'text';
    scale: number;
    text: string;
    font: 'outline' | 'single';
    paths: Paths;
}

export type Layer = ShapeLayer | ScoreLayer;

export function layerFillPattern(layer: ShapeLayer): FillPattern | undefined {
    if (layer.design === 'cut') return layer.pattern === 'staggered-holes' ? layer.pattern : undefined;
    const style = layer.design === 'scoring' ? layer.scoreStyle : layer.design === 'outlined' ? layer.pattern : undefined;
    return FILL_PATTERNS.find(pattern => pattern === style);
}

export interface Bridge { id: string; a: Point; b: Point; width: number }
export const WOOD_LIMIT = 12;
export interface WoodLayer {
    id: string;
    name: string;
    visible: boolean;
    thickness: number;
    color: string;
    layers: Layer[];
    bridges: Bridge[];
}
export interface WasteRelief {
    enabled: boolean;
    spacing: number;
    color: string;
}
export const DEFAULT_WASTE_RELIEF: WasteRelief = { enabled: false, spacing: 15, color: '#008000' };
export const MIN_WASTE_GRID_SPACING = 2;
export const MAX_WASTE_GRID_SPACING = 100;

export interface StandingBase {
    enabled: boolean;
    tabLayer?: string;
    baseLayer?: string;
    width: number;
    depth: number;
    tabWidth: number;
    tabOffset: number;
    slotX: number;
    slotY: number;
    allowance: number;
    endClearance: number;
    outline?: Paths;
}
export const DEFAULT_STAND: StandingBase = {
    enabled: false, width: 65, depth: 38, tabWidth: 12, tabOffset: 0,
    slotX: 0, slotY: 0, allowance: 0, endClearance: 0,
};

export interface Project {
    stand?: StandingBase;
    version: 3;
    woods: WoodLayer[];
    bridgeWidth: number;
    hanger: boolean;
    hangerMode: 'auto' | 'manual';
    hangerLayerId?: string;
    hangerPosition?: number;
    hole: number;
    rim: number;
    cutColor: string;
    scoreColor: string;
    wasteRelief?: WasteRelief;
    includeLayoutGuides?: boolean;
    modelTraces?: ModelTrace[];
}

type SingleWoodProject = Omit<Project, 'version' | 'woods'> & {
    version: 2; layers: Layer[]; bridges: Bridge[]; thickness: number; wood: string;
};

export const uid = () => crypto.randomUUID();
const labels: Record<string, string> = {
    'branching-scrollwork': 'Bamboo spirals',
    'floral-filigree': 'Floral Filigree',
    'star-and-cross': 'Star-and-cross lattice',
    'hexagon-grid': 'Hexagon grid',
    truchet: 'Truchet curves',
    guilloche: 'Guilloché',
    'gingerbread-man': 'Gingerbread Man',
    'easter-egg': 'Easter Egg',
};
export const label = (name: string) => labels[name] ?? name[0].toUpperCase() + name.slice(1).replaceAll('-', ' ');

export function hasResizableAxes(layer: Layer | undefined): layer is ShapeLayer & { shape: 'circle' | 'rectangle' } {
    return layer?.type === 'shape' && (layer.shape === 'circle' || layer.shape === 'rectangle');
}

export function heartProfile(layer: ShapeLayer) {
    return layer.heartProfile ?? (layer.heartTipAngle !== undefined || layer.heartSideCurvature !== undefined ? 'adjustable' : 'classic');
}

export function shapeAspect(width: number, height: number) {
    return Math.max(MIN_ASPECT, Math.min(MAX_ASPECT, height / width));
}

function layerBase(name: string): LayerBase {
    return { id: uid(), name, visible: true, x: 0, y: 0, rotation: 0 };
}

export function shapeLayer(shape: Shape): ShapeLayer {
    return {
        ...layerBase(label(shape)), type: 'shape', shape, size: 65, aspect: shape === 'circle' ? 1 : .65,
        points: shape === 'star' ? 5 : shape === 'gear' ? 8 : 6, depth: shape === 'gear' ? .7 : .55,
        toothWallAngle: shape === 'gear' ? 15 : undefined,
        treeStyle: shape === 'christmas-tree' ? 'detailed' : undefined,
        treeTrunk: shape === 'christmas-tree' ? true : undefined,
        uniformScaling: shape === 'circle' || shape === 'rectangle' ? false : undefined,
        gearToothAtTop: shape === 'gear' ? true : undefined,
        leafStyle: shape === 'leaf' ? 'smooth' : undefined,
        design: 'solid', border: 3, pattern: 'none', count: 8, width: 2, turns: .75,
        scoreStyle: 'outline', scoreSpacing: 2, scoreAngle: 45,
    };
}

export function scoreLayer(source: ScoreLayer['source'], paths: Paths): ScoreLayer {
    return { ...layerBase(source === 'text' ? 'Text' : 'SVG score'), type: 'score', source, scale: 1, text: 'Text', font: 'outline', paths };
}

export function woodLayer(name: string, layers: Layer[] = []): WoodLayer {
    return { id: uid(), name, visible: true, thickness: 3, color: '#d6ad70', layers, bridges: [] };
}

export function initial(layers: Layer[] = [{ ...shapeLayer('circle'), size: 120, design: 'outlined', pattern: 'rays', count: 18 }]): Project {
    return { version: 3, woods: [woodLayer('Material 1', layers)], bridgeWidth: 2, hanger: true, hangerMode: 'auto', hole: 2, rim: 2,
        cutColor: '#ff0000', scoreColor: '#0000ff' };
}

function finite(value: number, min: number, max: number) {
    if (!Number.isFinite(value) || value < min || value > max) throw Error('Project contains an invalid numeric value.');
}

function validSeed(seed: number) {
    return Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff;
}

function validatePaths(paths: Paths) {
    if (!Array.isArray(paths) || paths.flat().length > 20000) throw Error('Invalid or too complex SVG geometry.');
    for (const path of paths) {
        if (!Array.isArray(path)) throw Error('Invalid path.');
        for (const vertex of path) {
            finite(vertex?.X, -10000, 10000);
            finite(vertex?.Y, -10000, 10000);
        }
    }
}

export function parseProject(text: string): Project {
    if (text.length > 2e6) throw Error('Project exceeds the 2 MB limit.');
    return validateProject(JSON.parse(text));
}

export function validateProject(saved: Project | SingleWoodProject, positionLimit = 400): Project {
    if (!saved || (saved.version !== 2 && saved.version !== 3))
        throw Error('Choose a project saved in the shape editor.');
    let p: Project;
    if (saved.version === 2) {
        if (!Array.isArray(saved.layers) || !Array.isArray(saved.bridges)) throw Error('Invalid saved layers.');
        const { layers, bridges, wood, thickness, ...settings } = saved;
        p = { ...settings, version: 3, woods: [{ ...woodLayer('Material 1', layers), bridges, color: wood, thickness }] };
    } else p = saved;
    if (!Array.isArray(p.woods) || !p.woods.length || p.woods.length > WOOD_LIMIT) throw Error('Invalid material stack.');
    if (typeof p.hanger !== 'boolean' || !['auto', 'manual'].includes(p.hangerMode))
        throw Error('Invalid hanging loop settings.');
    if (p.hangerPosition !== undefined) finite(p.hangerPosition, 0, 1);
    finite(p.hole, 1, 15);
    finite(p.rim, 1, 10);
    finite(p.bridgeWidth, .5, 10);
    if (p.includeLayoutGuides !== undefined && typeof p.includeLayoutGuides !== 'boolean')
        throw Error('Invalid layout guide setting.');
    if (p.wasteRelief !== undefined) {
        const relief = p.wasteRelief;
        if (!relief || typeof relief.enabled !== 'boolean' || typeof relief.color !== 'string' || !/^#[0-9a-f]{6}$/i.test(relief.color))
            throw Error('Invalid waste relief settings.');
        finite(relief.spacing, MIN_WASTE_GRID_SPACING, MAX_WASTE_GRID_SPACING);
    }
    for (const wood of p.woods) {
        if (!wood || typeof wood.id !== 'string' || typeof wood.name !== 'string' || wood.name.length > 80 ||
            typeof wood.visible !== 'boolean' || !Array.isArray(wood.layers) || !Array.isArray(wood.bridges)) throw Error('Invalid material layer.');
        finite(wood.thickness, .5, 12);
    }
    if (p.hangerLayerId !== undefined && !p.woods.some(wood => wood.id === p.hangerLayerId))
        throw Error('Invalid hanging loop material.');
    if (p.stand !== undefined) {
        const s = p.stand;
        if (!s || typeof s.enabled !== 'boolean' || (s.enabled && p.hanger) ||
            [s.tabLayer, s.baseLayer].some(id => id !== undefined && !p.woods.some(w => w.id === id)))
            throw Error('Invalid standing base settings.');
        finite(s.width, 5, 400);
        finite(s.depth, 5, 400);
        finite(s.tabWidth, 1, 200);
        finite(s.tabOffset, -400, 400);
        finite(s.slotX, -200, 200);
        finite(s.slotY, -200, 200);
        finite(s.allowance, -.4, 2);
        finite(s.endClearance, 0, 2);
        if (s.outline !== undefined) validatePaths(s.outline);
    }
    const layers = p.woods.flatMap(wood => wood.layers), bridges = p.woods.flatMap(wood => wood.bridges);
    if (layers.length > 40 || bridges.length > 100) throw Error('Project has too many shapes or bridges.');
    const ids = [...p.woods, ...layers, ...bridges].map(item => item?.id);
    if (new Set(ids).size !== ids.length) throw Error('Duplicate layer IDs.');
    for (const l of layers) {
        if (!l || typeof l.id !== 'string' || typeof l.name !== 'string' || typeof l.visible !== 'boolean')
            throw Error('Invalid layer.');
        finite(l.x, -positionLimit, positionLimit);
        finite(l.y, -positionLimit, positionLimit);
        if (l.cornerRadius !== undefined) finite(l.cornerRadius, 0, 1200);
        finite(l.rotation, -360, 360);
        if (l.type === 'shape') {
            finite(l.size, MIN_SHAPE_SIZE, MAX_SHAPE_SIZE);
            finite(l.aspect, MIN_ASPECT, MAX_ASPECT);
            if (l.uniformScaling !== undefined && typeof l.uniformScaling !== 'boolean') throw Error('Invalid scaling setting.');
            if ((l.shape as string) === 'ellipse') {
                l.shape = 'circle';
                l.uniformScaling ??= false;
            } else if (l.shape === 'circle' && l.uniformScaling === undefined) {
                // Legacy circles stored an aspect ratio that their outlines ignored.
                l.aspect = 1;
                l.uniformScaling = true;
            }
            if ((l.scoreStyle as string) === 'area') l.scoreStyle = 'solid';
            if ((l.pattern as string) === 'twisted-squares') l.pattern = 'twisted-shapes';
            if ((l.scoreStyle as string) === 'twisted-squares') l.scoreStyle = 'twisted-shapes';
            if ((l.pattern as string) === 'packed-stars') l.pattern = 'packed-shapes';
            if ((l.scoreStyle as string) === 'packed-stars') l.scoreStyle = 'packed-shapes';
            const oldSquares = l as ShapeLayer & { squareCount?: number };
            if (l.twistCount === undefined && oldSquares.squareCount !== undefined) l.twistCount = oldSquares.squareCount;
            delete oldSquares.squareCount;
            const oldMaze = l as ShapeLayer & { labyrinthStyle?: MazeStyle; labyrinthCourses?: number };
            if ((l.pattern as string) === 'labyrinth') l.pattern = 'maze';
            if (l.mazeStyle === undefined && oldMaze.labyrinthStyle !== undefined) l.mazeStyle = oldMaze.labyrinthStyle;
            if (l.mazeDensity === undefined && oldMaze.labyrinthCourses !== undefined) l.mazeDensity = oldMaze.labyrinthCourses;
            delete oldMaze.labyrinthStyle;
            delete oldMaze.labyrinthCourses;
            if (!SHAPES.includes(l.shape) || !MODES.includes(l.design) || !PATTERNS.includes(l.pattern) || !SCORE_STYLES.includes(l.scoreStyle))
                throw Error('Invalid shape settings.');
            finite(l.points, 3, 24);
            finite(l.depth, .2, .9);
            if (l.heartProfile !== undefined && !['classic', 'adjustable'].includes(l.heartProfile)) throw Error('Invalid heart profile.');
            if (l.heartTipAngle !== undefined) finite(l.heartTipAngle, MIN_HEART_TIP_ANGLE, MAX_HEART_TIP_ANGLE);
            if (l.heartSideCurvature !== undefined) finite(l.heartSideCurvature, -100, 100);
            if (l.gearToothAtTop !== undefined && typeof l.gearToothAtTop !== 'boolean') throw Error('Invalid gear orientation.');
            if (l.toothWallAngle !== undefined) finite(l.toothWallAngle, -90, 90);
            if (l.treeStyle !== undefined && !TREE_STYLES.includes(l.treeStyle)) throw Error('Invalid tree style.');
            if (l.treeSeed !== undefined && !validSeed(l.treeSeed)) throw Error('Invalid tree seed.');
            if (l.treeTrunk !== undefined && typeof l.treeTrunk !== 'boolean') throw Error('Invalid tree trunk setting.');
            if (l.shape === 'leaf' && (l.leafStyle === undefined || (l.leafStyle as string) === 'original')) l.leafStyle = 'smooth';
            if (l.leafStyle !== undefined && !LEAF_STYLES.includes(l.leafStyle)) throw Error('Invalid leaf style.');
            if (l.leafSeed !== undefined && !validSeed(l.leafSeed)) throw Error('Invalid leaf seed.');
            if (l.snowflakeBranches !== undefined) finite(l.snowflakeBranches, 0, 4);
            if (l.snowflakeWidth !== undefined) finite(l.snowflakeWidth, 6, 18);
            if (l.snowflakeTip !== undefined && !SNOWFLAKE_TIPS.includes(l.snowflakeTip)) throw Error('Invalid snowflake tip.');
            if (l.snowflakeSeed !== undefined && !validSeed(l.snowflakeSeed)) throw Error('Invalid snowflake seed.');
            if (l.crescentThickness !== undefined) finite(l.crescentThickness, 12, 55);
            if (l.crescentBlunt !== undefined && typeof l.crescentBlunt !== 'boolean') throw Error('Invalid crescent tip setting.');
            if (l.bellFlare !== undefined) finite(l.bellFlare, 10, 55);
            if (l.bellClapper !== undefined && typeof l.bellClapper !== 'boolean') throw Error('Invalid bell clapper setting.');
            if (l.scallops !== undefined) finite(l.scallops, 4, 24);
            if (l.scallopDepth !== undefined) finite(l.scallopDepth, 3, 25);
            if (l.shapeSeed !== undefined && !validSeed(l.shapeSeed)) throw Error('Invalid shape seed.');
            if (l.ghostFace !== undefined && typeof l.ghostFace !== 'boolean') throw Error('Invalid ghost face setting.');
            if (l.gingerbreadIcing !== undefined && typeof l.gingerbreadIcing !== 'boolean') throw Error('Invalid gingerbread icing setting.');
            if (l.cloverStem !== undefined && typeof l.cloverStem !== 'boolean') throw Error('Invalid clover stem setting.');
            if (l.cloverLeaflets !== undefined && l.cloverLeaflets !== 3 && l.cloverLeaflets !== 4) throw Error('Invalid clover leaflet count.');
            if (l.flowerRings !== undefined) finite(l.flowerRings, 1, 3);
            if (l.butterflyAntennae !== undefined && typeof l.butterflyAntennae !== 'boolean') throw Error('Invalid antennae setting.');
            if (l.cloudPuffs !== undefined) finite(l.cloudPuffs, 3, 7);
            if (l.cloudFlatBase !== undefined && typeof l.cloudFlatBase !== 'boolean') throw Error('Invalid cloud base setting.');
            if (l.trunkWidth !== undefined) finite(l.trunkWidth, 12, 32);
            if (l.treeSideBranches !== undefined && typeof l.treeSideBranches !== 'boolean') throw Error('Invalid tree branches setting.');
            if (l.treeCrown !== undefined && !TREE_CROWNS.includes(l.treeCrown)) throw Error('Invalid tree crown setting.');
            if (l.treeTrunkLength !== undefined) finite(l.treeTrunkLength, 55, 155);
            if (l.treeLeafless !== undefined && typeof l.treeLeafless !== 'boolean') throw Error('Invalid tree leaf setting.');
            if (l.treeBranchPairs !== undefined) finite(l.treeBranchPairs, 3, 6);
            finite(l.border, .5, 20);
            finite(l.count, 1, 24);
            finite(l.width, .4, 12);
            finite(l.turns, .15, 3);
            if (l.patternX !== undefined) finite(l.patternX, -400, 400);
            if (l.patternY !== undefined) finite(l.patternY, -400, 400);
            if (l.patternRotation !== undefined) finite(l.patternRotation, -360, 360);
            if (l.holeDiameter !== undefined) finite(l.holeDiameter, HOLE_DIAMETER.min, HOLE_DIAMETER.max);
            if (l.holeGap !== undefined) finite(l.holeGap, HOLE_GAP.min, HOLE_GAP.max);
            if (l.patternSeed !== undefined && !validSeed(l.patternSeed)) throw Error('Invalid pattern seed.');
            if (l.mazeStyle !== undefined && !MAZE_STYLES.includes(l.mazeStyle)) throw Error('Invalid maze style.');
            if (l.mazeDensity !== undefined) finite(l.mazeDensity, 1, 24);
            if (l.voronoiDensity !== undefined) finite(l.voronoiDensity, 4, 80);
            if (l.scrollCount !== undefined) finite(l.scrollCount, 1, 36);
            if (l.scrollMinFeature !== undefined) finite(l.scrollMinFeature, .1, 12);
            if (l.filigreeAxes !== undefined) finite(l.filigreeAxes, MIN_FILIGREE_AXES, MAX_FILIGREE_AXES);
            if (l.filigreeMinFeature !== undefined) finite(l.filigreeMinFeature, .1, 12);
            if (l.foliageDensity !== undefined) finite(l.foliageDensity, 6, 80);
            if (l.foliageFlowers !== undefined) finite(l.foliageFlowers, 0, 100);
            if (l.foliageMinFeature !== undefined) finite(l.foliageMinFeature, .1, 12);
            if (l.tileSize !== undefined) finite(l.tileSize, 4, 120);
            if (l.veinPairs !== undefined) finite(l.veinPairs, 2, 16);
            if (l.veinMinFeature !== undefined) finite(l.veinMinFeature, .1, 12);
            if (l.guillocheLobes !== undefined) finite(l.guillocheLobes, 3, 24);
            if (l.guillocheOverlap !== undefined) finite(l.guillocheOverlap, 0, 90);
            if (l.guillocheSpacing !== undefined) finite(l.guillocheSpacing, 2, 60);
            if (l.twistShape !== undefined && l.twistShape !== 'square' && l.twistShape !== 'star') throw Error('Invalid twisted base shape.');
            if (l.twistCount !== undefined) finite(l.twistCount, 1, 24);
            if (l.twistPoints !== undefined) finite(l.twistPoints, 3, 24);
            if (l.twistDepth !== undefined) finite(l.twistDepth, .2, .9);
            if (l.squareTwist !== undefined) finite(l.squareTwist, 5, 45);
            if (l.starTwist !== undefined) finite(l.starTwist, .5, 60);
            const oldPacking = l as ShapeLayer & { packedStars?: number };
            if (oldPacking.packedStars !== undefined) {
                finite(oldPacking.packedStars, 1, 36);
                l.maxMotifSize ??= Math.max(l.minMotifSize ?? DEFAULT_MIN_MOTIF_SIZE, Math.min(400, Math.round(l.size * 1.1 / Math.sqrt(oldPacking.packedStars))));
                delete oldPacking.packedStars;
            }
            if (l.packedShape !== undefined && !PACKED_SHAPES.includes(l.packedShape)) throw Error('Invalid packed base shape.');
            if (l.minMotifSize !== undefined) finite(l.minMotifSize, 1, l.maxMotifSize ?? DEFAULT_MAX_MOTIF_SIZE);
            if (l.maxMotifSize !== undefined) finite(l.maxMotifSize, l.minMotifSize ?? DEFAULT_MIN_MOTIF_SIZE, 400);
            finite(l.scoreSpacing, .25, 12);
            finite(l.scoreAngle, -180, 180);
            if (l.patternOriginMode !== undefined && !['word', 'letter'].includes(l.patternOriginMode))
                throw Error('Invalid pattern origin.');
            if (l.inlayBackground !== undefined && typeof l.inlayBackground !== 'boolean')
                throw Error('Invalid inlay fill.');
            if (l.shape === 'svg') {
                validatePaths(l.paths!);
                if (l.glyphPathCounts !== undefined && (!Array.isArray(l.glyphPathCounts) ||
                    !l.glyphPathCounts.length || l.glyphPathCounts.length > 80 ||
                    !l.glyphPathCounts.every(n => Number.isInteger(n) && n > 0) ||
                    l.glyphPathCounts.reduce((sum, n) => sum + n, 0) !== l.paths!.length))
                    throw Error('Invalid text contours.');
                if (!l.paths!.some(path => path.length >= 3 && path.some(point => point.X !== path[0].X || point.Y !== path[0].Y)))
                    throw Error('The SVG shape needs a closed outline.');
                if (l.svgViewBox !== undefined) {
                    finite(l.svgViewBox?.x, -10000, 10000);
                    finite(l.svgViewBox?.y, -10000, 10000);
                    finite(l.svgViewBox?.w, .001, 20000);
                    finite(l.svgViewBox?.h, .001, 20000);
                }
            }
        } else if (l.type === 'score') {
            if (!['svg', 'text'].includes(l.source) || !['outline', 'single'].includes(l.font) || typeof l.text !== 'string' || l.text.length > 80)
                throw Error('Invalid scoring layer.');
            finite(l.scale, .05, 4);
            validatePaths(l.paths);
        } else {
            throw Error('Invalid layer type.');
        }
    }
    for (const b of bridges) {
        if (!b || typeof b.id !== 'string') throw Error('Invalid bridge.');
        finite(b.a?.X, -500, 500);
        finite(b.a?.Y, -500, 500);
        finite(b.b?.X, -500, 500);
        finite(b.b?.Y, -500, 500);
        finite(b.width, .5, 10);
    }
    for (const color of [p.cutColor, p.scoreColor, ...p.woods.map(wood => wood.color)])
        if (!/^#[0-9a-f]{6}$/i.test(color)) throw Error('Invalid color.');
    if (p.modelTraces !== undefined && (!Array.isArray(p.modelTraces) || p.modelTraces.length > 40 ||
        !p.modelTraces.every(validModelTrace))) throw Error('Invalid saved model import.');
    return p;
}
