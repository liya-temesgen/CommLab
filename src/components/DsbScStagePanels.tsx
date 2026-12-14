import { useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GitCompare,
  Layers,
  Lock,
  Radio,
  Unlock,
} from 'lucide-react';
import type { Data } from 'plotly.js';
import { ChannelAnalysisPanel } from './ChannelAnalysisPanel';
import { ExpandableDspBlock } from './ExpandableDspBlock';
import {
  FullAudioPlayersCard,
  MultimediaPerformanceSection,
  SynchronizedVideoComparisonPlayer,
} from './MultimediaSuperhetPanel';
import { PlotlyChart } from './PlotlyChart';
import type { DsbScParams, DsbScResult } from '../dsp/dsbSc';
import type {
  AudioChannelChoice,
  ExtractedVideoFrameData,
  MultiChannelAudioData,
  VideoComponentChoice,
  VideoExtractionMode,
} from '../dsp/mediaInputs';
import { SIGNAL_COLORS, SIGNAL_FILLS } from '../dsp/signalColors';
import type {
  FullAudioSuperhetResult,
  FullVideoSuperhetResult,
} from '../dsp/superhetMedia';

function decimateMulti(
  t: Float64Array,
  arrays: Float64Array[],
  maxPts = 1200
): { tMs: number[]; cols: number[][] } {
  const N = t.length;
  if (N === 0) return { tMs: [], cols: arrays.map(() => []) };
  const idxs: number[] = [];
  if (N <= maxPts) {
    for (let i = 0; i < N; i++) idxs.push(i);
  } else {
    const step = (N - 1) / (maxPts - 1);
    for (let i = 0; i < maxPts; i++) idxs.push(Math.round(i * step));
  }
  return {
    tMs: idxs.map((i) => t[i] * 1000),
    cols: arrays.map((arr) => idxs.map((i) => arr[i] ?? 0)),
  };
}

function sliceSpec(
  freqs: ArrayLike<number>,
  vals: ArrayLike<number>,
  fMaxHz: number,
  fMinHz = -Infinity,
  maxPts = 1100
) {
  const f: number[] = [];
  const y: number[] = [];
  const N = Math.min(freqs.length, vals.length);
  const stride = N > maxPts ? Math.ceil(N / maxPts) : 1;
  for (let i = 0; i < N; i += stride) {
    const fv = freqs[i];
    if (fv >= fMinHz && fv <= fMaxHz) {
      f.push(fv);
      y.push(vals[i]);
    }
  }
  return { f, y };
}

function fmtPower(w: number): string {
  if (!Number.isFinite(w)) return '0.000 W';
  if (Math.abs(w) < 1e-5 && w > 0) return `${w.toExponential(2)} W`;
  if (Math.abs(w) < 1e-3 && w > 0) return `${(w * 1000).toFixed(3)} mW`;
  return `${w.toFixed(4)} W`;
}

// =========================================================================
// STAGE 1: DSB-SC TRANSMITTER PANEL (Balanced / Product Modulator)
// =========================================================================

