import { useEffect, useState } from 'react';
import { ZONE_RECIPES, findZoneRecipeByName, listPersonalZoneRecipes, loadRecipeCatalog, zoneRecipeById } from '../lib/event-recipes/registry';
import { copyRecipeDefinition, exportPersonalRecipes, loadPersonalRecipes, MAX_RECIPE_FILE_BYTES, savePersonalRecipes } from '../lib/personal-zone-recipes';
import { createRecipeZoneRule, type SmartZoneRule } from '../lib/smart-zone-layout';

interface Props {
  zoneName: string;
  rule?: SmartZoneRule | undefined;
  disabled?: boolean;
  onApply(rule: SmartZoneRule): void;
  onDisable(): void;
}

/** Built-in and private recipes share the same instance/apply/undo path. */
export default function RecipeZoneControls({ zoneName, rule, disabled, onApply, onDisable }: Props) {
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
  const bindingKey = JSON.stringify(rule?.recipe ?? null);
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
  async function apply() {
    if (!recipe || !valid || disabled || loading) return;
    setLoading(true); setError('');
    try {
      await loadRecipeCatalog();
      const same = rule?.recipe?.id === recipe.id && rule.recipe.version === recipe.version;
      onApply(createRecipeZoneRule({ id: recipe.id, version: recipe.version, params,
        seed: rule?.recipe?.seed ?? 0, ...(same && rule?.recipe?.variant ? { variant: rule.recipe.variant } : {}) },
      same ? rule.managed : {}, angle, same ? rule.excludedSlots : undefined));
    } catch { setError('配方物料未加载，未改变当前分区。'); }
    finally { setLoading(false); }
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
  return <section className="sc-recipe-zone-controls" aria-label={`分区「${zoneName}」配方`} data-revision={revision}>
    <style>{`
      .sc-recipe-zone-controls { color-scheme: light; margin-block: 8px; }
      body.is-theme-dark .sc-recipe-zone-controls { color-scheme: dark; }
      .sc-recipe-zone-controls fieldset { border: 0; padding: 0; margin: 0; display: grid; gap: 8px; min-width: 0; }
      .sc-recipe-zone-controls label { display: grid; gap: 4px; min-width: 0; }
      .sc-recipe-zone-controls :is(input, select, textarea, button) { box-sizing: border-box; width: 100%; max-width: 100%; color: inherit; background: transparent; border: 1px solid var(--hair-strong); border-radius: 6px; font: inherit; padding: 6px; }
      .sc-recipe-zone-controls :is(input, select, textarea, button):focus-visible { outline: 2px solid var(--green); outline-offset: 2px; }
      .sc-recipe-zone-controls textarea { min-height: 120px; resize: vertical; }
      .sc-recipe-zone-controls button:disabled { opacity: .5; }
    `}</style>
    <fieldset disabled={disabled || loading}>
      <legend>分区配方</legend>
      <label>用途<select aria-label="分区配方" value={recipeId} onChange={event => { setRecipeId(event.target.value); setParams({}); setError(''); }}>
        {!recipe && <option value={recipeId}>配方不可用</option>}
        {recipes.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
      </select></label>
      {recipe?.params.map(param => <label key={param.key}>{param.label}<input aria-label={`配方${param.label}`} type="number"
        min={param.min} max={param.max} step="any" value={params[param.key] ?? param.designDefault}
        onChange={event => setParams(current => ({ ...current, [param.key]: event.target.value === '' ? Number.NaN : Number(event.target.value) }))} /></label>)}
      <label>朝向（°）<input aria-label="配方朝向" type="number" min={-360} max={360} value={angle} onChange={event => setAngle(Number(event.target.value))} /></label>
      <button type="button" disabled={!valid} onClick={() => { void apply(); }}>{loading ? '正在加载物料' : rule?.recipe ? '更新配方布置' : '应用配方'}</button>
      {rule?.recipe && <button type="button" onClick={onDisable}>停止自动排布</button>}
      <label>个人配方名称<input aria-label="个人配方名称" value={name} maxLength={60} onChange={event => setName(event.target.value)} /></label>
      <button type="button" disabled={!name.trim() || !valid} onClick={saveCopy}>保存为个人配方</button>
      <details><summary>导入与编辑个人配方</summary>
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
      </details>
    </fieldset>
    {error && <p role="alert">{error}</p>}
  </section>;
}
