// @vitest-environment jsdom
/**
 * 方案结果卡的展示与动作派发：卡片只负责"讲清 + 把动作交出去"，
 * 不自己改坐标。这里断言按钮语义与文案，不重复验证 hook 的写盘逻辑。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OutdoorDesignResultCard, type DesignResultCardModel } from "./outdoor-design-result-card";
import type { DesignSummary } from "../lib/outdoor-design-summary";

const summary = (patch: Partial<DesignSummary> = {}): DesignSummary => ({
  title: "60 人户外婚礼 · 仪式优先",
  strategyLabel: "仪式优先",
  reasons: ["仪式区朝北，背靠树阵", "宴席区紧邻通道，上菜动线最短"],
  capacity: {
    kind: "wedding",
    target: 60,
    ceremonySeats: 60,
    banquetSeats: 60,
    tables: 6,
    placedTotal: 132,
    requestedTotal: 132,
    placeholders: 0,
    reusedMaterials: 0,
  },
  assumptions: ["宴席按 10 人一桌", "场地东侧可停车"],
  issues: [],
  unreachableZones: [],
  zones: [
    { id: "zone-ceremony", name: "仪式区", facilityCount: 60 },
    { id: "zone-banquet", name: "宴席区", facilityCount: 66 },
  ],
  zoneFacilities: { "zone-ceremony": ["c1"], "zone-banquet": ["t1"] },
  ...patch,
});

const base = (patch: Partial<DesignResultCardModel> = {}): DesignResultCardModel => ({
  title: "60 人户外婚礼",
  summary: summary(),
  state: "applied",
  ...patch,
});

const preview = (offset: number): NonNullable<DesignSummary["preview"]> => ({
  boundary: [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 60 }, { x: 0, y: 60 }],
  scope: [],
  zones: [{
    id: "zone-ceremony", name: "仪式区", areaM2: 200, facilityCount: 60, color: "#326454",
    points: [{ x: offset, y: 20 }, { x: offset + 20, y: 20 }, { x: offset + 20, y: 30 }, { x: offset, y: 30 }],
  }],
  routes: [{
    id: "route", name: "宾客入场", kind: "pedestrian", lengthM: 50, color: "#345f92",
    points: [{ x: 32, y: 0 }, { x: 32, y: 50 }],
  }],
  nodes: [],
});

describe("方案结果卡", () => {
  afterEach(() => cleanup());
  it("讲清推荐理由、实际席位与关键假设", () => {
    render(<OutdoorDesignResultCard model={base()} />);
    expect(screen.getByText("仪式区朝北，背靠树阵")).toBeTruthy();
    expect(screen.getAllByText("60").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/关键假设 · 2/)).toBeTruthy();
    expect(screen.getByText("已应用 · 可撤销")).toBeTruthy();
  });

  it("点分区把 id 交回调用方（不自己改镜头）", () => {
    const onLocateZone = vi.fn();
    render(<OutdoorDesignResultCard model={base()} actions={{ onLocateZone }} />);
    fireEvent.click(screen.getByRole("button", { name: /定位到宴席区/ }));
    expect(onLocateZone).toHaveBeenCalledWith("zone-banquet");
  });

  it("选中对象作为可见上下文，可清除也可取回", () => {
    const onClearSelection = vi.fn();
    const onLocateSelection = vi.fn();
    const { rerender } = render(
      <OutdoorDesignResultCard
        model={base({ selection: { count: 12, labels: ["宴席 1 桌"], detached: false } })}
        actions={{ onClearSelection, onLocateSelection }}
      />,
    );
    expect(screen.getByText(/已选 12 件：宴席 1 桌/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "清除引用" }));
    expect(onClearSelection).toHaveBeenCalled();

    rerender(
      <OutdoorDesignResultCard
        model={base({ selection: { count: 12, labels: [], detached: true } })}
        actions={{ onClearSelection, onLocateSelection }}
      />,
    );
    expect(screen.getByText("已清除引用，下一句不会改这组")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "重新取回" }));
    expect(onLocateSelection).toHaveBeenCalled();
  });

  it("已应用时给出本次变化与唯一的撤销入口", () => {
    const onUndo = vi.fn();
    render(
      <OutdoorDesignResultCard
        model={base({ change: { headline: "新增 66 件、移动 0 件", details: ["新增 6 张宴席圆桌"] } })}
        actions={{ onUndo }}
      />,
    );
    expect(screen.getByText("新增 66 件、移动 0 件")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "撤销这次" }));
    expect(onUndo).toHaveBeenCalledTimes(1);
  });

  it("撤销后不再给撤销入口，状态写明已撤销", () => {
    const onUndo = vi.fn();
    render(
      <OutdoorDesignResultCard
        model={base({ state: "reverted", change: { headline: "删除 135 件", details: [] } })}
        actions={{ onUndo }}
      />,
    );
    expect(screen.getByText("已撤销 · 回到上一版")).toBeTruthy();
    // 撤完就没有第二次撤销可点了：不留一个只会报「没有可撤销的这次应用」的按钮。
    expect(screen.queryByRole("button", { name: "撤销这次" })).toBeNull();
    expect(screen.getByText("删除 135 件")).toBeTruthy();
  });

  it("严格档待确认时只给一次确认，不直接声称已写入", () => {
    const onConfirmPending = vi.fn();
    const onUndo = vi.fn();
    render(
      <OutdoorDesignResultCard
        model={base({
          state: "proposal",
          pending: { why: "严格档：这次改动要先确认。" },
          change: { headline: "移动 3 件", details: [] },
        })}
        actions={{ onConfirmPending, onUndo }}
      />,
    );
    expect(screen.getByText("尚未写入画布")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "撤销这次" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "确认应用" }));
    expect(onConfirmPending).toHaveBeenCalledTimes(1);
  });

  it("没有通道接上的分区按分区名列出，并写明现场可达性仍未核对", () => {
    render(
      <OutdoorDesignResultCard
        model={base({ summary: summary({ unreachableZones: ["仪式观礼区", "后勤备物区"] }) })}
      />,
    );
    expect(screen.getByText(/这些分区还没有通道接上/)).toBeTruthy();
    expect(screen.getByText("仪式观礼区")).toBeTruthy();
    expect(screen.getByText("后勤备物区")).toBeTruthy();
    // 只报「草案内部没接通」，不能滑向现场安结论。
    expect(screen.getByText(/现场可达性仍未核对/)).toBeTruthy();
  });

  it("应用前就画出真实几何，点色块看面积，点动线看长度，不碰画布", () => {
    const onLocateZone = vi.fn();
    render(<OutdoorDesignResultCard model={base({
      state: "proposal",
      summary: summary({ preview: { ...preview(0), routeObstacles: [[{ x: 12, y: 8 }, { x: 20, y: 8 }, { x: 12, y: 12 }]] } }),
    })} actions={{ onLocateZone }} />);
    expect(screen.getByRole("region", { name: "方案平面预览" })).toBeTruthy();
    expect(screen.getByTestId("design-map-obstacle")).toBeTruthy();
    expect(screen.getByText("已知障碍")).toBeTruthy();
    fireEvent.click(screen.getByTestId("design-map-zone-zone-ceremony"));
    expect(screen.getByText("200 ㎡ · 60 件")).toBeTruthy();
    expect(onLocateZone).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "在画布定位" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "查看动线：宾客入场" }));
    expect(screen.getByText("人行 · 50 m")).toBeTruthy();
    expect(screen.queryByText("200 ㎡ · 60 件")).toBeNull();
  });

  it("切换候选在同一比例看各自的几何和检查结果，直到采用都不动主画布", () => {
    const onLocateZone = vi.fn();
    const onAdoptCandidate = vi.fn();
    const model = (activeId: string) => base({
      summary: summary({ preview: preview(0) }),
      compare: { activeId, candidates: [
        { id: "A", label: "仪式优先", seats: "", tradeoff: "A", summary: summary({ preview: preview(0) }) },
        { id: "B", label: "宴席优先", seats: "", tradeoff: "B", summary: summary({ preview: preview(15), issues: ["占用通道 1 件"] }) },
      ] },
    });
    const actions = { onLocateZone, onAdoptCandidate };
    const { rerender } = render(<OutdoorDesignResultCard model={model("A")} actions={actions} />);
    expect(screen.queryByText("已知障碍")).toBeNull();
    const boundary = screen.getByTestId("design-map-boundary").getAttribute("points");
    const zone = screen.getByTestId("design-map-zone-zone-ceremony").getAttribute("points");
    rerender(<OutdoorDesignResultCard model={model("B")} actions={actions} />);
    expect(screen.getByTestId("design-map-boundary").getAttribute("points")).toBe(boundary);
    expect(screen.getByTestId("design-map-zone-zone-ceremony").getAttribute("points")).not.toBe(zone);
    expect(screen.getByText("占用通道 1 件")).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "采用这一版" }).disabled).toBe(true);
    expect(onLocateZone).not.toHaveBeenCalled();
    expect(onAdoptCandidate).not.toHaveBeenCalled();
  });

  it("只有已应用版提供画布定位，撤销后不展示旧平面", () => {
    const onLocateZone = vi.fn();
    const actions = { onLocateZone };
    const model = base({ summary: summary({ preview: preview(0) }) });
    const { rerender } = render(<OutdoorDesignResultCard model={model} actions={actions} />);
    fireEvent.click(screen.getByRole("button", { name: "查看分区：仪式区" }));
    fireEvent.click(screen.getByRole("button", { name: "在画布定位" }));
    expect(onLocateZone).toHaveBeenCalledWith("zone-ceremony");
    rerender(<OutdoorDesignResultCard model={{ ...model, state: "reverted" }} actions={actions} />);
    expect(screen.queryByRole("region", { name: "方案平面预览" })).toBeNull();
    expect(screen.queryByRole("button", { name: "在画布定位" })).toBeNull();
  });

  it("候选 A/B 各显示与当前画布的变更项数与分项", () => {
    render(
      <OutdoorDesignResultCard
        model={base({
          compare: {
            activeId: "A",
            candidates: [
              { id: "A", label: "仪式优先", seats: "观礼 60 · 宴席 60", tradeoff: "通道更宽", diff: { added: 132, removed: 0, changed: 0 } },
              { id: "B", label: "宴席优先", seats: "观礼 60 · 宴席 60", tradeoff: "备桌更多", diff: { added: 130, removed: 2, changed: 0 } },
            ],
          },
        })}
      />,
    );
    expect(screen.getByText(/新增 132/)).toBeTruthy();
    expect(screen.getByText(/共 132 项/)).toBeTruthy();
  });

  it("候选 A/B 同视图对比：切换只看不写，采用是唯一主动作", () => {
    const onSelectCandidate = vi.fn();
    const onAdoptCandidate = vi.fn();
    const onCloseCompare = vi.fn();
    render(
      <OutdoorDesignResultCard
        model={base({
          compare: {
            activeId: "A",
            candidates: [
              { id: "A", label: "仪式优先", seats: "观礼 60 · 宴席 60", tradeoff: "通道更宽" },
              { id: "B", label: "宴席优先", seats: "观礼 60 · 宴席 60", tradeoff: "备桌更多" },
            ],
          },
          compareNote: "画布已改动，这一版候选不再覆盖你的修改。",
        })}
        actions={{ onSelectCandidate, onAdoptCandidate, onCloseCompare }}
      />,
    );
    fireEvent.click(screen.getByRole("tab", { name: /B · 宴席优先/ }));
    expect(onSelectCandidate).toHaveBeenCalledWith("B");
    expect(onAdoptCandidate).not.toHaveBeenCalled();
    expect(screen.getByText("画布已改动，这一版候选不再覆盖你的修改。")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "采用这一版" }));
    expect(onAdoptCandidate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "结束比较" }));
    expect(onCloseCompare).toHaveBeenCalledTimes(1);
  });
});
