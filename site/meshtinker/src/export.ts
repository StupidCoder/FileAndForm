import { Group, Mesh, MeshStandardMaterial } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { STLExporter } from 'three/addons/exporters/STLExporter.js';
import { toGeometry } from './mesh';
import type { ExportPart } from './storage';

export async function downloadMesh(parts: ExportPart[], filename: string, format: 'stl' | 'glb') {
  const material = new MeshStandardMaterial({ color: 0x78a9a0, roughness: .75 });
  const group = new Group();
  for (const { mesh, name } of parts) {
    const object = new Mesh(toGeometry(mesh), material);
    object.name = name;
    group.add(object);
  }
  try {
    let blob: Blob;
    if (format === 'stl') {
      const data = new STLExporter().parse(group, { binary: true });
      blob = new Blob([data.buffer as ArrayBuffer], { type: 'model/stl' });
    } else {
      group.scale.setScalar(.001); // GLB uses metres, the workbench uses millimetres.
      const data = await new GLTFExporter().parseAsync(group, { binary: true }) as ArrayBuffer;
      blob = new Blob([data], { type: 'model/gltf-binary' });
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filename}.${format}`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } finally {
    for (const object of group.children) (object as Mesh).geometry.dispose();
    material.dispose();
  }
}
