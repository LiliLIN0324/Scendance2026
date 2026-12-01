'use client';

/**
 * Bingo 冷启动：主路径是说话 + 可点整句示例；听懂了再回显。
 * chips 只在「改一下」里纠偏，不当首页主角。
 *
 * 2026-11-30 用户拍板：卡片里的「活动 × 场地 × 人数」搭配不该是编出来的 ——
 * 预设表（5 活动 / 3 场地 / 3 人数）整体删掉；场地候选改从本机真实扫描派生
 * （见 lib/plan-venue-options），活动与人数只能靠说一句或自己填，没有真实来源就不摆。
 */
import { useEffect, useMemo, useState } from 'react';
import { INITIAL_LAYOUT } from '../lib/initial-layout';
import { sameLayoutContent } from '../lib/persistence';
import type { PlanVenueOption } from '../lib/plan-venue-options';
import type { RoomLayout } from '../lib/types';
import { formatArea, parseBriefSentence, type AgentState } from '../lib/workbench-agent';
import './plan-flow.css';

/** 回显优先用人说的词，不把「圆桌晚宴」收成「派对」。 */
const EVENT_ECHO_PATTERN = /(圆桌晚宴|品牌快闪|新品发布|发布会|工作坊|展览市集|市集|婚礼聚会|婚礼|晚宴|派对|沙龙|酒会|快闪|年会|路演|黑客松)/;

const HOME_HIDDEN: ReadonlySet<AgentState> = new Set([
  'generating', 'generatePaused', 'generateFailed', 'planProposed', 'planReady', 'planEdited',
]);

type TouchedField = 'venue' | 'headcount';

export type PlanHeard = {
  activityPhrase: string | null;
  venuePhrase: string | null;
  customVenue: boolean;
  venueWidth: string;
  venueDepth: string;
  headcount: number | null;
  headcountInput: string;
  heardParts: string[];
  missing: string[];
  ready: boolean;
};

function eventEcho(raw: string, event: string | null): string | null {
  if (!event) return null;
  const hit = raw.match(EVENT_ECHO_PATTERN);
  return hit?.[1] ?? event;
}

function missingLabel(slot: 'activity' | 'venue' | 'headcount'): string {
  if (slot === 'activity') return '活动类型';
  if (slot === 'venue') return '场地多大';
  return '人数';
}

/** 把输入框里那句需求折成听懂状态；卡片回显与「生成方案」共用。 */
export function planSelectionFromText(raw: string): PlanHeard {
  const empty: PlanHeard = {
    activityPhrase: null, venuePhrase: null,
    customVenue: false, venueWidth: '', venueDepth: '',
    headcount: null, headcountInput: '',
    heardParts: [], missing: [missingLabel('activity'), missingLabel('venue'), missingLabel('headcount')], ready: false,
  };
  const text = raw.trim();
  if (!text) return empty;
  const extraction = parseBriefSentence(text);
  const activityPhrase = eventEcho(text, extraction.event);
  let venuePhrase: string | null = null;
  let customVenue = false;
  let venueWidth = '';
  let venueDepth = '';
  if (extraction.lengthM !== null && extraction.widthM !== null) {
    customVenue = true;
    venueWidth = formatArea(extraction.lengthM);
    venueDepth = formatArea(extraction.widthM);
    const io = extraction.venueIO === 'outdoor' ? '户外' : extraction.venueIO === 'indoor' ? '室内' : null;
    venuePhrase = io
      ? `${io} ${formatArea(extraction.lengthM)}×${formatArea(extraction.widthM)}`
      : `${formatArea(extraction.lengthM)}×${formatArea(extraction.widthM)} 米`;
  }
  const headcount = extraction.headcount;
  // 回显顺序：人数 · 活动 · 场地 —— 跟人说话的习惯对齐。
  const heardParts = [
    headcount !== null ? `${headcount} 人` : null,
    activityPhrase,
    venuePhrase,
  ].filter((part): part is string => Boolean(part));
  const missing = [
    !activityPhrase ? missingLabel('activity') : null,
    !venuePhrase ? missingLabel('venue') : null,
    headcount === null ? missingLabel('headcount') : null,
  ].filter((part): part is string => Boolean(part));
  return {
    activityPhrase,
    venuePhrase,
    customVenue,
    venueWidth,
    venueDepth,
    headcount,
    headcountInput: headcount !== null ? String(headcount) : '',
    heardParts,
    missing,
    ready: missing.length === 0,
  };
}