export function DsbTransmitterStagePanel({
  params,
  sim,
  inputSource,
  audioChannel,
  extractionMode,
  videoComponent,
}: {
  params: DsbScParams;
  sim: DsbScResult;
  inputSource: 'math' | 'audio' | 'video';
  audioChannel: AudioChannelChoice;
  extractionMode: VideoExtractionMode;
  videoComponent: VideoComponentChoice;
}) {
  const [showEnvelope, setShowEnvelope] = useState(true);
  const [showCarrier, setShowCarrier] = useState(false);
  const [zoomRf, setZoomRf] = useState(true);
  const [spectrumDomain, setSpectrumDomain] = useState<'double' | 'single'>('double');
  const [specScale, setSpecScale] = useState<'linear' | 'db'>('linear');
  const [expandAllBlocks, setExpandAllBlocks] = useState(false);

  const Gm = params.messageInputGain ?? 1.0;
  const Gc = params.carrierInputGain ?? 1.0;
  const Gmod = params.productModulatorGain ?? 1.0;
  const kScale = params.modulatorScalingFactor ?? 1.0;
  const kTxTotal = Gm * Gc * Gmod * kScale;

  const fc = sim.metrics.carrierFrequencyHz;
  const W = sim.metrics.messageBandwidthHz;
  const fs = sim.metrics.sampleRateHz;

  const maxPtsSamples =
    inputSource !== 'math' && zoomRf && fc > 1500
      ? Math.min(sim.t.length, Math.round(fs * 0.004))
      : sim.t.length;

  const waveView = useMemo(() => {
    const subT = sim.t.subarray(0, maxPtsSamples);
    const subTx = sim.transmitted.subarray(0, maxPtsSamples);
    const subM = sim.message.subarray(0, maxPtsSamples);
    const subC = sim.carrier.subarray(0, maxPtsSamples);
    return decimateMulti(subT, [subTx, subM, subC], 1200);
  }, [sim.t, sim.transmitted, sim.message, sim.carrier, maxPtsSamples]);

  const txTraces = useMemo<Data[]>(() => {
    const traces: Data[] = [
      {
        x: waveView.tMs,
        y: waveView.cols[0],
        type: 'scatter',
        mode: 'lines',
        name: 'Transmitted DSB-SC s_tx(t)',
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.7 },
      },
      {
        x: waveView.tMs,
        y: waveView.cols[1],
        type: 'scatter',
        mode: 'lines',
        name: 'Message m(t)',
        line: { color: SIGNAL_COLORS.originalMessage, width: 1.9 },
      },
    ];
    if (showEnvelope) {
      const envScale = kTxTotal * params.carrierAmplitude;
      const upper = waveView.cols[1].map((v) => envScale * v);
      const lower = waveView.cols[1].map((v) => -envScale * v);
      traces.push(
        {
          x: waveView.tMs,
          y: upper,
          type: 'scatter',
          mode: 'lines',
          name: '±Envelope K_tx·Ac·m(t)',
          line: { color: '#dc2626', width: 1.6, dash: 'dash' },
        },
        {
          x: waveView.tMs,
          y: lower,
          type: 'scatter',
          mode: 'lines',
          name: 'Lower Envelope',
          showlegend: false,
          line: { color: '#94a3b8', width: 1.2, dash: 'dot' },
        }
      );
    }
    if (showCarrier) {
      traces.push({
        x: waveView.tMs,
        y: waveView.cols[2],
        type: 'scatter',
        mode: 'lines',
        name: 'Carrier c(t)',
        line: { color: SIGNAL_COLORS.localOscillator, width: 1.1, dash: 'dot' },
      });
    }
    return traces;
  }, [waveView, showEnvelope, showCarrier, kTxTotal, params.carrierAmplitude]);

  const specMaxHz = Math.min(fs * 0.49, Math.max(fc + Math.max(W * 2.5, 220), 1200));

  const txSpectrumTraces = useMemo<Data[]>(() => {
    if (spectrumDomain === 'double') {
      const txY =
        specScale === 'linear'
          ? sim.spectrumTransmitted.ampDouble
          : Array.from(sim.spectrumTransmitted.ampDouble, (v) => 20 * Math.log10(Math.max(1e-7, v)));
      const msgY =
        specScale === 'linear'
          ? sim.spectrumMessage.ampDouble
          : Array.from(sim.spectrumMessage.ampDouble, (v) => 20 * Math.log10(Math.max(1e-7, v)));
      const sTx = sliceSpec(sim.spectrumTransmitted.freqsDouble, txY, specMaxHz, -specMaxHz);
      const sMsg = sliceSpec(sim.spectrumMessage.freqsDouble, msgY, specMaxHz, -specMaxHz);
      return [
        {
          x: sTx.f,
          y: sTx.y,
          type: 'scatter',
          mode: 'lines',
          name: `DSB-SC S_tx(f) (B = 2W = ${(2 * W).toFixed(0)} Hz)`,
          line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.0 },
          fill: specScale === 'linear' ? 'tozeroy' : undefined,
          fillcolor: SIGNAL_FILLS.transmittedSignal,
        },
        {
          x: sMsg.f,
          y: sMsg.y,
          type: 'scatter',
          mode: 'lines',
          name: 'Baseband M(f)',
          line: { color: SIGNAL_COLORS.originalMessage, width: 1.7, dash: 'dash' },
        },
      ];
    }

    const txY =
      specScale === 'linear'
        ? sim.spectrumTransmitted.ampSingle
        : sim.spectrumTransmitted.dbSingle;
    const msgY =
      specScale === 'linear'
        ? sim.spectrumMessage.ampSingle
        : sim.spectrumMessage.dbSingle;
    const sTx = sliceSpec(sim.spectrumTransmitted.freqsSingle, txY, specMaxHz, 0);
    const sMsg = sliceSpec(sim.spectrumMessage.freqsSingle, msgY, specMaxHz, 0);
    return [
      {
        x: sTx.f,
        y: sTx.y,
        type: 'scatter',
        mode: 'lines',
        name: `DSB-SC |S_tx(f)| (B = 2W = ${(2 * W).toFixed(0)} Hz)`,
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.1 },
        fill: specScale === 'linear' ? 'tozeroy' : undefined,
        fillcolor: SIGNAL_FILLS.transmittedSignal,
      },
      {
        x: sMsg.f,
        y: sMsg.y,
        type: 'scatter',
        mode: 'lines',
        name: `Baseband |M(f)| (W = ${W.toFixed(0)} Hz)`,
        line: { color: SIGNAL_COLORS.originalMessage, width: 1.7, dash: 'dash' },
      },
    ];
  }, [sim.spectrumTransmitted, sim.spectrumMessage, spectrumDomain, specScale, specMaxHz, W]);

  const txSpectrumShapes = useMemo(() => {
    if (spectrumDomain === 'double') {
      return [
        {
          type: 'line' as const,
          x0: fc,
          x1: fc,
          y0: 0,
          y1: 1,
          yref: 'paper' as const,
          line: { color: '#dc2626', width: 1.3, dash: 'dot' as const },
        },
        {
          type: 'line' as const,
          x0: -fc,
          x1: -fc,
          y0: 0,
          y1: 1,
          yref: 'paper' as const,
          line: { color: '#dc2626', width: 1.3, dash: 'dot' as const },
        },
      ];
    }
    return [
      {
        type: 'line' as const,
        x0: fc,
        x1: fc,
        y0: 0,
        y1: 1,
        yref: 'paper' as const,
        line: { color: '#dc2626', width: 1.4, dash: 'dot' as const },
      },
      {
        type: 'rect' as const,
        x0: Math.max(0, fc - W),
        x1: fc,
        y0: 0,
        y1: 1,
        yref: 'paper' as const,
        fillcolor: 'rgba(245, 158, 11, 0.08)',
        line: { width: 0 },
      },
      {
        type: 'rect' as const,
        x0: fc,
        x1: fc + W,
        y0: 0,
        y1: 1,
        yref: 'paper' as const,
        fillcolor: 'rgba(8, 145, 178, 0.08)',
        line: { width: 0 },
      },
    ];
  }, [spectrumDomain, fc, W]);

  const txBlockKeyPrefix = expandAllBlocks ? 'open' : 'closed';

  return (
    <div className="space-y-5">
      {/* Overview Summary Card */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-blue-600 dark:text-sky-400 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Stage 1: DSB-SC Balanced (Product) Modulator Transmitter
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              s_tx(t) = k_scale · G_mod · [G_m · m(t)] · [G_c · A_c cos(2πf_c t + φ_c)] — Double
              sidebands at f_c ± f_m with carrier suppressed at f_c.
              {inputSource === 'audio' && ` · Active source: Audio (${audioChannel})`}
              {inputSource === 'video' &&
                ` · Active source: Video (${extractionMode}, ${videoComponent})`}
            </p>
          </div>
          <span className="shrink-0 whitespace-nowrap rounded border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 px-2.5 py-1 font-mono text-[11px] font-semibold text-emerald-800 dark:text-emerald-300">
            Carrier Supp: {sim.metrics.carrierSuppressionDb.toFixed(1)} dB
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 xl:grid-cols-6 font-mono text-xs tabular-nums">
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Carrier Freq (fc)</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">{fc.toFixed(0)} Hz</div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Message / TX BW</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {W.toFixed(0)} / {(2 * W).toFixed(0)} Hz
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Total TX Gain (K_tx)</div>
            <div className="mt-0.5 font-semibold text-blue-700 dark:text-sky-300">{kTxTotal.toFixed(2)}×</div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">TX Peak / RMS</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {sim.txStats.transmitted.peakV.toFixed(2)} / {sim.txStats.transmitted.rmsV.toFixed(2)} V
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">TX Mean Power (Ps)</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {fmtPower(sim.metrics.measuredTxPowerW)}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">LSB / USB Peaks</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {sim.metrics.measuredLsbPeakV.toFixed(2)} / {sim.metrics.measuredUsbPeakV.toFixed(2)} V
            </div>
          </div>
        </div>
      </div>

      {/* Main TX Waveform & Suppressed-Carrier Spectrum */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-2 shadow-[var(--card-shadow)]">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Transmitted DSB-SC Waveform &amp; Envelope Phase Reversals
            </span>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 dark:text-slate-400">
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showEnvelope}
                  onChange={(e) => setShowEnvelope(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                />
                <span>Envelope</span>
              </label>
              <label className="flex items-center gap-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showCarrier}
                  onChange={(e) => setShowCarrier(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                />
                <span>Carrier</span>
              </label>
              {inputSource !== 'math' && fc > 1500 && (
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={zoomRf}
                    onChange={(e) => setZoomRf(e.target.checked)}
                    className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                  />
                  <span>RF Zoom (4ms)</span>
                </label>
              )}
            </div>
          </div>
          <PlotlyChart
            height={295}
            data={txTraces}
            layout={{
              xaxis: { title: { text: 'Time t (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-2 shadow-[var(--card-shadow)]">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Suppressed-Carrier Spectrum S_tx(f) vs. Baseband M(f)
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSpectrumDomain('double')}
                  className={`rounded px-2 py-0.5 font-medium ${
                    spectrumDomain === 'double'
                      ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Double-Sided
                </button>
                <button
                  type="button"
                  onClick={() => setSpectrumDomain('single')}
                  className={`rounded px-2 py-0.5 font-medium ${
                    spectrumDomain === 'single'
                      ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Single-Sided
                </button>
              </div>
              <div className="inline-flex rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSpecScale('linear')}
                  className={`rounded px-2 py-0.5 font-medium ${
                    specScale === 'linear'
                      ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Linear
                </button>
                <button
                  type="button"
                  onClick={() => setSpecScale('db')}
                  className={`rounded px-2 py-0.5 font-medium ${
                    specScale === 'db' ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  dB
                </button>
              </div>
            </div>
          </div>
          <PlotlyChart
            height={295}
            data={txSpectrumTraces}
            layout={{
              xaxis: {
                title: { text: 'Frequency f (Hz)' },
                range: spectrumDomain === 'double' ? [-specMaxHz, specMaxHz] : [0, specMaxHz],
              },
              yaxis: {
                title: { text: specScale === 'linear' ? 'Magnitude (V)' : 'Magnitude (dBV)' },
                rangemode: specScale === 'linear' ? 'tozero' : 'normal',
              },
              shapes: txSpectrumShapes,
            }}
          />
        </div>
      </div>

      {/* Block-by-Block Transmitter Signal Chain (All 6 Blocks) */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
            <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
            <span>Transmitter Block-by-Block Signals &amp; Spectra (6 Stages)</span>
          </div>
          <button
            type="button"
            onClick={() => setExpandAllBlocks((v) => !v)}
            className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B]"
          >
            {expandAllBlocks ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" /> Collapse Stages
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" /> Expand All 6 Stages
              </>
            )}
          </button>
        </div>

        <ExpandableDspBlock
          key={`tx1-${txBlockKeyPrefix}`}
          stepLabel="TX-1"
          title="1. Original Message Signal m(t)"
          subtitle="Zero-DC conditioned baseband message entering transmitter input"
          equation={`W = ${W.toFixed(1)} Hz`}
          parameterChips={[
            { label: 'Peak', value: `${sim.txStats.message.peakV.toFixed(3)} V` },
            { label: 'RMS', value: `${sim.txStats.message.rmsV.toFixed(3)} V` },
          ]}
          tSec={sim.t}
          inputWave={sim.rawMessage}
          outputWave={sim.message}
          inputLabel="Raw Input"
          outputLabel="Message m(t)"
          inputSpectrum={sim.spectrumMessage}
          outputSpectrum={sim.spectrumMessage}
          spectrumMaxHz={Math.max(W * 4, 250)}
          inputStats={sim.txStats.message}
          outputStats={sim.txStats.message}
          inputColor="#94a3b8"
          outputColor={SIGNAL_COLORS.originalMessage}
          defaultExpanded={expandAllBlocks}
        />

        <ExpandableDspBlock
          key={`tx2-${txBlockKeyPrefix}`}
          stepLabel="TX-2"
          title="2. Message After Input Gain m_gained(t)"
          subtitle="Baseband amplifier stage scaling message amplitude prior to balanced modulation"
          equation={`m_gained(t) = ${Gm.toFixed(2)} · m(t)`}
          parameterChips={[{ label: 'G_m', value: `${Gm.toFixed(2)}×` }]}
          tSec={sim.t}
          inputWave={sim.message}
          outputWave={sim.gainedMessage}
          inputLabel="m(t)"
          outputLabel="m_gained(t)"
          inputSpectrum={sim.spectrumMessage}
          outputSpectrum={sim.spectrumGainedMessage}
          spectrumMaxHz={Math.max(W * 4, 250)}
          inputStats={sim.txStats.message}
          outputStats={sim.txStats.gainedMessage}
          inputColor={SIGNAL_COLORS.originalMessage}
          outputColor={SIGNAL_COLORS.secondaryAccent}
          defaultExpanded={expandAllBlocks}
        />

        <ExpandableDspBlock
          key={`tx3-${txBlockKeyPrefix}`}
          stepLabel="TX-3"
          title="3. Carrier Oscillator c(t)"
          subtitle="Unmodulated RF carrier wave generated at carrier frequency fc"
          equation={`c(t) = ${params.carrierAmplitude.toFixed(2)}·cos(2π·${fc}t + ${params.carrierPhaseDeg}°)`}
          parameterChips={[
            { label: 'Ac', value: `${params.carrierAmplitude.toFixed(2)} V` },
            { label: 'fc', value: `${fc} Hz` },
            { label: 'φc', value: `${params.carrierPhaseDeg}°` },
          ]}
          tSec={sim.t}
          inputWave={sim.carrier}
          outputWave={sim.carrier}
          inputLabel="Oscillator"
          outputLabel="Carrier c(t)"
          inputSpectrum={sim.spectrumCarrier}
          outputSpectrum={sim.spectrumCarrier}
          spectrumMaxHz={specMaxHz}
          inputStats={sim.txStats.carrier}
          outputStats={sim.txStats.carrier}
          inputColor="#94a3b8"
          outputColor={SIGNAL_COLORS.localOscillator}
          defaultExpanded={expandAllBlocks}
        />

        <ExpandableDspBlock
          key={`tx4-${txBlockKeyPrefix}`}
          stepLabel="TX-4"
          title="4. Carrier After Gain c_gained(t)"
          subtitle="Carrier buffer amplifier scaling local TX carrier level before multiplier"
          equation={`c_gained(t) = ${Gc.toFixed(2)} · c(t)`}
          parameterChips={[{ label: 'G_c', value: `${Gc.toFixed(2)}×` }]}
          tSec={sim.t}
          inputWave={sim.carrier}
          outputWave={sim.gainedCarrier}
          inputLabel="c(t)"
          outputLabel="c_gained(t)"
          inputSpectrum={sim.spectrumCarrier}
          outputSpectrum={sim.spectrumGainedCarrier}
          spectrumMaxHz={specMaxHz}
          inputStats={sim.txStats.carrier}
          outputStats={sim.txStats.gainedCarrier}
          inputColor={SIGNAL_COLORS.localOscillator}
          outputColor={SIGNAL_COLORS.ifSignal}
          defaultExpanded={expandAllBlocks}
        />

        <ExpandableDspBlock
          key={`tx5-${txBlockKeyPrefix}`}
          stepLabel="TX-5"
          title="5. Product Modulator Output s_prod(t)"
          subtitle="Balanced multiplier translates baseband energy symmetrically to fc ± W with zero DC carrier term"
          equation={`s_prod(t) = ${Gmod.toFixed(2)} · m_gained(t) · c_gained(t)`}
          parameterChips={[
            { label: 'G_mod', value: `${Gmod.toFixed(2)}×` },
            { label: 'Supp', value: `${sim.metrics.carrierSuppressionDb.toFixed(1)} dB` },
          ]}
          tSec={sim.t}
          inputWave={sim.gainedMessage}
          outputWave={sim.productModOutput}
          inputLabel="m_gained(t)"
          outputLabel="s_prod(t)"
          inputSpectrum={sim.spectrumGainedMessage}
          outputSpectrum={sim.spectrumProductMod}
          spectrumMaxHz={specMaxHz}
          inputStats={sim.txStats.gainedMessage}
          outputStats={sim.txStats.productModOutput}
          inputColor={SIGNAL_COLORS.originalMessage}
          outputColor={SIGNAL_COLORS.transmittedSignal}
          defaultExpanded={expandAllBlocks}
        />

        <ExpandableDspBlock
          key={`tx6-${txBlockKeyPrefix}-final`}
          stepLabel="TX-6"
          title="6. Final Transmitted DSB-SC Signal s_tx(t)"
          subtitle="Output scaling amplifier stage feeding the Communication Channel directly"
          equation={`s_tx(t) = ${kScale.toFixed(2)} · s_prod(t)`}
          parameterChips={[
            { label: 'k_scale', value: `${kScale.toFixed(2)}×` },
            { label: 'P_tx', value: fmtPower(sim.metrics.measuredTxPowerW) },
          ]}
          tSec={sim.t}
          inputWave={sim.productModOutput}
          outputWave={sim.transmitted}
          inputLabel="s_prod(t)"
          outputLabel="s_tx(t)"
          inputSpectrum={sim.spectrumProductMod}
          outputSpectrum={sim.spectrumTransmitted}
          spectrumMaxHz={specMaxHz}
          inputStats={sim.txStats.productModOutput}
          outputStats={sim.txStats.transmitted}
          inputColor={SIGNAL_COLORS.secondaryAccent}
          outputColor={SIGNAL_COLORS.transmittedSignal}
          defaultExpanded={true}
        />
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 2: DSB-SC COMMUNICATION CHANNEL PANEL (Reuses Shared Channel Panel)
// =========================================================================

export function DsbChannelStagePanel({
  params,
  sim,
  inputSource,
}: {
  params: DsbScParams;
  sim: DsbScResult;
  inputSource: 'math' | 'audio' | 'video';
}) {
  const [expandAllSteps, setExpandAllSteps] = useState(false);
  const ch = sim.channelDetail;
  const fc = sim.metrics.carrierFrequencyHz;
  const W = sim.metrics.messageBandwidthHz;
  const fs = sim.metrics.sampleRateHz;
  const specSpanMax = Math.min(
    fs * 0.49,
    Math.max(fc + Math.max(W * 2.5, 450), (params.narrowbandFreqHz ?? fc) + 350, 1200)
  );
  const gainDb = 20 * Math.log10(Math.max(1e-4, ch.effectiveGain));
  const stepKey = expandAllSteps ? 'open' : 'closed';

  return (
    <div className="space-y-4">
      <ChannelAnalysisPanel
        title="Communication Channel (Stage 1 DSB-SC TX Output s_tx(t) → Parallel Receivers)"
        channelMode={ch.mode}
        t={sim.t}
        transmitted={sim.transmitted}
        received={ch.received}
        noise={ch.noise}
        thermalNoise={ch.thermalNoise}
        awgnNoise={ch.awgnNoise}
        impulseNoise={ch.impulseNoise}
        narrowbandNoise={ch.narrowbandInterference}
        channelFreqsHz={ch.responseFreqsHz}
        channelResponseMag={ch.responseMag}
        spectrumTx={sim.spectrumTransmitted}
        spectrumRx={sim.spectrumReceived}
        minSpectrumFreqHz={Math.max(0, fc - (inputSource === 'audio' ? 5000 : Math.max(450, W * 2.5)))}
        maxSpectrumFreqHz={Math.min(
          fs * 0.49,
          fc + (inputSource === 'audio' ? 5000 : Math.max(450, W * 2.5))
        )}
        txPowerW={ch.transmittedPowerW}
        rxPowerW={sim.metrics.receivedPowerW}
        noisePowerW={ch.noisePowerW}
        measuredSnrDb={ch.measuredSnrDb}
        inputSnrDb={ch.inputSnrDb}
        outputSnrDb={ch.outputSnrDb}
        thermalTheoreticalPowerW={ch.thermalTheoreticalPowerW}
        thermalNoisePowerDbm={ch.thermalNoisePowerDbm}
        thermalNoisePowerW={ch.thermalNoisePowerW}
        awgnPowerW={ch.awgnPowerW}
        impulsePowerW={ch.impulsePowerW}
        interferencePowerW={ch.interferencePowerW}
        effectiveBandwidthHz={ch.effectiveBandwidthHz}
        effectiveGain={ch.effectiveGain}
        phaseDistortionDeg={ch.phaseDistortionDeg}
        freqOffsetHz={ch.mode === 'ideal' ? 0 : (params.channelFreqOffsetHz ?? 0)}
        hasFreqSelective={ch.mode === 'impaired' && Boolean(params.channelFreqSelectiveEnabled)}
      />

      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
            <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
            <span>Sequential Channel Stage Waveforms &amp; Spectra</span>
          </div>
          <button
            type="button"
            onClick={() => setExpandAllSteps((v) => !v)}
            className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B]"
          >
            {expandAllSteps ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" /> Collapse Steps
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" /> Expand All Steps
              </>
            )}
          </button>
        </div>

        <ExpandableDspBlock
          key={`chA-${stepKey}`}
          stepLabel="CH-A"
          title="Channel Input → After Gain / Attenuation"
          subtitle="Linear propagation path gain g (and equivalent attenuation/gain in dB)"
          equation={`y_gain(t) = ${ch.effectiveGain.toFixed(3)} · s_tx(t) (${gainDb >= 0 ? '+' : ''}${gainDb.toFixed(1)} dB)`}
          parameterChips={[
            { label: 'Gain', value: `${ch.effectiveGain.toFixed(2)}×` },
            { label: 'dB', value: `${gainDb >= 0 ? '+' : ''}${gainDb.toFixed(1)} dB` },
          ]}
          tSec={sim.t}
          inputWave={sim.transmitted}
          outputWave={ch.afterGainSignal}
          inputLabel="Channel Input"
          outputLabel="After Gain"
          inputSpectrum={sim.channelSpectra.input}
          outputSpectrum={sim.channelSpectra.afterGain}
          spectrumMaxHz={specSpanMax}
          inputStats={sim.channelStats.input}
          outputStats={sim.channelStats.afterGain}
          inputColor={SIGNAL_COLORS.transmittedSignal}
          outputColor={SIGNAL_COLORS.channelOutput}
          defaultExpanded={true}
        />

        <ExpandableDspBlock
          key={`chB-${stepKey}`}
          stepLabel="CH-B"
          title="After Bandwidth Limitation B_ch"
          subtitle="Passband Butterworth filter centered around fc"
          equation={
            Number.isFinite(ch.effectiveBandwidthHz)
              ? `Passband |f - ${fc}| ≤ ${(ch.effectiveBandwidthHz * 0.5).toFixed(0)} Hz`
              : 'Unlimited Bandwidth (Bypassed)'
          }
          parameterChips={[
            {
              label: 'B_ch',
              value: Number.isFinite(ch.effectiveBandwidthHz)
                ? `${ch.effectiveBandwidthHz.toFixed(0)} Hz`
                : 'Unlimited',
            },
          ]}
          tSec={sim.t}
          inputWave={ch.afterGainSignal}
          outputWave={ch.afterBandwidthSignal}
          inputLabel="After Gain"
          outputLabel="After BW Limit"
          inputSpectrum={sim.channelSpectra.afterGain}
          outputSpectrum={sim.channelSpectra.afterBandwidth}
          spectrumMaxHz={specSpanMax}
          inputStats={sim.channelStats.afterGain}
          outputStats={sim.channelStats.afterBandwidth}
          defaultExpanded={expandAllSteps}
        />

        <ExpandableDspBlock
          key={`chC-${stepKey}`}
          stepLabel="CH-C"
          title="After Phase Distortion, Carrier Drift & Multipath Fading"
          subtitle="Applies phase shift Δθ_ch, frequency drift Δf_ch, and optional spectral tilt/notch"
          equation={`Δθ_ch = ${ch.phaseDistortionDeg.toFixed(1)}°, Δf_ch = ${(ch.mode === 'ideal' ? 0 : (params.channelFreqOffsetHz ?? 0)).toFixed(1)} Hz`}
          parameterChips={[
            { label: 'Phase', value: `${ch.phaseDistortionDeg.toFixed(0)}°` },
            {
              label: 'Drift',
              value: `${(ch.mode === 'ideal' ? 0 : (params.channelFreqOffsetHz ?? 0)).toFixed(0)} Hz`,
            },
          ]}
          tSec={sim.t}
          inputWave={ch.afterBandwidthSignal}
          outputWave={ch.afterPhaseSignal}
          inputLabel="After BW"
          outputLabel="After Phase/Drift"
          inputSpectrum={sim.channelSpectra.afterBandwidth}
          outputSpectrum={sim.channelSpectra.afterPhase}
          spectrumMaxHz={specSpanMax}
          inputStats={sim.channelStats.afterBandwidth}
          outputStats={sim.channelStats.afterPhase}
          defaultExpanded={expandAllSteps}
        />

        <ExpandableDspBlock
          key={`chD-${stepKey}`}
          stepLabel="CH-D"
          title="After AWGN Noise"
          subtitle="Zero-mean broadband Gaussian noise per SNR(dB) or explicit variance"
          equation={`P_awgn = ${fmtPower(ch.awgnPowerW)}`}
          parameterChips={[{ label: 'AWGN', value: fmtPower(ch.awgnPowerW) }]}
          tSec={sim.t}
          inputWave={ch.afterPhaseSignal}
          outputWave={ch.afterAwgnSignal}
          inputLabel="Clean Impaired"
          outputLabel="+ AWGN"
          inputSpectrum={sim.channelSpectra.afterPhase}
          outputSpectrum={sim.channelSpectra.afterAwgn}
          spectrumMaxHz={specSpanMax}
          inputStats={sim.channelStats.afterPhase}
          outputStats={sim.channelStats.afterAwgn}
          defaultExpanded={expandAllSteps}
        />

        <ExpandableDspBlock
          key={`chE-${stepKey}`}
          stepLabel="CH-E"
          title="After Thermal Noise (N = k·T·B)"
          subtitle="Boltzmann thermal noise floor scaled by T (K), bandwidth B (Hz), and preamp gain"
          equation={`kTB = ${ch.thermalTheoreticalPowerW.toExponential(2)} W | Scaled = ${fmtPower(ch.thermalNoisePowerW)}`}
          parameterChips={[
            { label: 'T', value: `${params.temperatureK ?? 290} K` },
            { label: 'Thermal', value: fmtPower(ch.thermalNoisePowerW) },
          ]}
          tSec={sim.t}
          inputWave={ch.afterAwgnSignal}
          outputWave={ch.afterThermalSignal}
          inputLabel="+ AWGN"
          outputLabel="+ Thermal"
          inputSpectrum={sim.channelSpectra.afterAwgn}
          outputSpectrum={sim.channelSpectra.afterThermal}
          spectrumMaxHz={specSpanMax}
          inputStats={sim.channelStats.afterAwgn}
          outputStats={sim.channelStats.afterThermal}
          defaultExpanded={expandAllSteps}
        />

        <ExpandableDspBlock
          key={`chF-${stepKey}`}
          stepLabel="CH-F"
          title="After Impulse Noise Bursts"
          subtitle="Random burst interference spikes with configurable amplitude, rate, and pulse width"
          equation={`P_impulse = ${fmtPower(ch.impulsePowerW)}`}
          parameterChips={[{ label: 'Impulse', value: fmtPower(ch.impulsePowerW) }]}
          tSec={sim.t}
          inputWave={ch.afterThermalSignal}
          outputWave={ch.afterImpulseSignal}
          inputLabel="+ Thermal"
          outputLabel="+ Impulse"
          inputSpectrum={sim.channelSpectra.afterThermal}
          outputSpectrum={sim.channelSpectra.afterImpulse}
          spectrumMaxHz={specSpanMax}
          inputStats={sim.channelStats.afterThermal}
          outputStats={sim.channelStats.afterImpulse}
          defaultExpanded={expandAllSteps}
        />

        <ExpandableDspBlock
          key={`chG-${stepKey}`}
          stepLabel="CH-G"
          title="After Narrowband Interference (Final Channel Output r(t))"
          subtitle="Adds sinusoidal interferer tone and delivers r(t) simultaneously to Coherent Detector & Costas Loop"
          equation={`P_nb = ${fmtPower(ch.interferencePowerW)} | Output SNR = ${Number.isFinite(ch.outputSnrDb) ? `${ch.outputSnrDb.toFixed(2)} dB` : '∞'}`}
          parameterChips={[
            { label: 'Interferer', value: fmtPower(ch.interferencePowerW) },
            {
              label: 'RX SNR',
              value: Number.isFinite(ch.outputSnrDb) ? `${ch.outputSnrDb.toFixed(2)} dB` : '∞',
            },
          ]}
          tSec={sim.t}
          inputWave={ch.afterImpulseSignal}
          outputWave={ch.received}
          inputLabel="+ Impulse"
          outputLabel="Received r(t)"
          inputSpectrum={sim.channelSpectra.afterImpulse}
          outputSpectrum={sim.channelSpectra.afterInterference}
          spectrumMaxHz={specSpanMax}
          inputStats={sim.channelStats.afterImpulse}
          outputStats={sim.channelStats.afterInterference}
          outputColor={SIGNAL_COLORS.channelOutput}
          defaultExpanded={expandAllSteps}
        />
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 3A: DSB-SC COHERENT DETECTOR PANEL
// =========================================================================

export function DsbCoherentReceiverPanel({
  params,
  sim,
  inputSource,
  audioData,
  origAudioUrl,
  recAudioUrl,
  fullAudioResult,
  fullAudioProgress,
  fullAudioError,
  videoFrames,
  selectedFrameIdx,
  onSelectFrame,
  extractionMode,
  scanPosition,
  roiX,
  roiY,
  roiRadius,
  videoComponent,
  fullVideoResult,
  fullVideoProgress,
  fullVideoError,
  videoRecAudioUrl,
}: {
  params: DsbScParams;
  sim: DsbScResult;
  inputSource: 'math' | 'audio' | 'video';
  audioData: MultiChannelAudioData;
  origAudioUrl: string | null;
  recAudioUrl: string | null;
  fullAudioResult: FullAudioSuperhetResult | null;
  fullAudioProgress: { pct: number; detail: string } | null;
  fullAudioError: string | null;
  videoFrames: ExtractedVideoFrameData[];
  selectedFrameIdx: number;
  onSelectFrame: (idx: number) => void;
  extractionMode: VideoExtractionMode;
  scanPosition: number;
  roiX: number;
  roiY: number;
  roiRadius: number;
  videoComponent: VideoComponentChoice;
  fullVideoResult: FullVideoSuperhetResult | null;
  fullVideoProgress: { pct: number; detail: string } | null;
  fullVideoError: string | null;
  videoRecAudioUrl: string | null;
}) {
  const { metrics } = sim;
  const fc = metrics.carrierFrequencyHz;
  const W = metrics.messageBandwidthHz;
  const fs = metrics.sampleRateHz;
  const loFreq = (params.loFrequencyHz ?? fc) + params.loFreqOffsetHz;
  const loPhaseTot = (params.loPhaseDeg ?? 0) + params.loPhaseErrorDeg;
  const rxMultGain = params.rxMultiplierGain ?? 1.0;
  const rxOutGain = params.rxOutputGain ?? 1.0;

  const rfZoomPts = Math.min(sim.t.length, Math.max(80, Math.round((8 / Math.max(20, fc)) * fs)));
  const fullView = useMemo(
    () =>
      decimateMulti(
        sim.t,
        [
          sim.received,
          sim.productOutput,
          sim.lpfOutput,
          sim.recoveredMessage,
          sim.message,
        ],
        1100
      ),
    [sim.t, sim.received, sim.productOutput, sim.lpfOutput, sim.recoveredMessage, sim.message]
  );
  const loZoomView = useMemo(
    () =>
      decimateMulti(
        sim.t.subarray(0, rfZoomPts),
        [sim.localOscillator.subarray(0, rfZoomPts)],
        600
      ),
    [sim.t, sim.localOscillator, rfZoomPts]
  );

  const specMaxRf = Math.min(fs * 0.49, Math.max(2 * fc + W * 2.5, 1600));
  const specMaxBb = Math.min(fs * 0.49, Math.max(W * 4, params.lpfCutoffHz * 2.5, 350));

  const rxSpec = useMemo(
    () => sliceSpec(sim.spectrumReceived.freqsSingle, sim.spectrumReceived.ampSingle, specMaxRf, 0),
    [sim.spectrumReceived, specMaxRf]
  );
  const prodSpec = useMemo(
    () => sliceSpec(sim.spectrumProduct.freqsSingle, sim.spectrumProduct.ampSingle, specMaxRf, 0),
    [sim.spectrumProduct, specMaxRf]
  );
  const lpfSpec = useMemo(
    () => sliceSpec(sim.spectrumLpf.freqsSingle, sim.spectrumLpf.ampSingle, specMaxBb, 0),
    [sim.spectrumLpf, specMaxBb]
  );
  const recSpec = useMemo(
    () => sliceSpec(sim.spectrumRecovered.freqsSingle, sim.spectrumRecovered.ampSingle, specMaxBb, 0),
    [sim.spectrumRecovered, specMaxBb]
  );
  const msgSpec = useMemo(
    () => sliceSpec(sim.spectrumMessage.freqsSingle, sim.spectrumMessage.ampSingle, specMaxBb, 0),
    [sim.spectrumMessage, specMaxBb]
  );

  return (
    <div className="space-y-5">
      {/* Multimedia Full-Duration Players & Performance Reports when Audio or Video Active */}
      {inputSource === 'audio' && (
        <div className="space-y-4">
          <FullAudioPlayersCard
            audioData={audioData}
            origUrl={origAudioUrl}
            recUrl={recAudioUrl}
            fullResult={fullAudioResult}
            progress={fullAudioProgress}
            error={fullAudioError}
          />
          <MultimediaPerformanceSection
            fullAudioResult={fullAudioResult}
            fullVideoResult={null}
            selectedFrameIdx={0}
          />
        </div>
      )}

      {inputSource === 'video' && videoFrames.length > 0 && (
        <div className="space-y-4">
          <SynchronizedVideoComparisonPlayer
            frames={videoFrames}
            fullResult={fullVideoResult}
            progress={fullVideoProgress}
            error={fullVideoError}
            selectedFrameIdx={selectedFrameIdx}
            onFrameIdxChange={onSelectFrame}
            extractionMode={extractionMode}
            scanPosition={scanPosition}
            roiX={roiX}
            roiY={roiY}
            roiRadius={roiRadius}
            videoComponent={videoComponent}
            recAudioUrl={videoRecAudioUrl}
          />
          <MultimediaPerformanceSection
            fullAudioResult={null}
            fullVideoResult={fullVideoResult}
            selectedFrameIdx={selectedFrameIdx}
          />
        </div>
      )}

      {/* Coherent Receiver Summary */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Receiver 1: Coherent (Synchronous Product) Detector
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              c_LO(t) = A&apos;_c cos(2π·{loFreq.toFixed(1)}t + {loPhaseTot.toFixed(1)}°) → v_mix(t)
              = 2·G_mult·r(t)·c_LO(t) → LPF ({params.lpfType}, fc={params.lpfCutoffHz} Hz, order{' '}
              {params.lpfOrder}) → {params.agcEnabled === false ? 'Manual Gain' : 'AGC Normalized'}.
            </p>
          </div>
          <span
            className={`shrink-0 rounded border px-2.5 py-1 font-mono text-xs font-semibold ${
              metrics.correlation > 0.96
                ? 'border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                : metrics.correlation > 0.7
                  ? 'border-amber-200 dark:border-amber-400/30 bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300'
                  : 'border-rose-200 dark:border-rose-400/30 bg-rose-50 dark:bg-rose-500/12 text-rose-800 dark:text-rose-300'
            }`}
          >
            ρ = {metrics.correlation.toFixed(4)}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6 font-mono text-xs tabular-nums">
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">LO Freq / Phase Err</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {loFreq.toFixed(1)} Hz · {loPhaseTot.toFixed(0)}°
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Phase Scale cos(φ)</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {Math.cos((loPhaseTot * Math.PI) / 180).toFixed(4)}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Recovered SNR</div>
            <div className="mt-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
              {metrics.recoveredSnrDb.toFixed(2)} dB
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">RMSE / MSE</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {metrics.rmseV.toFixed(4)} V / {metrics.mseV2.toFixed(4)}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Amp Error</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {metrics.recoveryAmplitudeErrorPct.toFixed(2)}%
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">RX Gains / AGC</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {rxMultGain.toFixed(1)}× / {rxOutGain.toFixed(1)}× ·{' '}
              {params.agcEnabled === false ? 'Off' : 'On'}
            </div>
          </div>
        </div>
      </div>

      {/* Stage Plots */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Received DSB-SC r(t)',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.5 },
              },
            ]}
            layout={{
              title: { text: '1. Received DSB-SC Input r(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: loZoomView.tMs,
                y: loZoomView.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: "Local Oscillator c_LO(t) = A'c cos(2πf_LO t + φ)",
                line: { color: SIGNAL_COLORS.localOscillator, width: 1.8 },
              },
            ]}
            layout={{
              title: { text: '2. Local Oscillator Signal c_LO(t) [Zoomed Cycles]' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Multiplier Out 2·G_mult·r(t)·c_LO(t)',
                line: { color: SIGNAL_COLORS.ifSignal, width: 1.3 },
              },
            ]}
            layout={{
              title: { text: '3. Multiplier Output (Baseband + 2fc Component)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: prodSpec.f,
                y: prodSpec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Multiplier Spectrum |V_mix(f)|',
                line: { color: SIGNAL_COLORS.ifSignal, width: 1.6 },
              },
              {
                x: rxSpec.f,
                y: rxSpec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Received Spectrum |R(f)|',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.4, dash: 'dot' },
              },
            ]}
            layout={{
              title: { text: '4. Coherent Mixing Spectrum (2fc Image & Baseband)' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxRf] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={275}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[2],
                type: 'scatter',
                mode: 'lines',
                name: 'LPF Output m̂_lpf(t)',
                line: { color: SIGNAL_COLORS.secondaryAccent, width: 2.0 },
              },
            ]}
            layout={{
              title: { text: '5. Low-Pass Filter Output m̂_lpf(t) (Before AGC/Gain)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={275}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[3],
                type: 'scatter',
                mode: 'lines',
                name: 'Recovered m̂_coh(t)',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.1 },
              },
              {
                x: fullView.tMs,
                y: fullView.cols[4],
                type: 'scatter',
                mode: 'lines',
                name: 'Original m(t)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: {
                text: `6. Final Recovered Message vs. Original m(t) [ρ = ${metrics.correlation.toFixed(4)}]`,
              },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>
      </div>

      {/* Baseband Spectrum Verification & Stage Expandable Cards */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
        <PlotlyChart
          height={250}
          data={[
            {
              x: recSpec.f,
              y: recSpec.y,
              type: 'scatter',
              mode: 'lines',
              name: 'Recovered |M̂_coh(f)|',
              line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.0 },
            },
            {
              x: msgSpec.f,
              y: msgSpec.y,
              type: 'scatter',
              mode: 'lines',
              name: 'Original |M(f)|',
              line: { color: SIGNAL_COLORS.originalMessage, width: 1.7, dash: 'dash' },
            },
            {
              x: lpfSpec.f,
              y: lpfSpec.y,
              type: 'scatter',
              mode: 'lines',
              name: 'Unscaled LPF |M_lpf(f)|',
              line: { color: '#94a3b8', width: 1.2, dash: 'dot' },
            },
          ]}
          layout={{
            title: { text: '7. Baseband Recovery Spectrum Comparison' },
            xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxBb] },
            yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
          }}
        />
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
          <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
          <span>Coherent Detector Stage Inspection</span>
        </div>
        <ExpandableDspBlock
          stepLabel="COH-1"
          title="Product Multiplier Stage"
          subtitle="Multiplies received DSB-SC input r(t) with local oscillator c_LO(t)"
          equation={`v_mix(t) = 2 · ${rxMultGain.toFixed(2)} · r(t) · c_LO(t)`}
          tSec={sim.t}
          inputWave={sim.received}
          outputWave={sim.productOutput}
          inputLabel="Received r(t)"
          outputLabel="Multiplier Out"
          inputSpectrum={sim.spectrumReceived}
          outputSpectrum={sim.spectrumProduct}
          spectrumMaxHz={specMaxRf}
          inputStats={sim.coherentStats.received}
          outputStats={sim.coherentStats.product}
        />
        <ExpandableDspBlock
          stepLabel="COH-2"
          title="Baseband Low-Pass Filter & Output Scaling"
          subtitle="Rejects 2fc component and normalizes recovered amplitude"
          equation={`LPF(${params.lpfType}, fc=${params.lpfCutoffHz} Hz, N=${params.lpfOrder})`}
          tSec={sim.t}
          inputWave={sim.productOutput}
          outputWave={sim.recoveredMessage}
          inputLabel="Multiplier Out"
          outputLabel="Recovered m̂(t)"
          inputSpectrum={sim.spectrumProduct}
          outputSpectrum={sim.spectrumRecovered}
          spectrumMaxHz={specMaxBb}
          inputStats={sim.coherentStats.product}
          outputStats={sim.coherentStats.recovered}
        />
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 3B: DSB-SC COSTAS LOOP PANEL (Feedback Carrier Recovery)
// =========================================================================

export function DsbCostasLoopPanel({
  params,
  sim,
}: {
  params: DsbScParams;
  sim: DsbScResult;
}) {
  const [showSquaringDiag, setShowSquaringDiag] = useState(false);
  const costas = sim.costasStage;
  const diag = costas.diagnostics;
  const fc = sim.metrics.carrierFrequencyHz;
  const W = sim.metrics.messageBandwidthHz;
  const fs = costas.sampleRateHz;

  const lockBadgeClass =
    diag.lockStatus === 'LOCKED'
      ? 'border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
      : diag.lockStatus === 'ACQUIRING'
        ? 'border-amber-200 dark:border-amber-400/30 bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300'
        : 'border-rose-200 dark:border-rose-400/30 bg-rose-50 dark:bg-rose-500/12 text-rose-800 dark:text-rose-300';

  const fullView = useMemo(
    () =>
      decimateMulti(
        costas.t,
        [
          costas.receivedInput,
          costas.mixerI,
          costas.mixerQ,
          costas.filteredI,
          costas.filteredQ,
          costas.phaseDetector,
          costas.loopFilterOutHz,
          costas.ncoFreqHzTrace,
          costas.phaseErrorDegTrace,
          costas.recoveredMessage,
          costas.referenceMessage,
        ],
        1100
      ),
    [costas]
  );

  // Zoomed slices for high-frequency carrier waveforms
  const zoomSamples = Math.min(costas.t.length, Math.max(80, Math.round((8 / Math.max(20, fc)) * fs)));
  const tailStartIdx = Math.max(0, costas.t.length - zoomSamples);
  const carrierStartView = useMemo(
    () =>
      decimateMulti(
        costas.t.subarray(0, zoomSamples),
        [costas.localI.subarray(0, zoomSamples), costas.localQ.subarray(0, zoomSamples)],
        600
      ),
    [costas.t, costas.localI, costas.localQ, zoomSamples]
  );

  const trueRxCarrierTail = useMemo(() => {
    const phiC = (params.carrierPhaseDeg * Math.PI) / 180;
    const chPh =
      params.channelMode === 'ideal' ? 0 : (params.channelPhaseDisturbanceDeg * Math.PI) / 180;
    const len = costas.t.length - tailStartIdx;
    const arr = new Float64Array(len);
    for (let i = 0; i < len; i++) {
      const idx = tailStartIdx + i;
      arr[i] = Math.cos(2 * Math.PI * diag.targetRxCarrierFreqHz * costas.t[idx] + phiC - chPh);
    }
    return arr;
  }, [costas.t, tailStartIdx, diag.targetRxCarrierFreqHz, params.carrierPhaseDeg, params.channelPhaseDisturbanceDeg, params.channelMode]);

  const carrierTailView = useMemo(
    () =>
      decimateMulti(
        costas.t.subarray(tailStartIdx),
        [costas.recoveredCarrier.subarray(tailStartIdx), trueRxCarrierTail],
        600
      ),
    [costas.t, costas.recoveredCarrier, trueRxCarrierTail, tailStartIdx]
  );

  const specMaxBb = Math.min(fs * 0.49, Math.max(W * 4, (params.costasOutputCutoffHz ?? params.lpfCutoffHz) * 2.5, 350));
  const costasRecSpec = useMemo(
    () =>
      sliceSpec(
        costas.spectrumRecoveredMessage.freqsSingle,
        costas.spectrumRecoveredMessage.ampSingle,
        specMaxBb,
        0
      ),
    [costas.spectrumRecoveredMessage, specMaxBb]
  );
  const msgSpec = useMemo(
    () =>
      sliceSpec(
        sim.spectrumMessage.freqsSingle,
        sim.spectrumMessage.ampSingle,
        specMaxBb,
        0
      ),
    [sim.spectrumMessage, specMaxBb]
  );

  const targetFreqLine = useMemo(
    () => fullView.tMs.map(() => diag.targetRxCarrierFreqHz),
    [fullView.tMs, diag.targetRxCarrierFreqHz]
  );

  return (
    <div className="space-y-5">
      {/* Costas Loop Lock Diagnostics Header */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Receiver 2: Costas Loop (Closed-Loop I/Q Carrier Recovery)
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Feedback phase-locked carrier synchronization tracking received carrier frequency &amp;
              channel phase automatically (e[n] = I_LPF[n]·Q_LPF[n] → PI Filter → NCO).
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 font-mono text-xs font-bold ${lockBadgeClass}`}
            >
              {diag.lockStatus === 'LOCKED' ? (
                <Lock className="h-3.5 w-3.5" />
              ) : (
                <Unlock className="h-3.5 w-3.5" />
              )}
              {diag.lockStatus}
            </span>
            <span className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2.5 py-1 font-mono text-[11px] font-medium text-slate-700 dark:text-slate-300">
              Polarity: {diag.phasePolarityDeg === 0 ? '0° (Normal)' : '180° (Inverted Sign)'}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 xl:grid-cols-6 font-mono text-xs tabular-nums">
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Est. / Target Carrier</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {diag.estimatedFreqHz.toFixed(2)} / {diag.targetRxCarrierFreqHz.toFixed(1)} Hz
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Residual Freq Err</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {diag.residualFreqErrHz >= 0 ? '+' : ''}
              {diag.residualFreqErrHz.toFixed(3)} Hz
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Phase Err (mod 180°)</div>
            <div className="mt-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
              {diag.phaseErrMod180Deg.toFixed(2)}° (Raw {diag.finalPhaseErrDeg.toFixed(1)}°)
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Lock Acquisition Time</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {diag.lockTimeMs !== null ? `${diag.lockTimeMs.toFixed(1)} ms` : 'Not Settled'}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Steady-State Jitter</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              σ = {diag.steadyStatePhaseStdDeg.toFixed(2)}°
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">PI Gains (Kp / Ki)</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {diag.kpUsed.toFixed(1)} / {diag.kiUsed.toFixed(0)}
            </div>
          </div>
        </div>
      </div>

      {/* All Requested Costas Loop Stage Plots */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {/* 1. Received DSB-SC Input */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={245}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Received r(t)',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.4 },
              },
            ]}
            layout={{
              title: { text: '1. Received DSB-SC Input Signal r(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        {/* 2 & 3. In-phase & Quadrature Local Carriers */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={245}
            data={[
              {
                x: carrierStartView.tMs,
                y: carrierStartView.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'In-Phase NCO cos(θ_NCO)',
                line: { color: SIGNAL_COLORS.localOscillator, width: 1.7 },
              },
              {
                x: carrierStartView.tMs,
                y: carrierStartView.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Quadrature NCO −sin(θ_NCO)',
                line: { color: SIGNAL_COLORS.ifSignal, width: 1.5, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '2 & 3. Local I & Q NCO Carriers (90° Orthogonal, Zoomed)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude' } },
            }}
          />
        </div>

        {/* 4. I-Multiplier Output */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={245}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'I-Mixer Out 2·r(t)·cos(θ_NCO)',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.3 },
              },
            ]}
            layout={{
              title: { text: '4. I-Channel Multiplier Output' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        {/* 5. Q-Multiplier Output */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={245}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[2],
                type: 'scatter',
                mode: 'lines',
                name: 'Q-Mixer Out −2·r(t)·sin(θ_NCO)',
                line: { color: SIGNAL_COLORS.ifSignal, width: 1.3 },
              },
            ]}
            layout={{
              title: { text: '5. Q-Channel Multiplier Output' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        {/* 6. Filtered I-Channel Output */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={245}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[3],
                type: 'scatter',
                mode: 'lines',
                name: 'Filtered I-Arm I_LPF(t) → m(t)',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.0 },
              },
            ]}
            layout={{
              title: { text: '6. Filtered I-Channel Output I_LPF(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>

        {/* 7. Filtered Q-Channel Output */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={245}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[4],
                type: 'scatter',
                mode: 'lines',
                name: 'Filtered Q-Arm Q_LPF(t) → 0 at Lock',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.8 },
              },
            ]}
            layout={{
              title: { text: '7. Filtered Q-Channel Output Q_LPF(t) (Error Drive)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>

        {/* 8. Phase Detector Output */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={245}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[5],
                type: 'scatter',
                mode: 'lines',
                name: 'Phase Detector e(t) = I_LPF·Q_LPF',
                line: { color: SIGNAL_COLORS.noise, width: 1.6 },
              },
            ]}
            layout={{
              title: { text: '8. Phase Detector Output e(t) = I_LPF(t)·Q_LPF(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Error Signal (V²)' } },
            }}
          />
        </div>

        {/* 9. Loop Filter Output */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={245}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[6],
                type: 'scatter',
                mode: 'lines',
                name: 'PI Loop Filter Control Δf_ctrl(t)',
                line: { color: SIGNAL_COLORS.secondaryAccent, width: 1.8 },
              },
            ]}
            layout={{
              title: { text: '9. PI Loop Filter Output (Frequency Control Δf_ctrl)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Control Offset (Hz)' } },
            }}
          />
        </div>

        {/* 10. NCO Frequency vs Time */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={255}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[7],
                type: 'scatter',
                mode: 'lines',
                name: 'NCO Frequency f_NCO(t)',
                line: { color: SIGNAL_COLORS.localOscillator, width: 2.0 },
              },
              {
                x: fullView.tMs,
                y: targetFreqLine,
                type: 'scatter',
                mode: 'lines',
                name: `True RX Carrier (${diag.targetRxCarrierFreqHz.toFixed(1)} Hz)`,
                line: { color: '#dc2626', width: 1.4, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '10. NCO Instantaneous Frequency f_NCO(t) vs. Target Carrier' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Frequency (Hz)' } },
            }}
          />
        </div>

        {/* Phase Error Convergence Trajectory */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={255}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[8],
                type: 'scatter',
                mode: 'lines',
                name: 'Phase Error φ_e(t) (deg)',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.0 },
              },
            ]}
            layout={{
              title: { text: '11. Carrier Phase Error Convergence φ_e(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Phase Error (deg)' } },
            }}
          />
        </div>

        {/* 12. Recovered Carrier Signal (Steady-State Tail Comparison) */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: carrierTailView.tMs,
                y: carrierTailView.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'True RX Carrier cos(θ_rx)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.9 },
              },
              {
                x: carrierTailView.tMs,
                y: carrierTailView.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Costas Recovered Carrier cos(θ_NCO)',
                line: { color: SIGNAL_COLORS.localOscillator, width: 1.7, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '12. Steady-State Recovered Carrier vs. Received Carrier' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude' } },
            }}
          />
        </div>

        {/* 13. Final Recovered Message vs Original */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[9],
                type: 'scatter',
                mode: 'lines',
                name: 'Costas Recovered m̂_costas(t)',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.0 },
              },
              {
                x: fullView.tMs,
                y: fullView.cols[10],
                type: 'scatter',
                mode: 'lines',
                name: 'Original m(t)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.7, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '13. Final Costas Recovered Message m̂_costas(t) vs. Original m(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>
      </div>

      {/* Costas Baseband Output Spectrum */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
        <PlotlyChart
          height={240}
          data={[
            {
              x: costasRecSpec.f,
              y: costasRecSpec.y,
              type: 'scatter',
              mode: 'lines',
              name: 'Costas Recovered |M̂_costas(f)|',
              line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.0 },
            },
            {
              x: msgSpec.f,
              y: msgSpec.y,
              type: 'scatter',
              mode: 'lines',
              name: 'Original |M(f)|',
              line: { color: SIGNAL_COLORS.originalMessage, width: 1.7, dash: 'dash' },
            },
          ]}
          layout={{
            title: { text: '14. Costas Recovered Baseband Spectrum vs. Original Message Spectrum' },
            xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxBb] },
            yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
          }}
        />
      </div>

      {/* Optional Squaring-Loop Diagnostic Expander */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] overflow-hidden shadow-[var(--card-shadow)]">
        <button
          type="button"
          onClick={() => setShowSquaringDiag((v) => !v)}
          className="w-full flex items-center justify-between px-4 py-3 text-left text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B263B]"
        >
          <span>
            Reference Comparison: Non-Linear Squaring Loop r²(t) → BPF(2fc) → ÷2 (Recovered f ={' '}
            {sim.metrics.squaringRecoveredFreqHz.toFixed(2)} Hz)
          </span>
          {showSquaringDiag ? (
            <ChevronUp className="h-4 w-4 text-slate-500 dark:text-slate-400" />
          ) : (
            <ChevronDown className="h-4 w-4 text-slate-500 dark:text-slate-400" />
          )}
        </button>
        {showSquaringDiag && (
          <div className="border-t border-slate-100 dark:border-slate-700/50 p-3 grid grid-cols-1 gap-4 xl:grid-cols-2">
            <PlotlyChart
              height={240}
              data={[
                {
                  x: Array.from(sim.spectrumSquared.freqsSingle),
                  y: Array.from(sim.spectrumSquared.ampSingle),
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Spectrum of r²(t)',
                  line: { color: SIGNAL_COLORS.localOscillator, width: 1.8 },
                },
              ]}
              layout={{
                title: { text: `Squared Signal Spectrum (2fc = ${2 * fc} Hz)` },
                xaxis: {
                  title: { text: 'Frequency (Hz)' },
                  range: [0, Math.min(fs * 0.49, 2 * fc + 300)],
                },
                yaxis: { title: { text: 'Magnitude (V²)' }, rangemode: 'tozero' },
              }}
            />
            <PlotlyChart
              height={240}
              data={[
                {
                  x: Array.from(sim.t.subarray(0, zoomSamples), (v) => v * 1000),
                  y: Array.from(sim.squaringRecoveredCarrier.subarray(0, zoomSamples)),
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Squaring ÷2 Carrier',
                  line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.8 },
                },
              ]}
              layout={{
                title: { text: 'Squaring-Loop ÷2 Carrier (Zoomed)' },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Amplitude' } },
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 3C: PARALLEL RECEIVER COMPARISON PANEL (Coherent vs Costas Loop)
// =========================================================================

export function DsbReceiverComparisonPanel({ sim }: { sim: DsbScResult }) {
  const coh = sim.metrics.coherentComparison;
  const cos = sim.metrics.costasComparison;

  const waveView = useMemo(
    () =>
      decimateMulti(
        sim.t,
        [sim.message, sim.recoveredMessage, sim.costasRecoveredMessage],
        1200
      ),
    [sim.t, sim.message, sim.recoveredMessage, sim.costasRecoveredMessage]
  );

  const errView = useMemo(
    () =>
      decimateMulti(
        sim.t,
        [sim.coherentErrorWaveform, sim.costasErrorWaveform],
        1200
      ),
    [sim.t, sim.coherentErrorWaveform, sim.costasErrorWaveform]
  );

  const winnerLabel =
    cos.correlation > coh.correlation + 0.01
      ? 'Costas Loop Superior (Tracks Channel Phase/Drift)'
      : coh.correlation > cos.correlation + 0.01
        ? 'Coherent Detector Higher Steady-State Match'
        : 'Matched Coherent & Costas Performance';

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-4 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-3">
          <div className="flex items-center gap-2">
            <GitCompare className="h-4 w-4 text-blue-600 dark:text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Parallel DSB-SC Receiver Comparison: Coherent Detector vs. Costas Loop
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Both receivers process the identical channel output r(t) simultaneously under the
                same impairments and noise realization.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="rounded border border-blue-200 dark:border-sky-400/30 bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 text-blue-800 dark:text-sky-300">
              Coherent ρ = {coh.correlation.toFixed(4)}
            </span>
            <span className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 px-2 py-0.5 font-semibold text-emerald-800 dark:text-emerald-300">
              Costas ρ = {cos.correlation.toFixed(4)}
            </span>
            <span className="inline-flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2 py-0.5 text-slate-700 dark:text-slate-300">
              <CheckCircle2 className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
              {winnerLabel}
            </span>
          </div>
        </div>

        {/* Comparison Metrics Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] text-[11px] text-slate-600 dark:text-slate-400">
                <th className="p-2.5 font-semibold">Performance Metric</th>
                <th className="p-2.5 font-semibold text-blue-800 dark:text-sky-300">Coherent Product Detector</th>
                <th className="p-2.5 font-semibold text-emerald-800 dark:text-emerald-300">
                  Costas Loop ({sim.metrics.costasLockStatus})
                </th>
                <th className="p-2.5 font-semibold text-slate-700 dark:text-slate-300">Delta / Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50 text-slate-800 dark:text-slate-200 tabular-nums">
              <tr>
                <td className="p-2.5 font-sans font-medium text-slate-700 dark:text-slate-300">
                  Mean Squared Error (MSE)
                </td>
                <td className="p-2.5 text-blue-900 dark:text-sky-200">{coh.mseV2.toFixed(5)} V²</td>
                <td className="p-2.5 font-semibold text-emerald-900 dark:text-emerald-200">{cos.mseV2.toFixed(5)} V²</td>
                <td className="p-2.5 text-slate-600 dark:text-slate-400">
                  {cos.mseV2 < coh.mseV2 ? 'Costas lower MSE' : 'Coherent lower MSE'}
                </td>
              </tr>
              <tr>
                <td className="p-2.5 font-sans font-medium text-slate-700 dark:text-slate-300">
                  Root Mean Square Error (RMSE)
                </td>
                <td className="p-2.5 text-blue-900 dark:text-sky-200">{coh.rmseV.toFixed(4)} V</td>
                <td className="p-2.5 font-semibold text-emerald-900 dark:text-emerald-200">{cos.rmseV.toFixed(4)} V</td>
                <td className="p-2.5 text-slate-600 dark:text-slate-400">
                  Δ = {(cos.rmseV - coh.rmseV >= 0 ? '+' : '') + (cos.rmseV - coh.rmseV).toFixed(4)} V
                </td>
              </tr>
              <tr>
                <td className="p-2.5 font-sans font-medium text-slate-700 dark:text-slate-300">
                  Waveform Correlation (ρ)
                </td>
                <td className="p-2.5 text-blue-900 dark:text-sky-200">{coh.correlation.toFixed(4)}</td>
                <td className="p-2.5 font-semibold text-emerald-900 dark:text-emerald-200">
                  {cos.correlation.toFixed(4)}
                </td>
                <td className="p-2.5 text-slate-600 dark:text-slate-400">
                  Δρ = {(cos.correlation - coh.correlation >= 0 ? '+' : '') + (cos.correlation - coh.correlation).toFixed(4)}
                </td>
              </tr>
              <tr>
                <td className="p-2.5 font-sans font-medium text-slate-700 dark:text-slate-300">Output SNR (dB)</td>
                <td className="p-2.5 text-blue-900 dark:text-sky-200">{coh.outputSnrDb.toFixed(2)} dB</td>
                <td className="p-2.5 font-semibold text-emerald-900 dark:text-emerald-200">
                  {cos.outputSnrDb.toFixed(2)} dB
                </td>
                <td className="p-2.5 text-slate-600 dark:text-slate-400">
                  Δ = {(cos.outputSnrDb - coh.outputSnrDb >= 0 ? '+' : '') + (cos.outputSnrDb - coh.outputSnrDb).toFixed(2)} dB
                </td>
              </tr>
              <tr>
                <td className="p-2.5 font-sans font-medium text-slate-700 dark:text-slate-300">
                  Peak Absolute Error
                </td>
                <td className="p-2.5 text-blue-900 dark:text-sky-200">{coh.peakAbsErrorV.toFixed(4)} V</td>
                <td className="p-2.5 font-semibold text-emerald-900 dark:text-emerald-200">
                  {cos.peakAbsErrorV.toFixed(4)} V
                </td>
                <td className="p-2.5 text-slate-600 dark:text-slate-400">Post-transient steady window</td>
              </tr>
              <tr>
                <td className="p-2.5 font-sans font-medium text-slate-700 dark:text-slate-300">
                  Recovery Delay / Lock Acquisition
                </td>
                <td className="p-2.5 text-blue-900 dark:text-sky-200">{coh.recoveryDelayMs.toFixed(2)} ms lag</td>
                <td className="p-2.5 font-semibold text-emerald-900 dark:text-emerald-200">
                  {cos.recoveryDelayMs.toFixed(2)} ms lag ·{' '}
                  {sim.metrics.costasLockTimeMs !== null
                    ? `${sim.metrics.costasLockTimeMs.toFixed(1)} ms lock`
                    : 'acquiring'}
                </td>
                <td className="p-2.5 text-slate-600 dark:text-slate-400">
                  Polarity: {sim.metrics.costasPhasePolarityDeg}°
                </td>
              </tr>
              <tr>
                <td className="p-2.5 font-sans font-medium text-slate-700 dark:text-slate-300">
                  DSP Processing Time
                </td>
                <td className="p-2.5 text-blue-900 dark:text-sky-200">{coh.processingDurationMs.toFixed(2)} ms</td>
                <td className="p-2.5 text-emerald-900 dark:text-emerald-200">{cos.processingDurationMs.toFixed(2)} ms</td>
                <td className="p-2.5 text-slate-500 dark:text-slate-400">Closed-loop PI tracking vs fixed LO</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Comparison Waveforms */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-2.5">
            <PlotlyChart
              height={295}
              data={[
                {
                  x: waveView.tMs,
                  y: waveView.cols[0],
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Original Message m(t)',
                  line: { color: SIGNAL_COLORS.originalMessage, width: 2.0 },
                },
                {
                  x: waveView.tMs,
                  y: waveView.cols[1],
                  type: 'scatter',
                  mode: 'lines',
                  name: `Coherent m̂_coh(t) [ρ=${coh.correlation.toFixed(3)}]`,
                  line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.8, dash: 'dot' },
                },
                {
                  x: waveView.tMs,
                  y: waveView.cols[2],
                  type: 'scatter',
                  mode: 'lines',
                  name: `Costas m̂_costas(t) [ρ=${cos.correlation.toFixed(3)}]`,
                  line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.9 },
                },
              ]}
              layout={{
                title: { text: 'Original Message vs. Coherent Detector vs. Costas Loop' },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Amplitude (V)' } },
              }}
            />
          </div>

          <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-2.5">
            <PlotlyChart
              height={295}
              data={[
                {
                  x: errView.tMs,
                  y: errView.cols[0],
                  type: 'scatter',
                  mode: 'lines',
                  name: `Coherent Error [RMSE=${coh.rmseV.toFixed(3)} V]`,
                  line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.5, dash: 'dot' },
                },
                {
                  x: errView.tMs,
                  y: errView.cols[1],
                  type: 'scatter',
                  mode: 'lines',
                  name: `Costas Error [RMSE=${cos.rmseV.toFixed(3)} V]`,
                  line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.7 },
                },
              ]}
              layout={{
                title: { text: 'Demodulation Error Waveforms e(t) = m̂(t) − m(t)' },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Error Voltage (V)' } },
              }}
            />
          </div>
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-3.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed flex items-start gap-2.5">
        <Activity className="h-4 w-4 text-blue-600 dark:text-sky-400 shrink-0 mt-0.5" />
        <div>
          <strong className="text-slate-900 dark:text-slate-100">Key Insight:</strong> Under fixed LO mismatch or channel
          phase distortion (Δθ_ch ≠ 0°) / carrier frequency drift (Δf_ch ≠ 0 Hz), the open-loop{' '}
          <span className="font-semibold">Coherent Detector</span> suffers cos(φ) attenuation or
          beating distortion, whereas the closed-loop{' '}
          <span className="font-semibold">Costas Loop</span> automatically adjusts its NCO frequency
          and phase to track and recover m(t) without prior channel phase knowledge (subject to
          0°/180° polarity ambiguity).
        </div>
      </div>
    </div>
  );
}
