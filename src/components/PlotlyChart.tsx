import { useEffect, useMemo, useRef, useState } from 'react';
import Plotly from 'plotly.js-dist-min';
import type { Config, Data, Layout } from 'plotly.js';

interface PlotlyChartProps {
  data: Data[];
  layout: Partial<Layout>;
  className?: string;
  height?: number;
}

const DARK_COLOR_MAP: Record<string, string> = {
  '#0284c7': '#22D3EE',
  '#2563eb': '#22D3EE',
  '#1d4ed8': '#38BDF8',
  '#3b82f6': '#38BDF8',
  '#0ea5e9': '#38BDF8',
  '#7c3aed': '#A78BFA',
  '#6d28d9': '#A78BFA',
  '#4f46e5': '#818CF8',
  '#8b5cf6': '#C4B5FD',
  '#ea580c': '#F59E0B',
  '#d97706': '#FBBF24',
  '#c2410c': '#FB923C',
  '#059669': '#34D399',
  '#10b981': '#34D399',
  '#047857': '#34D399',
  '#16a34a': '#4ADE80',
  '#0d9488': '#2DD4BF',
  '#0e7490': '#38BDF8',
  '#0891b2': '#22D3EE',
  '#dc2626': '#F87171',
  '#ef4444': '#F87171',
  '#e11d48': '#FB7185',
  '#db2777': '#F472B6',
  '#475569': '#94A3B8',
  '#334155': '#CBD5E1',
  '#64748b': '#94A3B8',
  '#0f172a': '#E2E8F0',
  '#94a3b8': '#64748B',
};

const DARK_FILL_MAP: Record<string, string> = {
  'rgba(124, 58, 237, 0.10)': 'rgba(167, 139, 250, 0.16)',
  'rgba(2, 132, 199, 0.10)': 'rgba(34, 211, 238, 0.16)',
  'rgba(37, 99, 235, 0.10)': 'rgba(34, 211, 238, 0.16)',
  'rgba(234, 88, 12, 0.10)': 'rgba(245, 158, 11, 0.16)',
  'rgba(220, 38, 38, 0.08)': 'rgba(248, 113, 113, 0.14)',
  'rgba(5, 150, 105, 0.10)': 'rgba(52, 211, 153, 0.16)',
  'rgba(13, 148, 136, 0.10)': 'rgba(45, 212, 191, 0.16)',
  'rgba(14, 116, 144, 0.12)': 'rgba(56, 189, 248, 0.18)',
};

function mapColorForTheme(color: unknown, isDark: boolean): unknown {
  if (!isDark || typeof color !== 'string') return color;
  const normalized = color.trim().toLowerCase();
  if (DARK_COLOR_MAP[normalized]) return DARK_COLOR_MAP[normalized];
  if (DARK_FILL_MAP[color.trim()]) return DARK_FILL_MAP[color.trim()];
  return color;
}

function adaptTracesForTheme(traces: Data[], isDark: boolean): Data[] {
  if (!isDark) return traces;
  return traces.map((trace) => {
    const t = { ...trace } as Record<string, unknown>;
    if (t.line && typeof t.line === 'object') {
      const line = { ...(t.line as Record<string, unknown>) };
      if (line.color) line.color = mapColorForTheme(line.color, true);
      t.line = line;
    }
    if (t.marker && typeof t.marker === 'object') {
      const marker = { ...(t.marker as Record<string, unknown>) };
      if (typeof marker.color === 'string') {
        marker.color = mapColorForTheme(marker.color, true);
      } else if (Array.isArray(marker.color)) {
        marker.color = marker.color.map((c) => mapColorForTheme(c, true));
      }
      if (marker.line && typeof marker.line === 'object') {
        const mLine = { ...(marker.line as Record<string, unknown>) };
        if (mLine.color) mLine.color = mapColorForTheme(mLine.color, true);
        marker.line = mLine;
      }
      t.marker = marker;
    }
    if (typeof t.fillcolor === 'string') {
      t.fillcolor = mapColorForTheme(t.fillcolor, true);
    }
    return t as Data;
  });
}

