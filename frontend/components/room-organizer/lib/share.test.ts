import { deflateRawSync, inflateRawSync } from 'node:zlib';
import libraryAssetIds from '../../../../assets/library/asset-ids.json';
import { handoffSchema } from '../../../../supabase/functions/_shared/delivery-contract';
import { describe, expect, it, vi } from 'vitest';
import { makeFloor, makeItem, makeLayout } from './__testfixtures__/fixtures';
import { confirmDeliveryVersion } from './delivery-version';
import { MAX_LAYOUT_JSON_BYTES, MAX_NAME_LENGTH } from './schema';
import {
  MAX_SHARE_HASH_LENGTH,
  decodeShareUrl,
  encodeShareUrl,
  isShareHash,
  isShareHashWithinBudget,
  isShareUrlReasonablySized,
  readShareHash,
} from './share';
import type { RoomLayout } from './types';
import type { SitePlanData } from '../../../../supabase/functions/_shared/site-plan';

// share.ts relies on btoa/atob and CompressionStream/DecompressionStream —
// all global in Node >= 18, so no shims are needed in the node environment.

const ORIGIN = 'https://example.com/app';
const PREFIX = '#layout=';

describe('public share asset URLs', () => {
  it('removes fake loading credentials from the encoded payload and nested snapshots', async () => {
    const assetId = '70000000-0000-4000-8000-000000000001';
    const item = makeItem({ type: 'glb-asset', assetId,
      glbUrl: 'https://storage.example.test/private/model.glb?token=FAKE_SHARE_TOKEN',
      handoff: handoffSchema.parse({ ownerName: '本地负责人', evidenceNote: '本地执行证据' }) });
    const variant = makeLayout({ floors: [makeFloor({ items: [item] })] });
    const layout = makeLayout({ floors: variant.floors,
      designBook: { activeId: 'v1', variants: [{ id: 'v1', name: '方案', layout: variant }] } });
    const original = JSON.stringify(layout);
    const { url } = await encodeShareUrl(layout, ORIGIN);
    // Inspect the generated payload itself; decoder filtering alone cannot prevent leakage.
    const encoded = hashOf(url).slice(`${PREFIX}2.`.length);
    const json = inflateRawSync(Buffer.from(encoded, 'base64url')).toString('utf8');
    expect(json).not.toContain('FAKE_SHARE_TOKEN');
    expect(json).not.toContain('storage.example.test');
    expect(json).not.toContain('handoff');
    const reopened = await decodeShareUrl(hashOf(url));
    const { glbUrl: _loadingUrl, handoff: _handoff, ...geometry } = item;
    expect(reopened!.floors[0].items[0]).toEqual(geometry);
    expect(reopened!.designBook!.variants[0].layout.floors[0].items[0]).toEqual(geometry);
    expect(JSON.stringify(layout)).toBe(original);
  });

  it('keeps known public assets renderable through trusted catalogue URLs and leaves local samples intact', async () => {
    const publicUrl = 'https://cdn.3dassets.dev/assets/39459/v1/model.glb';
    const publicItem = makeItem({ id: 'public', type: 'glb-asset', assetId: libraryAssetIds[publicUrl],
      glbUrl: 'https://storage.example.test/public/model.glb?token=FAKE_PUBLIC_TOKEN' });
    const local = makeItem({ id: 'local', type: 'glb-asset', glbUrl: '/assets/models/table.glb' });
    const layout = makeLayout({ floors: [makeFloor({ items: [publicItem, local] })] });
    const reopened = await decodeShareUrl(hashOf((await encodeShareUrl(layout, ORIGIN)).url));
    expect(reopened!.floors[0].items).toEqual([{ ...publicItem, glbUrl: publicUrl }, local]);
    expect(publicItem.glbUrl).toContain('FAKE_PUBLIC_TOKEN');
  });
});

function hashOf(url: string): string {
  return url.slice(url.indexOf(PREFIX));
}

/**
 * The legacy (v1) encoding, reproduced inline: un-prefixed base64url of the
 * raw JSON. Existing links in the wild use this format and must keep decoding.
 */
function legacyEncodeHash(layout: RoomLayout): string {
  const json = JSON.stringify(layout);
  const binary = unescape(encodeURIComponent(json));
  const encoded = Buffer.from(binary, 'binary')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
  return `${PREFIX}${encoded}`;
}

