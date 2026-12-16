import { useMemo } from 'react';
import {
  Activity,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  FlaskConical,
  Link2,
  Lock,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Waves,
} from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { PlotlyChart } from './PlotlyChart';
import type { DsbRfAnalysisResult } from '../dsp/dsbRfAnalysis';

export type DsbQuickJumpTarget =
  | 'tx-spectrum'
  | 'channel-rx'
  | 'carrier-recovery'
  | 'all-plots'
  | 'bottom-experiments'
  | 'bottom-theory'
  | 'bottom-tests';

function fmtWatts(w: number): string {
  if (!Number.isFinite(w) || w <= 0) return '0.000 W';
  if (w >= 1) return `${w.toFixed(4)} W`;
  if (w >= 1e-3) return `${(w * 1e3).toFixed(3)} mW`;
  if (w >= 1e-6) return `${(w * 1e6).toFixed(3)} µW`;
  return `${w.toExponential(3)} W`;
}

function fmtHz(hz: number): string {
  if (!Number.isFinite(hz)) return '—';
  if (Math.abs(hz) >= 1e6) return `${(hz / 1e6).toFixed(3)} MHz`;
  if (Math.abs(hz) >= 1e3) return `${(hz / 1e3).toFixed(2)} kHz`;
  return `${hz.toFixed(1)} Hz`;
}

function fmtSignedDb(val: number, decimals = 2): string {
  if (!Number.isFinite(val)) return 'Clean (∞)';
  return `${val >= 0 ? '+' : ''}${val.toFixed(decimals)} dB`;
}

