/**
 * GLB 加载器单一入口护栏（2026-12-05 第二十五批）。
 *
 * 为什么补：这个模块存在的理由是 #131——压缩资产（EXT_meshopt_compression）在
 * `extensionsRequired` 里声明，没挂解码器时 GLTFLoader 直接抛错，而报错点离压缩动作很远。
 * 「只有一处 `new GLTFLoader()`」是它的全部价值，所以除了把分类与文案钉住，还要用 fs 扫描
 * 把这条不变量钉住：**本批就是靠它抓到 `components/capture-guide/scene-export.tsx` 还在自己
 * `new GLTFLoader()`**（归一化导出入口，用户上传 meshopt GLB 会解析失败并被误报成「文件坏了」）。
 *
 * node 环境：`import.meta.url` 在 jsdom 下不是 file: scheme，fs 扫描类断言只能放这里。
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { classifyGlbFailure, createGlbLoader, describeGlbFailure } from './glb-loader';

const frontendRoot = fileURLToPath(new URL('../../../', import.meta.url));

function productionSources(): string[] {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      const stats = statSync(full);
      if (stats.isDirectory()) {
        if (entry === 'node_modules' || entry === '.next' || entry === 'out') continue;
        walk(full);
        continue;
      }
      if (!/\.tsx?$/.test(entry)) continue;
      if (/\.test\.tsx?$/.test(entry) || /\.d\.ts$/.test(entry)) continue;
      out.push(full);
    }
  };
  for (const root of ['app', 'components', 'lib']) walk(join(frontendRoot, root));
  return out;
}

/** 逐行匹配，跳过整行注释（源码注释里提到 `new GLTFLoader()` 不算违规）。 */
function sourceLinesMatching(pattern: RegExp): string[] {
  const hits: string[] = [];
  for (const file of productionSources()) {
    const lines = readFileSync(file, 'utf8').split(/\r?\n/);
    const hit = lines.some(line => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return false;
      return pattern.test(line);
    });
    if (hit) hits.push(relative(frontendRoot, file).split(sep).join('/'));
  }
  return hits.sort();
}