/** A furnished 100-item, two-floor layout with unsnapped float positions. */
function makeLargeLayout(itemCount = 100): RoomLayout {
  const items = Array.from({ length: itemCount }, (_, i) =>
    makeItem({
      id: `item-${i}-${Math.random().toString(36).slice(2)}`,
      type: i % 2 === 0 ? 'sofa' : 'bed',
      name: `Furniture piece number ${i}`,
      position: { x: (i * 0.137 + 0.0001) % 7.5, z: (i * 0.291 + 0.0002) % 7.5 },
      rotation: (i * 15) % 360,
    })
  );
  return makeLayout({
    name: 'Fully Furnished Mansion',
    floors: [
      makeFloor({ id: 'g', items: items.slice(0, itemCount / 2) }),
      makeFloor({ id: 'u', name: 'First Floor', items: items.slice(itemCount / 2) }),
    ],
  });
}

describe('encodeShareUrl / decodeShareUrl roundtrip', () => {
  it('keeps the zone material and direction in the shared outdoor snapshot', async () => {
    const plan: SitePlanData = {
      schemaVersion: 1,
      anchor: { lng: 120, lat: 30, crs: 'gcj-02', source: 'picker' },
      boundary: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 20 }, { x: 0, y: 20 }],
      zones: [{
        id: '10000000-0000-4000-8000-000000000001', name: '休息区', semantic: 'vip', notes: '',
        polygon: [{ x: 1, y: 1 }, { x: 10, y: 1 }, { x: 10, y: 10 }, { x: 1, y: 10 }],
        groundSurface: { materialId: 'carpet-sand', rotationDeg: 90, scale: 8, opacity: 0 },
      }],
      facilities: [], routes: [], nodes: [], workers: [],
    };
    const encoded = await encodeShareUrl(makeLayout(), ORIGIN, plan);
    const read = await readShareHash(hashOf(encoded.url));
    expect(read.ok && read.outdoor).toEqual(plan);
    expect(encoded.payload.outdoor?.zones[0].groundSurface).toEqual(plan.zones[0].groundSurface);
    plan.zones[0].groundSurface = null;
    const cleared = await encodeShareUrl(makeLayout(), ORIGIN, plan);
    const restored = await readShareHash(hashOf(cleared.url));
    expect(restored.ok && restored.outdoor?.zones[0].groundSurface).toBeNull();
    delete plan.zones[0].groundSurface;
    const automatic = await encodeShareUrl(makeLayout(), ORIGIN, plan);
    const legacy = await readShareHash(hashOf(automatic.url));
    expect(legacy.ok && legacy.outdoor?.zones[0]).not.toHaveProperty('groundSurface');
  });
  it('roundtrips a basic layout', async () => {
    const layout = makeLayout({ name: 'Roundtrip House' });
    const { url } = await encodeShareUrl(layout, ORIGIN);
    expect(url.startsWith(`${ORIGIN}${PREFIX}`)).toBe(true);
    const decoded = await decodeShareUrl(hashOf(url));
    expect(decoded).toEqual(layout);
  });

  it('emits the v2 compressed format (payload prefixed with "2.")', async () => {
    const { url } = await encodeShareUrl(makeLayout(), ORIGIN);
    const payload = url.slice(url.indexOf(PREFIX) + PREFIX.length);
    expect(payload.startsWith('2.')).toBe(true);
    expect(isShareHash(hashOf(url))).toBe(true);
  });

  it('roundtrips unicode and emoji names', async () => {
    const layout = makeLayout({ name: 'Château 🏰 des Rêves — 日本語' });
    const { url } = await encodeShareUrl(layout, ORIGIN);
    const decoded = await decodeShareUrl(hashOf(url));
    expect(decoded!.name).toBe('Château 🏰 des Rêves — 日本語');
  });

  it('roundtrips a layout with items across multiple floors', async () => {
    const layout = makeLayout({
      floors: [
        makeFloor({ id: 'g', items: [makeItem({ id: 'a', type: 'sofa' })] }),
        makeFloor({ id: 'u', name: 'First Floor', items: [makeItem({ id: 'b', type: 'bed' })] }),
      ],
    });
    const decoded = await decodeShareUrl(hashOf((await encodeShareUrl(layout, ORIGIN)).url));
    expect(decoded).toEqual(layout);
  });

  it('produces URL-safe base64 (no + / = characters in the payload)', async () => {
    const layout = makeLayout({ name: '???>>><<<~~~ padding padding padding' });
    const { url } = await encodeShareUrl(layout, ORIGIN);
    const payload = url.slice(url.indexOf(PREFIX) + PREFIX.length);
    expect(payload).not.toMatch(/[+/=]/);
  });

  it('roundtrips a 100-item layout in a URL under the 12,000-char cap (#147)', async () => {
    const layout = makeLargeLayout(100);
    const { url } = await encodeShareUrl(layout, ORIGIN);
    expect(url.length).toBeLessThan(12_000);
    expect(isShareUrlReasonablySized(url)).toBe(true);
    const decoded = await decodeShareUrl(hashOf(url));
    expect(decoded).toEqual(layout);
  });
});

