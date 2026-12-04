/**
 * 方案库「未完成变更」标记键护栏（2026-12-05 第二十批）。
 *
 * 为什么补：`library-pending.ts` 只有一行常量，零测试，但它是一个**改了就丢数据**的
 * 键名。`library.ts` 用它当三样东西：
 *   1. 每次带守卫的保存/删除前先看它在不在——在就整次拒绝（`return null` / `false`）；
 *   2. 崩溃后 `recoverNamedLayoutChange` 靠它把半截写入还原成变更前的值；
 *   3. `checkedChange` 把它从「可作为变更目标的槽位」里排除掉。
 * 键名一旦被改：旧会话留下的标记再也认不出来 → 那次半截写入**永远不会被还原**，
 * 同时新键下没有标记 → 后续保存照常进行，用户看到的是一份被截断的方案库。
 *
 * 钉住：字面量本身；它仍落在方案库的键前缀下；以及最关键的一条——**任何用户方案名
 * 生成的槽位键都不可能撞上它**（否则那份方案会存不进也还原不了）。撞不上的原因是
 * 槽位后缀走 `slugify`，而 `slugify` 把下划线折成连字符，所以带下划线的后缀天然
 * 不在槽位命名空间里；这条护栏就是钉住这个前提不被以后的改动破坏。
 */
import { describe, expect, it } from 'vitest';
import { slugify } from '../components/room-organizer/lib/library';
import { LIBRARY_PENDING_KEY } from './library-pending';

/** `library.ts` 的私有前缀与索引键（模块内未导出，这里按契约钉住字面量）。 */
const LIBRARY_KEY_PREFIX = 'standalone-room-organizer-library:';
const LIBRARY_INDEX_KEY = `${LIBRARY_KEY_PREFIX}_index`;

describe('LIBRARY_PENDING_KEY', () => {
  it('字面量固定：改名等于让旧会话的未完成变更再也认不回来', () => {
    expect(LIBRARY_PENDING_KEY).toBe('standalone-room-organizer-library:_guarded_pending');
  });

  it('落在方案库键前缀下，且不是索引键', () => {
    expect(LIBRARY_PENDING_KEY.startsWith(LIBRARY_KEY_PREFIX)).toBe(true);
    expect(LIBRARY_PENDING_KEY).not.toBe(LIBRARY_INDEX_KEY);
    expect(LIBRARY_PENDING_KEY.slice(LIBRARY_KEY_PREFIX.length)).toBe('_guarded_pending');
  });

  it('后缀带下划线：不在 slugify 能生成的命名空间里', () => {
    // slugify 把一切非 [a-z0-9] 连续段折成 '-`，并去掉首尾连字符，
    // 所以它产出的后缀永远不含 '_'。这条一旦被改（例如允许下划线），
    // 用户就能把方案存到一个与标记键同名的槽位上。
    expect(LIBRARY_PENDING_KEY.slice(LIBRARY_KEY_PREFIX.length)).toContain('_');
    expect(LIBRARY_INDEX_KEY.slice(LIBRARY_KEY_PREFIX.length)).toContain('_');
  });

  it('任何方案名生成的槽位键都撞不上标记键或索引键', () => {
    const names = [
      '_guarded_pending',
      'guarded pending',
      'GUARDED_PENDING',
      '__guarded__pending',
      'guarded-pending',
      '_index',
      'index',
      ' _guarded_pending ',
      '方案 _guarded_pending',
    ];
    for (const name of names) {
      const slot = `${LIBRARY_KEY_PREFIX}${slugify(name)}`;
      expect(slot).not.toBe(LIBRARY_PENDING_KEY);
      expect(slot).not.toBe(LIBRARY_INDEX_KEY);
    }
  });

  it('连中文名与纯符号名（slugify 回落时间戳）也撞不上', () => {
    for (const name of ['未命名', '***', '   ', '幕景·方案']) {
      const slot = `${LIBRARY_KEY_PREFIX}${slugify(name)}`;
      expect(slot).not.toBe(LIBRARY_PENDING_KEY);
      expect(slot).not.toBe(LIBRARY_INDEX_KEY);
    }
  });
});