export function PlotlyChart({
  data,
  layout,
  className = '',
  height = 340,
}: PlotlyChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined' && document.documentElement.classList.contains('dark'),
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const syncTheme = () => setIsDark(root.classList.contains('dark'));
    syncTheme();

    const observer = new MutationObserver(syncTheme);
    observer.observe(root, { attributes: true, attributeFilter: ['class'] });
    return () => observer.disconnect();
  }, []);

  const themedData = useMemo(() => adaptTracesForTheme(data, isDark), [data, isDark]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const titleObj =
      typeof layout.title === 'object' && layout.title !== null ? layout.title : {};

    const palette = isDark
      ? {
          paperBg: '#131C2E',
          plotBg: '#0F172A',
          bodyText: '#94A3B8',
          titleText: '#F1F5F9',
          tickText: '#94A3B8',
          gridColor: 'rgba(148, 163, 184, 0.12)',
          zeroColor: 'rgba(148, 163, 184, 0.28)',
          lineColor: 'rgba(148, 163, 184, 0.22)',
          legendBg: 'rgba(19, 28, 46, 0.88)',
          legendBorder: 'rgba(148, 163, 184, 0.16)',
          legendText: '#CBD5E1',
          hoverBg: '#162033',
          hoverBorder: '#38BDF8',
          hoverText: '#F1F5F9',
        }
      : {
          paperBg: '#FFFFFF',
          plotBg: '#FAFBFD',
          bodyText: '#475569',
          titleText: '#0F172A',
          tickText: '#475569',
          gridColor: 'rgba(15, 23, 42, 0.07)',
          zeroColor: 'rgba(15, 23, 42, 0.18)',
          lineColor: 'rgba(15, 23, 42, 0.14)',
          legendBg: 'rgba(255, 255, 255, 0.90)',
          legendBorder: 'rgba(15, 23, 42, 0.08)',
          legendText: '#334155',
          hoverBg: '#FFFFFF',
          hoverBorder: '#0284C7',
          hoverText: '#0F172A',
        };

    const themedShapes = Array.isArray(layout.shapes)
      ? layout.shapes.map((shape) => {
          if (!isDark || !shape || typeof shape !== 'object') return shape;
          const s = { ...shape };
          if (s.line && typeof s.line === 'object' && s.line.color) {
            s.line = { ...s.line, color: mapColorForTheme(s.line.color, true) as string };
          }
          if (s.fillcolor) {
            s.fillcolor = mapColorForTheme(s.fillcolor, true) as string;
          }
          return s;
        })
      : layout.shapes;

    const themedAnnotations = Array.isArray(layout.annotations)
      ? layout.annotations.map((ann) => {
          if (!isDark || !ann || typeof ann !== 'object') return ann;
          const a = { ...ann };
          if (a.font && typeof a.font === 'object' && a.font.color) {
            a.font = { ...a.font, color: mapColorForTheme(a.font.color, true) as string };
          }
          if (a.bgcolor) {
            a.bgcolor = '#162033';
          }
          if (a.bordercolor) {
            a.bordercolor = mapColorForTheme(a.bordercolor, true) as string;
          }
          return a;
        })
      : layout.annotations;

    const mergedLayout: Partial<Layout> = {
      autosize: true,
      height,
      paper_bgcolor: palette.paperBg,
      plot_bgcolor: palette.plotBg,
      font: {
        family: 'Plus Jakarta Sans, ui-sans-serif, system-ui, sans-serif',
        size: 12,
        color: palette.bodyText,
      },
      margin: { l: 64, r: 24, t: 44, b: 52 },
      hovermode: 'closest',
      hoverlabel: {
        bgcolor: palette.hoverBg,
        bordercolor: palette.hoverBorder,
        font: {
          family: 'Fira Code, monospace',
          size: 11,
          color: palette.hoverText,
        },
      },
      ...layout,
      shapes: themedShapes,
      annotations: themedAnnotations,
      title: {
        ...titleObj,
        font: {
          family: 'Space Grotesk, ui-sans-serif, system-ui, sans-serif',
          size: 14,
          color: palette.titleText,
          ...(typeof titleObj.font === 'object' && titleObj.font !== null
            ? {
                ...titleObj.font,
                family: 'Space Grotesk, ui-sans-serif, system-ui, sans-serif',
                color: palette.titleText,
              }
            : {}),
        },
        x: 0.01,
        xanchor: 'left',
      },
      xaxis: {
        gridcolor: palette.gridColor,
        zerolinecolor: palette.zeroColor,
        linecolor: palette.lineColor,
        mirror: true,
        tickfont: { family: 'Fira Code, monospace', size: 11, color: palette.tickText },
        title: layout.xaxis?.title,
        ...layout.xaxis,
      },
      yaxis: {
        gridcolor: palette.gridColor,
        zerolinecolor: palette.zeroColor,
        linecolor: palette.lineColor,
        mirror: true,
        tickfont: { family: 'Fira Code, monospace', size: 11, color: palette.tickText },
        title: layout.yaxis?.title,
        ...layout.yaxis,
      },
      legend: {
        orientation: 'h',
        yanchor: 'bottom',
        y: 1.02,
        xanchor: 'right',
        x: 1,
        bgcolor: palette.legendBg,
        bordercolor: palette.legendBorder,
        borderwidth: 1,
        font: { family: 'Plus Jakarta Sans, sans-serif', size: 11, color: palette.legendText },
        ...layout.legend,
      },
    };

    const config: Partial<Config> = {
      responsive: true,
      displaylogo: false,
      modeBarButtonsToRemove: ['select2d', 'lasso2d', 'autoScale2d'],
      scrollZoom: false,
    };

    void Plotly.react(el, themedData, mergedLayout, config);

    const observer = new ResizeObserver(() => {
      if (el) {
        Plotly.Plots.resize(el);
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
    };
  }, [themedData, layout, height, isDark]);

  useEffect(() => {
    const el = containerRef.current;
    return () => {
      if (el) {
        Plotly.purge(el);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      className={`w-full overflow-hidden rounded-xl border border-slate-900/10 bg-white shadow-[0_0_16px_rgba(14,165,233,0.08),var(--card-shadow)] dark:border-sky-400/20 dark:bg-[#131C2E] dark:shadow-[0_0_20px_rgba(56,189,248,0.12),var(--card-shadow)] transition-colors duration-200 ${className}`}
      style={{ minHeight: height }}
    />
  );
}
