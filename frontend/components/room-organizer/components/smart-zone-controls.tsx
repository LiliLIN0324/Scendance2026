import { useEffect, useRef, useState, type CSSProperties } from 'react';
import type { PlanFacility } from '../../../../supabase/functions/_shared/site-plan';
import { PLANNING_RADIUS, PLANNING_SPACING, PLANNING_SURFACE, PLANNING_TYPOGRAPHY } from '@/lib/outdoor-plan-tokens';
import { MaterialSymbol } from '../panels/material-symbol';
import { defaultSmartZoneConfig, type SmartZoneConfig, type SmartZonePattern, type SmartZoneRule } from '../lib/smart-zone-layout';
import { matchesSmartZonePattern } from '../lib/smart-zone-material';
import RecipeZoneControls from './recipe-zone-controls';

export interface SmartZoneControlsProps {
  zoneName: string;
  rule?: SmartZoneRule | undefined;
  choices: PlanFacility[];
  disabled?: boolean;
  onApply(rule: SmartZoneRule): void;
  onDisable(): void;
  count: number;
  preserved?: number;
  outside?: number;
  limited?: boolean;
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
export default function SmartZoneControls({ zoneName, rule, choices, disabled = false, onApply, onDisable, count, preserved = 0, outside = 0, limited = false }: SmartZoneControlsProps) {
  const options = [...new Map([...(rule?.prototype ? [rule.prototype] : []), ...choices].map(choice => [choice.id, choice])).values()];
  const [draft, setDraft] = useState(() => draftFor(rule?.config ?? defaultSmartZoneConfig('seating'), rule?.prototype?.id ?? choices[0]?.id ?? ''));
  const explicitPrototypeRef = useRef(Boolean(rule));
  const chosenPrototypeRef = useRef<PlanFacility | undefined>(rule?.prototype);
  // Geometry previews may replace the rule object; only an applied settings change resets typing.
  const ruleKey = JSON.stringify(rule ? [rule.config, rule.prototype?.id, rule.recipe] : null);
  useEffect(() => {
    explicitPrototypeRef.current = Boolean(rule);
    chosenPrototypeRef.current = rule?.prototype;
    setDraft(draftFor(rule?.config ?? defaultSmartZoneConfig('seating'), rule?.prototype?.id ?? choices[0]?.id ?? ''));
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

  function apply() {
    if (disabled || !valid || !prototype) return;
    onApply({
      ...(rule ?? {}),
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
    });
  }

  if (rule?.recipe) return <RecipeZoneControls zoneName={zoneName} rule={rule} disabled={disabled} onApply={onApply} onDisable={onDisable} />;
  return (
    <section className="sc-smart-zone-controls" aria-label={`分区「${zoneName}」自动排布`} data-testid="smart-zone-controls" style={{ borderTop: `1px solid ${PLANNING_SURFACE.panelBorder}`, marginTop: PLANNING_SPACING.sm, paddingTop: PLANNING_SPACING.sm, fontSize: PLANNING_TYPOGRAPHY.row, color: PLANNING_SURFACE.panelText }}>
      <style>{`
        .sc-smart-zone-controls { color-scheme: light; }
        body.is-theme-dark .sc-smart-zone-controls { color-scheme: dark; }
        .sc-smart-zone-controls :is(button, input, select):focus-visible { outline: 2px solid var(--green); outline-offset: 2px; }
      `}</style>
      <RecipeZoneControls zoneName={zoneName} rule={rule} disabled={disabled} onApply={onApply} onDisable={onDisable} />
      <fieldset disabled={disabled} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <legend style={{ padding: 0, marginBottom: PLANNING_SPACING.sm, fontWeight: 600 }}>智能分区</legend>
        <div role="group" aria-label="排布方式" style={{ display: 'flex', gap: PLANNING_SPACING.xs }}>
          {patterns.map(pattern => (
            <button key={pattern.value} type="button" aria-pressed={draft.pattern === pattern.value} onClick={() => {
              if (disabled) return;
              const nextPrototype = !explicitPrototypeRef.current
                ? options.find(choice => matchesSmartZonePattern(choice, pattern.value)) ?? prototype
                : prototype;
              setDraft(draftFor(defaultSmartZoneConfig(pattern.value), nextPrototype?.id ?? ''));
            }} style={{ flex: 1, minWidth: 0, padding: '6px 2px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: PLANNING_SPACING.xs, font: 'inherit', color: PLANNING_SURFACE.panelText, background: draft.pattern === pattern.value ? PLANNING_SURFACE.selectedBg : 'transparent', border: `1px solid ${draft.pattern === pattern.value ? PLANNING_SURFACE.selectedBorder : PLANNING_SURFACE.panelBorder}`, borderRadius: PLANNING_RADIUS.sm, cursor: disabled ? 'default' : 'pointer' }}>
              <MaterialSymbol name={pattern.icon} size={20} aria-hidden />
              {pattern.label}
            </button>
          ))}
        </div>
        {options.length === 0 ? <p data-testid="smart-zone-empty" style={{ margin: '8px 0' }}>没有物料样例。先放置一件物料。</p> : (
          <label style={{ display: 'grid', gap: PLANNING_SPACING.xs, marginTop: PLANNING_SPACING.sm }}>
            物料
            <select aria-label="排布物料" value={prototype?.id ?? ''} onChange={event => {
              explicitPrototypeRef.current = true;
              chosenPrototypeRef.current = options.find(choice => choice.id === event.target.value);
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
              <input aria-label={`${label}（${key === 'rotationDeg' ? '°' : 'm'}）`} type="number" min={key === 'rotationDeg' ? -360 : 0} max={max} step={step} value={draft[key]} onChange={event => setDraft(current => ({ ...current, [key]: event.target.value }))} style={fieldStyle} />
            </label>
          ))}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: PLANNING_SPACING.sm, marginTop: PLANNING_SPACING.sm }}>
          <button type="button" disabled={disabled || !valid} onClick={apply} style={{ ...fieldStyle, width: 'auto', flex: 1, background: PLANNING_SURFACE.selectedBg, borderColor: PLANNING_SURFACE.selectedBorder, opacity: disabled || !valid ? 0.5 : 1, cursor: disabled || !valid ? 'default' : 'pointer' }}>{rule ? '更新排布' : '启用自动排布'}</button>
          {rule && <button type="button" onClick={() => { if (!disabled) onDisable(); }} style={{ ...fieldStyle, width: 'auto', cursor: disabled ? 'default' : 'pointer' }}>转为手动</button>}
        </div>
      </fieldset>
      {rule && <p data-testid="smart-zone-count" style={{ margin: '8px 0 0' }}>已排 {count} 件{preserved > 0 ? `，保留 ${preserved} 件` : ''}</p>}
      {outside > 0 && <p role="status" data-testid="smart-zone-outside" style={{ margin: '8px 0 0', color: PLANNING_SURFACE.warnText }}>{outside} 件保留物料在分区外，待核对。</p>}
      {limited && <p role="status" data-testid="smart-zone-limited" style={{ margin: '8px 0 0', color: PLANNING_SURFACE.warnText }}>已达本次排布上限，待核对。</p>}
    </section>
  );
}
