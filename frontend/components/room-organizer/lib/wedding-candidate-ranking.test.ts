import { describe, expect, it } from 'vitest';
import { rankWeddingCandidates } from './wedding-candidate-ranking';

const candidate = (id: string, walk: number | null, options = { conflicts: 0, seats: 60 }) => ({
  id, hardConflicts: { total: options.conflicts },
  metrics: { ceremonySeats: options.seats, banquetSeats: options.seats, routeCrossings: 0 },
  reachability: { connected: walk != null, zonesWithoutRoute: walk == null ? ['仪式观礼区'] : [], entranceToCeremonyM: walk },
});

describe('婚礼候选推荐', () => {
  it('同等容量，没画出入场路线的候选不能用 0 m 胜过走得通的候选', () => {
    const noWalk = candidate('ceremony-first', null), withWalk = candidate('banquet-first', 28);
    expect(rankWeddingCandidates([noWalk, withWalk], noWalk.id)[0]).toBe(withWalk);
  });

  it('同等容量都连通，可以比较实际步行距离；仍先避免几何冲突', () => {
    const far = candidate('远', 45), near = candidate('近', 25);
    const conflicts = candidate('有冲突', 4, { conflicts: 1, seats: 60 });
    expect(rankWeddingCandidates([far, conflicts, near], far.id)).toEqual([near, far, conflicts]);
  });
});
