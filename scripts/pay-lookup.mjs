#!/usr/bin/env node
/**
 * 付费只读查询：按登录邮箱查 pay_orders / subscriptions。
 *
 * 用途：客服/对账时定位某个用户的订阅状态、剩余次数与订单尾号。
 * 只读保证：全程只做 SELECT（含 auth.admin.listUsers 的读取），
 *   不调用 pay_reserve / pay_release / pay_fulfill_subscription 等任何 RPC，
 *   不调用 /functions/v1/pay-api 的任何端点，不写库。传错参数最多查不到，不会改数据。
 *
 * 运行：
 *   node --env-file=.env.local scripts/pay-lookup.mjs --email=someone@example.com
 *   node --env-file=.env.local scripts/pay-lookup.mjs --email=... --json
 *   node --env-file=.env.local scripts/pay-lookup.mjs --email=... --show-owner   # 需要看原始设备键时才加
 *
 * 对账模式（查不到邮箱关联时用；也可以单独跑）：
 *   node --env-file=.env.local scripts/pay-lookup.mjs --recent=20 --since='2026-11-25 18:00' --kind=times
 *   --since / --until 按北京时间理解，只写日期时 since 取当天 00:00、until 取当天 23:59。
 *
 * 退出码：0 查到订单/订阅；1 参数或环境问题；2 邮箱在 auth.users 里不存在；
 *   3 账号存在但订单未关联；4 对账模式下时间窗内没有未归属订单。
 *
 * 已知事实（2026-11-29 核对代码）：
 *   - pay_orders 与 subscriptions 都没有 email 列，邮箱只能经 auth.users 的 user_id 关联；
 *   - 前端下单只传 ownerKey（frontend/lib/pay/client.ts:160），从没传 userId，
 *     所以历史订单的 pay_orders.user_id 大概率为空 —— 本脚本会如实报「未关联」，不猜。
 *   - 订阅的 monthlyScanQuota 目前没有在 pay-api 里做按月扣减，只作权益声明展示。
 */
import { createClient } from '@supabase/supabase-js';
import { pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
const flag = (name) => argv.some((a) => a === `--${name}`);
const value = (name) => {
  const hit = argv.find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : null;
};

const email = (value('email') ?? argv.find((a) => !a.startsWith('--')) ?? '').trim().toLowerCase();
const asJson = flag('json');
const showOwner = flag('show-owner');
const since = value('since');
const until = value('until');
const kindFilter = value('kind');
const recentFlag = flag('recent') || argv.some((a) => a.startsWith('--recent='));
const recentLimit = Number(value('recent') ?? (recentFlag ? '20' : '5')) || 20;
// 不带邮箱、带了对账参数 → 对账模式；既没邮箱也没对账参数 → 用错了。
const reconcileMode = !email && !!(recentFlag || since || until || kindFilter);

if (!reconcileMode && (!email || !email.includes('@'))) {
  console.error([
    '用法一（按邮箱查）: node --env-file=.env.local scripts/pay-lookup.mjs --email=someone@example.com [--json] [--show-owner]',
    "用法二（按时间对账）: node --env-file=.env.local scripts/pay-lookup.mjs --recent=20 --since='2026-11-25 18:00' [--until=...] [--kind=times|subscription]",
  ].join('\n'));
  process.exit(1);
}
if (kindFilter && !['times', 'subscription'].includes(kindFilter)) {
  console.error('--kind 只能是 times（单次）或 subscription（会员）。');
  process.exit(1);
}

const url = (process.env.SUPABASE_URL ?? '').replace(/\/$/, '');
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
const hasEnv = !!url && !!serviceKey;
const db = hasEnv ? createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }) : null;

function requireEnv() {
  if (hasEnv) return;
  console.error('缺少 SUPABASE_URL 或 SUPABASE_SERVICE_ROLE_KEY：用 --env-file=.env.local 运行，不要把 service_role 键贴进命令行。');
  process.exit(1);
}

const ORDER_COLUMNS =
  'id,owner_key,user_id,sku,kind,plan_code,period_months,times_purchased,times_used,amount_cents,status,provider,provider_order_id,created_at,paid_at,expires_at';
