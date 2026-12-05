import { useEffect, useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import type { PlanFacility } from '../../../../supabase/functions/_shared/site-plan';
import { PLANNING_RADIUS, PLANNING_SPACING, PLANNING_SURFACE, PLANNING_TYPOGRAPHY } from '@/lib/outdoor-plan-tokens';
import { MaterialSymbol } from '../panels/material-symbol';
import { defaultSmartZoneConfig, type SmartZoneConfig, type SmartZonePattern, type SmartZoneRule, type SmartZoneStats } from '../lib/smart-zone-layout';
import { createSmartZonePreviewScheduler, type SmartZonePreviewScheduler } from '../lib/smart-zone-autopreview';
import { matchesSmartZonePattern } from '../lib/smart-zone-material';
import RecipeZoneControls from './recipe-zone-controls';

export interface SmartZoneControlsProps {
  zoneName: string;
  rule?: SmartZoneRule | undefined;
  choices: PlanFacility[];
  disabled?: boolean;
  active?: boolean;
  onApply(rule: SmartZoneRule): void;
  onDisable(): void;
  count: number;
  preserved?: number;
  outside?: number;
  limited?: boolean;
  /**
   * 2026-12-05 C3：参数合法后自动出候选（去抖 200 ms），只画不落盘。
   * 传 null 表示撤掉预览。正式写入仍然只走 onApply 那一笔。
   */
  onPreview?: (rule: SmartZoneRule | null) => void;
  /** 当前这一版候选的实算结果（件数 / 保留 / 越界 / 上限 + 配方完整报告），由画布算出后回传。 */
  preview?: SmartZoneStats | null;
}

const patterns: readonly { value: SmartZonePattern; label: string; icon: string }[] = [
  { value: 'seating', label: '观众席', icon: 'groups' },
  { value: 'banquet', label: '宴会桌', icon: 'grid_view' },
  { value: 'booths', label: '展位', icon: 'grid_on' },
];

const fields = [
  { key: 'gapM', label: '件距', max: 20, step: 0.1 },
  { key: 'rowGapM', label: '排距', max: 20, step: 0.1 },
  { key: 'aisleM', label: '通道', max: 20, step: 0.1 },
  { key: 'insetM', label: '退距', max: 20, step: 0.1 },
  { key: 'rotationDeg', label: '角度', max: 360, step: 5 },
] as const;
type NumericKey = (typeof fields)[number]['key'];
type Draft = Record<NumericKey, string> & { pattern: SmartZonePattern; prototypeId: string };

function draftFor(config: SmartZoneConfig, prototypeId: string): Draft {
  return {
    pattern: config.pattern,
    prototypeId,
    gapM: String(config.gapM),
    rowGapM: String(config.rowGapM),
    aisleM: String(config.aisleM),
    insetM: String(config.insetM),
    rotationDeg: String(config.rotationDeg),
  };
}

const fieldStyle: CSSProperties = {
  minWidth: 0,
  width: '100%',
  boxSizing: 'border-box',
  minHeight: 28,
  border: `1px solid ${PLANNING_SURFACE.panelBorder}`,
  borderRadius: PLANNING_RADIUS.sm,
  background: PLANNING_SURFACE.fieldBg,
  color: PLANNING_SURFACE.panelText,
  font: 'inherit',
  padding: '4px 6px',
};

/** Rule fields stay drafts until Apply; a single callback owns the whole plan edit. */
export default function SmartZoneControls({ zoneName, rule, choices, disabled = false, active = true, onApply, onDisable, count, preserved = 0, outside = 0, limited = false, onPreview, preview = null }: SmartZoneControlsProps) {
  const panelId = useId();
  const appliedMode = rule && !rule.recipe ? 'array' : 'recipe';
  const [mode, setMode] = useState<'recipe' | 'array'>(appliedMode);
  useEffect(() => { setMode(appliedMode); }, [appliedMode]);
  const arrayActive = active && mode === 'array';
  const arrayActiveRef = useRef(arrayActive);
  arrayActiveRef.current = arrayActive && !disabled;
  const options = [...new Map([...(rule?.prototype ? [rule.prototype] : []), ...choices].map(choice => [choice.id, choice])).values()];
  // A recipe's `pattern: recipe` must never leak into the generic engine path.
  const arrayConfig = rule?.recipe || rule?.config.pattern === 'recipe'
    ? { ...defaultSmartZoneConfig('seating'), rotationDeg: rule.config.rotationDeg }
    : rule?.config ?? defaultSmartZoneConfig('seating');
  const [draft, setDraft] = useState(() => draftFor(arrayConfig, rule?.prototype?.id ?? choices[0]?.id ?? ''));
  const explicitPrototypeRef = useRef(Boolean(rule));
  const chosenPrototypeRef = useRef<PlanFacility | undefined>(rule?.prototype);
  // Geometry previews may replace the rule object; only an applied settings change resets typing.
  const ruleKey = JSON.stringify(rule ? [rule.config, rule.prototype?.id, rule.recipe] : null);
  useEffect(() => {
    explicitPrototypeRef.current = Boolean(rule);
    chosenPrototypeRef.current = rule?.prototype;
    setDraft(draftFor(arrayConfig, rule?.prototype?.id ?? choices[0]?.id ?? ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ruleKey]);
  const byId = options.find(choice => choice.id === draft.prototypeId);
  const prototype = explicitPrototypeRef.current
    ? byId ?? options.find(choice => choice.templateId === chosenPrototypeRef.current?.templateId) ?? options[0]
    : options.find(choice => matchesSmartZonePattern(choice, draft.pattern));
  const valid = Boolean(prototype) && fields.every(({ key, max }) => {
    const value = Number(draft[key]);
    return draft[key].trim() !== '' && Number.isFinite(value) && value >= (key === 'rotationDeg' ? -360 : 0) && value <= max;
  });

  /**
   * 2026-12-05 C3：自动预览。参数动过且合法 → 停手 200 ms 后算一版候选；
   * 参数非法 / 输入中间态（空、负号、小数没写完）→ 立刻撤掉预览，不落盘也不进历史。
   */
  const touchedRef = useRef(false);
  const onPreviewRef = useRef(onPreview);
  onPreviewRef.current = onPreview;
  const schedulerRef = useRef<SmartZonePreviewScheduler<SmartZoneRule | null> | null>(null);
  useEffect(() => {
    const scheduler = createSmartZonePreviewScheduler<SmartZoneRule | null>({
      onPreview: value => {
        if (value && !arrayActiveRef.current) return;
        onPreviewRef.current?.(value);
      },
    });
    schedulerRef.current = scheduler;
    return () => {
      // Only withdraw a preview owned by this branch, never the recipe's preview.
      scheduler.schedule(null);
    };
  }, []);
  const candidate = useMemo(() => (valid && prototype ? {
    // Switching engines keeps managed geometry, but not recipe slot exclusions/binding.
    ...(rule?.recipe ? {} : rule ?? {}),
    config: {
      pattern: draft.pattern,
      gapM: Number(draft.gapM),
      rowGapM: Number(draft.rowGapM),
      aisleM: Number(draft.aisleM),
      insetM: Number(draft.insetM),
      rotationDeg: Number(draft.rotationDeg),
    },
    prototype,
    managed: rule?.managed ?? {},
  } : null), [valid, prototype, draft, rule]);
  useEffect(() => {
    const scheduler = schedulerRef.current;
    if (!scheduler) return;
    if (!arrayActive || !touchedRef.current || disabled || !candidate) {
      scheduler.schedule(null);
      return;
    }
    scheduler.schedule(candidate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candidate, disabled, arrayActive]);

  function apply() {
    if (!arrayActive || disabled || !candidate) return;
    onApply(candidate);
  }
  return (
    <section hidden={!active} className="sc-smart-zone-controls" aria-label={`分区「${zoneName}」自动排布`} data-testid="smart-zone-controls" style={{ marginTop: PLANNING_SPACING.sm, fontSize: PLANNING_TYPOGRAPHY.row, color: PLANNING_SURFACE.panelText }}>
      <style>{`
        .sc-smart-zone-controls { color-scheme: light; }
        body.is-theme-dark .sc-smart-zone-controls { color-scheme: dark; }
        .sc-smart-zone-controls :is(button, input, select):focus-visible { outline: 2px solid var(--green); outline-offset: 2px; }
        .sc-smart-zone-controls .sc-zone-mode { min-height: 32px; display: inline-flex; align-items: center; justify-content: center; gap: 4px; padding: 4px 8px; border: 0; border-bottom: 2px solid transparent; color: var(--ink); background: transparent; font: inherit; cursor: pointer; }
        .sc-smart-zone-controls .sc-zone-mode[aria-pressed="true"] { border-bottom-color: var(--ink); font-weight: 600; }
        .sc-smart-zone-controls .sc-zone-mode:hover:not(:disabled) { background: var(--plane); }
        .sc-smart-zone-controls button:disabled { opacity: .5; cursor: default; }
      `}</style>
      <div role="group" aria-label="布置模式" style={{ display: 'flex', gap: PLANNING_SPACING.xs, marginBottom: PLANNING_SPACING.sm }}>
        <button type="button" className="sc-zone-mode" disabled={!active} aria-pressed={mode === 'recipe'} aria-controls={`${panelId}-recipe`} onClick={() => setMode('recipe')}>
          <MaterialSymbol name="dashboard_customize" size={16} aria-hidden />配方
        </button>
        <button type="button" className="sc-zone-mode" disabled={!active} aria-pressed={mode === 'array'} aria-controls={`${panelId}-array`} onClick={() => setMode('array')}>
          <MaterialSymbol name="grid_view" size={16} aria-hidden />阵列
        </button>
      </div>
      <div id={`${panelId}-recipe`} hidden={mode !== 'recipe'}>
        <RecipeZoneControls zoneName={zoneName} rule={rule} disabled={disabled} active={active && mode === 'recipe'} onApply={onApply} onDisable={onDisable} {...(onPreview ? { onPreview } : {})} {...(preview ? { preview } : {})} />
      </div>
      <div id={`${panelId}-array`} hidden={!arrayActive}>
      <fieldset aria-label="阵列参数" disabled={disabled || !arrayActive} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <div role="group" aria-label="排布方式" style={{ display: 'flex', gap: PLANNING_SPACING.xs }}>
          {patterns.map(pattern => (
            <button key={pattern.value} type="button" aria-label={pattern.label} title={pattern.label} aria-pressed={draft.pattern === pattern.value} onClick={() => {
              if (disabled || !arrayActive) return;
              const nextPrototype = !explicitPrototypeRef.current
                ? options.find(choice => matchesSmartZonePattern(choice, pattern.value)) ?? prototype
                : prototype;
              touchedRef.current = true;
              setDraft(draftFor(defaultSmartZoneConfig(pattern.value), nextPrototype?.id ?? ''));
            }} style={{ width: 32, height: 32, padding: PLANNING_SPACING.xs, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', font: 'inherit', color: PLANNING_SURFACE.panelText, background: draft.pattern === pattern.value ? PLANNING_SURFACE.selectedBg : 'transparent', border: `1px solid ${draft.pattern === pattern.value ? PLANNING_SURFACE.selectedBorder : PLANNING_SURFACE.panelBorder}`, borderRadius: PLANNING_RADIUS.sm, cursor: disabled ? 'default' : 'pointer' }}>
              <MaterialSymbol name={pattern.icon} size={16} aria-hidden />
            </button>
          ))}
        </div>
        {options.length === 0 ? <p data-testid="smart-zone-empty" style={{ margin: '8px 0' }}>没有物料样例。先放置一件物料。</p> : (
          <label style={{ display: 'grid', gap: PLANNING_SPACING.xs, marginTop: PLANNING_SPACING.sm }}>
            物料
            <select aria-label="排布物料" value={prototype?.id ?? ''} onChange={event => {
              explicitPrototypeRef.current = true;
              chosenPrototypeRef.current = options.find(choice => choice.id === event.target.value);
              touchedRef.current = true;
              setDraft(current => ({ ...current, prototypeId: event.target.value }));
            }} style={fieldStyle}>
              {!prototype && <option value="" disabled>选择物料</option>}
              {options.map(choice => <option key={choice.id} value={choice.id}>{choice.name}（{choice.size.width} × {choice.size.depth} m）</option>)}
            </select>
          </label>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: PLANNING_SPACING.sm, marginTop: PLANNING_SPACING.sm }}>
          {fields.map(({ key, label, max, step }) => (
            <label key={key} style={{ display: 'grid', gap: PLANNING_SPACING.xs, minWidth: 0 }}>
              {label}（{key === 'rotationDeg' ? '°' : 'm'}）
              <input aria-label={`${label}（${key === 'rotationDeg' ? '°' : 'm'}）`} type="number" min={key === 'rotationDeg' ? -360 : 0} max={max} step={step} value={draft[key]} onChange={event => { touchedRef.current = true; setDraft(current => ({ ...current, [key]: event.target.value })); }} style={fieldStyle} />
            </label>
          ))}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: PLANNING_SPACING.sm, marginTop: PLANNING_SPACING.sm }}>
          <button type="button" disabled={disabled || !valid} onClick={apply} style={{ ...fieldStyle, width: 'auto', flex: 1, background: PLANNING_SURFACE.selectedBg, borderColor: PLANNING_SURFACE.selectedBorder, opacity: disabled || !valid ? 0.5 : 1, cursor: disabled || !valid ? 'default' : 'pointer' }}>{rule ? '更新排布' : '启用自动排布'}</button>
          {rule && <button type="button" onClick={() => { if (!disabled && arrayActive) onDisable(); }} style={{ ...fieldStyle, width: 'auto', cursor: disabled ? 'default' : 'pointer' }}>转为手动</button>}
        </div>
      </fieldset>
      {rule && <p data-testid="smart-zone-count" style={{ margin: '8px 0 0' }}>已排 {count} 件{preserved > 0 ? `，保留 ${preserved} 件` : ''}</p>}
      {preview && (
        <p role="status" data-testid="smart-zone-preview" style={{ margin: '8px 0 0' }}>
          候选 {preview.count} 件{preview.preserved > 0 ? `，保留 ${preview.preserved} 件` : ''}
          {preview.outside > 0 ? `，${preview.outside} 件在分区外` : ''}
          {preview.limited ? '，已达本次排布上限' : ''}
          {preview.report && preview.report.target !== null
            ? ` · ${preview.report.capacityLabel} ${preview.report.actual}/${preview.report.target}`
            : ''}
        </p>
      )}
      {preview?.report?.gaps.length ? (
        <ul data-testid="smart-zone-preview-gaps" style={{ margin: '4px 0 0', paddingLeft: '18px' }}>
          {preview.report.gaps.map((gap, index) => <li key={`${index}-${gap}`}>{gap}</li>)}
        </ul>
      ) : null}
      {preview && (
        <button type="button" data-testid="smart-zone-preview-cancel" onClick={() => {
          touchedRef.current = false;
          schedulerRef.current?.flush(null);
        }} style={{ ...fieldStyle, width: 'auto', marginTop: PLANNING_SPACING.sm, cursor: 'pointer' }}>取消预览</button>
      )}
      {outside > 0 && <p role="status" data-testid="smart-zone-outside" style={{ margin: '8px 0 0', color: PLANNING_SURFACE.warnText }}>{outside} 件保留物料在分区外，待核对。</p>}
      {limited && <p role="status" data-testid="smart-zone-limited" style={{ margin: '8px 0 0', color: PLANNING_SURFACE.warnText }}>已达本次排布上限，待核对。</p>}
      </div>
    </section>
  );
}