describe('decodeShareUrl — legacy v1 (uncompressed) links keep working', () => {
  it('decodes an un-prefixed base64url-of-JSON payload', async () => {
    const layout = makeLayout({ name: 'Old Link House' });
    const decoded = await decodeShareUrl(legacyEncodeHash(layout));
    expect(decoded).toEqual(layout);
  });

  it('decodes a legacy payload with unicode content', async () => {
    const layout = makeLayout({ name: 'Château 🏰 legacy — 日本語' });
    const decoded = await decodeShareUrl(legacyEncodeHash(layout));
    expect(decoded!.name).toBe('Château 🏰 legacy — 日本語');
  });
});

describe('encodeShareUrl — floor-plan stripping', () => {
  it('strips a floor-plan image and reports strippedFloorPlan=true', async () => {
    const layout = makeLayout({ floorPlanImage: 'data:image/png;base64,AAAA' });
    const { url, strippedFloorPlan } = await encodeShareUrl(layout, ORIGIN);
    expect(strippedFloorPlan).toBe(true);
    const decoded = await decodeShareUrl(hashOf(url));
    expect(decoded!.floorPlanImage).toBeUndefined();
  });

  it('does not mutate the source layout when stripping', async () => {
    const layout = makeLayout({ floorPlanImage: 'data:image/png;base64,AAAA' });
    await encodeShareUrl(layout, ORIGIN);
    expect(layout.floorPlanImage).toBe('data:image/png;base64,AAAA');
  });

  it('reports strippedFloorPlan=false when there is no image', async () => {
    expect((await encodeShareUrl(makeLayout(), ORIGIN)).strippedFloorPlan).toBe(false);
  });
});

describe('decodeShareUrl — corrupt input returns null without throwing', () => {
  it('returns null when the hash prefix is missing', async () => {
    expect(await decodeShareUrl('#other=abc')).toBeNull();
  });

  it('returns null for an empty payload', async () => {
    expect(await decodeShareUrl(PREFIX)).toBeNull();
  });

  it('returns null for garbage base64 that is not valid JSON', async () => {
    expect(await decodeShareUrl(`${PREFIX}!!!not-base64!!!`)).toBeNull();
  });

  it('returns null when the payload decodes to a non-layout object', async () => {
    const encoded = Buffer.from(JSON.stringify({ foo: 'bar' }), 'binary').toString('base64');
    expect(await decodeShareUrl(`${PREFIX}${encoded}`)).toBeNull();
  });

  it('returns null for a v2 payload with no data after the version prefix', async () => {
    expect(await decodeShareUrl(`${PREFIX}2.`)).toBeNull();
  });

  it('returns null for a v2 payload that is not a valid deflate stream', async () => {
    expect(await decodeShareUrl(`${PREFIX}2.AAAAAAAA`)).toBeNull();
  });

  it('returns null for a truncated v2 payload', async () => {
    const { url } = await encodeShareUrl(makeLargeLayout(20), ORIGIN);
    const hash = hashOf(url);
    const truncated = hash.slice(0, PREFIX.length + 2 + Math.floor((hash.length - PREFIX.length) / 3));
    expect(await decodeShareUrl(truncated)).toBeNull();
  });
});

describe('isShareUrlReasonablySized', () => {
  it('accepts a short URL and rejects an oversized one', () => {
    expect(isShareUrlReasonablySized('https://x.com/#layout=abc')).toBe(true);
    expect(isShareUrlReasonablySized('x'.repeat(12_001))).toBe(false);
  });
});

