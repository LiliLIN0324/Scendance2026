'use client';

import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { loadRecipeCatalog } from '../lib/event-recipes/registry';
import { recipeLayoutThumbPlan } from '../lib/recipe-purpose-layout';
import { recipeThumbPlan, type RecipeThumbPlan } from '../lib/recipe-purpose-thumbnail';
import { MaterialSymbol } from '../panels/material-symbol';
import type { ZoneRecipeDef } from '../lib/event-recipes/types';

/**
 * 2026-12-06 用户拍板（分区铺地材质优化对话）：
 * 用途不再是一个下拉框，而是属性卡里「小缩略图 + 名称」的入口；
 * 点开贴在卡片左侧浮出三列「俯视小图 + 用途名称」，可搜索、可滚动，当前项高亮。
 * 选完浮层收起，参数跟着换；浮层本身不写方案——预览照旧，点「应用」才改变场地。
 *
 * 小图分两层：先出确定性的示意排型，物料目录加载完再换成 `fillZone` 实算的一版布置。
 * 两层都只帮人认用途，不写方案，也不代表用户场地的真实尺寸。
 */

interface RecipePurposePickerProps {
  recipes: readonly ZoneRecipeDef[];
  value: string;
  disabled?: boolean;
  onSelect(recipeId: string): void;
}

const POPOVER_WIDTH = 348;
const POPOVER_MAX_HEIGHT = 404;
const VIEWPORT_MARGIN = 8;

const CATEGORY_LABEL: Record<ZoneRecipeDef['category'], string> = {
  entry: '入场',
  visitor: '观众',
  commercial: '商业',
  backstage: '后台',
  logistics: '物流',
  traffic: '交通',
  emergency: '应急',
  content: '内容',
  ground: '地面',
};

function RecipeThumb({ plan, size }: { plan: RecipeThumbPlan; size: 'tile' | 'trigger' }) {
  const zone = plan.zone ?? { x: 2, y: 2, w: 60, h: 44 };
  return (
    <svg className={`sc-purpose-thumb is-${size}`} viewBox="0 0 64 48" aria-hidden="true" focusable="false">
      <rect className="sc-purpose-frame" x={zone.x} y={zone.y} width={zone.w} height={zone.h} rx="3" />
      {plan.parts.map((part, index) => {
        const className = `sc-purpose-part is-${part.tone}`;
        if (part.shape === 'round') {
          return (
            <ellipse
              key={index}
              className={className}
              cx={part.x + part.w / 2}
              cy={part.y + part.h / 2}
              rx={part.w / 2}
              ry={part.h / 2}
            />
          );
        }
        const transform = part.rotate === undefined
          ? undefined
          : `rotate(${part.rotate} ${part.x + part.w / 2} ${part.y + part.h / 2})`;
        return (
          <rect
            key={index}
            className={className}
            x={part.x}
            y={part.y}
            width={part.w}
            height={part.h}
            rx={part.shape === 'line' ? 0.6 : 0.9}
            {...(transform ? { transform } : {})}
          />
        );
      })}
    </svg>
  );
}

