import {
  Activity,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ClipboardCheck,
  Cpu,
  FlaskConical,
  Info,
  Link2,
  Radio,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Waves,
} from 'lucide-react';
import { PlotlyChart } from './PlotlyChart';
import type { AmSimulationRfAnalysisResult } from '../dsp/amSimulationRfAnalysis';

export type AmQuickJumpTarget =
  | 'tx-spectrum'
  | 'sampling'
  | 'channel-rx'
  | 'receiver'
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

function fmtSnr(val: number): string {
  if (!Number.isFinite(val)) return 'Clean (∞)';
  return `${val.toFixed(2)} dB`;
}

export function AmSimulationRfPanel({
  result,
  onJumpToSection,
}: {
  result: AmSimulationRfAnalysisResult;
  onJumpToSection: (target: AmQuickJumpTarget) => void;
}) {
  const { linkBudget: lb, noiseFigure: nf } = result;

  const marginBadgeClass =
    lb.marginStatus === 'Acceptable'
      ? 'border-emerald-200 dark:border-emerald-400/35 bg-emerald-50 dark:bg-emerald-500/14 text-emerald-800 dark:text-emerald-300'
      : lb.marginStatus === 'Marginal'
        ? 'border-amber-200 dark:border-amber-400/35 bg-amber-50 dark:bg-amber-500/14 text-amber-800 dark:text-amber-300'
        : 'border-rose-200 dark:border-rose-400/35 bg-rose-50 dark:bg-rose-500/14 text-rose-800 dark:text-rose-300';

  const carrierBarPct = Math.max(0, Math.min(100, lb.carrierSharePct));
  const lsbBarPct = Math.max(0, Math.min(100 - carrierBarPct, lb.lsbSharePct));
  const usbBarPct = Math.max(0, Math.min(100 - carrierBarPct - lsbBarPct, lb.usbSharePct));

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
              <span>Simulation-Derived AM Link Budget &amp; Noise Figure Analysis</span>
            </div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-slate-100">
              System Performance Derived Directly from Active AM Simulation
            </h2>
            <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">
              Every value below is computed live from the existing AM chain (
              <strong>
                Message → {lb.modulatorMethod === 'square-law' ? 'Square-Law' : 'Switching'} AM
                Transmitter → Communication Channel →{' '}
                {nf.receiverMethod === 'envelope' ? 'Envelope Detector' : '9-Stage Superheterodyne'}
              </strong>
              ) using the simulator&apos;s normalized{' '}
              <span className="font-mono">R = {lb.loadResistanceOhms} Ω</span> load-power
              convention (<span className="font-mono">P = E[v²] / 1 Ω</span>). No extra
              hardware blocks or duplicate controls are invented.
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

        {/* Live Snapshot KPI Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-lg border border-sky-200/70 dark:border-sky-400/20 bg-sky-50/50 dark:bg-sky-500/8 p-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Transmitted AM (P_AM)
            </div>
            <div className="mt-1 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {fmtWatts(lb.txPowerW)}
            </div>
            <div className="font-mono text-[11px] text-sky-700 dark:text-sky-300 tabular-nums">
              {lb.txPowerDbm.toFixed(2)} dBm (μ={lb.effectiveModIndex.toFixed(2)})
            </div>
          </div>

          <div className="rounded-lg border border-sky-200/70 dark:border-sky-400/20 bg-sky-50/50 dark:bg-sky-500/8 p-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Carrier vs. Sidebands
            </div>
            <div className="mt-1 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {lb.carrierSharePct.toFixed(1)}% / {lb.modulationEfficiencyPct.toFixed(1)}%
            </div>
            <div className="font-mono text-[11px] text-sky-700 dark:text-sky-300 tabular-nums">
              Pc {fmtWatts(lb.carrierPowerW)} · PSB {fmtWatts(lb.totalSidebandPowerW)}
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
              {lb.channelMode === 'ideal'
                ? 'Ideal Lossless'
                : `g=${lb.channelGainSettingLinear.toFixed(2)}×`}
            </div>
          </div>

          <div className="rounded-lg border border-sky-200/70 dark:border-sky-400/20 bg-sky-50/50 dark:bg-sky-500/8 p-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Clean Received AM
            </div>
            <div className="mt-1 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {fmtWatts(lb.rxCleanSignalPowerW)}
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {lb.rxCleanSignalPowerDbm.toFixed(2)} dBm
            </div>
          </div>

          <div className="rounded-lg border border-emerald-200/70 dark:border-emerald-400/20 bg-emerald-50/50 dark:bg-emerald-500/8 p-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              AM Bandwidth (2W)
            </div>
            <div className="mt-1 font-mono text-sm font-bold text-emerald-700 dark:text-emerald-300 tabular-nums">
              {fmtHz(lb.amOccupiedBandwidthHz)}
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              RX BW {fmtHz(lb.rxNoiseBandwidthHz)}
            </div>
          </div>

          <div className="rounded-lg border border-indigo-200/70 dark:border-indigo-400/20 bg-indigo-50/50 dark:bg-indigo-500/8 p-3">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {nf.componentFriisDeterminable ? 'Superhet Cascaded NF' : 'Recovered Message'}
            </div>
            <div className="mt-1 font-mono text-sm font-bold text-indigo-700 dark:text-indigo-300 tabular-nums">
              {nf.componentFriisDeterminable && nf.fullFrontEndNfDb !== null
                ? `${nf.fullFrontEndNfDb.toFixed(2)} dB`
                : `${nf.recoveredMessageSnrDb.toFixed(2)} dB SNR`}
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {nf.componentFriisDeterminable
                ? `Out SNR ${nf.recoveredMessageSnrDb.toFixed(1)} dB · ρ=${nf.correlation.toFixed(3)}`
                : `Envelope RC · ρ=${nf.correlation.toFixed(3)}`}
            </div>
          </div>
        </div>

        {/* Quick-Navigation Bar to Existing AM Stages & Reference Sections */}
        <div className="border-t border-slate-200/80 dark:border-slate-700/60 pt-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Quick Jump to Existing AM Stages &amp; Sections:
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onJumpToSection('tx-spectrum')}
              className="inline-flex items-center gap-1.5 rounded-md border border-sky-200/80 dark:border-sky-500/30 bg-sky-50/70 dark:bg-[#162033] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500 hover:text-sky-700 dark:hover:text-sky-300 transition-all cursor-pointer"
            >
              <Radio className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              <span>1. AM Transmitter</span>
              <ArrowRight className="h-3 w-3 opacity-60" />
            </button>

            <button
              type="button"
              onClick={() => onJumpToSection('sampling')}
              className="inline-flex items-center gap-1.5 rounded-md border border-indigo-200/80 dark:border-indigo-500/30 bg-indigo-50/70 dark:bg-[#162033] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-indigo-500 hover:text-indigo-700 dark:hover:text-indigo-300 transition-all cursor-pointer"
            >
              <Sliders className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
              <span>2. Sampling</span>
              <ArrowRight className="h-3 w-3 opacity-60" />
            </button>

            <button
              type="button"
              onClick={() => onJumpToSection('channel-rx')}
              className="inline-flex items-center gap-1.5 rounded-md border border-amber-200/80 dark:border-amber-500/30 bg-amber-50/70 dark:bg-[#162033] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-amber-500 hover:text-amber-700 dark:hover:text-amber-300 transition-all cursor-pointer"
            >
              <Waves className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
              <span>3. Channel</span>
              <ArrowRight className="h-3 w-3 opacity-60" />
            </button>

            <button
              type="button"
              onClick={() => onJumpToSection('receiver')}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200/80 dark:border-emerald-500/30 bg-emerald-50/70 dark:bg-[#162033] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-300 transition-all cursor-pointer"
            >
              <Cpu className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>4. Receiver ({nf.receiverMethod === 'envelope' ? 'Envelope' : 'Superhet'})</span>
              <ArrowRight className="h-3 w-3 opacity-60" />
            </button>

            <button
              type="button"
              onClick={() => onJumpToSection('all-plots')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500 hover:text-sky-700 dark:hover:text-sky-300 transition-all cursor-pointer"
            >
              <Activity className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
              <span>All Receiver Plots</span>
              <ArrowRight className="h-3 w-3 opacity-60" />
            </button>

            <button
              type="button"
              onClick={() => onJumpToSection('bottom-tests')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:border-sky-500 hover:text-sky-700 dark:hover:text-sky-300 transition-all cursor-pointer"
            >
              <ClipboardCheck className="h-3.5 w-3.5 text-slate-600 dark:text-slate-300" />
              <span>Test Suite</span>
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
              <span>Theory &amp; Equations</span>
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
              <span>Section 1 · AM Simulation Link Budget</span>
            </div>
            <h3 className="mt-1 text-base font-bold text-slate-900 dark:text-slate-100">
              Transmitted AM Power Decomposition, Channel Loss, Occupied Bandwidth &amp; Noise
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Adjust Transmitter, Channel, or Receiver settings in Tabs 1–4 to recalculate every
              entry live. Normalized load convention: R = {lb.loadResistanceOhms.toFixed(0)} Ω.
            </p>
          </div>

          <div className="rounded-full border border-sky-200/80 dark:border-sky-400/30 bg-sky-50/80 dark:bg-[#162033] px-3.5 py-1.5 font-mono text-[11px] font-medium text-slate-700 dark:text-sky-200 tabular-nums">
            {lb.waveformLabel} · {lb.modulatorMethod === 'square-law' ? 'Square-Law' : 'Switching'} · fc ={' '}
            {fmtHz(lb.carrierFreqHz)} · Ac_eff = {lb.effectiveCarrierAmpV.toFixed(2)} V · μ_eff ={' '}
            {lb.effectiveModIndex.toFixed(2)}
          </div>
        </div>

        {/* Visual Summary: Transmitted AM Power Split (Carrier vs LSB vs USB) */}
        <div className="rounded-lg border border-sky-200/70 dark:border-sky-400/20 bg-white/80 dark:bg-[#0F172A]/60 p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-800 dark:text-slate-100">
              Transmitted AM Power Distribution (P_AM = P_c + P_LSB + P_USB = {fmtWatts(lb.txPowerW)})
            </span>
            <span className="font-mono text-[11px] text-sky-700 dark:text-sky-300 tabular-nums">
              Modulation Efficiency η = P_SB / P_AM = {lb.modulationEfficiencyPct.toFixed(2)}%
              {lb.singleToneTheoryApplicable
                ? ` (Single-tone theory: ${lb.theoEfficiencyPct.toFixed(2)}%)`
                : ' (Non-sinusoidal measured power)'}
            </span>
          </div>

          <div className="flex h-6 w-full overflow-hidden rounded-md border border-slate-200 dark:border-slate-700/70 bg-slate-100 dark:bg-slate-800">
            <div
              className="flex items-center justify-center bg-sky-600 text-[10px] font-mono font-semibold text-white tabular-nums transition-all"
              style={{ width: `${carrierBarPct}%` }}
              title={`Carrier Power: ${fmtWatts(lb.carrierPowerW)} (${lb.carrierSharePct.toFixed(1)}%)`}
            >
              {carrierBarPct >= 14 ? `Carrier ${lb.carrierSharePct.toFixed(1)}%` : ''}
            </div>
            <div
              className="flex items-center justify-center bg-emerald-600 text-[10px] font-mono font-semibold text-white tabular-nums transition-all"
              style={{ width: `${lsbBarPct}%` }}
              title={`LSB Power: ${fmtWatts(lb.lsbPowerW)} (${lb.lsbSharePct.toFixed(1)}%)`}
            >
              {lsbBarPct >= 9 ? `LSB ${lb.lsbSharePct.toFixed(1)}%` : ''}
            </div>
            <div
              className="flex items-center justify-center bg-indigo-600 text-[10px] font-mono font-semibold text-white tabular-nums transition-all"
              style={{ width: `${usbBarPct}%` }}
              title={`USB Power: ${fmtWatts(lb.usbPowerW)} (${lb.usbSharePct.toFixed(1)}%)`}
            >
              {usbBarPct >= 9 ? `USB ${lb.usbSharePct.toFixed(1)}%` : ''}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-slate-600 dark:text-slate-300 tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-sky-600" />
              Carrier Pc: {fmtWatts(lb.carrierPowerW)} ({lb.carrierPowerDbm.toFixed(2)} dBm,{' '}
              {lb.carrierSharePct.toFixed(1)}%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-emerald-600" />
              LSB: {fmtWatts(lb.lsbPowerW)} ({lb.lsbPowerDbm.toFixed(2)} dBm,{' '}
              {lb.lsbSharePct.toFixed(1)}%)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-xs bg-indigo-600" />
              USB: {fmtWatts(lb.usbPowerW)} ({lb.usbPowerDbm.toFixed(2)} dBm,{' '}
              {lb.usbSharePct.toFixed(1)}%)
            </span>
          </div>
        </div>

        {/* Step-by-Step Link Budget Table */}
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white/80 dark:bg-[#0F172A]/60">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/90 dark:bg-[#162033] text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              <tr>
                <th className="px-3.5 py-2.5">Link Budget Item</th>
                <th className="px-3.5 py-2.5">Derived From Active AM Simulation</th>
                <th className="px-3.5 py-2.5 text-right">Linear / Power</th>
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
                  <td className="px-3.5 py-2.5 text-slate-600 dark:text-slate-400">
                    {row.notes}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* 4-Card Simulation Breakdown Strip */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-lg border border-sky-200/70 dark:border-sky-400/20 bg-white/70 dark:bg-[#162033]/70 p-3 text-xs space-y-1">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              Message &amp; TX Theoretical Check
            </div>
            <div className="font-mono text-sky-700 dark:text-sky-300 tabular-nums">
              Baseband P_m: {fmtWatts(lb.messagePowerW)}
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {lb.singleToneTheoryApplicable
                ? `Theo Pc=${fmtWatts(lb.theoCarrierPowerW)} · PSB=${fmtWatts(lb.theoSidebandTotalW)}`
                : `E[m_norm²]=${lb.messageNormMeanSq.toFixed(3)} · PSB=${fmtWatts(lb.totalSidebandPowerW)}`}
            </div>
          </div>

          <div className="rounded-lg border border-amber-200/70 dark:border-amber-400/20 bg-white/70 dark:bg-[#162033]/70 p-3 text-xs space-y-1">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              Channel Selectivity &amp; Impairments
            </div>
            <div className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
              BW Limit: {lb.channelBandwidthEnabled ? fmtHz(lb.channelBandwidthHz) : 'Bypassed'} · Tilt/Notch:{' '}
              {lb.channelFreqSelectiveEnabled
                ? `${lb.channelTiltDb.toFixed(1)} / -${lb.channelNotchDepthDb.toFixed(1)} dB`
                : 'Flat'}
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              Phase shift: {lb.channelPhaseDisturbanceDeg.toFixed(1)}° · Filter loss:{' '}
              {lb.channelFilterTiltLossDb.toFixed(2)} dB
            </div>
          </div>

          <div className="rounded-lg border border-amber-200/70 dark:border-amber-400/20 bg-white/70 dark:bg-[#162033]/70 p-3 text-xs space-y-1">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              Active Channel Noise Sources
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
              Physical Thermal Reference (kTB)
            </div>
            <div className="font-mono text-emerald-700 dark:text-emerald-300 tabular-nums">
              k·T·(2W): {lb.thermalNoiseAmBwDbm.toFixed(2)} dBm
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              T = {lb.referenceTempK.toFixed(0)} K · RX BW ({fmtHz(lb.rxNoiseBandwidthHz)}):{' '}
              {lb.thermalNoiseRxBwDbm.toFixed(2)} dBm
            </div>
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* 2. ADAPTIVE NOISE FIGURE ANALYSIS SECTION                             */}
      {/* ===================================================================== */}
      <section className="stage-panel-channel rounded-xl border p-5 shadow-[var(--card-shadow)] space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200/80 dark:border-slate-700/60 pb-3">
          <div>
            <div className="inline-flex items-center gap-2 rounded-full stage-badge-channel px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider">
              <Activity className="h-3.5 w-3.5" />
              <span>Section 2 · Noise Figure &amp; Receiver Stage Analysis</span>
            </div>
            <h3 className="mt-1 text-base font-bold text-slate-900 dark:text-slate-100">
              Adaptive Analysis for Active Receiver: {nf.receiverLabel}
            </h3>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              {nf.receiverMethod === 'envelope'
                ? 'Showing strictly the active Envelope Detector chain (Channel → AGC Conditioning → Diode + RC Peak Detector → Baseband LPF). Superheterodyne RF/IF stages are excluded.'
                : 'Showing the active 9-Stage Superheterodyne chain (Channel → RF Preselector → LNA → LO & Mixer → IF Filter → IF Amp → AM Detector + LPF → AGC & Audio Out).'}
            </p>
          </div>

          {nf.componentFriisDeterminable && nf.fullFrontEndNfDb !== null ? (
            <div className="rounded-full border border-indigo-200 dark:border-indigo-400/30 bg-indigo-50 dark:bg-indigo-500/14 px-3.5 py-1.5 font-mono text-xs font-semibold text-indigo-800 dark:text-indigo-300 tabular-nums">
              Front-End Cascaded NF = {nf.fullFrontEndNfDb.toFixed(2)} dB (F ={' '}
              {nf.fullFrontEndNoiseFactor?.toFixed(3)})
            </div>
          ) : (
            <div className="rounded-full border border-amber-200 dark:border-amber-400/35 bg-amber-50 dark:bg-amber-500/14 px-3.5 py-1.5 font-mono text-xs font-semibold text-amber-800 dark:text-amber-300 tabular-nums">
              Component Friis NF: Not Determinable (Envelope Mode)
            </div>
          )}
        </div>

        {/* Friis / Component-NF Honesty Notice */}
        {nf.componentFriisDeterminable &&
        nf.fullFrontEndNfDb !== null &&
        nf.activeBlocksOnlyNfDb !== null ? (
          <div className="rounded-lg border border-indigo-200/80 dark:border-indigo-400/30 bg-white/85 dark:bg-[#162033] px-4 py-3 space-y-1.5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono font-semibold text-slate-800 dark:text-slate-100">
                Friis Cascade: F_total = F₁ + (F₂ − 1)/G₁ + (F₃ − 1)/(G₁·G₂) + …
              </span>
              <span className="font-mono text-indigo-700 dark:text-indigo-300 tabular-nums">
                Full Front-End NF = {nf.fullFrontEndNfDb.toFixed(2)} dB · Active-Only (LNA→Mix→IF) ={' '}
                {nf.activeBlocksOnlyNfDb.toFixed(2)} dB (F = {nf.activeBlocksOnlyNoiseFactor?.toFixed(3)})
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
              <span>T_eq = {nf.equivalentNoiseTempK?.toFixed(0)} K</span>
              <span>
                Thermal Sensitivity (10 dB SNR): {nf.superhetSensitivityDbm?.toFixed(1)} dBm
              </span>
              <span>RF Image Rej: {nf.superhetImageRejectionDb?.toFixed(1)} dB</span>
              <span>RF Adj Rej: {nf.superhetAdjacentRejectionDb?.toFixed(1)} dB</span>
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-amber-200/80 dark:border-amber-400/30 bg-amber-50/70 dark:bg-amber-500/10 px-4 py-3 flex items-start gap-2.5 text-xs text-amber-950 dark:text-amber-100">
            <Info className="h-4 w-4 text-amber-600 dark:text-amber-300 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-semibold">
                Component-Level Friis Noise Figure Not Determinable from Envelope Parameters
              </div>
              <p className="text-[11px] leading-relaxed text-amber-900/90 dark:text-amber-200/90">
                {nf.componentFriisNotice}
                {nf.effectiveDetectionSnrDiffDb !== null && (
                  <>
                    {' '}
                    Separately, the{' '}
                    <strong>measured effective end-to-end SNR change</strong> across the link is{' '}
                    <span className="font-mono font-semibold">
                      SNR_rx,in − SNR_out = {nf.effectiveDetectionSnrDiffDb >= 0 ? '+' : ''}
                      {nf.effectiveDetectionSnrDiffDb.toFixed(2)} dB
                    </span>{' '}
                    (reflecting baseband filtering, diode threshold / RC tracking, and nonlinear
                    envelope noise behavior—not a component Friis NF).
                  </>
                )}
              </p>
            </div>
          </div>
        )}

        {/* Adaptive Stage-by-Stage Table */}
        <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white/80 dark:bg-[#0F172A]/60">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50/90 dark:bg-[#162033] text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              <tr>
                <th className="px-3.5 py-2.5">Active Stage</th>
                <th className="px-3.5 py-2.5">Existing Simulation Parameters</th>
                <th className="px-3.5 py-2.5 text-right">In → Out Power</th>
                <th className="px-3.5 py-2.5 text-right">Stage Gain / Loss</th>
                <th className="px-3.5 py-2.5 text-right">Component NF</th>
                <th className="px-3.5 py-2.5 text-right">Friis Term / Cum. NF</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/80 dark:divide-slate-700/60">
              {nf.stages.map((st) => (
                <tr
                  key={`${st.index}-${st.stageName}`}
                  className="hover:bg-amber-50/35 dark:hover:bg-[#162033]/55 transition-colors"
                >
                  <td className="px-3.5 py-2.5">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {st.index > 0 ? `${st.index}. ` : ''}
                      {st.stageName}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {st.stageNotes}
                    </div>
                  </td>
                  <td className="px-3.5 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {st.existingParameters}
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                    <div>{fmtWatts(st.inputPowerW)}</div>
                    <div className="text-[11px] text-sky-700 dark:text-sky-300">
                      → {fmtWatts(st.outputPowerW)}
                    </div>
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      {fmtSignedDb(st.stageGainDb)}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {st.stageGainLinear.toFixed(3)}×
                    </div>
                    {Math.abs(st.measuredPowerGainDb - st.stageGainDb) > 0.15 && (
                      <div
                        className="text-[10px] text-indigo-600 dark:text-indigo-300"
                        title="Total broadband power ratio 10·log10(P_out / P_in) including IF+sum splitting or harmonic rejection"
                      >
                        Meas ΔP: {fmtSignedDb(st.measuredPowerGainDb)}
                      </div>
                    )}
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                    {st.noiseFigureDb !== null && st.noiseFactor !== null ? (
                      <>
                        <div className="font-semibold text-slate-900 dark:text-slate-100">
                          {st.noiseFigureDb.toFixed(2)} dB
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          F = {st.noiseFactor.toFixed(3)}
                        </div>
                      </>
                    ) : (
                      <span className="text-[11px] text-slate-400 dark:text-slate-500">
                        N/A (No NF param)
                      </span>
                    )}
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                    {st.cumNoiseFigureDb !== null && st.friisTerm !== null ? (
                      <>
                        <div className="font-semibold text-sky-700 dark:text-sky-300">
                          {st.cumNoiseFigureDb.toFixed(2)} dB
                        </div>
                        <div className="text-[11px] text-amber-700 dark:text-amber-300">
                          +{st.friisTerm.toFixed(3)} ({(st.contributionPct ?? 0).toFixed(1)}%)
                        </div>
                      </>
                    ) : (
                      <span className="text-[11px] text-slate-400 dark:text-slate-500">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {nf.componentFriisDeterminable && (() => {
          const nfStages = nf.stages.filter((s) => s.cumNoiseFigureDb !== null);
          if (nfStages.length === 0) return null;
          return (
            <div className="rounded-lg border border-indigo-200/70 dark:border-indigo-400/25 bg-white/80 dark:bg-[#0F172A]/60 p-3">
              <PlotlyChart
                height={240}
                data={[
                  {
                    x: nfStages.map((s) => s.stageName),
                    y: nfStages.map((s) => s.cumNoiseFigureDb ?? 0),
                    type: 'scatter',
                    mode: 'lines+markers',
                    name: 'Cumulative Cascaded NF (dB)',
                    line: { color: '#4f46e5', width: 2.3 },
                    marker: { size: 8 },
                  },
                  {
                    x: nfStages.map((s) => s.stageName),
                    y: nfStages.map((s) => s.noiseFigureDb ?? 0),
                    type: 'bar',
                    name: 'Individual Stage NF (dB)',
                    marker: { color: 'rgba(2, 132, 199, 0.35)' },
                  },
                ]}
                layout={{
                  title: { text: 'Cumulative Friis Noise Figure Progression Across Superheterodyne Cascade' },
                  xaxis: { title: { text: 'Receiver Stage' } },
                  yaxis: { title: { text: 'Noise Figure (dB)' }, rangemode: 'tozero' },
                }}
              />
            </div>
          );
        })()}

        {/* End-to-End Performance Metrics & AM Detection Insights */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-7 overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white/80 dark:bg-[#0F172A]/60">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/90 dark:bg-[#162033] text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                <tr>
                  <th className="px-3.5 py-2.5">End-to-End AM SNR &amp; Fidelity Metric</th>
                  <th className="px-3.5 py-2.5 text-right">Value</th>
                  <th className="px-3.5 py-2.5">Simulation Context</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-700/60">
                <tr>
                  <td className="px-3.5 py-2 font-medium text-slate-900 dark:text-slate-100">
                    Channel Input SNR / Channel Output SNR
                  </td>
                  <td className="px-3.5 py-2 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {fmtSnr(nf.channelInputSnrDb)} → {fmtSnr(nf.channelOutputSnrDb)}
                  </td>
                  <td className="px-3.5 py-2 text-slate-600 dark:text-slate-400">
                    {nf.simNoiseActive
                      ? `Channel noise power = ${fmtWatts(nf.channelNoisePowerW)}`
                      : 'Channel noise disabled (clean channel)'}
                  </td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2 font-medium text-slate-900 dark:text-slate-100">
                    Receiver Input SNR
                  </td>
                  <td className="px-3.5 py-2 text-right font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {fmtSnr(nf.receiverInputSnrDb)}
                  </td>
                  <td className="px-3.5 py-2 text-slate-600 dark:text-slate-400">
                    {nf.receiverMethod === 'superhet'
                      ? 'Includes Stage 3 channel noise and any enabled antenna interferers'
                      : 'Measured directly at Stage 4 Envelope Detector input'}
                  </td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2 font-medium text-slate-900 dark:text-slate-100">
                    Recovered Message SNR
                  </td>
                  <td className="px-3.5 py-2 text-right font-mono font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                    {fmtSnr(nf.recoveredMessageSnrDb)}
                  </td>
                  <td className="px-3.5 py-2 text-slate-600 dark:text-slate-400">
                    Recovered power {fmtWatts(nf.recoveredPowerW)} ({nf.recoveredPowerDbm.toFixed(2)}{' '}
                    dBm) · {nf.detectorTypeLabel}
                  </td>
                </tr>
                {nf.effectiveDetectionSnrDiffDb !== null && (
                  <tr>
                    <td className="px-3.5 py-2 font-medium text-slate-900 dark:text-slate-100">
                      Effective End-to-End SNR Difference
                    </td>
                    <td className="px-3.5 py-2 text-right font-mono font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
                      {nf.effectiveDetectionSnrDiffDb >= 0 ? '+' : ''}
                      {nf.effectiveDetectionSnrDiffDb.toFixed(2)} dB
                    </td>
                    <td className="px-3.5 py-2 text-slate-600 dark:text-slate-400">
                      SNR_rx,in − SNR_out (distinct from component-level Friis NF)
                    </td>
                  </tr>
                )}
                <tr>
                  <td className="px-3.5 py-2 font-medium text-slate-900 dark:text-slate-100">
                    MSE / RMSE / Peak Error
                  </td>
                  <td className="px-3.5 py-2 text-right font-mono text-slate-900 dark:text-slate-100 tabular-nums">
                    {nf.mseV2.toExponential(2)} V² · {nf.rmseV.toFixed(4)} V
                  </td>
                  <td className="px-3.5 py-2 text-slate-600 dark:text-slate-400">
                    Peak |m̂ − m| = {nf.peakErrorV.toFixed(4)} V
                  </td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2 font-medium text-slate-900 dark:text-slate-100">
                    Waveform Correlation (ρ)
                  </td>
                  <td className="px-3.5 py-2 text-right font-mono font-semibold text-sky-700 dark:text-sky-300 tabular-nums">
                    ρ = {nf.correlation.toFixed(4)}
                  </td>
                  <td className="px-3.5 py-2 text-slate-600 dark:text-slate-400">
                    {nf.isOvermodulated
                      ? `Overmodulated (μ_eff = ${nf.effectiveModIndex.toFixed(2)} > 1.0)`
                      : `Linear modulation depth (μ_eff = ${nf.effectiveModIndex.toFixed(2)})`}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          <div className="lg:col-span-5 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white/80 dark:bg-[#162033] p-4 flex flex-col justify-between gap-3 text-xs">
            <div className="space-y-2">
              <div className="flex items-center gap-2 font-semibold text-slate-900 dark:text-slate-100">
                <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>AM Envelope vs. Coherent Detection Noise Behavior</span>
              </div>
              <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
                {nf.detectionInsight}
              </p>
              {nf.receiverMethod === 'envelope' && nf.envelopeRcDiagnostic && (
                <div className="rounded-md border border-slate-200/80 dark:border-slate-700/60 bg-slate-50/90 dark:bg-[#0F172A]/60 px-3 py-2 text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="font-semibold">RC Tracking ({nf.envelopeRcCondition}): </span>
                  {nf.envelopeRcDiagnostic}
                </div>
              )}
            </div>

            <div className="border-t border-slate-200/80 dark:border-slate-700/60 pt-2.5 text-[11px] text-slate-500 dark:text-slate-400 space-y-1">
              <div>
                • <strong>Envelope Detector:</strong> Non-coherent; requires high carrier-to-noise
                ratio (≥ 10–12 dB) and μ ≤ 1.0 to avoid nonlinear threshold suppression &amp; phase
                inversion clipping.
              </div>
              <div>
                • <strong>Coherent Superheterodyne:</strong> Phase-locked IF product detection stays
                linear down to low SNR and recovers μ &gt; 1.0 bipolar modulation without envelope
                clipping.
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
