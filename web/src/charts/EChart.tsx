// ECharts wrapper. Loaded lazily (its own chunk), tree-shaken to the chart types used, SVG
// renderer (crisp text, accessible, small).
import { useEffect, useRef } from "react";
import { BarChart, BoxplotChart, HeatmapChart, LineChart, PieChart, ScatterChart } from "echarts/charts";
import {
  AriaComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapComponent,
} from "echarts/components";
import * as echarts from "echarts/core";
import { SVGRenderer } from "echarts/renderers";
import type { Option } from "./options";

echarts.use([
  BarChart,
  BoxplotChart,
  HeatmapChart,
  LineChart,
  PieChart,
  ScatterChart,
  AriaComponent,
  GridComponent,
  LegendComponent,
  MarkLineComponent,
  TooltipComponent,
  VisualMapComponent,
  SVGRenderer,
]);

export interface EChartProps {
  option: Option;
  height: number;
  label: string;
  onCategoryClick?: (index: number) => void;
}

export default function EChart({ option, height, label, onCategoryClick }: EChartProps) {
  const el = useRef<HTMLDivElement>(null);
  const chart = useRef<echarts.ECharts | null>(null);
  const clickRef = useRef(onCategoryClick);
  clickRef.current = onCategoryClick;

  useEffect(() => {
    if (!el.current) return;
    const c = echarts.init(el.current, undefined, { renderer: "svg" });
    chart.current = c;
    c.on("click", (p: { dataIndex?: number; componentType?: string; seriesType?: string }) => {
      if (p.componentType === "series" && typeof p.dataIndex === "number" && p.seriesType !== "scatter") {
        clickRef.current?.(p.dataIndex);
      }
    });
    const ro = new ResizeObserver(() => c.resize());
    ro.observe(el.current);
    return () => {
      ro.disconnect();
      c.dispose();
      chart.current = null;
    };
  }, []);

  useEffect(() => {
    chart.current?.setOption(option, { notMerge: true });
  }, [option]);

  return (
    <div
      ref={el}
      role="img"
      aria-label={label}
      className={onCategoryClick ? "w-full cursor-pointer" : "w-full"}
      style={{ height, overflow: "hidden" }}
      data-testid="echart"
    />
  );
}
