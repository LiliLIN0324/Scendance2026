/**
 * 家具建模「对表」护栏（2026-12-05 第十八批）。
 *
 * 为什么补：`createFurnitureModel` 出口有一道 `fitToDeclared`——不管 builder 画成什么样，
 * 宽 / 深 / 高都强制对回目录标称、水平居中、站地物件落回 y=0（`furniture-builders.ts` 注释：
 * 「1 m 就是 1 m」不是靠 builder 自觉，而是每次建模都强制对表）。这条口径是所有摆放、碰撞、
 * 尺寸标注的地基，但此前只有零星几件（圆桌、楼梯、挂墙高度）被钉住。
 *
 * 真正危险的是它的**静默放弃分支**：包围盒一旦非有限或退化（builder 算出 NaN / 零尺寸），
 * `fitToDeclared` 直接原样返回，模型就带着坏数据进了场景——不报错，只是那件家具画不出来或尺寸飘。
 * 目录 70 件逐件过一遍，才能保证这道地基不会悄悄塌。
 *
 * 另外钉住：目录里每个类型都有真模型（不会静默退化成 `buildFallback` 的占位方块）；
 * 挂墙板 / 池塘两类按口径豁免高度对表（摆件与水面高出标称一个固定量）；碰撞态整体转红半透明
 * 但占地仍等于标称；同输入建模结果确定；模型可被 `disposeObject` 完整释放；挂墙件带 `elevation`
 * 时按安装带整体抬升。
 */
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { FURNITURE_CATALOG } from '../lib/constants';
import { isWallHung, mountBand } from '../lib/mount-band';
import { isWallMounted } from '../lib/opening-snap';
import { buildFallback, disposeObject } from './builder-utils';
import { createFurnitureModel } from './furniture-builders';
import type { FurnitureItem } from '../lib/types';

const CATALOG = FURNITURE_CATALOG as unknown as Record<string, unknown>[];

/** 标称高度不是整体外廓的类型（挂墙板的摆件、池塘的水面）——与 fitToDeclared 的口径一致。 */
const HEIGHT_EXEMPT = new Set(['wall-shelf', 'pond']);

const place = (entry: Record<string, unknown>, over: Record<string, unknown> = {}): FurnitureItem => ({
  ...entry,
  id: `${entry.type}:${entry.name}`,
  position: { x: 0, z: 0 },
  rotation: 0,
  category: entry.category ?? 'probe',
  price: 0,
  ...over,
} as unknown as FurnitureItem);

const key = (entry: Record<string, unknown>): string => `${entry.type}｜${entry.name}`;

const round = (value: number): number => Math.round(value * 1e6) / 1e6;

/** THREE.Shape 等对象自带随机 uuid（每次 new 都不同），结构比对前剥掉——几何本身是确定的。 */
const stripUuid = (value: unknown): unknown =>
  value === undefined ? null : JSON.parse(JSON.stringify(value, (key, item) => (key === 'uuid' ? undefined : item)));

function measured(model: THREE.Object3D) {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model);
  return { box, size: box.getSize(new THREE.Vector3()), center: box.getCenter(new THREE.Vector3()) };
}

/** 结构签名：用于「是不是退化成占位方块」与「两次建模是否一致」。 */
function signature(node: THREE.Object3D): unknown {
  const mesh = node as THREE.Mesh;
  const geometry = mesh.geometry as THREE.BufferGeometry | undefined;
  const material = mesh.material as THREE.Material | undefined;
  return {
    type: node.type,
    position: node.position.toArray().map(round),
    rotation: [round(node.rotation.x), round(node.rotation.y), round(node.rotation.z)],
    scale: node.scale.toArray().map(round),
    geometry: geometry
      ? { type: geometry.type, parameters: stripUuid((geometry as unknown as { parameters?: unknown }).parameters) }
      : null,
    material: material
      ? { type: material.type, color: (material as THREE.MeshStandardMaterial).color?.getHexString?.() ?? null }
      : null,
    children: node.children.map(signature),
  };
}

/** fitToDeclared 需要时会包一层 wrapper；取回真正的 builder 产物做结构比对。 */
const unwrap = (model: THREE.Object3D): THREE.Object3D =>
  model.userData.fitToDeclared ? (model.children[0] as THREE.Object3D) : model;

const isGrounded = (type: string): boolean => !isWallHung(type) && !isWallMounted(type) && type !== 'pendant-light';