/** 没出过方案、画布还是开场那间屋子时，冷启动卡才出现在对话里。 */
export function isPlanHome(state: AgentState, layout: RoomLayout, hasProposal: boolean): boolean {
  if (hasProposal || HOME_HIDDEN.has(state)) return false;
  return sameLayoutContent(layout, INITIAL_LAYOUT);
}

/** 一句话交给既有生成入口，不另开「场景生成 / 布置生成」。 */
export function planGenerateSentence(activityPhrase: string, venuePhrase: string, headcount: number): string {
  return `${headcount} 人${activityPhrase}，${venuePhrase}，出方案`;
}

/** 输入框里已经是完整需求时，补上生成动词再交给对话入口。 */
export function planGenerateFromDraft(draft: string): string {
  const trimmed = draft.trim().replace(/[，,。.！!？?\s]+$/u, '');
  if (/(出方案|出一版|摆一版|生成布置|布置起来|开始摆|就按这个|按这个出)/.test(trimmed)) return trimmed;
  return `${trimmed}，出方案`;
}

/** 听懂回显：有缺项就问缺什么。 */
export function planHeardStatus(heardParts: string[], missing: string[]): string | null {
  if (heardParts.length === 0) return null;
  if (missing.length === 0) return `已听懂：${heardParts.join(' · ')}`;
  return `${heardParts.join(' · ')} · 还差${missing.join('、')}`;
}

