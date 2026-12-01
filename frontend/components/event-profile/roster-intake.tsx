'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSyncExternalStore } from 'react';
import { buildRoster, parseRosterNames, rosterGuestLimit, rosterIsEmpty } from '../../lib/seat-roster-input';
import { dropSeatRosterDraft, loadSeatRosterDraft, saveSeatRosterDraft } from '../../lib/seat-roster-persist';
import {
  clearSeatRoster, getSeatAssignments, getSeatRoster, setSeatRoster, subscribeSeatRoster,
} from '../room-organizer/panels/seat-roster-store';
import { RosterCard } from './roster-card';

/**
 * P4：名单入口（贴名单 + 现场座位数）→ 排座卡 + `setSeatRoster`。
 *
 * 为什么是「贴」而不是「上传」：上传要走文件解析与格式约定，一次定不全；
 * 先把「每行一人」的文本接进来，改座这条链就能在线上真正走通。座位是确定性
 * 事实，所以入口把名单落到模块快照，发送口据此拦改座句，不交给模型猜。
 *
 * 文案纪律（§九）：格式与条数上限保留一句；成功不报喜（卡上已经排出来了）；
 * 只在「存不下 / 没排成」时说话。
 */
export interface RosterIntakeProps {
  /** 项目 scope：本地草稿按项目分开存，不跨项目串用。 */
  projectId: string | null | undefined;
  disabled?: boolean;
}

export function RosterIntake({ projectId, disabled = false }: RosterIntakeProps): JSX.Element {
  const snapshot = useSyncExternalStore(subscribeSeatRoster, getSeatRoster, getSeatRoster);
  const assignments = useSyncExternalStore(subscribeSeatRoster, getSeatAssignments, getSeatAssignments);
  const [text, setText] = useState('');
  const [seatsText, setSeatsText] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const hydrated = useRef<string | null>(null);

  // 刷新后把本机草稿接回来：内存快照是空的，草稿是唯一还记得名单的地方。
  useEffect(() => {
    if (hydrated.current === String(projectId ?? '')) return;
    hydrated.current = String(projectId ?? '');
    const draft = loadSeatRosterDraft(projectId);
    if (!draft) return;
    setText(draft.text);
    setSeatsText(String(draft.seats));
    if (getSeatRoster()) return;
    const parsed = parseRosterNames(draft.text);
    if (parsed.errors.length || !parsed.entries.length) return;
    try {
      setSeatRoster({ roster: buildRoster(parsed.entries), seatsSupplied: draft.seats });
    } catch {
      // 草稿坏了就当没有名单：不编造一份排座结果。
    }
  }, [projectId]);

  function apply(event: FormEvent): void {
    event.preventDefault();
    if (disabled) return;
    const parsed = parseRosterNames(text);
    if (parsed.errors.length) {
      setError(parsed.errors[0] ?? '名单有误，请检查。'); setNotice('');
      return;
    }
    if (!parsed.entries.length) {
      setError('先贴名单，每行一位。'); setNotice('');
      return;
    }
    const raw = seatsText.trim();
    const seats = Number(raw);
    if (!raw || !Number.isInteger(seats) || seats < 0) {
      setError('请填现场座位数；还没摆座就填 0。'); setNotice('');
      return;
    }
    try {
      const roster = buildRoster(parsed.entries);
      setSeatRoster({ roster, seatsSupplied: seats });
      setError('');
      setNotice(saveSeatRosterDraft(projectId, { text, seats }) ? '' : '这份名单只在本页有效：浏览器不允许保存，刷新后要重贴。');
    } catch {
      setError('名单没能落座，请检查姓名是否重复或过长。'); setNotice('');
    }
  }

  function clear(): void {
    if (disabled) return;
    clearSeatRoster();
    dropSeatRosterDraft(projectId);
    setText(''); setSeatsText(''); setError('');
    setNotice('名单已清空，对话改座会回到问模型的老路。');
  }

  return (
    <section className="event-roster-intake" aria-label="名单与座位数">
      <RosterCard
        roster={snapshot?.roster ?? null}
        seatsSupplied={snapshot?.seatsSupplied ?? 0}
        assignments={assignments}
      />
      <form className="event-roster-form" onSubmit={apply}>
        <label className="sc-field">名单
          <textarea
            rows={4}
            value={text}
            disabled={disabled}
            placeholder="每行一位，例如：张三"
            onChange={event => setText(event.target.value)}
          />
        </label>
        <div className="sc-handoff-pair">
          <label className="sc-field">现场座位数
            <input
              inputMode="numeric"
              value={seatsText}
              disabled={disabled}
              placeholder="如 40"
              onChange={event => setSeatsText(event.target.value)}
            />
          </label>
          <button className="sc-button" type="submit" disabled={disabled}>{rosterIsEmpty(snapshot?.roster) ? '排座' : '重新排座'}</button>
        </div>
        <p className="sc-note">每行一人；可写「姓名 角色」。最多 {rosterGuestLimit} 位。</p>
        {!rosterIsEmpty(snapshot?.roster) && <button className="sc-button" type="button" disabled={disabled} onClick={clear}>清空名单</button>}
        {error && <p className="sc-handoff-error" role="alert">{error}</p>}
        {notice && <p className="sc-note" role="status">{notice}</p>}
      </form>
    </section>
  );
}
