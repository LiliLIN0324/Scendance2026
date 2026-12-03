"use client";

import { useId, useState } from "react";
import { planPointInRing } from "../../../../supabase/functions/_shared/plan-geometry";
import { planRouteKindLabels, type PlanPoint } from "../../../../supabase/functions/_shared/site-plan";
import {
  DESIGN_PREVIEW_HEIGHT, DESIGN_PREVIEW_WIDTH, designPreviewProjection, type DesignPlanPreview,
} from "../lib/outdoor-design-preview";

type Selection = { kind: "zone" | "route" | "node"; id: string };
const measure = new Intl.NumberFormat("zh-CN", { maximumFractionDigits: 1 });

function labelPosition(ring: PlanPoint[], text: string): PlanPoint | null {
  const xs = ring.map(({ x }) => x), ys = ring.map(({ y }) => y);
  const left = Math.min(...xs), right = Math.max(...xs);
  const top = Math.min(...ys), bottom = Math.max(...ys);
  const halfWidth = 4 + Array.from(text).reduce((width, glyph) => width + (/^[\x00-\x7F]$/u.test(glyph) ? 3.5 : 6), 0);
  if (right - left < halfWidth * 2 || bottom - top < 16) return null;
  const x = (left + right) / 2, y = (top + bottom) / 2;
  // Don't put an overlong label in the void of a narrow or concave zone.
  return [-halfWidth, 0, halfWidth].every((dx) => [-8, 0, 8].every((dy) =>
    planPointInRing({ x: x + dx, y: y + dy }, ring),
  )) ? { x, y } : null;
}