describe('createGlbLoader 单一入口', () => {
  it('每次返回新实例（GLTFLoader 内部有解析状态，跨资产共用会串）', () => {
    expect(createGlbLoader()).not.toBe(createGlbLoader());
  });

  it('每个实例都挂了 MeshoptDecoder', () => {
    const loader = createGlbLoader() as unknown as { meshoptDecoder?: unknown };
    expect(loader.meshoptDecoder).toBeDefined();
    expect(typeof loader.meshoptDecoder).toBe('object');
  });

  it('全仓生产源码只有 glb-loader.ts 一处 new GLTFLoader()（#131 不变量）', () => {
    expect(sourceLinesMatching(/new\s+GLTFLoader\s*\(/)).toEqual(['components/room-organizer/three/glb-loader.ts']);
  });

  it('生产源码不直接 import GLTFLoader（要么走 createGlbLoader，要么根本不用）', () => {
    expect(sourceLinesMatching(/from\s+['"]three\/examples\/jsm\/loaders\/GLTFLoader\.js['"]/)).toEqual([
      'components/room-organizer/three/glb-loader.ts',
    ]);
  });
});

describe('classifyGlbFailure 失败归类', () => {
  it('已取消压过一切（不看错误内容）', () => {
    expect(classifyGlbFailure(new Error('模型文件超过 12 MB'), true)).toBe('aborted');
    expect(classifyGlbFailure(undefined, true)).toBe('aborted');
    expect(classifyGlbFailure(new Error('Failed to fetch'), false)).toBe('network');
  });

  it('超限：认「超过 N MB」，数字与空格可有可无、大小写不限', () => {
    for (const message of ['模型文件超过 12.5 MB', '超过12MB', '超过  8.0  mb', '文件超过 300 MB，未载入']) {
      expect(classifyGlbFailure(new Error(message))).toBe('too-large');
    }
  });

  it('缺解码器：认 meshopt 与扩展名', () => {
    for (const message of [
      'meshopt decoder not set',
      'GLTFLoader: setMeshoptDecoder must be called before loading compressed files',
      'EXT_meshopt_compression is required',
    ]) {
      expect(classifyGlbFailure(new Error(message))).toBe('meshopt');
    }
  });

  it('资产没了：认 404 与 not found', () => {
    for (const message of ['Request failed with status 404', '404 Not Found', 'asset not found']) {
      expect(classifyGlbFailure(new Error(message))).toBe('not-found');
    }
  });

  it('网络：认 failed to fetch / NetworkError / ERR_* / Load failed / connection', () => {
    for (const message of [
      'Failed to fetch',
      'NetworkError when attempting to fetch resource',
      'net::ERR_CONNECTION_RESET',
      'Load failed',
      'connection closed',
    ]) {
      expect(classifyGlbFailure(new Error(message))).toBe('network');
    }
  });

  it('认不出来的一律当解析失败（未知异常几乎都来自 glTF 解析或归一化）', () => {
    for (const error of [
      new Error('Unexpected token } in JSON at position 12'),
      new Error(''),
      'plain string',
      null,
      undefined,
      { message: '看着像 Error 但不是' },
      42,
    ]) {
      expect(classifyGlbFailure(error)).toBe('parse');
    }
  });

  it('归类按「用户能采取的动作」排序：超限 > 解码器 > 404 > 网络', () => {
    expect(classifyGlbFailure(new Error('超过 12 MB 且 meshopt 解码失败'))).toBe('too-large');
    expect(classifyGlbFailure(new Error('meshopt 解码失败，404 not found'))).toBe('meshopt');
    expect(classifyGlbFailure(new Error('404 failed to fetch'))).toBe('not-found');
  });
});

describe('describeGlbFailure 一句人话', () => {
  it('六类各一句，主句逐字', () => {
    expect(describeGlbFailure('too-large')).toBe('模型文件超过大小上限，未载入；请改用压缩或 LOD 档位。');
    expect(describeGlbFailure('meshopt')).toBe('模型使用 meshopt 压缩但解码失败；请确认加载器已挂 MeshoptDecoder。');
    expect(describeGlbFailure('not-found')).toBe('模型不存在或已下线。');
    expect(describeGlbFailure('network')).toBe('模型下载失败；请检查网络后重试。');
    expect(describeGlbFailure('aborted')).toBe('模型加载超时或请求已取消，请重试。');
    expect(describeGlbFailure('parse')).toBe('模型文件无法解析。');
  });

  it('底层原始信息附在括号里，不替换主句', () => {
    expect(describeGlbFailure('network', 'Failed to fetch')).toBe('模型下载失败（Failed to fetch）；请检查网络后重试。');
    expect(describeGlbFailure('not-found', ' 404 ')).toBe('模型不存在或已下线（404）。');
    expect(describeGlbFailure('parse', 'Unexpected token }')).toBe('模型文件无法解析（Unexpected token }）。');
    expect(describeGlbFailure('meshopt', 'decoder not set')).toBe(
      '模型使用 meshopt 压缩但解码失败（decoder not set）；请确认加载器已挂 MeshoptDecoder。',
    );
  });

  it('超限不二次换算上限值（主句里只有一个数字来源）', () => {
    expect(describeGlbFailure('too-large', '超过 12.5 MB')).toBe(
      '模型文件超过大小上限，未载入（超过 12.5 MB）；请改用压缩或 LOD 档位。',
    );
  });

  it('空的或只有空白的底层信息不留空括号', () => {
    for (const detail of [undefined, '', '   ', '\n\t']) {
      expect(describeGlbFailure('parse', detail)).toBe('模型文件无法解析。');
      expect(describeGlbFailure('network', detail)).toBe('模型下载失败；请检查网络后重试。');
    }
  });

  it('取消不附底层信息（取消不是要排查的故障）', () => {
    expect(describeGlbFailure('aborted', 'AbortError: The user aborted a request')).toBe('模型加载超时或请求已取消，请重试。');
  });

  it('认不出的类别落回「无法解析」', () => {
    expect(describeGlbFailure('whatever' as never)).toBe('模型文件无法解析。');
    expect(describeGlbFailure('whatever' as never, 'boom')).toBe('模型文件无法解析（boom）。');
  });
});
