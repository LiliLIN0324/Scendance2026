import type { EventProfile } from './event-profile';
import type { EventOperations } from '../../supabase/functions/_shared/event-operations-contract';
import type { FloorLayout } from '../components/room-organizer/lib/types';

/**
 * 只读视图类型（S3 路径 B，2026-12-05）。
 *
 * 为什么存在：`lib/placement-rules`、`lib/layout-fingerprint`、`plan-*-migration` 这类纯函数
 * 只读「画布宽高 + 楼层」，却因为签名写了 `Pick<RoomLayout, 'width' | 'height' | 'floors'>`
 * 而被旧壳类型绑住——`RoomLayout` 一天不删，这些文件就一天清不掉。
 *
 * 收敛口径：
 * - 这里只声明纯函数**真正读的字段**，不加字段、不做转换；
 * - 提供方现在仍是 layout（结构上天然满足本视图），等 plan 能承接摆放态后**一次换源**；
 * - 本类型是本地读视图，不是传输契约：不得往外发、不得进 wire schema。
 */
export interface LayoutSizeView {
  width: number;
  height: number;
}

export interface LayoutFloorsView {
  floors: FloorLayout[];
}

export interface LayoutFrameView extends LayoutFloorsView {
  width: number;
  height: number;
}

/** 只读「活动身份 + 活动名 + 活动档案 + 流程单」：活动体检、档案包、复盘这类只报事实的模块用。 */
export interface LayoutEventView {
  id?: string | undefined;
  name?: string | undefined;
  eventProfile?: EventProfile | undefined;
  eventOperations?: EventOperations | undefined;
}