export function DsbRfAnalysisPanel({
  result,
  onJumpToSection,
}: {
  result: DsbRfAnalysisResult;
  onJumpToSection: (target: DsbQuickJumpTarget) => void;
}) {
  const { linkBudget: lb, noiseFigure: nf } = result;

  const cascadePlotData: Data[] = useMemo(() => {
    const x = lb.cascade.map((pt) => pt.shortLabel);
    const y = lb.cascade.map((pt) => pt.powerDbm);
    const colors = lb.cascade.map((pt) =>
      pt.kind === 'source'
        ? '#0284C7'
        : pt.kind === 'gain'
          ? '#059669'
          : pt.kind === 'loss'
            ? '#EA580C'
            : pt.kind === 'noise'
              ? '#DC2626'
              : '#7C3AED'
    );
    return [
      {
        type: 'bar',
        x,
        y,
        marker: { color: colors },
        text: lb.cascade.map((pt) => `${pt.powerDbm.toFixed(1)} dBm`),
        textposition: 'outside',
        hovertemplate: '%{x}<br>Level: %{y:.2f} dBm<extra></extra>',
        name: 'Power Level (dBm)',
      },
    ];
  }, [lb.cascade]);

  const cascadePlotLayout: Partial<Layout> = useMemo(
    () => ({
      title: {
        text: 'Signal & Noise Power Along Existing DSB-SC Chain (dBm)',
        font: { size: 12 },
      },
      xaxis: { title: { text: 'Simulation Stage' } },
      yaxis: { title: { text: 'Power (dBm)' }, zeroline: true },
      margin: { t: 40, r: 20, b: 48, l: 60 },
      showlegend: false,
    }),
    []
  );

  const nfStagePlotData: Data[] = useMemo(() => {
    const x = nf.stages.map((st) => `${st.index}. ${st.stageName.split(' ')[0]}`);
    return [
      {
        type: 'scatter',
        mode: 'lines+markers',
        x,
        y: nf.stages.map((st) => st.cumNoiseFigureDb),
        name: 'Cumulative Noise Figure (dB)',
        line: { color: '#0284C7', width: 2.5 },
        marker: { size: 8, color: '#0284C7' },
        hovertemplate: '%{x}<br>Cumulative NF: %{y:.2f} dB<extra></extra>',
      },
      {
        type: 'bar',
        x,
        y: nf.stages.map((st) => st.contributionPct),
        name: 'Friis Excess Noise Share (%)',
        yaxis: 'y2',
        marker: { color: 'rgba(234, 88, 12, 0.55)' },
        hovertemplate: '%{x}<br>Friis Share: %{y:.1f}%<extra></extra>',
      },
    ];
  }, [nf.stages]);

  const nfStagePlotLayout: Partial<Layout> = useMemo(
    () => ({
      title: {
        text: 'Cumulative Noise Figure (dB) & Friis Noise Share (%) by Stage',
        font: { size: 12 },
      },
      xaxis: { title: { text: 'Existing DSB-SC Processing Stage' } },
      yaxis: { title: { text: 'Cumulative NF (dB)' }, rangemode: 'tozero' },
      yaxis2: {
        title: { text: 'Noise Share (%)' },
        overlaying: 'y',
        side: 'right',
        range: [0, 105],
        showgrid: false,
      },
      legend: { orientation: 'h', y: -0.24 },
      margin: { t: 40, r: 58, b: 68, l: 58 },
    }),
    []
  );

  const marginBadgeClass =
    lb.marginStatus === 'Acceptable'
      ? 'border-emerald-200 dark:border-emerald-400/35 bg-emerald-50 dark:bg-emerald-500/14 text-emerald-800 dark:text-emerald-300'
      : lb.marginStatus === 'Marginal'
        ? 'border-amber-200 dark:border-amber-400/35 bg-amber-50 dark:bg-amber-500/14 text-amber-800 dark:text-amber-300'
        : 'border-rose-200 dark:border-rose-400/35 bg-rose-50 dark:bg-rose-500/14 text-rose-800 dark:text-rose-300';

  return (
    <div className="space-y-6">
      {/* ===================================================================== */}
      {/* 0. TOP SUMMARY & QUICK-NAVIGATION PANEL                               */}
      {/* ===================================================================== */}
      <section className="stage-panel-receiver rounded-xl border p-5 shadow-[var(--card-shadow)] space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-3xl">
            <div className="inline-flex items-center gap-2 rounded-full stage-badge-receiver px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider">
              <Radio className="h-3.5 w-3.5" />
              <span>DSB-SC Link Budget &amp; Noise Figure Analysis</span>
            </div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              System Performance Summary Derived Directly from Active DSB-SC Simulation
            </h2>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Every quantity below updates live from the existing DSB-SC simulation blocks—no extra physical hardware or duplicate controls are invented. Transmitted suppressed-carrier power across both sidebands (B = 2W = {fmtHz(lb.dsbBandwidthHz)}), channel gains/losses/impairments, coherent product mixer settings, low-pass filtering, AGC scaling, and Costas Loop carrier tracking flow straight into the Link Budget and Noise Figure sections below.
            </p>
          </div>

          <div
            className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold font-mono tabular-nums ${marginBadgeClass}`}
          >
            {lb.marginStatus === 'Acceptable' ? (
              <ShieldCheck className="h-4 w-4" />
            ) : (
              <ShieldAlert className="h-4 w-4" />
            )}
            <span>
              {lb.marginStatus} · Margin {lb.linkMarginDb >= 0 ? '+' : ''}
              {lb.linkMarginDb.toFixed(2)} dB
            </span>
          </div>
        </div>

        {/* Plain-Language Live Snapshot Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg border border-sky-200/70 dark:border-sky-400/20 bg-sky-50/50 dark:bg-sky-500/8 p-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Transmitted DSB-SC Signal
            </div>
            <div className="mt-1 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {fmtWatts(lb.txPowerW)}
            </div>
            <div className="font-mono text-[11px] text-sky-700 dark:text-sky-300 tabular-nums">
              {lb.txPowerDbm.toFixed(2)} dBm (Supp {lb.carrierSuppressionDb.toFixed(0)} dB)
            </div>
          </div>

          <div className="rounded-lg border border-amber-200/70 dark:border-amber-400/20 bg-amber-50/50 dark:bg-amber-500/8 p-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Channel Gain / Loss
            </div>
            <div className="mt-1 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {fmtSignedDb(lb.netChannelGainDb)}
            </div>
            <div className="font-mono text-[11px] text-amber-700 dark:text-amber-300 tabular-nums">
              {lb.channelMode === 'ideal' ? 'Ideal Lossless' : `Gain ${lb.effectiveChannelGainLinear.toFixed(2)}×`}
            </div>
          </div>

          <div className="rounded-lg border border-sky-200/70 dark:border-sky-400/20 bg-sky-50/50 dark:bg-sky-500/8 p-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Received Signal
            </div>
            <div className="mt-1 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {fmtWatts(lb.rxSignalPowerW)}
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {lb.rxSignalPowerDbm.toFixed(2)} dBm
            </div>
          </div>

          <div className="rounded-lg border border-emerald-200/70 dark:border-emerald-400/20 bg-emerald-50/50 dark:bg-emerald-500/8 p-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Occupied Bandwidth
            </div>
            <div className="mt-1 font-mono text-sm font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
              {fmtHz(lb.dsbBandwidthHz)}
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              2W symmetric around fc
            </div>
          </div>

          <div className="rounded-lg border border-indigo-200/70 dark:border-indigo-400/20 bg-indigo-50/50 dark:bg-indigo-500/8 p-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Cascaded Noise Figure
            </div>
            <div className="mt-1 font-mono text-sm font-bold text-indigo-700 dark:text-indigo-300 tabular-nums">
              {nf.totalNoiseFigureDb.toFixed(2)} dB
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Factor F = {nf.totalNoiseFactor.toFixed(3)}
            </div>
          </div>

          <div className="rounded-lg border border-emerald-200/70 dark:border-emerald-400/20 bg-emerald-50/50 dark:bg-emerald-500/8 p-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Recovered Message
            </div>
            <div className="mt-1 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {nf.simRecoveredSnrDb.toFixed(2)} dB
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Coh ρ = {nf.simCorrelation.toFixed(3)} · Costas {nf.costasLockStatus}
            </div>
          </div>
        </div>

        {/* Quick-Navigation Bar to Existing DSB-SC Stages & Reference Sections */}
        <div className="border-t border-slate-200/80 dark:border-slate-700/60 pt-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Quick Jump to Existing DSB-SC Stages &amp; Reference Sections:
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onJumpToSection('tx-spectrum')}
              className="inline-flex items-center gap-1.5 rounded-md border border-sky-200/80 dark:border-sky-500/30 bg-sky-50/70 dark:bg-[#162033] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500 hover:text-sky-700 dark:hover:text-sky-300 transition-all cursor-pointer"
            >
              <Radio className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              <span>Transmitter &amp; Spectrum</span>
              <ArrowRight className="h-3 w-3 opacity-60" />
            </button>

            <button
              type="button"
              onClick={() => onJumpToSection('channel-rx')}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/70 dark:bg-[#162033] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-amber-500 hover:text-amber-700 dark:hover:text-amber-300 transition-all cursor-pointer"
            >
              <Waves className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span>Channel &amp; Received Signal</span>
              <ArrowRight className="h-3 w-3 opacity-60" />
            </button>

            <button
              type="button"
              onClick={() => onJumpToSection('carrier-recovery')}
              className="inline-flex items-center gap-1.5 rounded-md border border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/70 dark:bg-[#162033] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-500 hover:text-indigo-700 dark:hover:text-indigo-300 transition-all cursor-pointer"
            >
              <Lock className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>Costas Carrier Recovery</span>
              <ArrowRight className="h-3 w-3 opacity-60" />
            </button>

            <button
              type="button"
              onClick={() => onJumpToSection('all-plots')}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-[#162033] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-300 transition-all cursor-pointer"
            >
              <Activity className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Coherent Receiver &amp; Plots</span>
              <ArrowRight className="h-3 w-3 opacity-60" />
            </button>

            <button
              type="button"
              onClick={() => onJumpToSection('bottom-experiments')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500 hover:text-sky-700 dark:hover:text-sky-300 transition-all cursor-pointer"
            >
              <FlaskConical className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span>Guided Experiments</span>
              <ArrowRight className="h-3 w-3 opacity-60" />
            </button>

            <button
              type="button"
              onClick={() => onJumpToSection('bottom-theory')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500 hover:text-sky-700 dark:hover:text-sky-300 transition-all cursor-pointer"
            >
              <BookOpen className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>Block Diagrams &amp; Equations</span>
              <ArrowRight className="h-3 w-3 opacity-60" />
            </button>

            <button
              type="button"
              onClick={() => onJumpToSection('bottom-tests')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500 hover:text-sky-700 dark:hover:text-sky-300 transition-all cursor-pointer"
            >
              <ClipboardCheck className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
              <span>Verification Suite</span>
              <ArrowRight className="h-3 w-3 opacity-60" />
            </button>
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* 1. LINK BUDGET SECTION                                                */}
      {/* ===================================================================== */}
      <section className="stage-panel-tx rounded-xl border p-5 shadow-[var(--card-shadow)] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 dark:border-slate-700/60 pb-3">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full stage-badge-tx px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider">
              <Link2 className="h-3.5 w-3.5" />
              <span>Section 1 · Link Budget</span>
            </div>
            <h3 className="mt-1 text-base font-bold text-slate-900 dark:text-slate-100">
              Step-by-Step Power, Bandwidth, Noise &amp; Link Margin Account
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Adjust parameters directly in the Transmitter, Channel, or Receiver tabs to update every stage below.
            </p>
          </div>
          <div className="rounded-full border border-sky-200/80 dark:border-sky-400/30 bg-sky-50/80 dark:bg-[#162033] px-3.5 py-1.5 font-mono text-[11px] font-medium text-slate-700 dark:text-sky-200 tabular-nums">
            {lb.messageWaveform} · fc = {fmtHz(lb.carrierFreqHz)} · Ac = {lb.carrierAmplitudeV.toFixed(2)} V · K_tx = {lb.txTotalGainLinear.toFixed(2)}×
          </div>
        </div>

        {/* Step-by-Step Link Budget Table */}
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white/80 dark:bg-[#0F172A]/60">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/90 dark:bg-[#162033] text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              <tr>
                <th className="px-3.5 py-2.5">Link Budget Item</th>
                <th className="px-3.5 py-2.5">How Calculated from Simulation</th>
                <th className="px-3.5 py-2.5 text-right">Value</th>
                <th className="px-3.5 py-2.5 text-right">dB / Equivalent</th>
                <th className="px-3.5 py-2.5">Engineering Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-700/60">
              {lb.rows.map((row) => (
                <tr
                  key={row.id}
                  className="hover:bg-sky-50/40 dark:hover:bg-[#162033]/55 transition-colors"
                >
                  <td className="px-3.5 py-2.5 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {row.parameter}
                  </td>
                  <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-300">
                    {row.howCalculated}
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums whitespace-nowrap">
                    {row.valueDisplay}
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono text-sky-700 dark:text-sky-300 tabular-nums whitespace-nowrap">
                    {row.secondaryDisplay}
                  </td>
                  <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-400">{row.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Channel Impairment Breakdown Strip (active simulation measurements) */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-sky-200/70 dark:border-sky-400/20 bg-white/70 dark:bg-[#162033]/70 p-3 text-xs space-y-1">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              Suppressed-Carrier &amp; Sideband Balance
            </div>
            <div className="font-mono text-sky-700 dark:text-sky-300 tabular-nums">
              Carrier Suppression: {lb.carrierSuppressionDb.toFixed(1)} dB
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              LSB: {lb.lsbPeakV.toFixed(2)} V · USB: {lb.usbPeakV.toFixed(2)} V
            </div>
          </div>

          <div className="rounded-lg border border-amber-200/70 dark:border-amber-400/20 bg-white/70 dark:bg-[#162033]/70 p-3 text-xs space-y-1">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              Channel Selectivity &amp; Phase/Drift
            </div>
            <div className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
              BW Limit: {lb.channelBandwidthEnabled ? fmtHz(lb.channelBandwidthHz) : 'Bypassed'} · Tilt/Notch:{' '}
              {lb.channelFreqSelectiveEnabled
                ? `${lb.channelTiltDb.toFixed(1)} / -${lb.channelNotchDepthDb.toFixed(1)} dB`
                : 'Flat'}
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Phase shift: {lb.channelPhaseDisturbanceDeg.toFixed(1)}° · Freq drift: {lb.channelFreqOffsetHz.toFixed(1)} Hz
            </div>
          </div>

          <div className="rounded-lg border border-amber-200/70 dark:border-amber-400/20 bg-white/70 dark:bg-[#162033]/70 p-3 text-xs space-y-1">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              Active Channel Noise &amp; Interference
            </div>
            <div className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
              AWGN: {fmtWatts(lb.awgnPowerW)} · Thermal: {fmtWatts(lb.thermalChannelNoisePowerW)}
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Impulse: {fmtWatts(lb.impulseNoisePowerW)} · Interferer: {fmtWatts(lb.interferencePowerW)}
            </div>
          </div>

          <div className="rounded-lg border border-emerald-200/70 dark:border-emerald-400/20 bg-white/70 dark:bg-[#162033]/70 p-3 text-xs space-y-1">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              DSB-SC Thermal Reference Floor (2W)
            </div>
            <div className="font-mono text-emerald-700 dark:text-emerald-300 tabular-nums">
              k·T·(2W): {lb.thermalNoiseDsbDbm.toFixed(2)} dBm
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              T = {lb.referenceTempK.toFixed(0)} K · Baseband k·T·W: {lb.thermalNoiseBasebandDbm.toFixed(2)} dBm
            </div>
          </div>
        </div>

        {/* Power Cascade Chart */}
        <div className="stage-panel-display rounded-lg border p-3">
          <PlotlyChart data={cascadePlotData} layout={cascadePlotLayout} className="h-[260px]" />
        </div>
      </section>

      {/* ===================================================================== */}
      {/* 2. NOISE FIGURE ANALYSIS SECTION                                      */}
      {/* ===================================================================== */}
      <section className="stage-panel-channel rounded-xl border p-5 shadow-[var(--card-shadow)] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 dark:border-slate-700/60 pb-3">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full stage-badge-channel px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider">
              <Activity className="h-3.5 w-3.5" />
              <span>Section 2 · Noise Figure Analysis</span>
            </div>
            <h3 className="mt-1 text-base font-bold text-slate-900 dark:text-slate-100">
              Cascaded Friis Analysis Across Existing DSB-SC Stages &amp; Coherent / Costas Comparison
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Evaluated strictly over existing blocks: Communication Channel → Coherent Product Mixer &amp; Local Oscillator → Baseband Low-Pass Filter → AGC Normalization &amp; Output Gain, alongside Costas Loop tracking performance.
            </p>
          </div>

          <div className="rounded-full border border-indigo-200 dark:border-indigo-400/30 bg-indigo-50 dark:bg-indigo-500/14 px-3.5 py-1.5 font-mono text-xs font-semibold text-indigo-800 dark:text-indigo-300 tabular-nums">
            Total Cascaded NF = {nf.totalNoiseFigureDb.toFixed(2)} dB (F = {nf.totalNoiseFactor.toFixed(3)})
          </div>
        </div>

        {/* Friis Formula Strip */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white/80 dark:bg-[#162033] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="font-mono text-slate-700 dark:text-slate-200">
            Friis Cascade: <span className="font-semibold">F_total = F₁ + (F₂ − 1)/G₁ + (F₃ − 1)/(G₁·G₂) + (F₄ − 1)/(G₁·G₂·G₃)</span> · NF_total = 10·log₁₀(F_total)
          </div>
          <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
            Total Chain Gain: {fmtSignedDb(nf.totalCascadedGainDb)} · Equivalent Noise Temp: {nf.equivalentNoiseTempK.toFixed(0)} K
          </div>
        </div>

        {/* Cascaded Friis Table Across Existing Stages */}
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white/80 dark:bg-[#0F172A]/60">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/90 dark:bg-[#162033] text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              <tr>
                <th className="px-3.5 py-2.5">Signal-Processing Stage</th>
                <th className="px-3.5 py-2.5">Active Simulation Parameters</th>
                <th className="px-3.5 py-2.5 text-right">Stage Gain</th>
                <th className="px-3.5 py-2.5 text-right">Noise Factor / NF</th>
                <th className="px-3.5 py-2.5 text-right">Cumulative Gain</th>
                <th className="px-3.5 py-2.5 text-right">Friis Term (Share)</th>
                <th className="px-3.5 py-2.5 text-right">Cumulative NF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-700/60">
              {nf.stages.map((st) => (
                <tr
                  key={st.id}
                  className="hover:bg-amber-50/35 dark:hover:bg-[#162033]/55 transition-colors"
                >
                  <td className="px-3.5 py-2.5">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {st.index}. {st.stageName}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {st.stageNotes}
                    </div>
                  </td>
                  <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {st.existingParameters}
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {fmtSignedDb(st.gainDb)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {st.gainLinear.toFixed(3)}×
                    </div>
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {st.noiseFigureDb.toFixed(2)} dB
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      F = {st.noiseFactor.toFixed(3)}
                    </div>
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                    {fmtSignedDb(st.cumGainAfterDb)}
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                    <div className="text-slate-900 dark:text-slate-100">
                      {st.friisTerm.toFixed(3)}
                    </div>
                    <div className="text-[11px] text-amber-700 dark:text-amber-300">
                      {st.contributionPct.toFixed(1)}%
                    </div>
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-sky-700 dark:text-sky-300 tabular-nums whitespace-nowrap">
                    {st.cumNoiseFigureDb.toFixed(2)} dB
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Simulation SNR & Recovery Comparison Table + Friis Chart */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-7 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white/80 dark:bg-[#0F172A]/60">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/90 dark:bg-[#162033] text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="px-3.5 py-2.5">SNR &amp; Demodulation Comparison Metric</th>
                  <th className="px-3.5 py-2.5 text-right">Measured / Derived</th>
                  <th className="px-3.5 py-2.5">Simulation Context</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-700/60">
                <tr>
                  <td className="px-3.5 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                    Channel Signal-to-Noise Ratio
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {nf.simNoiseActive ? `${nf.simChannelSnrDb.toFixed(2)} dB` : 'Noise-Free (Clean)'}
                  </td>
                  <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-400">
                    {nf.simNoiseActive
                      ? 'Measured directly at channel output (received DSB-SC signal vs. active noise)'
                      : `Thermal reference input SNR = ${nf.thermalReferenceInputSnrDb.toFixed(2)} dB across 2W at ${nf.referenceTempK.toFixed(0)} K`}
                  </td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                    Receiver Cascaded Noise Figure Penalty
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
                    {nf.receiverOnlyNfDb.toFixed(2)} dB
                  </td>
                  <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-400">
                    {nf.lpfTypeLabel} (Order {nf.lpfOrder}) noise BW {fmtHz(nf.effectiveLpfNoiseBwHz)} ({nf.lpfExcessNoiseBwRatio.toFixed(2)}× W) + phase mismatch {nf.phaseFadePenaltyDb.toFixed(2)} dB
                  </td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                    Predicted Post-Receiver Output SNR
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-sky-700 dark:text-sky-300 tabular-nums">
                    {nf.predictedOutputSnrDb.toFixed(2)} dB
                  </td>
                  <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-400">
                    Reflects coherent sideband combining (+3 dB vs 2W channel noise), LPF bandwidth ratio, and LO phase scale
                  </td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                    Actual Coherent Detector Output SNR
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                    {nf.simRecoveredSnrDb.toFixed(2)} dB
                  </td>
                  <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-400">
                    Recovered message power {fmtWatts(nf.simRecoveredPowerW)} ({nf.simRecoveredPowerDbm.toFixed(2)} dBm)
                  </td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                    Coherent Correlation &amp; Waveform Error
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    ρ = {nf.simCorrelation.toFixed(4)} · RMSE = {nf.simRmseV.toFixed(4)} V
                  </td>
                  <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-400">
                    MSE = {nf.simMseV2.toExponential(2)} V² · Recovery lag {nf.simRecoveryDelayMs.toFixed(2)} ms
                  </td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                    LO Phase Mismatch (cos φ) &amp; Frequency Offset
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    φ_eff = {nf.effectivePhaseMismatchDeg.toFixed(1)}° · Δf = {nf.loFreqOffsetHz.toFixed(1)} Hz
                  </td>
                  <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-400">
                    Amplitude factor cos(φ) = {nf.phaseScaleCosPhi.toFixed(4)}{nf.isQuadratureNull ? ' (Quadrature Null!)' : ''} · Δf ≠ 0 produces slow cos(2πΔft) envelope beating
                  </td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2.5 font-medium text-slate-900 dark:text-slate-100">
                    Closed-Loop Costas Carrier Recovery Branch
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono text-indigo-700 dark:text-indigo-300 tabular-nums">
                    {nf.costasLockStatus} · {nf.costasSnrDb.toFixed(2)} dB
                  </td>
                  <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-400">
                    Costas ρ = {nf.costasCorrelation.toFixed(4)} · Residual Δf = {nf.costasResidualFreqErrHz.toFixed(2)} Hz · Polarity {nf.costasPhasePolarityDeg}°
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="lg:col-span-5 stage-panel-display rounded-lg border p-3 flex flex-col justify-between">
            <PlotlyChart data={nfStagePlotData} layout={nfStagePlotLayout} className="h-[300px]" />
            <div className="mt-2 flex items-start gap-2 rounded-md bg-slate-50/90 dark:bg-[#162033] px-3 py-2 text-[11px] text-slate-600 dark:text-slate-400">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <span>
                In DSB-SC, coherent product mixing combines both symmetric sidebands constructively, while any static LO phase offset scales recovered amplitude by cos(φ) = {nf.phaseScaleCosPhi.toFixed(3)} (collapsing at ±90°). The Costas Loop tracks carrier phase and drift automatically ({nf.costasLockStatus}, SNR = {nf.costasSnrDb.toFixed(2)} dB).
              </span>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
