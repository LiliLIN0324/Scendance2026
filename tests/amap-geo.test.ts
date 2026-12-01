import { describe, expect, it } from 'vitest';
import {
  AmapApiError,
  AmapClient,
  AmapConfigError,
  createAmapClient,
  parseAmapPoint,
  parseAmapPolygon,
} from '../tools/geo/amap-web.ts';

function okFetch(payload: unknown, calls: string[]) {
  return (async (input: string | URL | Request) => {
    calls.push(String(input));
    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
}

function rawFetch(body: string, status = 200) {
  return (async () => new Response(body, { status })) as unknown as typeof fetch;
}

const OK = { status: '1', info: 'OK', infocode: '10000' };

describe('createAmapClient', () => {
  it('没有 Key 时当场报配置错误，且不发请求', () => {
    const calls: string[] = [];
    expect(() => createAmapClient({ env: {}, fetchImpl: okFetch(OK, calls) })).toThrow(AmapConfigError);
    expect(calls).toHaveLength(0);
  });

  it('按 amapKeyFromEnv 的顺序取 Key，STATIC 优先于普通 Key', () => {
    const calls: string[] = [];
    const client = createAmapClient({
      env: { AMAP_KEY: 'plain', AMAP_STATIC_KEY: 'static' },
      fetchImpl: okFetch({ ...OK, province: '浙江省', city: '杭州市' }, calls),
    });
    return client.ipLocation().then(() => {
      expect(new URL(calls[0]!).searchParams.get('key')).toBe('static');
    });
  });

  it('Key 不会被 JSON.stringify 带出去', () => {
    const client = createAmapClient({ key: 'secret-key' });
    expect(JSON.stringify(client)).not.toContain('secret-key');
  });
});

describe('geocode', () => {
  it('请求 v3/geocode/geo 并解析 lng,lat', async () => {
    const calls: string[] = [];
    const client = createAmapClient({
      key: 'k1',
      fetchImpl: okFetch(
        {
          ...OK,
          geocodes: [
            {
              formatted_address: '浙江省杭州市西湖区三台山路25号',
              province: '浙江省',
              city: '杭州市',
              district: '西湖区',
              location: '120.132272,30.223908',
              level: '门牌号',
            },
          ],
        },
        calls,
      ),
    });
    const results = await client.geocode('杭州花家山庄', { city: '杭州' });
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ lng: 120.132272, lat: 30.223908, level: '门牌号' });

    const url = new URL(calls[0]!);
    expect(url.pathname).toBe('/v3/geocode/geo');
    expect(url.searchParams.get('address')).toBe('杭州花家山庄');
    expect(url.searchParams.get('city')).toBe('杭州');
    expect(url.searchParams.get('key')).toBe('k1');
  });

  it('没有命中时返回空数组，但仍是成功响应', async () => {
    const client = createAmapClient({ key: 'k1', fetchImpl: okFetch({ ...OK, geocodes: [] }, []) });
    await expect(client.geocode('不存在的地方')).resolves.toEqual([]);
  });

  it('空地址在发请求前报错', async () => {
    const calls: string[] = [];
    const client = createAmapClient({ key: 'k1', fetchImpl: okFetch(OK, calls) });
    await expect(client.geocode('  ')).rejects.toBeInstanceOf(AmapConfigError);
    expect(calls).toHaveLength(0);
  });
});

describe('reverseGeocode', () => {
  it('location 用 lng,lat，默认 extensions=all，解析 AOI 面', async () => {
    const calls: string[] = [];
    const client = createAmapClient({
      key: 'k1',
      fetchImpl: okFetch(
        {
          ...OK,
          regeocode: {
            formatted_address: '浙江省杭州市西湖区三台山路25号',
            addressComponent: {
              province: '浙江省',
              city: '杭州市',
              district: '西湖区',
              adcode: '330106',
              streetNumber: { street: '三台山路', number: '25号' },
            },
            pois: [{ name: '花家山庄' }],
            aois: [
              {
                id: 'B0FFH1',
                name: '花家山庄',
                area: '30000',
                type: '风景名胜',
                polygon: '120.130,30.220;120.135,30.220;120.135,30.226',
              },
            ],
          },
        },
        calls,
      ),
    });
    const result = await client.reverseGeocode({ lng: 120.132272, lat: 30.223908 });
    expect(result.city).toBe('杭州市');
    expect(result.adcode).toBe('330106');
    expect(result.street).toBe('三台山路');
    expect(result.aois[0]!.polygon).toHaveLength(3);
    expect(result.aois[0]!.polygon[0]).toEqual({ lng: 120.13, lat: 30.22 });

    const url = new URL(calls[0]!);
    expect(url.pathname).toBe('/v3/geocode/regeo');
    expect(url.searchParams.get('location')).toBe('120.132272,30.223908');
    expect(url.searchParams.get('extensions')).toBe('all');
  });

  it('只给 AOI 属性时 polygon 为空数组（2026-12-02 实测形状）', async () => {
    const client = createAmapClient({
      key: 'k1',
      fetchImpl: okFetch(
        {
          ...OK,
          regeocode: {
            formatted_address: '浙江省杭州市西湖区西湖街道杭州西湖风景名胜区杭州花家山庄',
            addressComponent: { province: '浙江省', city: '杭州市', district: '西湖区', adcode: '330106' },
            aois: [{ id: 'B023B01844', name: '杭州花家山庄', area: '79180.242169', type: '100102' }],
          },
        },
        [],
      ),
    });
    const result = await client.reverseGeocode({ lng: 120.132272, lat: 30.223908 });
    expect(result.aois[0]).toEqual({ id: 'B023B01844', name: '杭州花家山庄', area: '79180.242169', type: '100102', polygon: [] });
  });

  it('坐标越界在发请求前报错', async () => {
    const calls: string[] = [];
    const client = createAmapClient({ key: 'k1', fetchImpl: okFetch(OK, calls) });
    await expect(client.reverseGeocode({ lng: 200, lat: 30 })).rejects.toBeInstanceOf(AmapConfigError);
    expect(calls).toHaveLength(0);
  });
});

