-- 价格重平衡（PAYATHON 2026 · 单档 ≤ ¥998 上限）
--
-- 旧 seed（20261128010000_pay_subscriptions.sql）已上云且 `on conflict do nothing`，
-- 重跑不会改写已存在行；因此价格调整用本份 UPDATE 收口，旧 seed 文件保持历史原样。
--
-- 专业版年付：¥999 → ¥799（79900 分，月均 ¥66.58，年付相对月付省约 33%）。
-- 团队版年付：¥3,999 超单档 ¥998 上限，本轮下架（active=false）。行保留以兼容历史订单
-- 外键引用；等平台提额或公司主体直连后再恢复，不在本轮删行。

update public.pay_skus
   set amount_cents = 79900
 where code = 'sub_pro_y';

update public.pay_skus
   set active = false
 where code = 'sub_team_y';
