import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { PLANNING_RADIUS, PLANNING_SPACING, PLANNING_SURFACE } from '@/lib/outdoor-plan-tokens';
import { MaterialSymbol } from '../panels/material-symbol';
import { ZONE_RECIPES, findZoneRecipeByName, listPersonalZoneRecipes, loadRecipeCatalog, zoneRecipeById } from '../lib/event-recipes/registry';
import { copyRecipeDefinition, exportPersonalRecipes, loadPersonalRecipes, MAX_RECIPE_FILE_BYTES, savePersonalRecipes } from '../lib/personal-zone-recipes';
import { createRecipeZoneRule, type SmartZoneRule, type SmartZoneStats } from '../lib/smart-zone-layout';
import { createSmartZonePreviewScheduler, type SmartZonePreviewScheduler } from '../lib/smart-zone-autopreview';
import RecipePurposePicker from './recipe-purpose-picker';

interface Props {
  zoneName: string;
  rule?: SmartZoneRule | undefined;
  disabled?: boolean;
  active?: boolean;
  onApply(rule: SmartZoneRule): void;
  onDisable(): void;
  /** 2026-12-05 C3：参数合法后自动出候选（只画不落盘）；null = 撤掉预览。 */
  onPreview?: (rule: SmartZoneRule | null) => void;
  /** 这一版候选的实算结果（含 fill 的完整报告）。 */
  preview?: SmartZoneStats | null;
}

