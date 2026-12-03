type LayoutRankInput = {
  id: string;
  hardConflicts: { total: number };
  metrics: { ceremonySeats: number; banquetSeats: number; routeCrossings: number };
  reachability: { connected: boolean; zonesWithoutRoute: readonly string[]; entranceToCeremonyM: number | null };
};

const sharedSeats = ({ metrics }: LayoutRankInput) => Math.min(metrics.ceremonySeats, metrics.banquetSeats);
const allSeats = ({ metrics }: LayoutRankInput) => metrics.ceremonySeats + metrics.banquetSeats;

export function rankWeddingCandidates<T extends LayoutRankInput>(candidates: readonly T[], preferred: T['id']): T[] {
  return [...candidates].sort((a, b) => {
    const aWalk = a.reachability.entranceToCeremonyM, bWalk = b.reachability.entranceToCeremonyM;
    return a.hardConflicts.total - b.hardConflicts.total
      || sharedSeats(b) - sharedSeats(a)
      // Missing movement isn't a 0 m shortcut. With comparable capacity, use the
      // layout that actually connects its zones and has a path from the entrance.
      || Number(b.reachability.connected) - Number(a.reachability.connected)
      || Number(aWalk == null) - Number(bWalk == null)
      || a.reachability.zonesWithoutRoute.length - b.reachability.zonesWithoutRoute.length
      || allSeats(b) - allSeats(a)
      || a.metrics.routeCrossings - b.metrics.routeCrossings
      || (aWalk != null && bWalk != null ? aWalk - bWalk : 0)
      || Number(b.id === preferred) - Number(a.id === preferred);
  });
}

/** Null is missing routing evidence, not a zero-length walk. */
export function weddingEntryWalkLabel(distanceM: number | null): string {
  return distanceM == null ? '未生成入场路线' : `入口步行 ${distanceM} m`;
}