export default function RecipePurposePicker({ recipes, value, disabled = false, onSelect }: RecipePurposePickerProps) {
  const listboxId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [placement, setPlacement] = useState<CSSProperties>({});
  const [layouts, setLayouts] = useState<Record<string, RecipeThumbPlan>>({});
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const recipesRef = useRef(recipes);
  recipesRef.current = recipes;
  const current = recipes.find(recipe => recipe.id === value);

  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return recipes;
    return recipes.filter(recipe => (
      recipe.label.toLocaleLowerCase().includes(needle)
      || recipe.aliases.some(alias => alias.toLocaleLowerCase().includes(needle))
    ));
  }, [recipes, query]);

  /**
   * 真实布置小图：打开浮层后才加载目录，再每帧试排几条，避免一次算完卡住面板。
   * 目录为空（测试 / 目录未就绪）时什么都不算，继续用示意小图。
   */
  const recipeKey = recipes.map(recipe => recipe.id).join('|');
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    void loadRecipeCatalog()
      .then(catalog => {
        if (cancelled || catalog.size === 0) return;
        const pending = recipesRef.current.slice();
        const step = () => {
          if (cancelled) return;
          const batch = pending.splice(0, 5);
          if (batch.length > 0) {
            setLayouts(previous => {
              const next = { ...previous };
              for (const recipe of batch) {
                try {
                  next[recipe.id] = recipeLayoutThumbPlan(recipe, catalog);
                } catch {
                  // 目录解析不到的组合继续用示意小图，不让一张小图打断选择。
                }
              }
              return next;
            });
          }
          if (pending.length > 0) timers.push(setTimeout(step, 0));
        };
        step();
      })
      .catch(() => {
        // 目录加载失败：保留示意小图，真实布置等下次打开重试。
      });
    return () => {
      cancelled = true;
      for (const timer of timers) clearTimeout(timer);
    };
  }, [open, recipeKey]);

  const planFor = (recipe: ZoneRecipeDef) => layouts[recipe.id] ?? recipeThumbPlan(recipe);
  const currentPlan = current ? planFor(current) : null;

  function place() {
    const trigger = triggerRef.current;
    if (!trigger || typeof window === 'undefined') return;
    const rect = trigger.getBoundingClientRect();
    const width = Math.min(POPOVER_WIDTH, window.innerWidth - VIEWPORT_MARGIN * 2);
    // 属性卡在画布右侧：优先贴在卡片左沿，左边真放不下才翻到右侧。
    const leftOf = rect.left - width - 10;
    const left = leftOf >= VIEWPORT_MARGIN
      ? leftOf
      : Math.min(window.innerWidth - width - VIEWPORT_MARGIN, rect.right + 10);
    const top = Math.max(
      VIEWPORT_MARGIN,
      Math.min(rect.top - 6, window.innerHeight - POPOVER_MAX_HEIGHT - VIEWPORT_MARGIN),
    );
    setPlacement({ left, top, width });
  }

  function openPicker() {
    if (disabled) return;
    place();
    setOpen(true);
  }

  function closePicker(returnFocus: boolean) {
    setOpen(false);
    setQuery('');
    if (returnFocus) triggerRef.current?.focus();
  }

  function choose(recipeId: string) {
    if (disabled) return;
    if (recipeId !== value) onSelect(recipeId);
    closePicker(true);
  }

  useEffect(() => {
    if (!open) return;
    searchRef.current?.focus();
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      closePicker(false);
    };
    const onViewportChange = () => place();
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', onViewportChange);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', onViewportChange);
    };
    // place/closePicker 只读 ref 与当前 props；开关一次绑一次即可。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function moveFocus(step: number | 'first' | 'last') {
    const options = [...(gridRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? [])];
    if (options.length === 0) return;
    const active = options.indexOf(document.activeElement as HTMLElement);
    const next = step === 'first'
      ? 0
      : step === 'last'
        ? options.length - 1
        : (active + step + options.length) % options.length;
    options[next]?.focus();
  }

  function handleGridKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const keys: Record<string, number | 'first' | 'last'> = {
      ArrowRight: 1, ArrowLeft: -1, ArrowDown: 3, ArrowUp: -3, Home: 'first', End: 'last',
    };
    const step = keys[event.key];
    if (step === undefined) return;
    event.preventDefault();
    moveFocus(step);
  }

  return (
    <div className="sc-purpose">
      <style>{`
        .sc-purpose { position: relative; color-scheme: light; min-width: 0; }
        body.is-theme-dark .sc-purpose { color-scheme: dark; }
        .sc-purpose-trigger { display: flex; align-items: center; gap: var(--sp-2); width: 100%; min-height: 42px; padding: 4px 6px; border: 1px solid var(--hair); border-radius: var(--r-sm); background: var(--paper); color: var(--ink); font: inherit; text-align: left; cursor: pointer; transition: background .12s ease, border-color .12s ease; }
        .sc-purpose-trigger:hover:not(:disabled) { background: var(--plane); }
        .sc-purpose-trigger[aria-expanded="true"] { border-color: var(--green); background: var(--green-pale); }
        .sc-purpose-trigger:disabled { opacity: .5; cursor: default; }
        .sc-purpose-trigger:focus-visible, .sc-purpose-tile:focus-visible, .sc-purpose-search input:focus-visible { outline: 2px solid var(--green); outline-offset: 2px; }
        .sc-purpose-value { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--fs-p2, 13px); font-weight: 500; }
        .sc-purpose-chevron { flex: 0 0 auto; color: var(--muted); transition: transform .12s ease; }
        .sc-purpose-trigger[aria-expanded="true"] .sc-purpose-chevron { transform: rotate(180deg); }
        .sc-purpose-popover { position: fixed; z-index: 60; display: flex; flex-direction: column; gap: 10px; padding: 10px; border: 1px solid var(--hair); border-radius: var(--r-md); background: var(--paper); color: var(--ink); box-shadow: 0 18px 44px rgba(20, 24, 20, .16), 0 2px 8px rgba(20, 24, 20, .06); animation: sc-purpose-in .12s ease-out; }
        .sc-purpose-search { display: flex; align-items: center; gap: var(--sp-2); padding: 0 var(--sp-2); border: 1px solid var(--hair); border-radius: var(--r-sm); background: var(--plane); color: var(--muted); }
        .sc-purpose-search input { flex: 1; min-width: 0; height: 32px; border: 0; background: transparent; color: var(--ink); font: inherit; }
        .sc-purpose-search input:focus-visible { outline: none; }
        .sc-purpose-search input::-webkit-search-cancel-button { filter: grayscale(1); opacity: .6; }
        .sc-purpose-search:focus-within { border-color: var(--green); background: var(--paper); }
        .sc-purpose-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; max-height: 320px; overflow-y: auto; overscroll-behavior: contain; padding: 2px 4px 4px 2px; scrollbar-width: thin; }
        .sc-purpose-grid::-webkit-scrollbar { width: 8px; }
        .sc-purpose-grid::-webkit-scrollbar-thumb { border: 2px solid var(--paper); border-radius: 999px; background: var(--hair); }
        .sc-purpose-tile { position: relative; display: grid; gap: 4px; align-content: start; min-width: 0; padding: 4px 4px 6px; border: 1px solid transparent; border-radius: 8px; background: transparent; color: var(--ink); font: inherit; cursor: pointer; }
        .sc-purpose-tile:hover { background: var(--plane); }
        .sc-purpose-tile[aria-selected="true"] { border-color: var(--green); background: var(--green-pale); }
        .sc-purpose-tile-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: center; font-size: var(--fs-p3, 12px); font-weight: 500; line-height: 1.35; }
        .sc-purpose-tile-meta { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: center; color: var(--muted); font-size: 11px; line-height: 1.3; }
        .sc-purpose-check { position: absolute; top: 7px; right: 7px; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 999px; background: var(--green-deep); color: var(--paper); }
        .sc-purpose-empty { margin: var(--sp-2); color: var(--muted); text-align: center; }
        .sc-purpose-thumb { display: block; width: 100%; height: auto; border: 1px solid var(--hair); border-radius: 6px; background: var(--plane); color: var(--ink); }
        .sc-purpose-thumb.is-trigger { width: 42px; height: 31px; flex: 0 0 auto; }
        .sc-purpose-frame { fill: none; stroke: currentColor; stroke-width: .8; stroke-dasharray: 2.4 1.8; opacity: .35; }
        .sc-purpose-part.is-strong { fill: currentColor; opacity: .6; }
        .sc-purpose-part.is-soft { fill: currentColor; opacity: .28; }
        .sc-purpose-part.is-accent { fill: var(--green-deep); opacity: .85; }
        @keyframes sc-purpose-in { from { opacity: 0; transform: translateY(2px); } to { opacity: 1; transform: none; } }
        @media (prefers-reduced-motion: reduce) {
          .sc-purpose-popover { animation: none; }
          .sc-purpose-trigger, .sc-purpose-chevron { transition: none; }
        }
        body.is-theme-dark .sc-purpose-part.is-strong { opacity: .68; }
        body.is-theme-dark .sc-purpose-part.is-soft { opacity: .34; }
      `}</style>
      <button
        ref={triggerRef}
        type="button"
        className="sc-purpose-trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        aria-label={`用途：${current?.label ?? '配方不可用'}`}
        title="选择用途"
        disabled={disabled}
        onClick={() => { if (open) closePicker(false); else openPicker(); }}
        onKeyDown={event => {
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            if (!open) openPicker();
          } else if (event.key === 'Escape' && open) {
            event.preventDefault();
            closePicker(true);
          }
        }}
      >
        {currentPlan
          ? <RecipeThumb plan={currentPlan} size="trigger" />
          : <span className="sc-purpose-thumb is-trigger" aria-hidden="true" />}
        <span className="sc-purpose-value">{current?.label ?? '配方不可用'}</span>
        <MaterialSymbol name="keyboard_arrow_down" size={16} className="sc-purpose-chevron" aria-hidden />
      </button>
      {open && (
        <div
          ref={popoverRef}
          className="sc-purpose-popover"
          style={placement}
          role="dialog"
          aria-label="选择用途"
          onKeyDown={event => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              closePicker(true);
            }
          }}
        >
          <label className="sc-purpose-search">
            <MaterialSymbol name="search" size={16} aria-hidden />
            <input
              ref={searchRef}
              type="search"
              aria-label="搜索用途"
              placeholder="搜索用途"
              value={query}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  const first = filtered[0];
                  if (first) choose(first.id);
                }
              }}
            />
          </label>
          {filtered.length === 0 ? (
            <p className="sc-purpose-empty" role="status">没有匹配的用途</p>
          ) : (
            <div
              ref={gridRef}
              id={listboxId}
              className="sc-purpose-grid"
              role="listbox"
              aria-label="分区配方"
              onKeyDown={handleGridKeyDown}
            >
              {filtered.map(recipe => (
                <button
                  key={recipe.id}
                  type="button"
                  role="option"
                  aria-selected={recipe.id === value}
                  aria-label={recipe.label}
                  title={recipe.aliases.length > 0 ? `${recipe.label}（${recipe.aliases.slice(0, 6).join(' / ')}）` : recipe.label}
                  tabIndex={-1}
                  className="sc-purpose-tile"
                  onClick={() => choose(recipe.id)}
                >
                  <RecipeThumb plan={planFor(recipe)} size="tile" />
                  <span className="sc-purpose-tile-label">{recipe.label}</span>
                  <span className="sc-purpose-tile-meta">{CATEGORY_LABEL[recipe.category]}</span>
                  {recipe.id === value && (
                    <span className="sc-purpose-check" aria-hidden="true">
                      <MaterialSymbol name="check" size={12} />
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