describe('untrusted share hashes (#332)', () => {
  /** A v2 hash carrying exactly `json`, deflated with node's zlib. */
  function v2Hash(json: string): string {
    return `${PREFIX}2.${deflateRawSync(Buffer.from(json), { level: 9 }).toString('base64url')}`;
  }

  it('refuses a hash over the length budget without decoding it', async () => {
    // The issue's 200 MB-name bomb deflates to a 271,811-character hash.
    const hash = `${PREFIX}2.${'A'.repeat(271_811)}`;
    expect(isShareHashWithinBudget(hash)).toBe(false);
    expect(await readShareHash(hash)).toEqual({ ok: false, reason: 'too-large' });
    expect(await decodeShareUrl(hash)).toBeNull();
    expect(isShareHashWithinBudget(`${PREFIX}2.${'A'.repeat(MAX_SHARE_HASH_LENGTH - 10)}`)).toBe(true);
  });

  it('cuts a deflate bomb off at the output budget, cheaply', async () => {
    // The issue's smaller probe: a 30 M-space name compresses to ~39 K characters.
    const json = `{"name":"${' '.repeat(30_000_000)}","width":8,"height":8,"floors":[]}`;
    const hash = v2Hash(json);
    expect(hash.length).toBeLessThan(MAX_SHARE_HASH_LENGTH);
    const started = performance.now();
    expect(await readShareHash(hash)).toEqual({ ok: false, reason: 'too-large' });
    // Inflating stops at MAX_LAYOUT_JSON_BYTES instead of materialising 30 MB
    // and parsing it; generous for slow CI machines.
    // 空载 20–40 ms；本机满负载跑全量（964 个文件并行、jsdom 占满）实测到过 5.5 s。
    // 这条守的是「别整包展开后卡死」，不是微基准；「没整包展开」由上一行的
    // too-large 与 inflateRawBounded 的 8 MiB 上限保证，故预算放到 8 s。
    expect(performance.now() - started).toBeLessThan(8000);
  });

  it('a payload just under the output budget still reaches the schema', async () => {
    const name = 'A'.repeat(MAX_LAYOUT_JSON_BYTES - 200);
    const result = await readShareHash(v2Hash(JSON.stringify({ ...makeLayout(), name })));
    // Inflated in full, then repaired by the schema's name cap.
    expect(result.ok && result.layout.name).toBe('A'.repeat(MAX_NAME_LENGTH));
  });

  it('reads a normal link as before', async () => {
    const layout = makeLargeLayout();
    const { url } = await encodeShareUrl(layout, ORIGIN);
    const read = await readShareHash(hashOf(url));
    expect(read.ok && read.layout).toEqual(layout);
    expect(read.ok && read.identity?.verified).toBe(true);
    expect(await readShareHash(`${PREFIX}2.@@@`)).toEqual({ ok: false, reason: 'unreadable' });
    expect(await readShareHash('#other')).toEqual({ ok: false, reason: 'unreadable' });
  });
});

describe('share links carry the delivery version identity (SC-10)', () => {
  function memoryStorage(): Storage {
    const data = new Map<string, string>();
    return {
      get length() { return data.size; },
      clear: () => data.clear(),
      getItem: (key) => data.get(key) ?? null,
      key: (index) => [...data.keys()][index] ?? null,
      removeItem: (key) => { data.delete(key); },
      setItem: (key, value) => { data.set(key, value); },
    };
  }

  it('stamps the confirmed version and keeps the old link on the old version', async () => {
    const storage = memoryStorage();
    vi.stubGlobal('localStorage', storage);
    try {
      const base = makeLayout({ id: 'share-project-1', name: '旧版方案' });
      const confirmed = await confirmDeliveryVersion({ layout: base, storage });
      const first = await encodeShareUrl(base, ORIGIN);
      expect(first.identity).toEqual({
        deliveryVersion: 'v1.0',
        snapshotId: confirmed.record.snapshotId,
        contentFingerprint: confirmed.record.contentFingerprint,
        status: 'confirmed',
      });

      const draft = { ...base, name: '新版方案', floors: [makeFloor({ items: [makeItem({ id: 'moved', position: { x: 2, z: 1 } })] })] };
      const second = await encodeShareUrl(draft, ORIGIN);
      expect(second.identity).toMatchObject({ deliveryVersion: 'v1.1', status: 'draft' });
      expect(second.identity.snapshotId).not.toBe(first.identity.snapshotId);

      const oldLink = await readShareHash(hashOf(first.url));
      expect(oldLink.ok && oldLink.layout.name).toBe('旧版方案');
      expect(oldLink.ok && oldLink.identity).toMatchObject({ deliveryVersion: 'v1.0', status: 'confirmed', verified: true });
      const newLink = await readShareHash(hashOf(second.url));
      expect(newLink.ok && newLink.layout.name).toBe('新版方案');
      expect(newLink.ok && newLink.identity).toMatchObject({ deliveryVersion: 'v1.1', verified: true });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('leaves old raw-layout links without an identity instead of failing them', async () => {
    const legacy = await readShareHash(legacyEncodeHash(makeLayout({ name: '没有版本段的旧链接' })));
    expect(legacy.ok && legacy.identity).toBeNull();
    expect(legacy.ok && legacy.layout.name).toBe('没有版本段的旧链接');
  });

  it('drops a tampered identity but still opens the layout', async () => {
    const layout = makeLayout({ name: '快照被改过' });
    const identity = {
      deliveryVersion: 'v1.0',
      snapshotId: '0123456789abcdef',
      contentFingerprint: 'f'.repeat(64),
      status: 'confirmed',
    };
    const payload = JSON.stringify({ kind: 'scendance-plan-share', identity, layout });
    const hash = `${PREFIX}${Buffer.from(payload).toString('base64url')}`;
    const read = await readShareHash(hash);
    expect(read.ok && read.layout.name).toBe('快照被改过');
    expect(read.ok && read.identity).toBeNull();
  });
});