describe('searchPlaces', () => {
  it('请求 v3/place/text 并解析 POI', async () => {
    const calls: string[] = [];
    const client = createAmapClient({
      key: 'k1',
      fetchImpl: okFetch(
        {
          ...OK,
          count: '1',
          pois: [
            {
              id: 'B023B09LTB',
              name: '杭州植物园',
              type: '风景名胜;公园',
              typecode: '110101',
              address: '桃源岭1号',
              pname: '浙江省',
              cityname: '杭州市',
              adname: '西湖区',
              location: '120.117009,30.252910',
            },
          ],
        },
        calls,
      ),
    });
    const result = await client.searchPlaces('杭州植物园', { city: '杭州', offset: 5 });
    expect(result.count).toBe(1);
    expect(result.results[0]).toMatchObject({ id: 'B023B09LTB', lng: 120.117009, lat: 30.25291 });

    const url = new URL(calls[0]!);
    expect(url.pathname).toBe('/v3/place/text');
    expect(url.searchParams.get('keywords')).toBe('杭州植物园');
    expect(url.searchParams.get('offset')).toBe('5');
  });

  it('空关键词在发请求前报错', async () => {
    const calls: string[] = [];
    const client = createAmapClient({ key: 'k1', fetchImpl: okFetch(OK, calls) });
    await expect(client.searchPlaces(' ')).rejects.toBeInstanceOf(AmapConfigError);
    expect(calls).toHaveLength(0);
  });
});

describe('direction', () => {
  it('按出行方式拼路径，origin/destination 用 lng,lat', async () => {
    const calls: string[] = [];
    const client = createAmapClient({
      key: 'k1',
      fetchImpl: okFetch(
        { ...OK, route: { paths: [{ distance: '1250', duration: '960', steps: [{}, {}] }] } },
        calls,
      ),
    });
    const result = await client.direction('walking', { lng: 120.13, lat: 30.22 }, { lng: 120.14, lat: 30.23 });
    expect(result.mode).toBe('walking');
    expect(result.paths[0]).toEqual({ distance: 1250, duration: 960, steps: 2 });

    const url = new URL(calls[0]!);
    expect(url.pathname).toBe('/v3/direction/walking');
    expect(url.searchParams.get('origin')).toBe('120.13,30.22');
    expect(url.searchParams.get('destination')).toBe('120.14,30.23');
  });
});

describe('ipLocation', () => {
  it('省/市为数组时取首项', async () => {
    const calls: string[] = [];
    const client = createAmapClient({
      key: 'k1',
      fetchImpl: okFetch({ ...OK, province: '浙江省', city: ['杭州市', '宁波市'], adcode: '330100', rectangle: '120.0,30.1;120.4,30.4' }, calls),
    });
    const result = await client.ipLocation('1.1.1.1');
    expect(result).toEqual({ province: '浙江省', city: '杭州市', adcode: '330100', rectangle: '120.0,30.1;120.4,30.4' });
    expect(new URL(calls[0]!).pathname).toBe('/v3/ip');
  });
});

describe('辅助解析', () => {
  it('parseAmapPoint 对坏输入给 NaN，不抛', () => {
    expect(parseAmapPoint('120.1,30.2')).toEqual({ lng: 120.1, lat: 30.2 });
    expect(Number.isNaN(parseAmapPoint(undefined).lng)).toBe(true);
  });

  it('parseAmapPolygon 丢掉不合法点', () => {
    const ring = parseAmapPolygon('120.1,30.2;bad;120.3,30.4');
    expect(ring).toHaveLength(2);
  });
});

describe('错误处理', () => {
  it('status=0 抛错，保留 infocode 与 info，并给出凭据提示', async () => {
    const client = createAmapClient({
      key: 'bad',
      fetchImpl: rawFetch('{"status":"0","info":"INVALID_USER_KEY","infocode":"10001"}'),
    });
    const error = await client.geocode('某地址').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AmapApiError);
    const apiError = error as AmapApiError;
    expect(apiError.infocode).toBe('10001');
    expect(apiError.info).toBe('INVALID_USER_KEY');
    expect(apiError.hint).toContain('凭据');
  });

  it('缺 status 字段按失败处理，不猜成功', async () => {
    const client = createAmapClient({ key: 'k1', fetchImpl: rawFetch('{}') });
    await expect(client.ipLocation()).rejects.toBeInstanceOf(AmapApiError);
  });

  it('HTTP 500 与网关 HTML 都不当成空结果', async () => {
    const bad = createAmapClient({ key: 'k1', fetchImpl: rawFetch('boom', 500) });
    await expect(bad.geocode('某地址')).rejects.toBeInstanceOf(AmapApiError);

    const html = createAmapClient({ key: 'k1', fetchImpl: rawFetch('<html>502</html>') });
    const error = await html.searchPlaces('西湖').catch((e: unknown) => e);
    expect((error as AmapApiError).message).toContain('非 JSON');
  });

  it('超时按错误抛出，不无限挂起', async () => {
    const hanging = ((_input: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      })) as unknown as typeof fetch;
    const client: AmapClient = createAmapClient({ key: 'k1', timeoutMs: 20, fetchImpl: hanging });
    const error = await client.geocode('某地址').catch((e: unknown) => e);
    expect((error as AmapApiError).message).toContain('超时');
  });
});