/** Built-in and private recipes share the same instance/apply/undo path. */
export default function RecipeZoneControls({ zoneName, rule, disabled, active = true, onApply, onDisable, onPreview, preview = null }: Props) {
  const managerId = useId();
  const [managerOpen, setManagerOpen] = useState(false);
  const activeRef = useRef(active);
  activeRef.current = active && !disabled;
  const [recipeId, setRecipeId] = useState(rule?.recipe?.id ?? findZoneRecipeByName(zoneName)?.id ?? 'zone-dining');
  const [params, setParams] = useState<Record<string, number>>(rule?.recipe?.params ?? {});
  const [angle, setAngle] = useState(rule?.config.rotationDeg ?? 90);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [name, setName] = useState('');
  const [json, setJson] = useState('');
  useEffect(() => {
    try {
      const restored = loadPersonalRecipes(window.localStorage);
      if (!restored.ok) setError(restored.error);
      else setRevision(value => value + 1);
    } catch { setError('个人配方无法从本机读取。'); }
  }, []);
  // 2026-12-05 C7 实测修正：撤销 / 重做会换掉整条规则，但 rule.recipe 可能没变（只改了朝向）。
  // 只盯 recipe 会让同步副作用不触发，控件显示旧朝向——真值与界面不一致。
  // 这里连 config 一起盯，和 smart-zone-controls 的 ruleKey 同口径。
  const bindingKey = JSON.stringify(rule ? [rule.recipe, rule.config] : null);
  useEffect(() => {
    if (rule?.recipe) { setRecipeId(rule.recipe.id); setParams(rule.recipe.params); setAngle(rule.config.rotationDeg); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bindingKey]);
  const recipes = [...ZONE_RECIPES.values(), ...listPersonalZoneRecipes()];
  const recipe = zoneRecipeById(recipeId);
  const valid = recipe && recipe.params.every(param => {
    const value = params[param.key] ?? param.designDefault;
    return Number.isFinite(value) && value >= param.min && value <= param.max;
  }) && Number.isFinite(angle) && Math.abs(angle) <= 360;
  /**
   * 2026-12-05 C3：配方参数的自动预览。
   * 预览要物料目录，所以先加载再送；只有最新一次的结果算数（seq 守卫），
   * 迟到的旧结果不得回写。取消 / 输入非法只撤预览，不落盘、不进历史。
   */
  const touchedRef = useRef(false);
  const onPreviewRef = useRef(onPreview);
  onPreviewRef.current = onPreview;
  const seqRef = useRef(0);
  const schedulerRef = useRef<SmartZonePreviewScheduler<SmartZoneRule | null> | null>(null);
  useEffect(() => {
    const scheduler = createSmartZonePreviewScheduler<SmartZoneRule | null>({
      onPreview: value => {
        const seq = ++seqRef.current;
        if (!value) { onPreviewRef.current?.(null); return; }
        if (!activeRef.current) return;
        void loadRecipeCatalog()
          .then(() => { if (seq === seqRef.current && activeRef.current) onPreviewRef.current?.(value); })
          .catch(() => { if (seq === seqRef.current && activeRef.current) onPreviewRef.current?.(null); });
      },
    });
    schedulerRef.current = scheduler;
    return () => {
      ++seqRef.current;
      // An inactive branch has no preview to withdraw from the shared canvas.
      scheduler.schedule(null);
    };
  }, []);
  const previewRule = useMemo(() => {
    if (!recipe || !valid) return null;
    const same = rule?.recipe?.id === recipe.id && rule.recipe.version === recipe.version;
    return createRecipeZoneRule(
      { id: recipe.id, version: recipe.version, params, seed: rule?.recipe?.seed ?? 0,
        ...(same && rule?.recipe?.variant ? { variant: rule.recipe.variant } : {}) },
      same ? rule.managed : {},
      angle,
      same ? rule.excludedSlots : undefined,
    );
  }, [recipe, valid, params, angle, rule]);
  useEffect(() => {
    const scheduler = schedulerRef.current;
    if (!scheduler) return;
    // Invalidate at edit/hide time, not 200 ms later when the next request starts.
    ++seqRef.current;
    if (!active || !touchedRef.current || disabled || !previewRule) scheduler.schedule(null);
    else scheduler.schedule(previewRule);
    return () => { ++seqRef.current; scheduler.cancel(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewRule, disabled, active]);

  const applySeqRef = useRef(0);
  useEffect(() => {
    setLoading(false);
    return () => { ++applySeqRef.current; };
  }, [active, disabled]);
  async function apply() {
    if (!active || !previewRule || disabled || loading) return;
    const seq = ++applySeqRef.current;
    setLoading(true); setError('');
    try {
      await loadRecipeCatalog();
      if (seq !== applySeqRef.current || !activeRef.current) return;
      onApply(previewRule);
    } catch {
      if (seq === applySeqRef.current && activeRef.current) setError('配方物料未加载，未改变当前分区。');
    } finally {
      if (seq === applySeqRef.current) setLoading(false);
    }
  }
  function importText(text: string) {
    const saved = savePersonalRecipes(text, window.localStorage);
    if (!saved.ok) { setError(saved.error); return; }
    setError(''); setRevision(value => value + 1); setJson(exportPersonalRecipes());
  }
  function saveCopy() {
    if (!recipe || !name.trim()) return;
    const copy = copyRecipeDefinition(recipe, name.trim(), params, `personal-${crypto.randomUUID()}`);
    const text = JSON.stringify({ version: 1, recipes: [...listPersonalZoneRecipes(), copy] });
    const saved = savePersonalRecipes(text, window.localStorage);
    if (!saved.ok) { setError(saved.error); return; }
    setRecipeId(copy.id); setName(''); setError(''); setRevision(value => value + 1);
  }
  function download() {
    const url = URL.createObjectURL(new Blob([exportPersonalRecipes()], { type: 'application/json' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'scendance-zone-recipes.json'; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
  return <section hidden={!active} className="sc-recipe-zone-controls" aria-label={`分区「${zoneName}」配方`} data-revision={revision}>
    <style>{`
      .sc-recipe-zone-controls { color-scheme: light; color: var(--ink); }
      body.is-theme-dark .sc-recipe-zone-controls { color-scheme: dark; }
      .sc-recipe-zone-controls fieldset { border: 0; padding: 0; margin: 0; display: grid; gap: ${PLANNING_SPACING.sm}px; min-width: 0; }
      .sc-recipe-zone-controls label { display: grid; gap: ${PLANNING_SPACING.xs}px; min-width: 0; }
      .sc-recipe-zone-controls .sc-recipe-purpose { display: grid; gap: ${PLANNING_SPACING.xs}px; min-width: 0; }
      .sc-recipe-zone-controls :is(input, select, textarea, button) { box-sizing: border-box; width: 100%; max-width: 100%; min-width: 0; min-height: 28px; color: inherit; background: ${PLANNING_SURFACE.fieldBg}; border: 1px solid ${PLANNING_SURFACE.panelBorder}; border-radius: ${PLANNING_RADIUS.sm}px; font: inherit; padding: 4px 6px; }
      .sc-recipe-zone-controls :is(input, select, textarea, button):focus-visible { outline: 2px solid var(--green); outline-offset: 2px; }
      .sc-recipe-zone-controls textarea { min-height: 120px; resize: vertical; }
      .sc-recipe-zone-controls button { min-height: 32px; cursor: pointer; }
      .sc-recipe-zone-controls button:hover:not(:disabled) { background: var(--plane); }
      .sc-recipe-zone-controls button:disabled { opacity: .5; cursor: default; }
      .sc-recipe-zone-controls .sc-recipe-params { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: ${PLANNING_SPACING.sm}px; }
      .sc-recipe-zone-controls .sc-recipe-actions { display: flex; gap: ${PLANNING_SPACING.sm}px; }
      .sc-recipe-zone-controls .sc-recipe-manager-toggle { width: 32px; flex: 0 0 32px; display: flex; align-items: center; justify-content: center; background: transparent; }
      .sc-recipe-zone-controls .sc-recipe-manager-toggle[aria-expanded="true"] { background: var(--plane); border-color: var(--ink-soft); }
      .sc-recipe-zone-controls .sc-recipe-personal:not([hidden]) { display: grid; gap: ${PLANNING_SPACING.sm}px; }
    `}</style>
    <fieldset aria-label="配方参数" disabled={disabled || loading || !active}>
      <div className="sc-recipe-purpose">
        <span>用途</span>
        <RecipePurposePicker
          recipes={recipes}
          value={recipeId}
          disabled={disabled || loading || !active}
          onSelect={id => { touchedRef.current = true; setRecipeId(id); setParams({}); setError(''); }}
        />
      </div>
      <div className="sc-recipe-params">
        {recipe?.params.map(param => <label key={param.key}>{param.label}<input aria-label={`配方${param.label}`} type="number"
          min={param.min} max={param.max} step="any" value={Number.isNaN(params[param.key]) ? '' : params[param.key] ?? param.designDefault}
          onChange={event => { touchedRef.current = true; setParams(current => ({ ...current, [param.key]: event.target.value === '' ? Number.NaN : Number(event.target.value) })); }} /></label>)}
        <label>朝向（°）<input aria-label="配方朝向" type="number" min={-360} max={360} value={Number.isNaN(angle) ? '' : angle} onChange={event => { touchedRef.current = true; setAngle(event.target.value === '' ? Number.NaN : Number(event.target.value)); }} /></label>
      </div>
      <div className="sc-recipe-actions">
        <button type="button" disabled={!valid} onClick={() => { void apply(); }}>{loading ? '正在加载物料' : rule?.recipe ? '更新配方' : '应用配方'}</button>
        {rule?.recipe && <button type="button" onClick={() => { if (active && !disabled) onDisable(); }}>转为手动</button>}
        <button type="button" className="sc-recipe-manager-toggle" aria-label="个人配方管理" aria-expanded={managerOpen} aria-controls={managerId} title="个人配方管理" onClick={() => setManagerOpen(open => !open)}>
          <MaterialSymbol name="settings" size={16} aria-hidden />
        </button>
      </div>
      {preview && (
        <p role="status" data-testid="recipe-zone-preview" style={{ margin: '4px 0 0' }}>
          候选 {preview.count} 件{preview.preserved > 0 ? `，保留 ${preview.preserved} 件` : ''}
          {preview.outside > 0 ? `，${preview.outside} 件在分区外` : ''}
          {preview.limited ? '，已达本次排布上限' : ''}
          {preview.report && preview.report.target !== null
            ? ` · ${preview.report.capacityLabel} ${preview.report.actual}/${preview.report.target}`
            : ''}
        </p>
      )}
      {preview?.report?.gaps.length ? (
        <ul data-testid="recipe-zone-preview-gaps" style={{ margin: '4px 0 0', paddingLeft: '18px' }}>
          {preview.report.gaps.map((gap, index) => <li key={`${index}-${gap}`}>{gap}</li>)}
        </ul>
      ) : null}
      {preview && (
        <button type="button" data-testid="recipe-zone-preview-cancel" onClick={() => {
          touchedRef.current = false;
          ++seqRef.current;
          schedulerRef.current?.flush(null);
        }}>取消预览</button>
      )}
      <div id={managerId} className="sc-recipe-personal" hidden={!managerOpen}>
        <label>个人配方名称<input aria-label="个人配方名称" value={name} maxLength={60} onChange={event => setName(event.target.value)} /></label>
        <button type="button" disabled={!name.trim() || !valid} onClick={saveCopy}>保存为个人配方</button>
        <label>导入 JSON（最大 1 MB）<input aria-label="导入个人配方" type="file" accept=".json,application/json" onChange={event => {
          const file = event.target.files?.[0];
          if (!file) return;
          if (file.size > MAX_RECIPE_FILE_BYTES) { setError('配方文件不能超过 1 MB。'); return; }
          void file.text().then(importText).catch(() => setError('配方文件无法读取。'));
        }} /></label>
        <button type="button" onClick={() => setJson(exportPersonalRecipes())}>读取个人配方 JSON</button>
        <label>配方 JSON<textarea aria-label="个人配方 JSON" value={json} onChange={event => setJson(event.target.value)} /></label>
        <button type="button" disabled={!json} onClick={() => importText(json)}>保存 JSON 修改</button>
        <button type="button" onClick={download}>导出个人配方</button>
      </div>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </section>;
}