export function PlanHome({ draft = '', onGenerate, venues = [] }: {
  draft?: string;
  onGenerate(sentence: string): void;
  /** 真实场地候选（本机扫描里有米制尺寸的那些）；没有就只留自定义输入。 */
  venues?: readonly PlanVenueOption[];
}): JSX.Element {
  const heard = useMemo(() => planSelectionFromText(draft), [draft]);
  const [venueId, setVenueId] = useState<string | null>(null);
  const [customVenue, setCustomVenue] = useState(false);
  const [venueWidth, setVenueWidth] = useState('');
  const [venueDepth, setVenueDepth] = useState('');
  const [countInput, setCountInput] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [adjusting, setAdjusting] = useState(false);
  const [touched, setTouched] = useState<Partial<Record<TouchedField, boolean>>>({});

  useEffect(() => {
    setTouched({});
    setAttempted(false);
    if (!draft.trim()) setAdjusting(false);
  }, [draft]);

  const venueTouched = Boolean(touched.venue);
  const countTouched = Boolean(touched.headcount);

  const effectiveCustomVenue = venueTouched ? customVenue : (heard.customVenue || customVenue);
  const effectiveVenueId = venueId;
  const effectiveVenueWidth = venueTouched ? venueWidth : (heard.venueWidth || venueWidth);
  const effectiveVenueDepth = venueTouched ? venueDepth : (heard.venueDepth || venueDepth);
  const effectiveCountInput = countTouched ? countInput : (heard.headcountInput || countInput);

  const venue = venues.find(item => item.id === effectiveVenueId);
  const width = Number.parseFloat(effectiveVenueWidth);
  const depth = Number.parseFloat(effectiveVenueDepth);
  const customVenueOk = Number.isFinite(width) && Number.isFinite(depth) && width >= 2 && depth >= 2 && width <= 200 && depth <= 200;
  const count = Number.parseInt(effectiveCountInput, 10);
  const countOk = Number.isInteger(count) && count >= 1 && count <= 5000;
  // 活动只认人说的词：没有真实来源就不摆预制项。
  const activityPhrase = heard.activityPhrase;
  const venueReady = Boolean(venue) || (effectiveCustomVenue && customVenueOk);
  // 选了真实场地用它的尺寸短语；人自己填的只报数字（室内外靠那句需求里的词）。
  const venuePhrase = venue?.phrase
    ?? (venueTouched
      ? (effectiveCustomVenue && customVenueOk ? `${width}×${depth} 米` : null)
      : (heard.venuePhrase ?? (effectiveCustomVenue && customVenueOk ? `${width}×${depth} 米` : null)));
  const resolvedCount = countOk ? count : null;
  const ready = Boolean(activityPhrase && venueReady && venuePhrase && resolvedCount !== null);
  const missing = [
    !activityPhrase ? missingLabel('activity') : null,
    !venueReady ? missingLabel('venue') : null,
    resolvedCount === null ? missingLabel('headcount') : null,
  ].filter((part): part is string => Boolean(part));
  const heardParts = [
    resolvedCount !== null ? `${resolvedCount} 人` : null,
    activityPhrase,
    venuePhrase,
  ].filter((part): part is string => Boolean(part));
  const fromDraft = Boolean(draft.trim()) && !venueTouched && !countTouched;
  const echo = planHeardStatus(heardParts, missing);
  const statusText = attempted && !ready
    ? `先补齐${missing.join('、')}，再生成方案。`
    : echo;
  // 场记板读数只用已经知道的真实数字：没选场地/没填尺寸就不编一个面积。
  const area = venue ? venue.length * venue.depth : (effectiveCustomVenue && customVenueOk ? width * depth : null);
  const areaText = area === null ? '—' : (Number.isInteger(area) ? String(area) : area.toFixed(1));

  const touch = (field: TouchedField) => {
    setAdjusting(true);
    setTouched(current => ({ ...current, [field]: true }));
  };

  return <form className="sc-plan-home" aria-label="生成活动方案" onSubmit={event => {
    event.preventDefault();
    if (!activityPhrase || !venueReady || !venuePhrase || resolvedCount === null) { setAttempted(true); setAdjusting(true); return; }
    if (fromDraft && heard.ready && draft.trim()) {
      onGenerate(planGenerateFromDraft(draft));
      return;
    }
    onGenerate(planGenerateSentence(activityPhrase, venuePhrase, resolvedCount));
  }}>
    <p className="sc-plan-board-title">这一版还没有布置</p>
    <div className="sc-plan-stats" aria-label="当前读数">
      <div className="sc-plan-stat">
        <div className="sc-plan-stat-v">{areaText}{area !== null && <span className="sc-plan-stat-u">㎡</span>}</div>
        <div className="sc-plan-stat-k">场地</div>
      </div>
      <div className="sc-plan-stat">
        <div className="sc-plan-stat-v">0<span className="sc-plan-stat-u">件</span></div>
        <div className="sc-plan-stat-k">物料</div>
      </div>
      <div className="sc-plan-stat">
        <div className="sc-plan-stat-v">—</div>
        <div className="sc-plan-stat-k">体检</div>
      </div>
    </div>
    <p className="sc-plan-board-line" role={statusText ? 'status' : undefined}>{statusText ?? '说一句人数、活动和场地，我出第一版。'}</p>
    <span className="sc-plan-board-chip">试着说：30 人圆桌晚宴 · 15×10 米</span>
    <div className="sc-plan-board-actions">
      <button
        type="button"
        className={`sc-plan-adjust${adjusting ? ' is-open' : ''}`}
        aria-expanded={adjusting}
        onClick={() => setAdjusting(value => !value)}
      >{adjusting ? '收起选项' : '改场地或人数'}</button>
      <button type="submit" className={`sc-plan-act${ready ? '' : ' is-disabled'}`} aria-disabled={!ready}>生成方案</button>
    </div>

    {adjusting && <>
      <fieldset>
        <legend>场地</legend>
        <div className="sc-plan-chips">
          {venues.map(item => <button key={item.id} type="button" title={item.phrase} aria-label={`${item.label} ${item.phrase}`} aria-pressed={effectiveVenueId === item.id && !effectiveCustomVenue} onClick={() => {
            touch('venue');
            setVenueId(item.id);
            setCustomVenue(false);
          }}>{item.label}<span className="sc-plan-chip-hint">{item.phrase}</span></button>)}
          <button type="button" aria-label="自定义场地" aria-pressed={effectiveCustomVenue} onClick={() => {
            touch('venue');
            setCustomVenue(true);
            setVenueId(null);
          }}>自定义</button>
        </div>
        {effectiveCustomVenue && <div className="sc-plan-custom">
          <label>宽 <input aria-label="场地宽度（米）" inputMode="decimal" min={2} max={200} placeholder="12" value={effectiveVenueWidth} onChange={event => {
            touch('venue');
            setCustomVenue(true);
            setVenueId(null);
            setVenueWidth(event.target.value);
          }}/> 米</label>
          <span aria-hidden="true">×</span>
          <label>深 <input aria-label="场地深度（米）" inputMode="decimal" min={2} max={200} placeholder="9" value={effectiveVenueDepth} onChange={event => {
            touch('venue');
            setCustomVenue(true);
            setVenueId(null);
            setVenueDepth(event.target.value);
          }}/> 米</label>
        </div>}
      </fieldset>
      <fieldset>
        <legend>人数</legend>
        <div className="sc-plan-custom">
          <label>人数 <input aria-label="人数（人）" inputMode="numeric" min={1} max={5000} placeholder="200" value={effectiveCountInput} onChange={event => {
            touch('headcount');
            setCountInput(event.target.value);
          }}/> 人</label>
        </div>
      </fieldset>
    </>}
  </form>;
}