export function OutdoorDesignPlanPreview({
  plan, frames, onLocateZone,
}: {
  plan: DesignPlanPreview;
  frames?: readonly DesignPlanPreview[] | undefined;
  onLocateZone?: ((id: string) => void) | undefined;
}) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const svgId = useId();
  const obstacles = plan.boundary.length >= 3 ? plan.routeObstacles ?? [] : [];
  const hatch = `${svgId}-hatch`;
  const clip = `${svgId}-boundary`;
  const project = designPreviewProjection(frames ?? [plan]);
  if (!project) return null;
  const points = (ring: PlanPoint[]) => ring.map((point) => {
    const { x, y } = project(point);
    return `${x.toFixed(2)},${y.toFixed(2)}`;
  }).join(" ");
  const selected = (kind: Selection["kind"], id: string) => selection?.kind === kind && selection.id === id;
  const select = (kind: Selection["kind"], id: string) => setSelection(selected(kind, id) ? null : { kind, id });
  const zone = selection?.kind === "zone" ? plan.zones.find(({ id }) => id === selection.id) : null;
  const route = selection?.kind === "route" ? plan.routes.find(({ id }) => id === selection.id) : null;
  const node = selection?.kind === "node" ? plan.nodes.find(({ id }) => id === selection.id) : null;
  const detail = zone ? `${measure.format(zone.areaM2)} ㎡ · ${zone.facilityCount} 件`
    : route ? `${planRouteKindLabels[route.kind]} · ${measure.format(route.lengthM)} m`
    : node ? node.verified ? "出入口已确认" : "出入口待现场核对" : null;

  return (
    <section className="oddrc-preview" aria-label="方案平面预览">
      {/* Keyboard users get the same read-only selection via the native buttons below. */}
      <svg className="oddrc-map" viewBox={`0 0 ${DESIGN_PREVIEW_WIDTH} ${DESIGN_PREVIEW_HEIGHT}`} aria-hidden="true">
        {plan.boundary.length >= 3 && <polygon data-testid="design-map-boundary"
          points={points(plan.boundary)} className="oddrc-map-boundary" />}
        {plan.scope.length >= 3 && <polygon points={points(plan.scope)} className="oddrc-map-scope" />}
        {plan.zones.map((item) => {
          const center = labelPosition(item.points.map(project), item.name);
          return (
            <g key={item.id}>
              <polygon data-testid={`design-map-zone-${item.id}`}
                className="oddrc-map-zone" data-selected={selected("zone", item.id) || undefined}
                points={points(item.points)} fill={item.color} stroke={item.color}
                onClick={() => select("zone", item.id)} />
              {center && <text className="oddrc-map-label" x={center.x} y={center.y}
                textAnchor="middle" dominantBaseline="central">{item.name}</text>}
            </g>
          );
        })}
        {obstacles.length > 0 && (
          <>
            <defs>
              <pattern id={hatch} patternUnits="userSpaceOnUse" width="4" height="4">
                <path className="oddrc-map-obstacle-hatch" d="M-1,1L1,-1 M0,4L4,0 M3,5L5,3" />
              </pattern>
              <clipPath id={clip}><polygon points={points(plan.boundary)} /></clipPath>
            </defs>
            <g clipPath={`url(#${clip})`} pointerEvents="none">
              {obstacles.map((obstacle, index) => (
                <polygon key={index} data-testid="design-map-obstacle" className="oddrc-map-obstacle"
                  points={points(obstacle)} fill={`url(#${hatch})`} />
              ))}
            </g>
          </>
        )}
        {plan.routes.map((item) => {
          const line = points(item.points);
          return (
            <g key={item.id} onClick={() => select("route", item.id)}>
              <polyline className="oddrc-map-route-hit" points={line} />
              <polyline className="oddrc-map-route" data-selected={selected("route", item.id) || undefined}
                points={line} stroke={item.color} strokeDasharray={item.kind === "pedestrian" ? undefined : "5 3"} />
            </g>
          );
        })}
        {plan.nodes.map((item) => {
          const { x, y } = project(item.position);
          return <circle key={item.id} className="oddrc-map-node" data-verified={item.verified || undefined}
            data-selected={selected("node", item.id) || undefined}
            cx={x} cy={y} r={selected("node", item.id) ? 5 : 3.5} onClick={() => select("node", item.id)} />;
        })}
        <text className="oddrc-map-north" x={DESIGN_PREVIEW_WIDTH - 17} y="17" textAnchor="end">↑ 北</text>
      </svg>
      <div className="oddrc-map-legend">
        {plan.zones.map((item) => (
          <button key={item.id} className="chip oddrc-map-key" type="button"
            aria-label={`查看分区：${item.name}`} aria-pressed={selected("zone", item.id)}
            onClick={() => select("zone", item.id)}>
            <svg width="12" height="12" aria-hidden="true"><rect x="1" y="1" width="10" height="10" rx="2" fill={item.color} /></svg>
            {item.name}
          </button>
        ))}
        {plan.routes.map((item) => (
          <button key={item.id} className="chip oddrc-map-key" type="button"
            aria-label={`查看动线：${item.name}`} aria-pressed={selected("route", item.id)}
            onClick={() => select("route", item.id)}>
            <svg width="14" height="12" aria-hidden="true">
              <line x1="0" y1="6" x2="14" y2="6" stroke={item.color} strokeWidth="2"
                strokeDasharray={item.kind === "pedestrian" ? undefined : "4 2"} />
            </svg>
            {item.name}
          </button>
        ))}
        {plan.nodes.map((item) => (
          <button key={item.id} className="chip oddrc-map-key" type="button"
            aria-label={`查看出入口：${item.name}`} aria-pressed={selected("node", item.id)}
            onClick={() => select("node", item.id)}>
            <svg width="12" height="12" aria-hidden="true">
              <circle className="oddrc-map-node" cx="6" cy="6" r="3.5" data-verified={item.verified || undefined} />
            </svg>
            {item.name}
          </button>
        ))}
      </div>
      {obstacles.length > 0 && <div className="oddrc-map-obstacle-key">
        <svg width="14" height="14" aria-hidden="true">
          <path className="oddrc-map-obstacle-hatch" d="M1,6L6,1 M1,13L13,1 M8,13L13,8" />
        </svg>
        已知障碍
      </div>}
      {detail && <div className="oddrc-map-detail">
        <span role="status">{detail}</span>
        {zone && onLocateZone && <button type="button" className="btn-outline" onClick={() => onLocateZone(zone.id)}>
          在画布定位
        </button>}
      </div>}
    </section>
  );
}