const SUB_COLUMNS =
  'id,owner_key,user_id,plan_code,seats,period_start,period_end,status,provider,provider_order_id,order_id,entitlements,created_at';

function must(result, what) {
  if (result.error) throw new Error(`${what}: ${result.error.message}`);
  return result.data;
}

const tail = (id) => String(id ?? '').replace(/-/g, '').slice(-8);
// 用户口头报的是北京时间，机器本地时区不可控，统一按 UTC+8 打印并在表头写明。
const TZ = 'Asia/Shanghai';
const TIME_FORMAT = new Intl.DateTimeFormat('zh-CN', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hour12: false,
});
const shortTime = (iso) => (iso ? TIME_FORMAT.format(new Date(iso)).replace(/\//g, '-') : '—');

/** 把 '2026-11-28' / '2026-11-28 21:00' 当成北京时间解析成绝对时刻。 */
function beijingInstant(text, edge = 'start') {
  let raw = String(text ?? '').trim().replace(' ', 'T');
  if (!raw) return null;
  if (/[zZ]$/.test(raw) || /[+-]\d{2}:?\d{2}$/.test(raw)) return new Date(raw);
  if (raw.length === 10) raw += edge === 'end' ? 'T23:59:59' : 'T00:00:00';
  else if (raw.length === 16) raw += ':00';
  return new Date(`${raw}+08:00`);
}

/** 时间窗判定：优先按支付时间（她报的是付款时间），没支付时间才退回建单时间。 */
function inWindow(row, fromMs, toMs) {
  const stamp = row?.paid_at ?? row?.created_at;
  if (!stamp) return false;
  const t = new Date(stamp).getTime();
  if (Number.isNaN(t)) return false;
  if (fromMs !== null && fromMs !== undefined && t < fromMs) return false;
  if (toMs !== null && toMs !== undefined && t > toMs) return false;
  return true;
}
const money = (cents) => `¥${(Number(cents ?? 0) / 100).toFixed(2)}`;
const maskOwner = (key) => {
  if (!key) return '—';
  if (showOwner) return key;
  const [prefix] = String(key).split(':');
  return `${prefix}:…（已隐藏，需要时加 --show-owner）`;
};
const daysLeft = (iso) => Math.ceil((new Date(iso).getTime() - Date.now()) / 86400000);

async function findUsersByEmail(target) {
  const found = [];
  for (let page = 1; page <= 50; page += 1) {
    const data = must(await db.auth.admin.listUsers({ page, perPage: 200 }), `auth.users 第 ${page} 页`);
    const users = data?.users ?? [];
    for (const user of users) {
      if (String(user.email ?? '').toLowerCase() === target) found.push(user);
    }
    if (users.length < 200 || page >= (data?.lastPage ?? page)) break;
  }
  return found;
}

async function selectOrders(uid) {
  const byUser = must(
    await db.from('pay_orders').select(ORDER_COLUMNS).eq('user_id', uid).order('created_at', { ascending: false }),
    'pay_orders(user_id)',
  ) ?? [];
  const byOwner = must(
    await db.from('pay_orders').select(ORDER_COLUMNS).eq('owner_key', `user:${uid}`).order('created_at', { ascending: false }),
    'pay_orders(owner_key)',
  ) ?? [];
  return mergeById([...byUser, ...byOwner]);
}

async function selectSubs(uid, ownerKeys) {
  const byUser = must(
    await db.from('subscriptions').select(SUB_COLUMNS).eq('user_id', uid).order('period_end', { ascending: false }),
    'subscriptions(user_id)',
  ) ?? [];
  const byOwner = must(
    await db.from('subscriptions').select(SUB_COLUMNS).eq('owner_key', `user:${uid}`).order('period_end', { ascending: false }),
    'subscriptions(owner_key)',
  ) ?? [];
  // 订阅行的 owner_key 与订单一致：订单已关联上账号时，用这些键再兜一次。
  let byOrderOwner = [];
  const keys = [...new Set(ownerKeys.filter(Boolean))];
  if (keys.length) {
    byOrderOwner = must(
      await db.from('subscriptions').select(SUB_COLUMNS).in('owner_key', keys).order('period_end', { ascending: false }),
      'subscriptions(owner_key in orders)',
    ) ?? [];
  }
  return mergeById([...byUser, ...byOwner, ...byOrderOwner]);
}

function mergeById(rows) {
  const map = new Map();
  for (const row of rows) if (row && row.id && !map.has(row.id)) map.set(row.id, row);
  return [...map.values()];
}

function summarize(orders, subs) {
  const now = Date.now();
  const times = orders.filter((o) => o.kind === 'times');
  const usable = times.filter(
    (o) => o.status === 'paid' && o.expires_at && new Date(o.expires_at).getTime() > now,
  );
  const usableRemaining = usable.reduce((sum, o) => sum + Math.max(0, o.times_purchased - o.times_used), 0);
  const activeSub = subs.find((s) => s.status === 'active' && new Date(s.period_end).getTime() > now) ?? null;
  return { times, usable, usableRemaining, activeSub, paidCount: orders.filter((o) => o.status === 'paid').length };
}

function printHuman(user, orders, subs, summary) {
  const { times, usableRemaining, activeSub } = summary;
  console.log('');
  console.log('幕景 · 付费只读查询（只 SELECT，无写入、无 RPC、无 pay-api 调用）');
  console.log('─'.repeat(64));
  console.log(`邮箱    ${user.email}`);
  console.log(`账号    ${user.id}`);
  console.log(`注册    ${shortTime(user.created_at)}    最后登录 ${shortTime(user.last_sign_in_at)}`);
  if (user.email_confirmed_at) console.log(`邮箱已验证  ${shortTime(user.email_confirmed_at)}`);

  console.log('');
  console.log('── 订阅 ──');
  if (!subs.length) {
    console.log('没有任何订阅记录（按 pay_subscription_for 口径，权益为免费版）。');
  } else {
    if (activeSub) {
      console.log(`当前生效   ${activeSub.plan_code}   ${shortTime(activeSub.period_start)} → ${shortTime(activeSub.period_end)}   剩 ${daysLeft(activeSub.period_end)} 天`);
      console.log(`席位       ${activeSub.seats}`);
      const ent = activeSub.entitlements ?? {};
      const entLine = Object.entries(ent).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join('  ');
      if (entLine) console.log(`权益       ${entLine}`);
      if (ent.monthlyScanQuota !== undefined) {
        console.log(`备注       月度重建额度 ${ent.monthlyScanQuota} 只是权益声明值，pay-api 目前没有按月扣减，别当「已用/剩余」读。`);
      }
    } else {
      console.log('没有在有效期内的订阅（历史订阅见下表）。');
    }
    console.log('');
    console.log('订阅尾号  档位  状态      周期截止          席位');
    for (const s of subs) {
      console.log(
        `${tail(s.id).padEnd(10)}${String(s.plan_code).padEnd(6)}${String(s.status).padEnd(10)}${shortTime(s.period_end).padEnd(18)}${s.seats}`,
      );
    }
  }

  console.log('');
  console.log('── 按次额度 ──');
  if (!times.length) {
    console.log('没有按次订单。');
  } else {
    console.log(`可用剩余合计   ${usableRemaining} 次（只算 status=paid 且未过期）`);
    console.log('');
    console.log('订单尾号  状态      已购/已用/剩余  金额     到期');
    for (const o of times) {
      const remaining = Math.max(0, o.times_purchased - o.times_used);
      console.log(
        `${tail(o.id).padEnd(10)}${String(o.status).padEnd(10)}${`${o.times_purchased}/${o.times_used}/${remaining}`.padEnd(16)}${money(o.amount_cents).padEnd(9)}${shortTime(o.expires_at)}`,
      );
    }
  }

  console.log('');
  console.log(`── 订单（共 ${orders.length} 笔，按时间倒序） ──`);
  if (!orders.length) {
    console.log('没有订单。');
  } else {
    console.log('尾号      类型           SKU            金额     状态      支付时间');
    for (const o of orders) {
      console.log(
        `${tail(o.id).padEnd(10)}${String(o.kind).padEnd(15)}${String(o.sku).padEnd(15)}${money(o.amount_cents).padEnd(9)}${String(o.status).padEnd(10)}${shortTime(o.paid_at)}`,
      );
    }
    const owners = [...new Set(orders.map((o) => o.owner_key).filter(Boolean))];
    if (owners.length) console.log(`归属键     ${owners.map(maskOwner).join(' , ')}`);
  }
  console.log('');
}

/** 拉最近的未归属订单（user_id 为空）：对账用，不打印归属键。 */
async function fetchRecentUnbound(limit, { since, until, kind } = {}) {
  const cap = Math.max(1, Math.min(200, Number(limit) || 20));
  let query = db
    .from('pay_orders')
    .select('id,kind,sku,status,amount_cents,provider,provider_order_id,created_at,paid_at,times_purchased,times_used')
    .is('user_id', null)
    .order('created_at', { ascending: false })
    .limit(cap);
  if (kind) query = query.eq('kind', kind);
  const rows = must(await query, 'pay_orders(未归属)') ?? [];
  const fromMs = since ? beijingInstant(since, 'start')?.getTime() ?? null : null;
  const toMs = until ? beijingInstant(until, 'end')?.getTime() ?? null : null;
  return rows.filter((row) => inWindow(row, fromMs, toMs));
}

function printReconcileTable(rows, { title, since, until, kind } = {}) {
  console.log('');
  console.log('幕景 · 未归属订单对账（只 SELECT，无写入）');
  console.log('─'.repeat(76));
  const scope = [];
  if (since) scope.push(`从 ${since}`);
  if (until) scope.push(`到 ${until}`);
  scope.push(kind ? `类型 ${kind === 'times' ? '单次' : '会员'}` : '类型不限');
  console.log(`条件    ${scope.join(' · ')}`);
  console.log('时间    北京时间 UTC+8；按支付时间筛，未付的回退建单时间');
  if (title) console.log(`说明    ${title}`);
  console.log('');

  if (!rows.length) {
    console.log('这个时间窗里没有未归属的订单。要么时间报得不对，要么单子已经绑定了账号。');
    console.log('把窗口放宽一点再试（比如 --since 往前推一天），或者去掉 --kind。');
    console.log('');
    return 0;
  }

  console.log('尾号      类型          SKU          金额     次数    状态      支付时间*           账单尾号');
  for (const row of rows) {
    const times = row.kind === 'times' ? `${row.times_purchased}/${row.times_used}` : '—';
    // 未支付的单没有 paid_at，退回建单时间并用 * 标记，避免中文标注把列宽顶歪。
    const when = row.paid_at ? shortTime(row.paid_at) : `${shortTime(row.created_at)}*`;
    const bill = row.provider_order_id ? String(row.provider_order_id).slice(-8) : '—';
    console.log(
      `${tail(row.id).padEnd(10)}${String(row.kind).padEnd(14)}${String(row.sku).padEnd(13)}${money(row.amount_cents).padEnd(9)}${times.padEnd(8)}${String(row.status).padEnd(10)}${when.padEnd(19)}${bill}`,
    );
  }
  console.log('');
  if (rows.some((row) => !row.paid_at)) {
    console.log('* 带星号的是未支付单，这一列显示的是建单时间，不是付款时间。');
    console.log('');
  }
  const pending = rows.filter((row) => row.status === 'pending');
  if (pending.length) {
    console.log(`注意：${pending.length} 笔还是 pending（钱可能扣了但回调没到）。这种不是「重新付」，是要去支付宝侧对账补单。`);
    console.log('');
  }
  console.log('「账单尾号」是渠道那边单号的尾巴，可以在她的支付宝账单里直接对——比时间更硬。');
  console.log('对上了也只能确认是哪一笔，这些单子从没存过邮箱，没凭证反查到人。');
  console.log('');
  return rows.length;
}

async function printUnboundHints(user, orders, subs) {
  console.log('');
  console.log('没有查到与该账号关联的订单或订阅。原因不是「她没买」，而是这张表目前关联不上邮箱：');
  console.log('  · pay_orders / subscriptions 没有 email 列，只能经 user_id 关联 auth.users；');
  console.log('  · 前端下单只传 ownerKey（frontend/lib/pay/client.ts:160、price-card.tsx:126），从不传 userId，');
  console.log('    所以历史订单的 user_id 为空，owner_key 是 anon:web-xxxx 设备键，与邮箱没有存下来过。');
  console.log(`账号本身存在：${user.email} → ${user.id}（订阅 ${subs.length} 条、订单 ${orders.length} 笔）`);
  if (recentLimit > 0) {
    const recent = await fetchRecentUnbound(recentLimit);
    if (recent.length) {
      printReconcileTable(recent, { title: '账号存在但订单没绑上，下面是她可能对应的订单' });
    }
  }
  console.log('');
  console.log('要让它以后能按邮箱查，改法是下单时把登录态带上（createOrder 传 userId 或 ownerKey 用 user:<uuid>），');
  console.log('这属于前端 + pay-api 的契约改动，需要人 review；本脚本不改任何东西。');
}

async function main() {
  requireEnv();

  if (reconcileMode) {
    const rows = await fetchRecentUnbound(recentLimit, { since, until, kind: kindFilter });
    if (asJson) {
      console.log(JSON.stringify({
        mode: 'reconcile',
        timeZone: TZ,
        since: since ?? null,
        until: until ?? null,
        kind: kindFilter ?? null,
        count: rows.length,
        orders: rows.map((row) => ({
          tail: tail(row.id),
          kind: row.kind,
          sku: row.sku,
          status: row.status,
          amountCents: row.amount_cents,
          timesPurchased: row.times_purchased,
          timesUsed: row.times_used,
          createdAt: row.created_at,
          paidAt: row.paid_at,
          billTail: row.provider_order_id ? String(row.provider_order_id).slice(-8) : null,
        })),
      }, null, 2));
    } else {
      printReconcileTable(rows, { since, until, kind: kindFilter });
    }
    process.exit(rows.length ? 0 : 4);
  }

  const users = await findUsersByEmail(email);
  if (!users.length) {
    console.error(`auth.users 里没有 ${email} 这个账号。`);
    process.exit(2);
  }
  if (users.length > 1) {
    console.error(`邮箱 ${email} 命中 ${users.length} 个账号，先人工确认：${users.map((u) => u.id).join(', ')}`);
    process.exit(2);
  }

  const user = users[0];
  const orders = await selectOrders(user.id);
  const subs = await selectSubs(user.id, orders.map((o) => o.owner_key));
  const summary = summarize(orders, subs);

  if (asJson) {
    console.log(JSON.stringify({
      email: user.email,
      userId: user.id,
      createdAt: user.created_at,
      lastSignInAt: user.last_sign_in_at,
      subscription: summary.activeSub ? {
        planCode: summary.activeSub.plan_code,
        status: summary.activeSub.status,
        periodStart: summary.activeSub.period_start,
        periodEnd: summary.activeSub.period_end,
        seats: summary.activeSub.seats,
        entitlements: summary.activeSub.entitlements,
        tail: tail(summary.activeSub.id),
      } : null,
      timesRemaining: summary.usableRemaining,
      orders: orders.map((o) => ({
        tail: tail(o.id),
        kind: o.kind,
        sku: o.sku,
        status: o.status,
        amountCents: o.amount_cents,
        timesPurchased: o.times_purchased,
        timesUsed: o.times_used,
        remaining: Math.max(0, o.times_purchased - o.times_used),
        createdAt: o.created_at,
        paidAt: o.paid_at,
        expiresAt: o.expires_at,
      })),
      bound: orders.length + subs.length > 0,
    }, null, 2));
  } else {
    printHuman(user, orders, subs, summary);
    if (!orders.length && !subs.length) await printUnboundHints(user, orders, subs);
  }

  process.exit(orders.length || subs.length ? 0 : 3);
}

export { beijingInstant, inWindow, shortTime, printReconcileTable };

const isDirectRun = (() => {
  try {
    return !!process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  main().catch((error) => {
    console.error(`查询失败：${error?.message ?? error}`);
    process.exit(1);
  });
}
