import { Boxes, Camera, Image as ImageIcon, Scan } from '@/components/solid-icons';
import type { AholoDirectKind } from '../lib/aholo-assets';

/**
 * 同一概念全站只用一个图标：物料=Boxes、场地=Scan、图片建模=ImageIcon、场地重建=Camera。
 * 现役消费方只有 `lux3d-direct-test.tsx` 的生成入口芯片（按 kind 取图标）；
 * 「+」菜单与观感面板已各自用别的图标体系，不要按旧说法把这里再接回去。
 */
export const KIND_ICONS: Record<AholoDirectKind, typeof Boxes> = {
  text: Boxes,
  image: ImageIcon,
  world: Scan,
  recon: Camera,
};