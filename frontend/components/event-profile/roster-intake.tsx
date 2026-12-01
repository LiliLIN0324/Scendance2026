'use client';

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useSyncExternalStore } from 'react';
import { buildRoster, parseRosterFile, parseRosterNames, rosterEntriesToText, rosterGuestLimit, rosterIsEmpty } from '../../lib/seat-roster-input';
import { dropSeatRosterDraft, loadSeatRosterDraft } from '../../lib/seat-roster-persist';
import {
  activateSeatRoster, clearSeatRoster, getSeatChanges, getSeatRoster, getSeatRosterSaveFailed, setSeatRoster, subscribeSeatRoster,
} from '../room-organizer/panels/seat-roster-store';
import { RosterCard } from './roster-card';

/**
 * P4：名单入口（贴名单 / 读文件 + 现场座位数）→ 排座卡 + `setSeatRoster`。
 *
 * 为什么先「贴」后补文件：贴文本先把改座这条链在线上走通；文件入口只做一件
 * 事——把 CSV/TSV/TXT 读成同一份 entries 回填到输入框，格式与列约定全归
 * `parseRosterFile`，组件不自己切行。座位是确定性事实，所以入口把名单落到
 * 模块快照，发送口据此拦改座句，不交给模型猜。
 *
 * 文案纪律（§九）：格式与条数上限保留一句；成功不报喜（卡上已经排出来了）；
 * 只在「存不下 / 没排成」时说话。名单只落本机 localStorage（`seat-roster-persist`），
 * 属于必须保留的「数据丢失」事实句：有名单且确实存下了，才说一句它只在这台设备。
 */
export interface RosterIntakeProps {
  /** 项目 scope：本地草稿按项目分开存，不跨项目串用。 */
  projectId: string | null | undefined;
  disabled?: boolean;
}

/** 读文件文本：先走 `File.text()`，旧环境没有就用 `FileReader`。 */
async function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file);
  });
}

export function RosterIntake({ projectId, disabled = false }: RosterIntakeProps): JSX.Element {
  const snapshot = useSyncExternalStore(subscribeSeatRoster, getSeatRoster, getSeatRoster);
  const assignments = useSyncExternalStore(subscribeSeatRoster, getSeatChanges, getSeatChanges);
  const saveFailed = useSyncExternalStore(subscribeSeatRoster, getSeatRosterSaveFailed, getSeatRosterSaveFailed);
  const [text, setText] = useState('');
  const [seatsText, setSeatsText] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const hydrated = useRef<string | null>(null);

  // 刷新后把本机草稿接回来：内存快照是空的，草稿是唯一还记得名单的地方。
  useEffect(() => {
    if (hydrated.current === String(projectId ?? '')) return;
    hydrated.current = String(projectId ?? '');
    activateSeatRoster(projectId);
    const draft = loadSeatRosterDraft(projectId);
    setText(draft?.text ?? '');
    setSeatsText(draft ? String(draft.seats) : '');
    setError(''); setNotice('');
  }, [projectId]);

  function apply(event: FormEvent): void {    event.preventDefault();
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
      setSeatRoster({ roster, seatsSupplied: seats }, { projectId, text });
      setError('');
      setNotice('');
    } catch {
      setError('名单没能落座，请检查姓名是否重复或过长。'); setNotice('');
    }
  }

  async function readRosterFile(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || disabled) return;
    let content = '';
    try {
      content = await readFileText(file);
    } catch {
      setError('这个文件读不出来，换成 CSV / TSV / TXT 再试。');
      setNotice('');
      return;
    }
    const parsed = parseRosterFile({ name: file.name, text: content });
    if (parsed.errors.length) {
      setError(parsed.errors[0] ?? '文件里有错行，请检查。');
      setNotice('');
      return;
    }
    // 回填到输入框而不是直接落座：用户可以逐行核一遍再点排座，错行不追着排。
    setText(rosterEntriesToText(parsed.entries));
    setError('');
    setNotice(`已读入 ${parsed.entries.length} 位，核对后点「排座」。`);
  }

  function clear(): void {    if (disabled) return;
    clearSeatRoster(projectId ?? '');
    dropSeatRosterDraft(projectId);
    setText(''); setSeatsText(''); setError('');
    setNotice('名单已清空。');
  }

  return (
    <section className="event-roster-intake" aria-label="名单与座位数">
      <RosterCard
        roster={snapshot?.roster ?? null}
        seatsSupplied={snapshot?.seatsSupplied ?? 0}
        assignments={assignments}
      />
      {/* 名单只在本机：没有名单时无话可说；存不下时由下方 saveFailed 那句负责，别两句话说同一件事。 */}
      {!rosterIsEmpty(snapshot?.roster) && !saveFailed
        && <p className="sc-note">名单只存在这台设备，换设备或清缓存要重新贴一次。</p>}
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
        <label className="sc-field">名单文件
          <input
            type="file"
            accept=".csv,.tsv,.tab,.txt,text/csv,text/tab-separated-values,text/plain"
            disabled={disabled}
            onChange={readRosterFile}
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
        {saveFailed && <p className="sc-note" role="status">名单或改座未保存，刷新后会丢失本次修改。</p>}
        {notice && <p className="sc-note" role="status">{notice}</p>}
      </form>
    </section>
  );
}
