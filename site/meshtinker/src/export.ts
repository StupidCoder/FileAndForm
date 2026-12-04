import { Group, Mesh, MeshStandardMaterial } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { toGeometry } from './mesh';
import { bakePoseSurface, type ModelPose } from './pose';
import type { ExportPart } from './storage';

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

export async function downloadPosedGlb(pose: ModelPose, filename: string) {
  const surface = bakePoseSurface(pose);
  const group = new Group();
  try {
    const object = new Mesh(surface.geometry, surface.materials);
    object.name = filename;
    group.add(object);
    await downloadGlb(group, filename);
  } finally {
    surface.dispose();
  }
}

export async function downloadMesh(parts: ExportPart[], filename: string, format: 'stl' | 'glb') {
  const material = new MeshStandardMaterial({ color: 0x78a9a0, roughness: .75 });
  const group = new Group();
  try {
    for (const { mesh, name } of parts) {
      const object = new Mesh(toGeometry(mesh), material);
      object.name = name;
      group.add(object);
    }
    if (format === 'stl') {
      const data = new STLExporter().parse(group, { binary: true });
      download(new Blob([data.buffer as ArrayBuffer], { type: 'model/stl' }), `${filename}.stl`);
    } else {
      await downloadGlb(group, filename);
    }
  } finally {
    for (const object of group.children) (object as Mesh).geometry.dispose();
    material.dispose();
  }
}
