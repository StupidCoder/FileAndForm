import * as THREE from 'three';
import { studioMaterial } from './studio-environment';
import { bakeSurface, surfaceGeometry, surfaceRanges } from './posed-surface';
import { disposeModel } from './model-preview';
export interface ModelAsset {
  geometry: THREE.BufferGeometry;
  radius: number;
  materials?: THREE.MeshBasicMaterial[];
  studioMaterials?: (THREE.MeshBasicMaterial | THREE.MeshStandardMaterial)[];
}

/** Retains the animated source; consumers receive a static, centered pose. */
export class PosedModel {
  readonly mixer: THREE.AnimationMixer;
  private pose: ModelAsset | undefined;
  private key = '';
  private studio = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  readonly materials = new Map<THREE.Material, THREE.MeshBasicMaterial>();

  constructor(readonly scene: THREE.Object3D, readonly animations: THREE.AnimationClip[], readonly hasModelColors = true,
    private readonly disposeSource = () => disposeModel({ scenes: [scene] })) {
    this.mixer = new THREE.AnimationMixer(scene);
  }

  get hasPbrMaterials(): boolean { return this.studio.size > 0; }

  sample(animation = -1, time = 0): ModelAsset {
    const clip = this.animations[animation];
    const t = clip && Number.isFinite(time) ? Math.max(0, Math.min(time, clip.duration)) : 0;
    const key = `${clip ? animation : -1}:${t}`;
    if (this.pose && this.key === key) return this.pose;
    this.mixer.stopAllAction(); // restores properties from the previous clip
    if (clip) {
      const action = this.mixer.clipAction(clip);
      action.reset().setLoop(THREE.LoopOnce, 1);
      action.clampWhenFinished = true;
      action.play();
      this.mixer.setTime(t);
    }
    this.scene.updateMatrixWorld(true);
    const ranges = surfaceRanges(this.scene, new THREE.Layers());
    const count = ranges.reduce((sum, range) => sum + range.count, 0);
    if (!count) throw new Error('The file contains no usable mesh geometry.');
    const geometry = surfaceGeometry(bakeSurface(ranges, count));
    try {
      if (!geometry.getAttribute('position').array.every(Number.isFinite))
        throw new Error('The file contains no usable mesh geometry.');
      geometry.computeBoundingBox();
      const center = geometry.boundingBox!.getCenter(new THREE.Vector3());
      geometry.translate(-center.x, -center.y, -center.z);
      geometry.computeBoundingSphere();
    } catch (error) {
      geometry.dispose();
      throw error;
    }
    const materials: THREE.MeshBasicMaterial[] = [];
    const studioMaterials: (THREE.MeshBasicMaterial | THREE.MeshStandardMaterial)[] = [];
    let hasPbr = false;
    if (this.hasModelColors) for (const { material } of ranges) {
      let basic = this.materials.get(material);
      if (!basic) {
        const m = material as THREE.MeshStandardMaterial;
        basic = new THREE.MeshBasicMaterial({
          color: m.color ?? new THREE.Color(1, 1, 1), map: m.map ?? null,
          alphaMap: m.alphaMap ?? null, opacity: m.opacity,
          // Height maps represent one surface: treat blended alpha as a cutout.
          alphaTest: Math.max(m.alphaTest, m.transparent ? 0.5 : 0),
          side: m.side, vertexColors: m.vertexColors, toneMapped: false,
        });
        this.materials.set(material, basic);
      }
      materials.push(basic);
      if (material instanceof THREE.MeshStandardMaterial) {
        let pbr = this.studio.get(material);
        if (!pbr) {
          pbr = studioMaterial(material);
          this.studio.set(material, pbr);
        }
        studioMaterials.push(pbr);
        hasPbr = true;
      } else {
        studioMaterials.push(basic); // KHR_materials_unlit remains unlit.
      }
    }
    this.pose?.geometry.dispose();
    this.pose = { geometry, radius: geometry.boundingSphere!.radius, materials: this.hasModelColors ? materials : undefined, studioMaterials: hasPbr ? studioMaterials : undefined };
    this.key = key;
    return this.pose;
  }

  dispose() {
    this.mixer.stopAllAction();
    this.mixer.uncacheRoot(this.scene);
    this.pose?.geometry.dispose();
    this.materials.forEach((m) => m.dispose());
    this.studio.forEach((m) => m.dispose());
    this.disposeSource();
  }
}
