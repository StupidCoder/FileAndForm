import { Bone, Box3, Group, Layers, type Material, Quaternion, SkinnedMesh, Vector3 } from 'three';
import { smoothModel } from '../../shared/model-smoothing';
import type { ModelQuaternion, PreparedModel } from '../../shared/model-selection';
import { bakeSurface, surfaceGeometry, surfaceRanges } from '../../shared/posed-surface';
import { fromGeometry } from './mesh';
import { surfaceAppearance } from './surface-geometry';

export type PoseEdits = Record<number, ModelQuaternion>;

export function createPose(prepared: PreparedModel, size?: number) {
  const { model, recipe } = prepared;
  model.scene.updateMatrixWorld(true);
  const box = new Box3().setFromObject(model.scene, true);
  const center = box.getCenter(new Vector3());
  const extent = Math.max(...box.getSize(new Vector3()).toArray());
  if (!Number.isFinite(extent) || extent <= 0) throw Error('This model has no measurable dimensions.');
  const frame = new Group();
  frame.add(model.scene);
  const unique = new Set<Bone>();
  model.scene.traverse(object => {
    if (object instanceof SkinnedMesh) object.skeleton.bones.forEach(bone => unique.add(bone));
  });
  const joints = [...unique].map(bone => ({
    bone, name: typeof bone.userData.name === 'string' ? bone.userData.name : bone.name, base: bone.quaternion.clone(),
  }));
  const file = recipe.source.kind === 'file' ? recipe.source.name : '';
  const physicalSize = file.match(/\.glb$/i) ? extent * 1000 : file ? extent : 100;
  const initialSize = Math.round(Math.max(.1, Math.min(physicalSize, 10_000)) * 1000) / 1000;
  function setSize(value: number) {
    frame.scale.setScalar(value / extent);
    frame.position.copy(center).multiplyScalar(-frame.scale.x);
    frame.updateMatrixWorld(true);
  }
  setSize(size ?? initialSize);
  // Baked meshes carry an explicit normal at every corner, including flat faces.
  // Use those normals for lighting while keeping the original pose materials intact.
  const copies = new Map<Material, Material>();
  const materials = surfaceRanges(model.scene, new Layers()).map(({ material }) => {
    if (!('flatShading' in material && material.flatShading)) return material;
    let copy = copies.get(material);
    if (!copy) {
      copy = Object.assign(material.clone(), { flatShading: false });
      copies.set(material, copy);
    }
    return copy;
  });
  function dispose() {
    for (const copy of copies.values()) copy.dispose();
    model.dispose();
  }
  return { prepared, frame, joints, materials, setSize, initialSize, dispose };
}

export type ModelPose = ReturnType<typeof createPose>;

export function applyPose(pose: ModelPose, edits: PoseEdits) {
  const delta = new Quaternion();
  pose.joints.forEach(({ bone, base }, i) => {
    bone.quaternion.copy(base);
    if (edits[i]) bone.quaternion.multiply(delta.fromArray(edits[i]));
  });
  pose.frame.updateMatrixWorld(true);
}

export function bakePose(pose: ModelPose) {
  pose.frame.updateMatrixWorld(true);
  const ranges = surfaceRanges(pose.prepared.model.scene, new Layers());
  const count = ranges.reduce((sum, range) => sum + range.count, 0);
  const source = surfaceGeometry(bakeSurface(ranges, count));
  const { smoothing } = pose.prepared.recipe;
  try {
    const geometry = smoothing.enabled ? smoothModel({ geometry: source, radius: 0 }, smoothing.segments, smoothing.strength).geometry : source;
    const mesh = fromGeometry(geometry);
    return { ...mesh, appearance: surfaceAppearance(geometry, mesh.indices) };
  } finally { source.dispose(); }
}

export function pairedJoint(pose: ModelPose, selected: number) {
  const name = pose.joints[selected]?.name;
  if (!name) return -1;
  const opposite = name.replace(/([._-])(l|r)(?=\d*$)/i, (_, separator: string, side: string) => {
    const letter = side.toLowerCase() === 'l' ? 'r' : 'l';
    return separator + (side === side.toUpperCase() ? letter.toUpperCase() : letter);
  }).replace(/left|right/i, side => side.toLowerCase() === 'left' ? 'right' : 'left');
  return opposite === name ? -1 : pose.joints.findIndex(({ name }) => name.toLowerCase() === opposite.toLowerCase());
}
