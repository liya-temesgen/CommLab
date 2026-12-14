import { useMemo, useState } from 'react';
import type { Data } from 'plotly.js';
import { Columns2 } from 'lucide-react';
import { ControlSlider } from './ControlSlider';
import { PlotlyChart } from './PlotlyChart';
import { SIGNAL_COLORS } from '../dsp/signalColors';
import {
  simulateSuperheterodyneLink,
  type SuperhetParams,
  type SuperhetSimulationResult,
} from '../dsp/superheterodyne';

export type ComparisonScenario =
  | 'orig-vs-rec'
  | 'tx-vs-channel'
  | 'before-after-filter'
  | 'snr-compare'
  | 'rx-config'
  | 'injection-side'
  | 'if-bandwidth';

interface LabComparisonPanelProps {
  tInput: number[];
  xInput: number[];
  baseParams: SuperhetParams;
  baseResult: SuperhetSimulationResult;
  isAudio: boolean;
}

function decimateIndices(length: number, maxPoints = 1200): number[] {
  if (length <= maxPoints) {
    const idx = new Array<number>(length);
    for (let i = 0; i < length; i++) idx[i] = i;
    return idx;
  }
  const step = (length - 1) / (maxPoints - 1);
  const idx = new Array<number>(maxPoints);
  for (let i = 0; i < maxPoints; i++) idx[i] = Math.round(i * step);
  return idx;
}

function decimateSpectrum(
  freqs: ArrayLike<number>,
  amps: ArrayLike<number>,
  fMin: number,
  fMax: number,
  maxPoints = 1000
): { f: number[]; a: number[] } {
  const f: number[] = [];
  const a: number[] = [];
  const N = Math.min(freqs.length, amps.length);
  const stride = N > maxPoints ? Math.ceil(N / maxPoints) : 1;
  for (let i = 0; i < N; i += stride) {
    const fv = freqs[i];
    if (fv >= fMin && fv <= fMax) {
      f.push(fv);
      a.push(amps[i]);
    }
  }
  return { f, a };
}

const SCENARIO_TABS: { id: ComparisonScenario; label: string }[] = [
  { id: 'orig-vs-rec', label: 'Original vs. Recovered' },
  { id: 'tx-vs-channel', label: 'TX vs. Channel Output' },
  { id: 'before-after-filter', label: 'Before & After Filtering' },
  { id: 'snr-compare', label: 'Channel SNR (A vs. B)' },
  { id: 'rx-config', label: 'Receiver Configs (RF Preselector)' },
  { id: 'injection-side', label: 'High-Side vs. Low-Side Injection' },
  { id: 'if-bandwidth', label: 'IF Bandwidths (Narrow vs. Wide)' },
];

