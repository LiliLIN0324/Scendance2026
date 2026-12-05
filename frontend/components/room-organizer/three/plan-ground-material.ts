import type * as ThreeNS from 'three';
import type { PlanGroundSurface } from '../../../../supabase/functions/_shared/site-plan';
import type { PlanShellFrame } from '../lib/plan-footprint-geometry';
import { getGroundMaterial, groundSurfaceOpacity, groundSurfaceScale, groundSurfaceUv, requestGroundImage, subscribeGroundImages } from '../lib/ground-materials';

export function buildPlanGroundMaterial(
  THREE: typeof import('three'),
  geometry: ThreeNS.BufferGeometry,
  surface: PlanGroundSurface,
  frame: PlanShellFrame,
  origin: { minX: number; maxY: number },
): ThreeNS.MeshStandardMaterial | null {
  const ground = getGroundMaterial(surface.materialId);
  if (!ground) return null;

  const scale = groundSurfaceScale(surface);
  const positions = geometry.getAttribute('position');
  const uvs = new Float32Array(positions.count * 2);
  for (let index = 0; index < positions.count; index++) {
    // Undo shell scaling so adjacent zones share the same ENU-meter texture grid.
    const point = {
      x: origin.minX + (positions.getX(index) + frame.width / 2) / frame.scaleX,
      y: origin.maxY - (frame.depth / 2 - positions.getY(index)) / frame.scaleZ,
    };
    const [u, v] = groundSurfaceUv(point, ground.tileSizeMeters, surface.rotationDeg, scale);
    uvs[index * 2] = u;
    uvs[index * 2 + 1] = v;
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

  const opacity = groundSurfaceOpacity(surface);
  const material = new THREE.MeshStandardMaterial({
    color: ground.swatch,
    metalness: 0,
    roughness: 1,
    normalMapType: THREE.TangentSpaceNormalMap,
    normalScale: new THREE.Vector2(ground.pbr.normalScale[0], ground.pbr.normalScale[1]),
    opacity,
    transparent: opacity < 1,
    depthWrite: opacity === 1,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const channels = [
    { slot: 'map', file: ground.maps.albedo.file, colorSpace: THREE.SRGBColorSpace },
    { slot: 'normalMap', file: ground.maps.normal.file, colorSpace: THREE.NoColorSpace },
    { slot: 'roughnessMap', file: ground.maps.roughness.file, colorSpace: THREE.NoColorSpace },
  ] as const;
  let disposed = false;

  const updateMaps = (): void => {
    if (disposed) return;
    for (const { slot, file, colorSpace } of channels) {
      const image = requestGroundImage(file);
      if (!image || material[slot]?.image === image) continue;
      // Images are cached globally, but mutable GPU textures belong to this material.
      const texture = new THREE.Texture(image);
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.colorSpace = colorSpace;
      // Match north-up 2D image rows without changing the OpenGL (+Y) normal convention.
      texture.flipY = true;
      texture.needsUpdate = true;
      material[slot]?.dispose();
      material[slot] = texture;
      if (slot === 'map') material.color.set('#ffffff');
      material.needsUpdate = true;
    }
  };
  const unsubscribe = subscribeGroundImages(updateMaps);
  const disposeMaps = (): void => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
    for (const { slot } of channels) {
      material[slot]?.dispose();
      material[slot] = null;
    }
    material.removeEventListener('dispose', disposeMaps);
  };
  material.addEventListener('dispose', disposeMaps);
  updateMaps();
  return material;
}