describe('家具建模对表（fitToDeclared 生产路径）', () => {
  it('目录里每个类型都有真模型，没有静默退化成占位方块', () => {
    const fallbacks: string[] = [];
    for (const entry of CATALOG) {
      const item = place(entry);
      const model = createFurnitureModel(THREE, item, false);
      const fallback = buildFallback({ THREE, item, hasCollision: false, baseColor: item.color, opacity: 1 });
      if (JSON.stringify(signature(unwrap(model))) === JSON.stringify(signature(fallback))) fallbacks.push(key(entry));
    }
    expect(fallbacks).toEqual([]);
  });

  it('水平占地等于标称宽深，且水平居中', () => {
    const problems: string[] = [];
    for (const entry of CATALOG) {
      const item = place(entry);
      const { size, center } = measured(createFurnitureModel(THREE, item, false));
      if (Math.abs(size.x - item.width) > 1e-3) problems.push(`${key(entry)} 宽 ${size.x}≠${item.width}`);
      if (Math.abs(size.z - item.depth) > 1e-3) problems.push(`${key(entry)} 深 ${size.z}≠${item.depth}`);
      if (Math.abs(center.x) > 1e-3 || Math.abs(center.z) > 1e-3) {
        problems.push(`${key(entry)} 未居中 (${center.x},${center.z})`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('高度等于标称（挂墙板与池塘按口径豁免）', () => {
    const problems: string[] = [];
    for (const entry of CATALOG) {
      const item = place(entry);
      const { size } = measured(createFurnitureModel(THREE, item, false));
      if (HEIGHT_EXEMPT.has(item.type)) {
        if (!(size.y > item.height)) problems.push(`${key(entry)} 豁免类高度应高于标称（摆件/水面）`);
        continue;
      }
      if (Math.abs(size.y - item.height) > 1e-3) problems.push(`${key(entry)} 高 ${size.y}≠${item.height}`);
    }
    expect(problems).toEqual([]);
  });

  it('豁免类只多出固定的摆件/水面高度，换标称高度后差值不变', () => {
    for (const type of HEIGHT_EXEMPT) {
      const entry = CATALOG.find(candidate => candidate.type === type)!;
      const base = place(entry);
      const taller = place(entry, { height: base.height + 0.5 });
      const baseSize = measured(createFurnitureModel(THREE, base, false)).size;
      const tallerSize = measured(createFurnitureModel(THREE, taller, false)).size;
      const headroom = baseSize.y - base.height;
      // 实测：挂墙板 +0.33 m（板上摆件）、池塘 +0.76 m（水面与岸石）；这里只钉「固定且有界」。
      expect(headroom, type).toBeGreaterThan(0);
      expect(headroom, type).toBeLessThanOrEqual(1);
      expect(tallerSize.y - taller.height, type).toBeCloseTo(headroom, 6);
      // 水平占地仍必须对表。
      expect(tallerSize.x, type).toBeCloseTo(taller.width, 3);
      expect(tallerSize.z, type).toBeCloseTo(taller.depth, 3);
    }
  });

  it('站地物件落地，挂墙 / 门窗 / 吊灯不低于地面', () => {
    const problems: string[] = [];
    for (const entry of CATALOG) {
      const item = place(entry);
      const { box } = measured(createFurnitureModel(THREE, item, false));
      if (isGrounded(item.type)) {
        if (Math.abs(box.min.y) > 1e-3) problems.push(`${key(entry)} 未落地 minY=${box.min.y}`);
      } else if (box.min.y < -1e-6) {
        problems.push(`${key(entry)} 穿地 minY=${box.min.y}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('包围盒与全部矩阵都是有限值（fitToDeclared 不会静默放弃对表）', () => {
    const problems: string[] = [];
    for (const entry of CATALOG) {
      for (const hasCollision of [false, true]) {
        const model = createFurnitureModel(THREE, place(entry), hasCollision);
        const { size } = measured(model);
        if (![size.x, size.y, size.z].every(value => Number.isFinite(value) && value > 1e-6)) {
          problems.push(`${key(entry)} 包围盒退化/非有限（碰撞态=${hasCollision}）`);
        }
        model.traverse(node => {
          if (node.matrixWorld.elements.some(value => !Number.isFinite(value))) {
            problems.push(`${key(entry)} ${node.type} 矩阵含非有限值`);
          }
        });
      }
    }
    expect(problems).toEqual([]);
  });

  it('碰撞态：整体转红半透明，占地仍等于标称', () => {
    const problems: string[] = [];
    for (const entry of CATALOG) {
      const item = place(entry);
      const model = createFurnitureModel(THREE, item, true);
      const { size } = measured(model);
      if (Math.abs(size.x - item.width) > 1e-3 || Math.abs(size.z - item.depth) > 1e-3) {
        problems.push(`${key(entry)} 碰撞态占地偏离标称`);
      }
      let tinted = 0;
      model.traverse(node => {
        const material = (node as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
        if (!material) return;
        if (material.opacity < 0 || material.opacity > 1) problems.push(`${key(entry)} 材质透明度越界 ${material.opacity}`);
        const isCollisionRed = material.color?.getHexString?.() === 'ff0000';
        // 碰撞红必须是半透明的——红而不透明会把后面的冲突物整个挡住，提示就失效了。
        if (isCollisionRed && !material.transparent) problems.push(`${key(entry)} 碰撞红材质不透明`);
        if (isCollisionRed && material.transparent) tinted += 1;
      });
      // 池塘水面（0.85）与窗玻璃（0.5）保留自己的透明度，不走标准 helper 的 0.7；
      // 这里只钉「整件一定看得出在碰撞」与「红的一定半透明」。
      if (tinted === 0) problems.push(`${key(entry)} 碰撞态没有任何红色半透明材质`);
    }
    expect(problems).toEqual([]);
  });

  it('同输入两次建模结果一致（确定性）', () => {
    const problems: string[] = [];
    for (const entry of CATALOG) {
      const item = place(entry);
      const first = createFurnitureModel(THREE, item, false);
      const second = createFurnitureModel(THREE, item, false);
      if (JSON.stringify(signature(first)) !== JSON.stringify(signature(second))) problems.push(`${key(entry)} 两次建模结构不一致`);
      const a = measured(first).size;
      const b = measured(second).size;
      if (Math.abs(a.x - b.x) > 1e-9 || Math.abs(a.y - b.y) > 1e-9 || Math.abs(a.z - b.z) > 1e-9) {
        problems.push(`${key(entry)} 两次建模尺寸不一致`);
      }
    }
    expect(problems).toEqual([]);
  });

  it('模型可以被完整释放（几何与材质都走 dispose，不泄漏 GPU 资源）', () => {
    for (const entry of CATALOG) {
      const model = createFurnitureModel(THREE, place(entry), false);
      const disposables: { dispose: ReturnType<typeof vi.fn> }[] = [];
      model.traverse(node => {
        const mesh = node as THREE.Mesh;
        if (mesh.geometry) {
          mesh.geometry.dispose = vi.fn(mesh.geometry.dispose.bind(mesh.geometry));
          disposables.push(mesh.geometry as unknown as { dispose: ReturnType<typeof vi.fn> });
        }
        const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
        for (const one of Array.isArray(material) ? material : material ? [material] : []) {
          one.dispose = vi.fn(one.dispose.bind(one));
          disposables.push(one as unknown as { dispose: ReturnType<typeof vi.fn> });
        }
      });
      expect(() => disposeObject(model), key(entry)).not.toThrow();
      const leaked = disposables.filter(disposable => disposable.dispose.mock.calls.length === 0);
      expect(leaked, `${key(entry)} 有资源没被释放`).toEqual([]);
    }
  });

  it('挂墙件带 elevation 时按安装带整体抬升，占地与高度不变', () => {
    for (const type of ['painting', 'mirror', 'wall-clock']) {
      const entry = CATALOG.find(candidate => candidate.type === type)!;
      const groundedItem = place(entry);
      const liftedItem = place(entry, { elevation: 1.5 });
      const base = measured(createFurnitureModel(THREE, groundedItem, false));
      const lifted = measured(createFurnitureModel(THREE, liftedItem, false));
      const offset = 1.5 - mountBand(groundedItem).bottom;
      expect(offset, type).toBeGreaterThan(0);
      expect(lifted.box.min.y, type).toBeCloseTo(base.box.min.y + offset, 6);
      expect(lifted.size.y, type).toBeCloseTo(base.size.y, 6);
      expect(lifted.size.x, type).toBeCloseTo(base.size.x, 6);
      expect(mountBand(liftedItem).bottom, type).toBeCloseTo(1.5, 6);
    }
  });
});
