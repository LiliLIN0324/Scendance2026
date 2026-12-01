import { checkSeatSupply, planRosterSeats, type RosterSeatInput, type RosterSeatReason } from '../../lib/roster-seating';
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
}

const notAttendingLabels: Record<Exclude<RosterSeatReason, 'no-seat'>, string> = {
  declined: '已拒绝', 'opted-out': '已退出', 'no-show': '未到场', waitlisted: '候补',
};

export function RosterCard({ roster, seatsSupplied }: RosterCardProps) {
  const summary = planRosterSeats(roster, seatsSupplied);
  const supply = checkSeatSupply(summary, seatsSupplied);
  const empty = summary.rows.length === 0;
  const unseatedNames = summary.rows.filter(row => row.reason === 'no-seat').map(row => row.name);
  const absentGroups = (Object.keys(notAttendingLabels) as (keyof typeof notAttendingLabels)[])
    .map(reason => ({ reason, label: notAttendingLabels[reason], names: summary.notAttending[reason] }))
    .filter(group => group.names.length > 0);

  return (
    <section className="event-roster-card" aria-label="出席名单">
      <header>
        <h3>出席名单</h3>
        {!empty && <span>{`应到 ${summary.headsExpected} 人 · 已排 ${summary.headsSeated} 人`}</span>}
      </header>
      {empty ? <p className="event-roster-empty">还没有名单。<br />上传名单后会自动排座。</p> : <>
        <ul className="event-roster-rows">
          {summary.rows.map(row => (
            <li key={row.id} data-seat-state={row.seated ? 'seated' : row.reason ?? 'unknown'}>
              <span className="event-roster-name">{row.name}</span>
              {row.role ? <small>{row.role}</small> : null}
              <span className="event-roster-seat">
                {row.seated
                  ? row.heads > 1 ? `第 ${row.seatStart}–${(row.seatStart ?? 0) + row.heads - 1} 席` : `第 ${row.seatStart} 席`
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
      </>}
    </section>
  );
}
