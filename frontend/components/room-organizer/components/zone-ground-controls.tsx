'use client';

import { useEffect, useSyncExternalStore } from 'react';
import type { PlanGroundSurface } from '../../../../supabase/functions/_shared/site-plan';
import {
  getGroundMaterial,
  groundAssetUrl,
  groundMaterialHasImageError,
  groundMaterials,
  groundSurfaceOpacity,
  groundSurfaceScale,
  requestGroundImage,
  retryGroundMaterialImages,
  subscribeGroundImages,
} from '../lib/ground-materials';
import { MaterialSymbol } from '../panels/material-symbol';

interface ZoneGroundControlsProps {
  zoneName: string;
  value: PlanGroundSurface | null;
  disabled?: boolean;
  onChange(value: PlanGroundSurface | null): void;
}

const nextRotation: Record<PlanGroundSurface['rotationDeg'], PlanGroundSurface['rotationDeg']> = {
  0: 90, 90: 180, 180: 270, 270: 0,
};

export default function ZoneGroundControls({ zoneName, value, disabled = false, onChange }: ZoneGroundControlsProps) {
  const material = value ? getGroundMaterial(value.materialId) : undefined;
  const hasImageError = useSyncExternalStore(
    subscribeGroundImages,
    () => Boolean(material && groundMaterialHasImageError(material.id)),
    () => false,
  );
  const albedoFile = material?.maps.albedo.file;
  useEffect(() => {
    if (albedoFile) requestGroundImage(albedoFile);
  }, [albedoFile]);

  function handleSelect(materialId: PlanGroundSurface['materialId'] | null) {
    if (disabled || materialId === (value?.materialId ?? null)) return;
    onChange(materialId ? { ...value, materialId, rotationDeg: value?.rotationDeg ?? 0 } : null);
  }

  return (
    <section className="sc-zone-ground" aria-label={`分区「${zoneName}」铺地`}>
      <style>{`
        .sc-zone-ground { margin-top: var(--sp-3); color: var(--ink); font-size: var(--fs-p2); color-scheme: light; }
        body.is-theme-dark .sc-zone-ground { color-scheme: dark; }
        .sc-zone-ground-heading { display: flex; align-items: center; gap: var(--sp-2); margin-bottom: var(--sp-2); min-height: 32px; }
        .sc-zone-ground-heading h4 { margin: 0; font: inherit; font-weight: 600; }
        .sc-zone-ground-name { flex: 1; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .sc-zone-ground-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: var(--sp-2); }
        .sc-zone-ground button { min-width: 32px; min-height: 32px; border: 1px solid var(--hair); border-radius: var(--r-sm); background: var(--paper); color: var(--ink); font: inherit; cursor: pointer; }
        .sc-zone-ground button:hover:not(:disabled) { background: var(--plane); }
        .sc-zone-ground button:active:not(:disabled) { background: var(--plane-deep); }
        .sc-zone-ground :is(button, input):focus-visible { outline: 2px solid var(--ink-soft); outline-offset: 2px; }
        .sc-zone-ground button[aria-pressed="true"] { outline: 2px solid var(--ink-soft); outline-offset: 1px; }
        .sc-zone-ground button:disabled { opacity: .5; cursor: default; }
        .sc-zone-ground-tile { position: relative; padding: 2px; overflow: hidden; }
        .sc-zone-ground-preview { display: flex; align-items: center; justify-content: center; width: 100%; height: 32px; object-fit: cover; border-radius: 3px; background: var(--plane); color: var(--muted); }
        .sc-zone-ground-turn { display: inline-flex; align-items: center; justify-content: center; padding: var(--sp-1); }
        .sc-zone-ground-slider { display: grid; grid-template-columns: 16px minmax(0, 1fr) 40px; align-items: center; gap: var(--sp-2); margin-top: var(--sp-2); min-height: 28px; }
        .sc-zone-ground-slider input { width: 100%; min-width: 0; margin: 0; accent-color: var(--ink-soft); }
        .sc-zone-ground-slider output { text-align: right; font-variant-numeric: tabular-nums; }
        .sc-zone-ground-error { display: flex; align-items: center; gap: var(--sp-2); margin-top: var(--sp-2); color: var(--err); }
        .sc-zone-ground-error button { border-color: transparent; background: transparent; }
      `}</style>
      <div className="sc-zone-ground-heading">
        <h4>铺地</h4>
        <span className="sc-zone-ground-name">{material?.name ?? '不填充'}</span>
        {value && <button type="button" className="sc-zone-ground-turn" disabled={disabled}
          aria-label={`转向 90° · 当前 ${value.rotationDeg}°`} title={`转向 90° · 当前 ${value.rotationDeg}°`}
          onClick={() => { if (!disabled) onChange({ ...value, rotationDeg: nextRotation[value.rotationDeg] }); }}>
          <MaterialSymbol name="refresh" size={16} aria-hidden />
        </button>}
      </div>
      <div className="sc-zone-ground-grid" role="group" aria-label="铺地材质">
        <button type="button" className="sc-zone-ground-tile" aria-label="不填充" title="不填充" aria-pressed={value === null} disabled={disabled} onClick={() => handleSelect(null)}>
          <span className="sc-zone-ground-preview" aria-hidden="true"><MaterialSymbol name="close" size={16} /></span>
        </button>
        {groundMaterials.map(item => (
          <button key={item.id} type="button" className="sc-zone-ground-tile" title={item.name} aria-label={item.name}
            aria-pressed={value?.materialId === item.id} disabled={disabled} onClick={() => handleSelect(item.id as PlanGroundSurface['materialId'])}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="sc-zone-ground-preview" src={groundAssetUrl(item.thumbnail.file)} alt="" loading="lazy" width={40} height={32} />
          </button>
        ))}
      </div>
      {value && <>
        <label className="sc-zone-ground-slider" title="填充大小">
          <MaterialSymbol name="straighten" size={16} aria-hidden />
          <input type="range" aria-label="填充大小" min={0.25} max={8} step={0.25} disabled={disabled}
            value={groundSurfaceScale(value)} aria-valuetext={`${groundSurfaceScale(value)} 倍`}
            onChange={event => { if (!disabled) onChange({ ...value, scale: Number(event.target.value) }); }} />
          <output aria-hidden="true">{groundSurfaceScale(value)}×</output>
        </label>
        <label className="sc-zone-ground-slider" title="材质不透明度">
          <MaterialSymbol name="visibility" size={16} aria-hidden />
          <input type="range" aria-label="材质不透明度" min={0} max={1} step={0.01} disabled={disabled}
            value={groundSurfaceOpacity(value)} aria-valuetext={`${Math.round(groundSurfaceOpacity(value) * 100)}%`}
            onChange={event => { if (!disabled) onChange({ ...value, opacity: Number(event.target.value) }); }} />
          <output aria-hidden="true">{Math.round(groundSurfaceOpacity(value) * 100)}%</output>
        </label>
      </>}
      {hasImageError && <div className="sc-zone-ground-error" role="status">
        <span>铺地贴图加载失败</span>
        <button type="button" onClick={() => { if (material) retryGroundMaterialImages(material.id); }}>重试</button>
      </div>}
    </section>
  );
}
