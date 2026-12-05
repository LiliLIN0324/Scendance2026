'use client';

import { useEffect, useState } from 'react';
import { fetchPlaceShape } from './place-area';
import type { WorkspaceSiteFact } from './agent-workspace-view';

/**
 * 从 Supabase `place_shapes` 读场地库事实。
 *
 * 走既有 `/api/place-shape`：服务端先查 `place_shapes`，未命中才联网取 AOI。
 * 这里只读，不写库；没有名字、请求失败或没有有效轮廓时返回空数组。
 */
export function usePlaceMemoryFacts(name: string | null | undefined): WorkspaceSiteFact[] {
  const [facts, setFacts] = useState<WorkspaceSiteFact[]>([]);
  const query = (name ?? '').trim();
  useEffect(() => {
    if (query.length < 2) { setFacts([]); return; }
    const controller = new AbortController();
    let alive = true;
    void fetchPlaceShape(query, { signal: controller.signal, cache: false }).then(shape => {
      if (!alive) return;
      if (!shape || shape.polygon.length < 3) { setFacts([]); return; }
      const source = shape.source === 'stock' ? 'Supabase place_shapes' : '百度 AOI';
      setFacts([
        { id: 'place-shape-name', label: '场地库', value: shape.name, source },
        { id: 'place-shape-points', label: '边界点', value: `${shape.polygon.length} 个`, source },
      ]);
    }).catch(() => { if (alive) setFacts([]); });
    return () => { alive = false; controller.abort(); };
  }, [query]);
  return facts;
}
