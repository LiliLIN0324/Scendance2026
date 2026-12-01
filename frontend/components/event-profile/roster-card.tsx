import {
  replaySeatChanges, checkSeatSupply, planRosterSeats,
  type SeatChange, type RosterSeatInput, type RosterSeatReason, type RosterSeatSwapRefusal,
} from '../../lib/roster-seating';
import type { Roster } from '../../lib/event-roster';

/**
 * 出席名单卡（P4）：名单上传后**自动排座**（用户口径），逐人显示座位或明确原因。
 *
 * 文案纪律（AGENTS.md §九）：只写会改变决定的信息——
 * - 每行只有「第 n 席」或一个原因标签，不复述名单里已有的事实；
 * - 缺座 / 空座 / 缺席各自按原因成句，且**只在真出现时渲染**（无该条件不显示）；
 * - 空名册只两句：一句现状、一句下一步。
 *
 * 组件不写盘：座位是这份名单的一种读法，改人/改座由调用方决定。
 */
export interface RosterCardProps {
  roster: Roster | RosterSeatInput | null;
  /** 现场实际摆出的座位数（来自物料或实测）。 */
  seatsSupplied: number;
  /** 对话里改的座位（用户指定）；自动排为主，改不动就报原因。 */
  assignments?: readonly SeatChange[];
}

const notAttendingLabels: Record<Exclude<RosterSeatReason, 'no-seat'>, string> = {
  declined: '已拒绝', 'opted-out': '已退出', 'no-show': '未到场', waitlisted: '候补',
};

function conflictText(conflict: { name: string; seatStart: number; reason: 'unknown-guest' | 'not-attending' | 'out-of-range' | 'occupied'; occupiedBy: string | null }, seatsPlanned: number): string {
  if (conflict.reason === 'occupied') return `${conflict.name} 改到第 ${conflict.seatStart} 席没成：${conflict.occupiedBy ?? '已有人'} 占着`;
  if (conflict.reason === 'out-of-range') return `${conflict.name} 改到第 ${conflict.seatStart} 席没成：只有 ${seatsPlanned} 席`;
  if (conflict.reason === 'not-attending') return `${conflict.name} 不来，不能改座`;
  return '名单里没有这位，改座没生效';
}

/** 两人对调没成的一句事实句。与单人改座同一口径：不沉默，也不把客观冲突写成用户否决。 */
function refusalText(refusal: RosterSeatSwapRefusal, seatsPlanned: number): string {
  const who = refusal.name || '这位';
  if (refusal.reason === 'occupied') return `${who} 换到第 ${refusal.seatStart} 席没成：${refusal.occupiedBy ?? '已有人'} 占着`;
  if (refusal.reason === 'out-of-range') return `${who} 换到第 ${refusal.seatStart} 席没成：只有 ${seatsPlanned} 席`;
  if (refusal.reason === 'not-attending') return `${who} 不来，不能换座`;
  if (refusal.reason === 'not-seated') return `${who} 没有座位，换不了`;
  if (refusal.reason === 'same-guest') return '两个说法是同一个人，没换';
  return '名单里没有这位，换座没生效';
}

export function RosterCard({ roster, seatsSupplied, assignments }: RosterCardProps) {
  const summary = planRosterSeats(roster, seatsSupplied);
  const replay = replaySeatChanges(summary, assignments ?? []);
  const plan = { ...replay.summary, conflicts: replay.conflicts };
  const supply = checkSeatSupply(plan, seatsSupplied);
  const empty = plan.rows.length === 0;
  const unseatedNames = plan.rows.filter(row => row.reason === 'no-seat').map(row => row.name);
  const absentGroups = (Object.keys(notAttendingLabels) as (keyof typeof notAttendingLabels)[])
    .map(reason => ({ reason, label: notAttendingLabels[reason], names: plan.notAttending[reason] }))
    .filter(group => group.names.length > 0);

  return (
    <section className="event-roster-card" aria-label="出席名单">
      <header>
        <h3>出席名单</h3>
        {!empty && <span>{`应到 ${plan.headsExpected} 人 · 已排 ${plan.headsSeated} 人`}</span>}
      </header>
      {empty ? <p className="event-roster-empty">还没有名单。<br />贴名单后会自动排座。</p> : <>
        <ul className="event-roster-rows">
          {plan.rows.map(row => (
            <li key={row.id} data-seat-state={row.seated ? 'seated' : row.reason ?? 'unknown'} data-manual={row.manual ? 'true' : undefined}>
              <span className="event-roster-name">{row.name}</span>
              {row.role ? <small>{row.role}</small> : null}
              <span className="event-roster-seat">
                {row.seated
                  ? `${row.heads > 1 ? `第 ${row.seatStart}–${(row.seatStart ?? 0) + row.heads - 1} 席` : `第 ${row.seatStart} 席`}${row.manual ? '（改）' : ''}`
                  : row.reason === 'no-seat' ? '缺座' : row.reason ? notAttendingLabels[row.reason] : '未排'}
              </span>
            </li>
          ))}
        </ul>
        {supply.verdict === 'short' && (
          <p className="event-roster-gap" role="status">
            {`缺 ${supply.seatsToAdd} 席：座位不够${unseatedNames.length > 0 ? `（${unseatedNames.join('、')}）` : ''}`}
          </p>
        )}
        {supply.verdict === 'idle' && (
          <p className="event-roster-gap">{`多 ${supply.gap} 席：座位比应到多`}</p>
        )}
        {absentGroups.map(group => (
          <p key={group.reason} className="event-roster-absent">
            {`${group.label} ${group.names.length} 人：${group.names.join('、')}`}
          </p>
        ))}
        {plan.conflicts.length + replay.refusals.length > 0 && <div className="event-roster-conflicts" role="status">
          {plan.conflicts.map(conflict => (
            <p key={`c-${conflict.guestId}-${conflict.seatStart}-${conflict.reason}`}>{conflictText(conflict, plan.seatsPlanned)}</p>
          ))}
          {replay.refusals.map((refusal, index) => (
            <p key={`r-${index}-${refusal.guestId}-${refusal.reason}`}>{refusalText(refusal, plan.seatsPlanned)}</p>
          ))}
        </div>}
      </>}
    </section>
  );
}
