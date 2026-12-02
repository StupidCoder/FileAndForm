import { GLSL_CORE, GLSL_WOOD } from '../../chromacarve/src/pipeline/shaders';
import { WOOD_PRESETS } from '../../chromacarve/src/state/store';
import type { Stock } from './model';

const vertex = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;
const fragment = `#version 300 es
precision highp float;
uniform vec2 sizeMm, resolution;
uniform vec3 uFillC1, uFillC2;
uniform float uFillScale, uFillAngle, uFillTurb;
out vec4 color;
${GLSL_CORE}
${GLSL_WOOD}
void main() {
  vec2 p = (gl_FragCoord.xy / resolution - 0.5) * sizeMm;
  color = vec4(evalWood(p, 0.0), 1.0);
}`;

function makeRenderer() {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl2');
  if (!gl) return;
  const program = gl.createProgram();
  if (!program) return;
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
    const shader = gl.createShader(type);
    if (!shader) return;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
    gl.deleteShader(shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
  gl.useProgram(program);
  const number = (name: string, value: number) => gl.uniform1f(gl.getUniformLocation(program, name), value);
  const pair = (name: string, x: number, y: number) => gl.uniform2f(gl.getUniformLocation(program, name), x, y);
  const vector = (name: string, values: number[]) => gl.uniform3fv(gl.getUniformLocation(program, name), values);
  return { canvas, gl, number, pair, vector };
}
let renderer: ReturnType<typeof makeRenderer> | null = null;
const rgb = (color: string) => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255);
const cache = new Map<string, string>();

/** Sample ChromaCarve's existing volumetric wood shader on a flat stock face. */
export function stockGrain(stock: Stock): string | undefined {
  if (stock.photo || stock.finish === 'solid') return stock.photo;
  const key = `${stock.finish}/${stock.color}/${stock.width}/${stock.height}`;
  if (cache.has(key)) return cache.get(key);
  if (renderer === null) renderer = makeRenderer();
  if (!renderer) return;
  const fill = WOOD_PRESETS[stock.finish === 'maple' ? 'poplar' : stock.finish === 'cherry' ? 'mahogany' : stock.finish]();
  const wood = fill.wood!;
  const { canvas, gl, number, vector, pair } = renderer;
  const scale = 576 / Math.max(stock.width, stock.height);
  canvas.width = Math.max(1, Math.round(stock.width * scale));
  canvas.height = Math.max(1, Math.round(stock.height * scale));
  gl.viewport(0, 0, canvas.width, canvas.height);
  pair('resolution', canvas.width, canvas.height);
  pair('sizeMm', stock.width, stock.height);
  vector('uFillC1', rgb(stock.color));
  vector('uFillC2', rgb(fill.color2));
  vector('uWoodColorMid', rgb(wood.colorMid));
  vector('uWoodSeed', [12.9898, 78.233, 37.719].map(k => {
    const seed = Math.sin(wood.seed * k) * 43758.5453;
    return (seed - Math.floor(seed)) * 100;
  }));
  pair('uWoodWarpCoarse', wood.warpCoarseFreq, wood.warpCoarseAmp);
  pair('uWoodWarpFine', wood.warpFineFreq, wood.warpFineAmp);
  for (const [name, value] of Object.entries({
    uFillScale: fill.scaleMm, uFillAngle: 0, uFillTurb: fill.turbulence,
    uWoodDepthScale: wood.depthScale, uWoodMode: 0, uWoodRingDensity: wood.ringDensity,
    uWoodPithDepth: wood.pithDepth, uWoodContrast: wood.contrast, uWoodTint: wood.tintStrength,
    uWoodPore: wood.poreStrength, uWoodStreak: wood.streakStrength, uWoodFleck: wood.fleckStrength,
    uWoodSaturation: wood.saturation,
  })) number(name, value);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  const url = canvas.toDataURL('image/webp', .82);
  if (cache.size >= 24) cache.delete(cache.keys().next().value!);
  cache.set(key, url);
  return url;
}
