#!/usr/bin/env node
/**
 * 高德地图基础服务命令行入口（坐标一律 `lng,lat`，GCJ-02）。
 *
 *   node --env-file-if-exists=.env.local tools/geo/cli.mjs check
 *   node --env-file-if-exists=.env.local tools/geo/cli.mjs geocode "杭州花家山庄" --city 杭州
 *   node --env-file-if-exists=.env.local tools/geo/cli.mjs regeocode --lng 120.132272 --lat 30.223908 --aoi
 *   node --env-file-if-exists=.env.local tools/geo/cli.mjs search "会展中心" --city 杭州 --offset 5
 *   node --env-file-if-exists=.env.local tools/geo/cli.mjs direction --mode walking --from 120.13,30.22 --to 120.14,30.23
 *   node --env-file-if-exists=.env.local tools/geo/cli.mjs ip --ip 1.1.1.1
 *
 * 输出统一 JSON（便于管道）；Key 永不回显。
 */
import { AmapApiError, AmapConfigError, createAmapClient } from './amap-web.ts';

const USAGE = `用法：node tools/geo/cli.mjs <命令> [选项]

命令：
  check                          只验证 Key 是否存在，并用 IP 定位做一次连通性冒烟
  geocode <地址>                 地址 → 坐标（--city 限定城市）
  regeocode --lng --lat          坐标 → 地址；--aoi 只打印 AOI 面候选
  search <关键词>                城市内地点检索（--city / --types / --offset / --page）
  direction --mode --from --to   路线规划，mode 取 walking / driving / bicycling
  ip [--ip 1.1.1.1]              IP 定位，不传 ip 按请求来源判

通用选项：
  --key <KEY>     覆盖环境变量；不传则按 amapKeyFromEnv 的顺序读
  --timeout <ms>  单次请求超时，默认 8000
  --raw           regeocode / search 直接打印上游原始 JSON，用于核字段（不经过本地映射）

坐标格式：--from / --to 写作 "lng,lat"，例 --from 120.132272,30.223908。
`;

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const name = token.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) {
        flags[name] = true;
      } else {
        flags[name] = next;
        i += 1;
      }
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function required(flags, name) {
  const value = flags[name];
  if (typeof value !== 'string' || !value) throw new AmapConfigError(`缺少 --${name}`);
  return value;
}

function parsePoint(raw, label) {
  if (typeof raw !== 'string') throw new AmapConfigError(`${label} 需要 "lng,lat"，收到 ${raw}`);
  const [lng, lat] = raw.split(',').map((part) => Number(part.trim()));
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    throw new AmapConfigError(`${label} 解析失败："${raw}"，正确写法例 120.132272,30.223908`);
  }
  return { lng, lat };
}

function pointFromFlags(flags) {
  const lng = Number(flags.lng);
  const lat = Number(flags.lat);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    throw new AmapConfigError('需要 --lng 与 --lat（例 --lng 120.132272 --lat 30.223908）');
  }
  return { lng, lat };
}

function clientFrom(flags) {
  return createAmapClient({
    key: typeof flags.key === 'string' ? flags.key : undefined,
    env: process.env,
    timeoutMs: flags.timeout ? Number(flags.timeout) : undefined,
  });
}

function emit(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

async function run(command, positional, flags) {
  if (!command || command === 'help' || flags.help) {
    process.stdout.write(USAGE);
    return 0;
  }

  if (command === 'check') {
    const client = clientFrom(flags);
    emit({ key: 'present', smoke: 'ip_location', result: await client.ipLocation() });
    return 0;
  }

  const client = clientFrom(flags);

  if (command === 'geocode') {
    const address = positional[0];
    if (!address) throw new AmapConfigError('geocode 需要地址，例：geocode "杭州花家山庄" --city 杭州');
    const results = await client.geocode(address, {
      city: typeof flags.city === 'string' ? flags.city : undefined,
    });
    emit({ count: results.length, results });
    return 0;
  }

  if (command === 'regeocode') {
    const point = pointFromFlags(flags);
    if (flags.raw) {
      emit(
        await client.get('v3/geocode/regeo', {
          location: `${point.lng},${point.lat}`,
          radius: flags.radius ? Number(flags.radius) : undefined,
          extensions: 'all',
        }),
      );
      return 0;
    }
    const result = await client.reverseGeocode(point, {
      radius: flags.radius ? Number(flags.radius) : undefined,
    });
    emit(flags.aoi ? { formattedAddress: result.formattedAddress, aois: result.aois } : result);
    return 0;
  }

  if (command === 'search') {
    const keywords = positional[0];
    if (!keywords) throw new AmapConfigError('search 需要关键词，例：search "会展中心" --city 杭州');
    if (flags.raw) {
      emit(
        await client.get('v3/place/text', {
          keywords,
          city: typeof flags.city === 'string' ? flags.city : undefined,
          types: typeof flags.types === 'string' ? flags.types : undefined,
          page: flags.page ? Number(flags.page) : undefined,
          offset: flags.offset ? Number(flags.offset) : undefined,
          extensions: 'all',
        }),
      );
      return 0;
    }
    const result = await client.searchPlaces(keywords, {
      city: typeof flags.city === 'string' ? flags.city : undefined,
      types: typeof flags.types === 'string' ? flags.types : undefined,
      page: flags.page ? Number(flags.page) : undefined,
      offset: flags.offset ? Number(flags.offset) : undefined,
    });
    emit(result);
    return 0;
  }

  if (command === 'direction') {
    const mode = typeof flags.mode === 'string' ? flags.mode : 'walking';
    if (!['walking', 'driving', 'bicycling'].includes(mode)) {
      throw new AmapConfigError(`--mode 只支持 walking / driving / bicycling，收到 ${mode}（公交未实现）`);
    }
    emit(
      await client.direction(
        mode,
        parsePoint(required(flags, 'from'), '--from'),
        parsePoint(required(flags, 'to'), '--to'),
      ),
    );
    return 0;
  }

  if (command === 'ip') {
    emit(await client.ipLocation(typeof flags.ip === 'string' ? flags.ip : undefined));
    return 0;
  }

  throw new AmapConfigError(`未知命令：${command}\n\n${USAGE}`);
}

const { positional, flags } = parseArgs(process.argv.slice(2));
try {
  process.exitCode = await run(positional[0], positional.slice(1), flags);
} catch (error) {
  if (error instanceof AmapConfigError) {
    process.stderr.write(`配置错误：${error.message}\n`);
    process.exitCode = 1;
  } else if (error instanceof AmapApiError) {
    process.stderr.write(`接口错误：${error.message}\n`);
    process.exitCode = 2;
  } else {
    process.stderr.write(`未预期错误：${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 3;
  }
}
