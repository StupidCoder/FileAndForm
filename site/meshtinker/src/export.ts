import { Group, Mesh, type Material } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { toGeometry } from './mesh';
import { fabricationMaterial, materialGeometry } from './surface-geometry';
import type { ExportPart } from './storage';
import { brickObjects } from './brick-geometry';
import type { BrickLayout } from './brickify';

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function downloadGlb(group: Group, filename: string) {
  group.scale.setScalar(.001); // GLB uses metres, the workbench uses millimetres.
  const data = await new GLTFExporter().parseAsync(group, { binary: true }) as ArrayBuffer;
  download(new Blob([data], { type: 'model/gltf-binary' }), `${filename}.glb`);
}

function downloadStl(group: Group, filename: string) {
  group.updateMatrixWorld(true);
  const data = new STLExporter().parse(group, { binary: true });
  download(new Blob([data.buffer as ArrayBuffer], { type: 'model/stl' }), `${filename}.stl`);
}

export async function downloadBricks(layout: BrickLayout, filename: string, format: 'stl' | 'glb') {
  const model = brickObjects(layout, false);
  try {
    if (format === 'stl') downloadStl(model.group, filename);
    else await downloadGlb(model.group, filename);
  } finally { model.dispose(); }
}

export async function downloadMesh(parts: ExportPart[], filename: string, format: 'stl' | 'glb', source: Material[]) {
  const material = fabricationMaterial();
  const group = new Group();
  try {
    for (const { mesh, name } of parts) {
      const surface = format === 'glb' ? materialGeometry(mesh, source, material) : { geometry: toGeometry(mesh), materials: material };
      const object = new Mesh(surface.geometry, surface.materials);
      object.name = name;
      group.add(object);
    }
    if (format === 'stl') {
      downloadStl(group, filename);
    } else {
      await downloadGlb(group, filename);
    }
  } finally {
    for (const object of group.children) (object as Mesh).geometry.dispose();
    material.dispose();
  }
}