export function LabComparisonPanel({
  tInput,
  xInput,
  baseParams,
  baseResult,
  isAudio,
}: LabComparisonPanelProps) {
  const [scenario, setScenario] = useState<ComparisonScenario>('orig-vs-rec');
  const [filterStage, setFilterStage] = useState<'rf' | 'if'>('if');
  const [snrA, setSnrA] = useState(30);
  const [snrB, setSnrB] = useState(6);
  const [ifBwA, setIfBwA] = useState(isAudio ? 2400 : 25);
  const [ifBwB, setIfBwB] = useState(isAudio ? 7500 : 95);

  const dualResults = useMemo(() => {
    if (scenario === 'snr-compare') {
      const resA = simulateSuperheterodyneLink(tInput, xInput, {
        ...baseParams,
        channelMode: 'impaired',
        noiseEnabled: true,
        channelSnrDb: snrA,
      });
      const resB = simulateSuperheterodyneLink(tInput, xInput, {
        ...baseParams,
        channelMode: 'impaired',
        noiseEnabled: true,
        channelSnrDb: snrB,
      });
      return { resA, resB, labelA: `SNR = ${snrA} dB`, labelB: `SNR = ${snrB} dB` };
    }
    if (scenario === 'rx-config') {
      const resA = simulateSuperheterodyneLink(tInput, xInput, {
        ...baseParams,
        imageInterfererEnabled: true,
        imageAmplitude: 1.4,
        rfBypass: false,
        rfFilterOrder: 6,
        rfBandwidthHz: isAudio ? 3500 : 45,
      });
      const resB = simulateSuperheterodyneLink(tInput, xInput, {
        ...baseParams,
        imageInterfererEnabled: true,
        imageAmplitude: 1.4,
        rfBypass: true,
      });
      return {
        resA,
        resB,
        labelA: 'Narrow 6th-Order RF Preselector',
        labelB: 'Wide / Bypassed RF Preselector',
      };
    }
    if (scenario === 'injection-side') {
      const resA = simulateSuperheterodyneLink(tInput, xInput, {
        ...baseParams,
        injectionMode: 'high-side',
      });
      const resB = simulateSuperheterodyneLink(tInput, xInput, {
        ...baseParams,
        injectionMode: 'low-side',
      });
      return {
        resA,
        resB,
        labelA: `High-Side (f_LO=${resA.metrics.loActualFreqHz.toFixed(0)} Hz, f_img=${resA.metrics.imageFreqHz.toFixed(0)} Hz)`,
        labelB: `Low-Side (f_LO=${resB.metrics.loActualFreqHz.toFixed(0)} Hz, f_img=${resB.metrics.imageFreqHz.toFixed(0)} Hz)`,
      };
    }
    if (scenario === 'if-bandwidth') {
      const resA = simulateSuperheterodyneLink(tInput, xInput, {
        ...baseParams,
        adjacentInterfererEnabled: true,
        adjacentOffsetHz: isAudio ? 2600 : 28,
        adjacentAmplitude: 1.6,
        rfBandwidthHz: isAudio ? 9000 : 100,
        ifBandwidthHz: ifBwA,
      });
      const resB = simulateSuperheterodyneLink(tInput, xInput, {
        ...baseParams,
        adjacentInterfererEnabled: true,
        adjacentOffsetHz: isAudio ? 2600 : 28,
        adjacentAmplitude: 1.6,
        rfBandwidthHz: isAudio ? 9000 : 100,
        ifBandwidthHz: ifBwB,
      });
      return {
        resA,
        resB,
        labelA: `Narrow IF (${ifBwA} Hz)`,
        labelB: `Wide IF (${ifBwB} Hz)`,
      };
    }
    return null;
  }, [scenario, tInput, xInput, baseParams, snrA, snrB, ifBwA, ifBwB, isAudio]);

  const { timeTraces, freqTraces, timeTitle, freqTitle, summaryRows } = useMemo(() => {
    const idxs = decimateIndices(baseResult.t.length, 1100);
    const tPlot = idxs.map((i) => baseResult.t[i]);
    const bbMax = Math.max(baseParams.basebandLpfCutoffHz * 1.6, isAudio ? 3000 : 40);
    const rfMax = Math.max(
      baseResult.metrics.rfFreqHz,
      baseResult.metrics.loActualFreqHz,
      baseResult.metrics.imageFreqHz
    ) * 1.25;
    const mixerMax = Math.min(
      baseResult.metrics.fsUsedHz * 0.49,
      baseResult.metrics.sumFreqHz * 1.1
    );

    if (scenario === 'orig-vs-rec') {
      const sOrig = decimateSpectrum(
        baseResult.spectrumOrig.freqsSingle,
        baseResult.spectrumOrig.ampSingle,
        0,
        bbMax
      );
      const sRec = decimateSpectrum(
        baseResult.spectrumRecovered.freqsSingle,
        baseResult.spectrumRecovered.ampSingle,
        0,
        bbMax
      );
      return {
        timeTitle: 'Time Domain: Original Message m(t) vs. Recovered Output m̂(t)',
        freqTitle: 'Frequency Domain: |M(f)| vs. |M̂(f)|',
        timeTraces: [
          {
            x: tPlot,
            y: idxs.map((i) => baseResult.originalMessage[i]),
            type: 'scatter' as const,
            mode: 'lines' as const,
            name: 'Original Message m(t)',
            line: { color: SIGNAL_COLORS.originalMessage, width: 2.2 },
          },
          {
            x: tPlot,
            y: idxs.map((i) => baseResult.recoveredOutput[i]),
            type: 'scatter' as const,
            mode: 'lines' as const,
            name: 'Recovered Output m̂(t)',
            line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.0, dash: 'dash' as const },
          },
        ] as Data[],
        freqTraces: [
          {
            x: sOrig.f,
            y: sOrig.a,
            type: 'scatter' as const,
            mode: 'lines' as const,
            name: '|M(f)| Original',
            line: { color: SIGNAL_COLORS.originalMessage, width: 2.2 },
          },
          {
            x: sRec.f,
            y: sRec.a,
            type: 'scatter' as const,
            mode: 'lines' as const,
            name: '|M̂(f)| Recovered',
            line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.0, dash: 'dash' as const },
          },
        ] as Data[],
        summaryRows: [
          {
            label: 'Active Configuration',
            a: `${baseParams.modulationType.toUpperCase()} (${baseParams.injectionMode})`,
            b: `Output SNR = ${baseResult.metrics.outputSnrDb.toFixed(2)} dB`,
            delta: `ρ = ${baseResult.metrics.correlation.toFixed(4)} · RMSE = ${baseResult.metrics.rmse.toFixed(4)} V`,
          },
        ],
      };
    }

    if (scenario === 'tx-vs-channel') {
      const sTx = decimateSpectrum(
        baseResult.spectrumTx.freqsSingle,
        baseResult.spectrumTx.ampSingle,
        0,
        rfMax
      );
      const sRx = decimateSpectrum(
        baseResult.spectrumChannelRx.freqsSingle,
        baseResult.spectrumChannelRx.ampSingle,
        0,
        rfMax
      );
      return {
        timeTitle: 'Time Domain: Transmitted Signal s(t) vs. Channel Output r(t)',
        freqTitle: 'Frequency Domain: |S_tx(f)| vs. |R_ch(f)|',
        timeTraces: [
          {
            x: tPlot,
            y: idxs.map((i) => baseResult.transmittedSignal[i]),
            type: 'scatter' as const,
            mode: 'lines' as const,
            name: 'Transmitted Signal s(t)',
            line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.0 },
          },
          {
            x: tPlot,
            y: idxs.map((i) => baseResult.channelOutput[i]),
            type: 'scatter' as const,
            mode: 'lines' as const,
            name: 'Channel Output r(t)',
            line: { color: SIGNAL_COLORS.channelOutput, width: 1.8, dash: 'dash' as const },
          },
        ] as Data[],
        freqTraces: [
          {
            x: sTx.f,
            y: sTx.a,
            type: 'scatter' as const,
            mode: 'lines' as const,
            name: '|S_tx(f)| Transmitted',
            line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.0 },
          },
          {
            x: sRx.f,
            y: sRx.a,
            type: 'scatter' as const,
            mode: 'lines' as const,
            name: '|R_ch(f)| Channel Output',
            line: { color: SIGNAL_COLORS.channelOutput, width: 1.8, dash: 'dash' as const },
          },
        ] as Data[],
        summaryRows: [
          {
            label: 'TX vs. Channel Power',
            a: `P_tx = ${baseResult.metrics.txPowerW.toFixed(4)} W`,
            b: `P_rx = ${baseResult.metrics.rxInputPowerW.toFixed(4)} W`,
            delta: `Channel SNR = ${Number.isFinite(baseResult.metrics.channelSnrDb) ? `${baseResult.metrics.channelSnrDb.toFixed(2)} dB` : '∞ (Ideal)'}`,
          },
        ],
      };
    }

    if (scenario === 'before-after-filter') {
      const isRf = filterStage === 'rf';
      const maxF = isRf ? rfMax : mixerMax;
      const specBefore = decimateSpectrum(
        (isRf ? baseResult.spectrumChannelRx : baseResult.spectrumMixerOut).freqsSingle,
        (isRf ? baseResult.spectrumChannelRx : baseResult.spectrumMixerOut).ampSingle,
        0,
        maxF
      );
      const specAfter = decimateSpectrum(
        (isRf ? baseResult.spectrumRfOut : baseResult.spectrumIfFiltered).freqsSingle,
        (isRf ? baseResult.spectrumRfOut : baseResult.spectrumIfFiltered).ampSingle,
        0,
        maxF
      );
      return {
        timeTitle: isRf
          ? 'Time Domain: Before vs. After RF Preselector'
          : 'Time Domain: Before (Mixer Out) vs. After IF Filter',
        freqTitle: isRf
          ? 'Frequency Domain: RF Preselector Input vs. Output'
          : 'Frequency Domain: Mixer Output vs. IF Filter Output',
        timeTraces: [
          {
            x: tPlot,
            y: idxs.map((i) => (isRf ? baseResult.channelOutput[i] : baseResult.mixerOut[i])),
            type: 'scatter' as const,
            mode: 'lines' as const,
            name: isRf ? 'Before RF Preselector' : 'Before IF Filter (Mixer Out)',
            line: { color: SIGNAL_COLORS.channelOutput, width: 1.8 },
          },
          {
            x: tPlot,
            y: idxs.map((i) => (isRf ? baseResult.rfPreselectorOut[i] : baseResult.ifFilterOut[i])),
            type: 'scatter' as const,
            mode: 'lines' as const,
            name: isRf ? 'After RF Preselector' : 'After IF Filter',
            line: { color: SIGNAL_COLORS.ifSignal, width: 1.8, dash: 'dash' as const },
          },
        ] as Data[],
        freqTraces: [
          {
            x: specBefore.f,
            y: specBefore.a,
            type: 'scatter' as const,
            mode: 'lines' as const,
            name: isRf ? 'Before RF Filter' : 'Before IF Filter',
            line: { color: SIGNAL_COLORS.channelOutput, width: 1.8 },
          },
          {
            x: specAfter.f,
            y: specAfter.a,
            type: 'scatter' as const,
            mode: 'lines' as const,
            name: isRf ? 'After RF Filter' : 'After IF Filter',
            line: { color: SIGNAL_COLORS.ifSignal, width: 2.0, dash: 'dash' as const },
          },
        ] as Data[],
        summaryRows: [
          {
            label: isRf ? 'RF Preselector Rejection' : 'IF Filter Rejection',
            a: isRf
              ? `Image Rej: ${baseResult.metrics.rfImageRejectionDb.toFixed(1)} dB`
              : `Sum Rej: ${baseResult.metrics.ifSumRejectionDb.toFixed(1)} dB`,
            b: isRf
              ? `Adj Rej: ${baseResult.metrics.rfAdjacentRejectionDb.toFixed(1)} dB`
              : `Adj Rej: ${baseResult.metrics.ifAdjacentRejectionDb.toFixed(1)} dB`,
            delta: isRf
              ? `B_RF = ${baseParams.rfBandwidthHz} Hz`
              : `B_IF = ${baseParams.ifBandwidthHz} Hz`,
          },
        ],
      };
    }

    // Dual simulation comparison (SNR, RX Config, Injection, IF BW)
    const { resA, resB, labelA, labelB } = dualResults!;
    const isInjection = scenario === 'injection-side';
    const specMax = isInjection ? mixerMax : bbMax;

    const specA = decimateSpectrum(
      (isInjection ? resA.spectrumMixerOut : resA.spectrumRecovered).freqsSingle,
      (isInjection ? resA.spectrumMixerOut : resA.spectrumRecovered).ampSingle,
      0,
      specMax
    );
    const specB = decimateSpectrum(
      (isInjection ? resB.spectrumMixerOut : resB.spectrumRecovered).freqsSingle,
      (isInjection ? resB.spectrumMixerOut : resB.spectrumRecovered).ampSingle,
      0,
      specMax
    );

    return {
      timeTitle: `Synchronized Time Comparison: ${labelA} vs. ${labelB}`,
      freqTitle: isInjection
        ? 'Synchronized Mixer Output Spectrum (High-Side vs. Low-Side)'
        : `Synchronized Recovered Spectrum: ${labelA} vs. ${labelB}`,
      timeTraces: [
        {
          x: tPlot,
          y: idxs.map((i) => resA.originalMessage[i]),
          type: 'scatter' as const,
          mode: 'lines' as const,
          name: 'Original Message m(t)',
          line: { color: SIGNAL_COLORS.originalMessage, width: 2.2 },
        },
        {
          x: tPlot,
          y: idxs.map((i) => resA.recoveredOutput[i]),
          type: 'scatter' as const,
          mode: 'lines' as const,
          name: `Recovered (A): ${labelA}`,
          line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.0, dash: 'dash' as const },
        },
        {
          x: tPlot,
          y: idxs.map((i) => resB.recoveredOutput[i]),
          type: 'scatter' as const,
          mode: 'lines' as const,
          name: `Recovered (B): ${labelB}`,
          line: { color: SIGNAL_COLORS.channelOutput, width: 1.7, dash: 'dot' as const },
        },
      ] as Data[],
      freqTraces: [
        {
          x: specA.f,
          y: specA.a,
          type: 'scatter' as const,
          mode: 'lines' as const,
          name: isInjection ? `Mixer A (${labelA})` : `Spectrum A (${labelA})`,
          line: { color: SIGNAL_COLORS.localOscillator, width: 2.0 },
        },
        {
          x: specB.f,
          y: specB.a,
          type: 'scatter' as const,
          mode: 'lines' as const,
          name: isInjection ? `Mixer B (${labelB})` : `Spectrum B (${labelB})`,
          line: { color: SIGNAL_COLORS.channelOutput, width: 1.8, dash: 'dash' as const },
        },
      ] as Data[],
      summaryRows: [
        {
          label: 'Output SNR (dB)',
          a: `${resA.metrics.outputSnrDb.toFixed(2)} dB`,
          b: `${resB.metrics.outputSnrDb.toFixed(2)} dB`,
          delta: `Δ = ${(resA.metrics.outputSnrDb - resB.metrics.outputSnrDb).toFixed(2)} dB`,
        },
        {
          label: 'RMSE (V)',
          a: `${resA.metrics.rmse.toFixed(4)} V`,
          b: `${resB.metrics.rmse.toFixed(4)} V`,
          delta: `Δ = ${(resB.metrics.rmse - resA.metrics.rmse).toFixed(4)} V`,
        },
        {
          label: 'Correlation (ρ)',
          a: resA.metrics.correlation.toFixed(4),
          b: resB.metrics.correlation.toFixed(4),
          delta: `Δ = ${(resA.metrics.correlation - resB.metrics.correlation).toFixed(4)}`,
        },
        {
          label: 'LO / Image / Rejection',
          a: `f_LO=${resA.metrics.loActualFreqHz.toFixed(0)}, f_img=${resA.metrics.imageFreqHz.toFixed(0)} Hz`,
          b: `f_LO=${resB.metrics.loActualFreqHz.toFixed(0)}, f_img=${resB.metrics.imageFreqHz.toFixed(0)} Hz`,
          delta: `Rej A=${resA.metrics.rfImageRejectionDb.toFixed(1)} dB vs B=${resB.metrics.rfImageRejectionDb.toFixed(1)} dB`,
        },
      ],
    };
  }, [scenario, filterStage, baseResult, baseParams, dualResults, isAudio]);

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Columns2 className="h-4 w-4 text-blue-600 dark:text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Synchronized End-to-End Comparison Mode
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Side-by-side synchronized time-domain and frequency-domain comparison across messages, channels, filters, injection modes, and IF bandwidths.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 border-t border-slate-100 dark:border-slate-700/50 pt-3">
          {SCENARIO_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setScenario(tab.id)}
              className={`rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                scenario === tab.id
                  ? 'border-blue-600 dark:border-sky-400 bg-blue-600 text-white'
                  : 'border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Scenario-specific tuning controls */}
        {scenario === 'before-after-filter' && (
          <div className="flex items-center gap-2 border-t border-slate-100 dark:border-slate-700/50 pt-3 text-xs">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Filter Stage:</span>
            <button
              type="button"
              onClick={() => setFilterStage('rf')}
              className={`rounded px-2.5 py-1 font-medium ${
                filterStage === 'rf' ? 'bg-slate-900 dark:bg-sky-600 dark:shadow-[0_0_12px_rgba(56,189,248,0.3)] text-white' : 'bg-slate-100 dark:bg-[#1E293B] text-slate-700 dark:text-slate-300'
              }`}
            >
              RF Preselector
            </button>
            <button
              type="button"
              onClick={() => setFilterStage('if')}
              className={`rounded px-2.5 py-1 font-medium ${
                filterStage === 'if' ? 'bg-slate-900 dark:bg-sky-600 dark:shadow-[0_0_12px_rgba(56,189,248,0.3)] text-white' : 'bg-slate-100 dark:bg-[#1E293B] text-slate-700 dark:text-slate-300'
              }`}
            >
              IF Bandpass Filter
            </button>
          </div>
        )}

        {scenario === 'snr-compare' && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-slate-100 dark:border-slate-700/50 pt-3">
            <ControlSlider
              label="Configuration A: Channel SNR"
              value={snrA}
              min={0}
              max={40}
              step={1}
              unit="dB"
              decimals={0}
              onChange={setSnrA}
            />
            <ControlSlider
              label="Configuration B: Channel SNR"
              value={snrB}
              min={0}
              max={40}
              step={1}
              unit="dB"
              decimals={0}
              onChange={setSnrB}
            />
          </div>
        )}

        {scenario === 'if-bandwidth' && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 border-t border-slate-100 dark:border-slate-700/50 pt-3">
            <ControlSlider
              label="Configuration A: Narrow IF Bandwidth"
              value={ifBwA}
              min={isAudio ? 1000 : 12}
              max={isAudio ? 8000 : 120}
              step={isAudio ? 200 : 2}
              unit="Hz"
              decimals={0}
              onChange={setIfBwA}
            />
            <ControlSlider
              label="Configuration B: Wide IF Bandwidth"
              value={ifBwB}
              min={isAudio ? 1000 : 12}
              max={isAudio ? 8000 : 120}
              step={isAudio ? 200 : 2}
              unit="Hz"
              decimals={0}
              onChange={setIfBwB}
            />
          </div>
        )}
      </div>

      {/* Synchronized Time & Frequency Plots */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <PlotlyChart
          data={timeTraces}
          layout={{
            title: { text: timeTitle },
            xaxis: { title: { text: 'Time / Scan Axis' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          }}
          height={320}
        />
        <PlotlyChart
          data={freqTraces}
          layout={{
            title: { text: freqTitle },
            xaxis: { title: { text: 'Frequency (Hz)' } },
            yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
          }}
          height={320}
        />
      </div>

      {/* Comparison Metrics Table */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] overflow-hidden shadow-[var(--card-shadow)]">
        <div className="border-b border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-4 py-2.5 text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
          Quantitative Comparison Summary
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700/60 text-left text-xs">
            <thead className="bg-slate-50/70 dark:bg-[#162033]/80 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Metric / Dimension</th>
                <th className="px-4 py-2.5">Case A / Reference</th>
                <th className="px-4 py-2.5">Case B / Measured</th>
                <th className="px-4 py-2.5">Difference / Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50 font-mono tabular-nums">
              {summaryRows.map((r) => (
                <tr key={r.label}>
                  <td className="px-4 py-2 font-sans font-semibold text-slate-800 dark:text-slate-200">{r.label}</td>
                  <td className="px-4 py-2 text-emerald-700 dark:text-emerald-300">{r.a}</td>
                  <td className="px-4 py-2 text-orange-700 dark:text-orange-300">{r.b}</td>
                  <td className="px-4 py-2 text-slate-700 dark:text-slate-300">{r.delta}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
