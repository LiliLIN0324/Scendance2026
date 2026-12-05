import type { SidecarResolutionStatus } from '../hooks/use-sidecar-resolution';

/**
 * D6-2 读侧口径的「什么时候不能拿业务槽当空清单用」（第四十二批）。
 *
 * `pending` 是还没读完（等一下再来），`missing` 是记录找不到（属待核，不能拿「没有」冒充结论）；
 * 只有 `record`（独立记录已回）与 `fallback-legacy`（旧整包只读回落）才可以照常用。
 * 纯函数，只给出判断与人话，不碰存储、不 async，便于面板两侧共用一套措辞。
 */
export function suggestionSlotBlockReason(status: SidecarResolutionStatus): string | null {
  if (status === 'pending') return '活动安排还在读取，读完再准备建议；这次没有按空清单生成。';
  if (status === 'missing') return '活动安排没找到，待核对后再准备建议；这次没有按空清单生成。';
  return null;
}
