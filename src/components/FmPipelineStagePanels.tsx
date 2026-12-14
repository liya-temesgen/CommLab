import { useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  GitCompare,
  Layers,
  Lock,
  Radio,
  Sliders,
  Unlock,
} from 'lucide-react';
import type { Data } from 'plotly.js';
import { ExpandableDspBlock } from './ExpandableDspBlock';
import {
  FullAudioPlayersCard,
  SynchronizedVideoComparisonPlayer,
} from './MultimediaSuperhetPanel';
import { PlotlyChart } from './PlotlyChart';
import { KNOWN_J0_NULL_BETAS } from '../dsp/angleMod';
import type {
  FmAnalysisStageResult,
  FmChannelStageResult,
  FmDiscReceiverStageResult,
  FmEndToEndConfig,
  FmPllReceiverStageResult,
  FmTransmitterStageResult,
} from '../dsp/fmEndToEnd';
import type { FullAudioFmResult, FullVideoFmResult } from '../dsp/fmMedia';
import type {
  AudioChannelChoice,
  ExtractedVideoFrameData,
  MultiChannelAudioData,
  VideoComponentChoice,
  VideoExtractionMode,
} from '../dsp/mediaInputs';
import { SIGNAL_COLORS } from '../dsp/signalColors';

const FM_COLORS = {
  originalMessage: SIGNAL_COLORS.originalMessage,
  integratedMessage: '#0d9488',
  carrier: SIGNAL_COLORS.localOscillator,
  phaseDeviation: '#7c3aed',
  instFreq: '#d97706',
  directFm: SIGNAL_COLORS.transmittedSignal,
  armstrongFm: '#0891b2',
  channelOutput: SIGNAL_COLORS.channelOutput,
  pllSignal: '#059669',
  discSignal: '#db2777',
  recoveredMessage: SIGNAL_COLORS.recoveredSignal,
  error: SIGNAL_COLORS.noise,
};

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

function toDbArray(arr: number[]): number[] {
  return arr.map((v) => 20 * Math.log10(Math.max(v, 1e-6)));
}

function fmtPower(w: number): string {
  if (!Number.isFinite(w)) return '0.000 W';
  if (Math.abs(w) < 1e-6 && w > 0) return `${w.toExponential(2)} W`;
  if (Math.abs(w) < 1e-3 && w > 0) return `${(w * 1000).toFixed(3)} mW`;
  return `${w.toFixed(4)} W`;
}

// =========================================================================
// STAGE 1: MESSAGE INPUT AND ANALYSIS PANEL
// =========================================================================

export function FmAnalysisStagePanel({
  config,
  analysis,
  inputSource,
  audioChannel,
  extractionMode,
  videoComponent,
}: {
  config: FmEndToEndConfig;
  analysis: FmAnalysisStageResult;
  inputSource: 'math' | 'audio' | 'video';
  audioChannel: AudioChannelChoice;
  extractionMode: VideoExtractionMode;
  videoComponent: VideoComponentChoice;
}) {
  const [phaseViewMode, setPhaseViewMode] = useState<'wrapped' | 'unwrapped'>('unwrapped');
  const [specScale, setSpecScale] = useState<'linear' | 'db'>('linear');

  const waveView = useMemo(
    () =>
      decimateMulti(
        analysis.t,
        [
          analysis.message,
          analysis.messageIntegral,
          analysis.phaseDeviationRad,
          analysis.instantaneousPhaseWrappedRad,
          analysis.instantaneousPhaseUnwrappedRad,
          analysis.freqDeviationHz,
          analysis.instantaneousFreqHz,
          analysis.carrierPhaseWrappedRad,
          analysis.carrierPhaseUnwrappedRad,
        ],
        1200
      ),
    [analysis]
  );

  const specMaxHz = Math.min(
    analysis.fs * 0.49,
    Math.max(analysis.messageBandwidthHz * 4, analysis.messageFrequencyHz * 6, 250)
  );
  const sMsg = sliceSpec(
    analysis.spectra.message.freqsSingle,
    analysis.spectra.message.ampSingle,
    specMaxHz
  );

  const sourceDesc =
    inputSource === 'audio'
      ? `Audio Input (${audioChannel} channel · fs = ${analysis.fs.toLocaleString()} Hz)`
      : inputSource === 'video'
        ? `Video Input (${extractionMode} · ${videoComponent})`
        : config.message.sourceMode === 'ct'
          ? `CT Signal (${config.message.ctConfig.signalType})`
          : `Mathematical Waveform (${config.message.waveform})`;

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-blue-600 dark:text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Stage 1: Message Input &amp; Instantaneous Frequency / Integral Phase Analysis
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Source: {sourceDesc} · Automatically supplies m(t) and parameters to Stage 2 FM
              Transmitter (kf = {analysis.kfHzPerV.toFixed(1)} Hz/V, fc ={' '}
              {analysis.carrierFrequencyHz.toFixed(0)} Hz).
            </p>
          </div>
          <span
            className={`rounded border px-2.5 py-1 font-mono text-xs font-semibold ${
              analysis.regime === 'NBFM'
                ? 'border-sky-200 dark:border-sky-400/30 bg-sky-50 dark:bg-sky-500/12 text-sky-800 dark:text-sky-200'
                : analysis.regime === 'Transition'
                  ? 'border-amber-200 dark:border-amber-400/30 bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300'
                  : 'border-violet-200 dark:border-violet-400/30 bg-violet-50 dark:bg-violet-500/12 text-violet-800 dark:text-violet-300'
            }`}
          >
            {analysis.regime} (
            {analysis.isSingleTone
              ? `β = ${analysis.modulationIndexBeta.toFixed(3)}`
              : `D = ${analysis.deviationRatioD.toFixed(3)}`}
            )
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7 font-mono tabular-nums">
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">
              Peak Message (Am)
            </div>
            <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
              {analysis.messageAmplitudeV.toFixed(3)} V
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              RMS {analysis.messageRmsV.toFixed(3)} V
            </div>
          </div>

          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">
              Message Freq / BW
            </div>
            <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
              {analysis.messageFrequencyHz.toFixed(1)} Hz
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              W ≈ {analysis.messageBandwidthHz.toFixed(1)} Hz
            </div>
          </div>

          <div className="rounded border border-amber-200 dark:border-amber-400/30 bg-amber-50/60 dark:bg-amber-500/12 p-2.5">
            <div className="text-[11px] font-sans font-medium text-amber-800 dark:text-amber-300">
              Max Freq Dev (Δf_max)
            </div>
            <div className="mt-0.5 text-sm font-bold text-amber-900 dark:text-amber-200">
              {analysis.maxFreqDeviationHz.toFixed(2)} Hz
            </div>
            <div className="text-[10px] text-amber-700 dark:text-amber-300">kf · max|m(t)|</div>
          </div>

          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">
              Inst. Freq Span
            </div>
            <div className="mt-0.5 text-xs font-bold text-slate-900 dark:text-slate-100">
              {analysis.minInstFreqHz.toFixed(0)}–{analysis.maxInstFreqHz.toFixed(0)} Hz
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              fc = {analysis.carrierFrequencyHz.toFixed(0)} Hz
            </div>
          </div>

          <div className="rounded border border-violet-200 dark:border-violet-400/30 bg-violet-50/60 dark:bg-violet-500/12 p-2.5">
            <div className="text-[11px] font-sans font-medium text-violet-700 dark:text-violet-300">
              Max Phase Dev (Δθ)
            </div>
            <div className="mt-0.5 text-sm font-bold text-violet-900 dark:text-violet-200">
              {analysis.maxPhaseDeviationRad.toFixed(3)} rad
            </div>
            <div className="text-[10px] text-violet-700 dark:text-violet-300">2π·kf·∫m(τ)dτ</div>
          </div>

          <div className="rounded border border-blue-200 dark:border-sky-400/30 bg-blue-50/60 dark:bg-sky-500/12 p-2.5">
            <div className="text-[11px] font-sans font-medium text-blue-700 dark:text-sky-300">
              {analysis.isSingleTone ? 'Mod Index (β)' : 'Deviation Ratio (D)'}
            </div>
            <div className="mt-0.5 text-sm font-bold text-blue-900 dark:text-sky-200">
              {(analysis.isSingleTone
                ? analysis.modulationIndexBeta
                : analysis.deviationRatioD
              ).toFixed(3)}
            </div>
            <div className="text-[10px] text-blue-700 dark:text-sky-300">
              {analysis.isSingleTone ? 'Δf / fm' : 'Δf / W'}
            </div>
          </div>

          <div className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50/60 dark:bg-emerald-500/12 p-2.5">
            <div className="text-[11px] font-sans font-medium text-emerald-800 dark:text-emerald-300">
              Carson BW (B_T)
            </div>
            <div className="mt-0.5 text-sm font-bold text-emerald-900 dark:text-emerald-200">
              {analysis.carsonBandwidthHz.toFixed(1)} Hz
            </div>
            <div className="text-[10px] text-emerald-700 dark:text-emerald-300">2(Δf + W)</div>
          </div>
        </div>

        {!analysis.isSingleTone && (
          <div className="rounded-md border border-amber-200 dark:border-amber-400/30 bg-amber-50/70 dark:bg-amber-500/15 px-3 py-2 text-xs text-amber-950 dark:text-amber-100">
            <span className="font-semibold">Multi-Tone / General Baseband Note:</span> Because this
            message is not a single zero-DC sinusoid, a single-tone modulation index{' '}
            <span className="font-mono">β = Δf/fm</span> is insufficient. Instead, FM bandwidth
            scaling uses the <span className="font-semibold">Deviation Ratio</span>{' '}
            <span className="font-mono">D = Δf_max / W = {analysis.deviationRatioD.toFixed(3)}</span>{' '}
            and Carson&apos;s rule{' '}
            <span className="font-mono">B_T = 2(Δf_max + W) = {analysis.carsonBandwidthHz.toFixed(1)} Hz</span>.
          </div>
        )}
      </div>

      {/* 1. Original Message Signal & Spectrum */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={270}
            data={[
              {
                x: waveView.tMs,
                y: waveView.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Original Message m(t)',
                line: { color: FM_COLORS.originalMessage, width: 2.0 },
              },
            ]}
            layout={{
              title: { text: 'A. Original Message Signal m(t) (V)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude m(t) (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-2 shadow-[var(--card-shadow)]">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              B. Message Magnitude Spectrum |M(f)|
            </span>
            <div className="flex items-center gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
              <button
                type="button"
                onClick={() => setSpecScale('linear')}
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  specScale === 'linear' ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Linear (V)
              </button>
              <button
                type="button"
                onClick={() => setSpecScale('db')}
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  specScale === 'db' ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Log (dBV)
              </button>
            </div>
          </div>
          <PlotlyChart
            height={240}
            data={[
              {
                x: sMsg.f,
                y: specScale === 'linear' ? sMsg.y : toDbArray(sMsg.y),
                type: 'scatter',
                mode: 'lines',
                name: '|M(f)|',
                line: { color: FM_COLORS.originalMessage, width: 1.9 },
                fill: specScale === 'linear' ? 'tozeroy' : undefined,
                fillcolor: 'rgba(37, 99, 235, 0.08)',
              },
            ]}
            layout={{
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxHz] },
              yaxis: {
                title: { text: specScale === 'linear' ? 'Magnitude (V)' : 'Magnitude (dBV)' },
                rangemode: specScale === 'linear' ? 'tozero' : undefined,
              },
            }}
          />
        </div>
      </div>

      {/* 2. Integrated Message & Carrier/Instantaneous Phase */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={275}
            data={[
              {
                x: waveView.tMs,
                y: waveView.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: '∫₀ᵗ m(τ) dτ (V·s)',
                line: { color: FM_COLORS.integratedMessage, width: 2.0 },
              },
            ]}
            layout={{
              title: { text: 'C. Integrated Message Signal ∫₀ᵗ m(τ) dτ' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Integral (V·s)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-2 shadow-[var(--card-shadow)]">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              D. Carrier Phase 2πfct vs. Instantaneous Phase θ_i(t)
            </span>
            <div className="flex items-center gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
              <button
                type="button"
                onClick={() => setPhaseViewMode('unwrapped')}
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  phaseViewMode === 'unwrapped'
                    ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Unwrapped
              </button>
              <button
                type="button"
                onClick={() => setPhaseViewMode('wrapped')}
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  phaseViewMode === 'wrapped'
                    ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Wrapped [−π, π]
              </button>
            </div>
          </div>
          <PlotlyChart
            height={245}
            data={[
              {
                x: waveView.tMs,
                y: phaseViewMode === 'wrapped' ? waveView.cols[7] : waveView.cols[8],
                type: 'scatter',
                mode: 'lines',
                name: 'Carrier Ramp 2πfct + φc',
                line: { color: '#94a3b8', width: 1.5, dash: 'dot' },
              },
              {
                x: waveView.tMs,
                y: phaseViewMode === 'wrapped' ? waveView.cols[3] : waveView.cols[4],
                type: 'scatter',
                mode: 'lines',
                name: 'Instantaneous Phase θ_i(t)',
                line: { color: '#334155', width: 1.9 },
              },
            ]}
            layout={{
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Phase (rad)' } },
            }}
          />
        </div>
      </div>

      {/* 3. Phase Deviation Δθ(t) & Frequency Deviation Δf(t) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={275}
            data={[
              {
                x: waveView.tMs,
                y: waveView.cols[2],
                type: 'scatter',
                mode: 'lines',
                name: 'Δθ(t) = 2π·kf·∫m(τ)dτ',
                line: { color: FM_COLORS.phaseDeviation, width: 2.0 },
                fill: 'tozeroy',
                fillcolor: 'rgba(124, 58, 237, 0.08)',
              },
            ]}
            layout={{
              title: {
                text: `E. Message-Dependent Phase Deviation Δθ(t) (Peak = ${analysis.maxPhaseDeviationRad.toFixed(3)} rad)`,
              },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Δθ(t) (rad)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={275}
            data={[
              {
                x: waveView.tMs,
                y: waveView.cols[5],
                type: 'scatter',
                mode: 'lines',
                name: 'Δf(t) = kf · m(t) (Hz)',
                line: { color: FM_COLORS.instFreq, width: 2.0 },
              },
            ]}
            layout={{
              title: {
                text: `F. Instantaneous Frequency Deviation Δf(t) = kf·m(t) (Max = ${analysis.maxFreqDeviationHz.toFixed(2)} Hz)`,
              },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Δf(t) (Hz)' } },
            }}
          />
        </div>
      </div>

      {/* 4. Total Instantaneous Frequency fi(t) = fc + kf·m(t) */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
        <PlotlyChart
          height={275}
          data={[
            {
              x: waveView.tMs,
              y: waveView.cols[6],
              type: 'scatter',
              mode: 'lines',
              name: 'Instantaneous Frequency f_i(t) = fc + kf·m(t)',
              line: { color: FM_COLORS.instFreq, width: 2.1 },
            },
            {
              x: [waveView.tMs[0] ?? 0, waveView.tMs[waveView.tMs.length - 1] ?? 1],
              y: [analysis.carrierFrequencyHz, analysis.carrierFrequencyHz],
              type: 'scatter',
              mode: 'lines',
              name: `Carrier fc = ${analysis.carrierFrequencyHz.toFixed(0)} Hz`,
              line: { color: '#64748b', width: 1.4, dash: 'dash' },
            },
          ]}
          layout={{
            title: {
              text: `G. Total Instantaneous Frequency f_i(t) (Range: ${analysis.minInstFreqHz.toFixed(1)} – ${analysis.maxInstFreqHz.toFixed(1)} Hz)`,
            },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Frequency f_i(t) (Hz)' } },
          }}
        />
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 2: FM TRANSMITTER PANEL (Direct VCO ∥ Indirect Armstrong)
// =========================================================================

export function FmTransmitterStagePanel({
  config,
  analysis,
  tx,
  inputSource,
  onSelectPresetBeta,
}: {
  config: FmEndToEndConfig;
  analysis: FmAnalysisStageResult;
  tx: FmTransmitterStageResult;
  inputSource: 'math' | 'audio' | 'video';
  onSelectPresetBeta: (beta: number) => void;
}) {
  const [zoomRf, setZoomRf] = useState(true);
  const [specDomain, setSpecDomain] = useState<'single' | 'double'>('double');
  const [specScale, setSpecScale] = useState<'linear' | 'db'>('linear');

  const activeFc =
    tx.method === 'direct-vco'
      ? config.tx.linkVcoCenterToFc
        ? config.tx.carrierFrequencyHz
        : config.tx.vcoCenterFreqHz
      : tx.armstrongFinalCarrierHz;
  const fs = tx.fs;
  const maxSamples =
    zoomRf && tx.t.length > 400
      ? Math.min(tx.t.length, Math.max(240, Math.round(fs * Math.min(0.04, 16 / Math.max(40, activeFc)))))
      : tx.t.length;

  const fullWave = useMemo(
    () =>
      decimateMulti(
        tx.t,
        [
          tx.rawMessage,
          tx.directMessageAfterGain,
          tx.directFreqControlHz,
          tx.activeInstFreqHz,
          tx.activePhaseDevRad,
          tx.armstrongIntegratedMessage,
          tx.armstrongProductModOut,
        ],
        1100
      ),
    [tx]
  );

  const rfWave = useMemo(
    () =>
      decimateMulti(
        tx.t.subarray(0, maxSamples),
        [
          tx.carrier.subarray(0, maxSamples),
          tx.directFmOutput.subarray(0, maxSamples),
          tx.armstrongFinalFmOutput.subarray(0, maxSamples),
          tx.transmitted.subarray(0, maxSamples),
        ],
        1200
      ),
    [tx, maxSamples]
  );

  const bwHalf = Math.max(tx.carsonBandwidthHz * 0.9, analysis.messageBandwidthHz * 4, 220);
  const sMin = specDomain === 'double' ? -Math.min(fs * 0.49, activeFc + bwHalf) : Math.max(0, activeFc - bwHalf);
  const sMax = Math.min(fs * 0.49, activeFc + bwHalf);

  const specSelected = useMemo(
    () =>
      specDomain === 'double'
        ? sliceSpec(tx.spectra.transmitted.freqsDouble, tx.spectra.transmitted.ampDouble, sMax, sMin)
        : sliceSpec(tx.spectra.transmitted.freqsSingle, tx.spectra.transmitted.ampSingle, sMax, sMin),
    [tx.spectra.transmitted, specDomain, sMin, sMax]
  );

  const specDirect = useMemo(
    () =>
      specDomain === 'double'
        ? sliceSpec(tx.spectra.directFmOutput.freqsDouble, tx.spectra.directFmOutput.ampDouble, sMax, sMin)
        : sliceSpec(tx.spectra.directFmOutput.freqsSingle, tx.spectra.directFmOutput.ampSingle, sMax, sMin),
    [tx.spectra.directFmOutput, specDomain, sMin, sMax]
  );

  const specArmstrong = useMemo(
    () =>
      specDomain === 'double'
        ? sliceSpec(
            tx.spectra.armstrongFinalFmOutput.freqsDouble,
            tx.spectra.armstrongFinalFmOutput.ampDouble,
            sMax,
            sMin
          )
        : sliceSpec(
            tx.spectra.armstrongFinalFmOutput.freqsSingle,
            tx.spectra.armstrongFinalFmOutput.ampSingle,
            sMax,
            sMin
          ),
    [tx.spectra.armstrongFinalFmOutput, specDomain, sMin, sMax]
  );

  const besselBarData: Data[] = useMemo(() => {
    const freqs: number[] = [];
    const amps: number[] = [];
    tx.besselRows.forEach((row) => {
      if (row.order === 0) {
        freqs.push(row.upperFreqHz);
        amps.push(row.carrierOrSidebandVoltageV);
      } else {
        if (row.lowerFreqHz >= 0) {
          freqs.push(row.lowerFreqHz);
          amps.push(row.carrierOrSidebandVoltageV);
        }
        freqs.push(row.upperFreqHz);
        amps.push(row.carrierOrSidebandVoltageV);
      }
    });
    return [
      {
        x: freqs,
        y: amps,
        type: 'bar',
        name: 'Theoretical Bessel Ac·|Jn(β)|',
        marker: { color: FM_COLORS.phaseDeviation },
        width: Math.max(2, (config.message.frequencyHz || 25) * 0.25),
      },
    ];
  }, [tx.besselRows, config.message.frequencyHz]);

  const isSingleSinusoid =
    inputSource === 'math' &&
    config.message.sourceMode === 'classic' &&
    (config.message.waveform === 'cosine' || config.message.waveform === 'sine') &&
    Math.abs(config.message.dcOffsetV) < 1e-6;

  return (
    <div className="space-y-4">
      {/* Stage 2 Summary + Direct VCO vs Indirect Armstrong */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-blue-600 dark:text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Stage 2: FM Transmitter (
                {tx.method === 'direct-vco' ? 'Direct VCO-Based FM' : 'Indirect Armstrong FM'})
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Both Direct VCO FM and Multi-Stage Indirect Armstrong FM (Integrator → Quadrature NBFM
              → Frequency Multipliers ×{tx.armstrongTotalMultiplier} → Mixer) execute side-by-side so
              you can inspect every internal block and compare outputs.
            </p>
          </div>
          <span className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 px-2.5 py-1 font-mono text-xs font-semibold text-emerald-800 dark:text-emerald-300">
            Direct vs Armstrong ρ = {tx.directVsIndirectCorrelation.toFixed(5)} · max|Δs| ={' '}
            {tx.directVsIndirectMaxDiffV.toFixed(4)} V
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono tabular-nums">
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">
              {analysis.isSingleTone ? 'Modulation Index (β)' : 'Deviation Ratio (D)'}
            </div>
            <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
              {(analysis.isSingleTone ? tx.betaF : tx.deviationRatioD).toFixed(3)}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              {tx.regime} · kf = {config.tx.kfHzPerV.toFixed(1)} Hz/V
            </div>
          </div>

          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">
              Peak Frequency Dev (Δf)
            </div>
            <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
              {tx.peakFreqDevHz.toFixed(1)} Hz
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">fc_active = {activeFc.toFixed(0)} Hz</div>
          </div>

          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">
              Carson Bandwidth (B_T)
            </div>
            <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
              {tx.carsonBandwidthHz.toFixed(1)} Hz
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              2(Δf + W) ≈ {(2 * (tx.betaF + 1) * analysis.messageBandwidthHz).toFixed(0)} Hz
            </div>
          </div>

          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">
              Constant Envelope Check
            </div>
            <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
              {tx.stats.transmitted.peakV.toFixed(3)} V
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Ripple {tx.envelopeVariationPct.toFixed(2)}%
            </div>
          </div>
        </div>
      </div>

      {/* NBFM vs WBFM Dynamic Classification Panel + Presets */}
      <div className="rounded-lg border border-blue-200 dark:border-sky-400/30 bg-blue-50/60 dark:bg-sky-500/12 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Narrowband FM (NBFM) vs. Wideband FM (WBFM) Classifier — Active:{' '}
              <span
                className={
                  tx.regime === 'NBFM'
                    ? 'text-sky-700 dark:text-sky-300'
                    : tx.regime === 'Transition'
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-violet-700 dark:text-violet-300'
                }
              >
                {tx.regime} (β = {tx.betaF.toFixed(3)})
              </span>
            </h3>
            <p className="mt-0.5 text-xs text-slate-700 dark:text-slate-300">
              NBFM vs. WBFM depends on modulation depth{' '}
              <span className="font-mono font-semibold">β = Δf/fm = kf·Am/fm</span> (or{' '}
              <span className="font-mono font-semibold">D = Δf/W</span>), not carrier frequency{' '}
              <span className="font-mono">fc</span> alone. For <span className="font-mono">β ≪ 1</span>,
              spectrum stays near <span className="font-mono">2fm</span> with only carrier J₀ and
              first sidebands ±J₁; for <span className="font-mono">β &gt; 1</span>, higher Bessel
              sidebands expand across <span className="font-mono">2(Δf + W)</span>.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
            Quick β Presets:
          </span>
          {[
            { beta: 0.1, label: 'β = 0.1 (NBFM)' },
            { beta: 0.25, label: 'β = 0.25 (NBFM)' },
            { beta: 0.5, label: 'β = 0.5 (Transition)' },
            { beta: 1.0, label: 'β = 1.0 (WBFM Onset)' },
            { beta: 2.0, label: 'β = 2.0 (WBFM)' },
            { beta: 5.0, label: 'β = 5.0 (Wide WBFM)' },
            { beta: 10.0, label: 'β = 10.0 (Deep WBFM)' },
          ].map((preset) => (
            <button
              key={preset.beta}
              type="button"
              onClick={() => onSelectPresetBeta(preset.beta)}
              className={`rounded border px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                Math.abs(tx.betaF - preset.beta) < 0.05
                  ? 'border-blue-600 dark:border-sky-400 bg-blue-600 text-white'
                  : 'border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] text-slate-700 dark:text-slate-300 hover:border-blue-400 dark:hover:border-sky-400/70'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Armstrong Multiplier Progression Table (Shows fc, Δf, β after EVERY stage!) */}
      <div className="rounded-lg border border-cyan-200 dark:border-cyan-400/30 bg-cyan-50/50 dark:bg-cyan-500/12 p-4 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Armstrong Indirect FM Stage-by-Stage Progression (NBFM → ×N Multipliers → Mixer)
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Frequency multipliers multiply <span className="font-semibold">fc</span>,{' '}
              <span className="font-semibold">Δf</span>, and{' '}
              <span className="font-semibold">β</span> by N while preserving constant envelope. The
              final frequency mixer translates <span className="font-semibold">fc</span> without
              altering <span className="font-semibold">Δf</span> or <span className="font-semibold">β</span>.
            </p>
          </div>
          <span className="rounded border border-cyan-300 dark:border-cyan-400/40 bg-white dark:bg-[#131C2E] px-2.5 py-1 font-mono text-[11px] font-semibold text-cyan-800 dark:text-cyan-300">
            Total ×{tx.armstrongTotalMultiplier} · β₀ = {tx.armstrongInitialBeta.toFixed(3)} → β_final ={' '}
            {tx.armstrongMultipliedBeta.toFixed(3)}
          </span>
        </div>

        <div className="overflow-x-auto rounded border border-cyan-200 dark:border-cyan-400/30 bg-white dark:bg-[#131C2E]">
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700/60 text-xs font-mono tabular-nums">
            <thead className="bg-slate-50 dark:bg-[#162033] text-left text-[10px] font-sans font-semibold uppercase text-slate-600 dark:text-slate-400">
              <tr>
                <th className="px-3 py-2">Stage</th>
                <th className="px-3 py-2">Operation</th>
                <th className="px-3 py-2">Carrier fc</th>
                <th className="px-3 py-2">Peak Dev Δf</th>
                <th className="px-3 py-2">Mod Index β</th>
                <th className="px-3 py-2">Carson BW</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
              <tr>
                <td className="px-3 py-1.5 font-sans font-semibold text-slate-800 dark:text-slate-200">NBFM Core</td>
                <td className="px-3 py-1.5 text-slate-600 dark:text-slate-400">c_I − θ_nb·c_Q + Limiter</td>
                <td className="px-3 py-1.5 text-slate-900 dark:text-slate-100">
                  {config.tx.armstrongInitialCarrierHz.toFixed(0)} Hz
                </td>
                <td className="px-3 py-1.5 text-slate-900 dark:text-slate-100">
                  {tx.armstrongInitialDevHz.toFixed(2)} Hz
                </td>
                <td className="px-3 py-1.5 font-semibold text-sky-700 dark:text-sky-300">
                  {tx.armstrongInitialBeta.toFixed(4)}
                </td>
                <td className="px-3 py-1.5 text-slate-600 dark:text-slate-400">
                  {(2 * (tx.armstrongInitialDevHz + analysis.messageBandwidthHz)).toFixed(1)} Hz
                </td>
              </tr>
              {tx.armstrongMultiplierStages.map((st) => (
                <tr key={st.stageIndex}>
                  <td className="px-3 py-1.5 font-sans font-semibold text-slate-800 dark:text-slate-200">
                    {st.label}
                  </td>
                  <td className="px-3 py-1.5 text-slate-600 dark:text-slate-400">
                    Phase ×{st.factor} (Cumul. ×{st.cumulativeFactor})
                  </td>
                  <td className="px-3 py-1.5 text-slate-900 dark:text-slate-100">{st.carrierFreqHz.toFixed(0)} Hz</td>
                  <td className="px-3 py-1.5 text-slate-900 dark:text-slate-100">{st.peakFreqDevHz.toFixed(2)} Hz</td>
                  <td className="px-3 py-1.5 font-semibold text-cyan-700 dark:text-cyan-300">
                    {st.modulationIndexBeta.toFixed(4)}
                  </td>
                  <td className="px-3 py-1.5 text-slate-600 dark:text-slate-400">
                    {(2 * (st.peakFreqDevHz + analysis.messageBandwidthHz)).toFixed(1)} Hz
                  </td>
                </tr>
              ))}
              <tr className="bg-cyan-50/40 dark:bg-cyan-500/10">
                <td className="px-3 py-1.5 font-sans font-semibold text-slate-900 dark:text-slate-100">
                  Final Mixer + BPF
                </td>
                <td className="px-3 py-1.5 text-slate-700 dark:text-slate-300">Frequency translation to fc_tx</td>
                <td className="px-3 py-1.5 font-bold text-slate-900 dark:text-slate-100">
                  {tx.armstrongFinalCarrierHz.toFixed(0)} Hz
                </td>
                <td className="px-3 py-1.5 font-bold text-slate-900 dark:text-slate-100">
                  {tx.armstrongMultipliedDevHz.toFixed(2)} Hz (Unchanged)
                </td>
                <td className="px-3 py-1.5 font-bold text-violet-700 dark:text-violet-300">
                  {tx.armstrongMultipliedBeta.toFixed(4)} (Unchanged)
                </td>
                <td className="px-3 py-1.5 text-slate-700 dark:text-slate-300">
                  {(2 * (tx.armstrongMultipliedDevHz + analysis.messageBandwidthHz)).toFixed(1)} Hz
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Stage 2 Core Graphs */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: fullWave.tMs,
                y: fullWave.cols[3],
                type: 'scatter',
                mode: 'lines',
                name: 'Active Inst. Freq f_i(t) (Hz)',
                line: { color: FM_COLORS.instFreq, width: 2.0 },
              },
              {
                x: fullWave.tMs,
                y: fullWave.cols[2].map((df) => activeFc + df),
                type: 'scatter',
                mode: 'lines',
                name: 'VCO Target fc + Δf_vco(t)',
                line: { color: FM_COLORS.directFm, width: 1.4, dash: 'dot' },
              },
            ]}
            layout={{
              title: { text: '1. Instantaneous Frequency & VCO Control Signal' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Frequency (Hz)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: fullWave.tMs,
                y: fullWave.cols[4],
                type: 'scatter',
                mode: 'lines',
                name: 'Active Phase Deviation Δθ(t) (rad)',
                line: { color: FM_COLORS.phaseDeviation, width: 2.0 },
              },
              {
                x: fullWave.tMs,
                y: fullWave.cols[5],
                type: 'scatter',
                mode: 'lines',
                name: 'Armstrong Integrator Output ∫m(τ)dτ (V·s)',
                line: { color: FM_COLORS.integratedMessage, width: 1.5, dash: 'dash' },
                yaxis: 'y2',
              },
            ]}
            layout={{
              title: { text: '2. Transmitter Phase Deviation Δθ(t) & Armstrong Integrator' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Phase Dev (rad)' } },
              yaxis2: {
                title: { text: 'Integrator (V·s)' },
                overlaying: 'y',
                side: 'right',
              },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-2 shadow-[var(--card-shadow)]">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              3. Direct VCO FM vs. Indirect Armstrong FM Output
            </span>
            <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={zoomRf}
                onChange={(e) => setZoomRf(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
              />
              <span>Zoom RF Cycles</span>
            </label>
          </div>
          <PlotlyChart
            height={260}
            data={[
              {
                x: rfWave.tMs,
                y: rfWave.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: `Unmodulated Carrier (fc=${activeFc.toFixed(0)} Hz)`,
                line: { color: '#94a3b8', width: 1.2, dash: 'dot' },
              },
              {
                x: rfWave.tMs,
                y: rfWave.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Direct VCO FM s_direct(t)',
                line: { color: FM_COLORS.directFm, width: 2.0 },
              },
              {
                x: rfWave.tMs,
                y: rfWave.cols[2],
                type: 'scatter',
                mode: 'lines',
                name: 'Indirect Armstrong FM s_arm(t)',
                line: { color: FM_COLORS.armstrongFm, width: 1.6, dash: 'dash' },
              },
            ]}
            layout={{
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-2 shadow-[var(--card-shadow)]">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              4. FM Passband Spectrum (Direct VCO, Armstrong &amp; Active TX)
            </span>
            <div className="flex items-center gap-1.5">
              <div className="flex items-center gap-0.5 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
                <button
                  type="button"
                  onClick={() => setSpecDomain('double')}
                  className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                    specDomain === 'double' ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Double-Sided
                </button>
                <button
                  type="button"
                  onClick={() => setSpecDomain('single')}
                  className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                    specDomain === 'single' ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Single-Sided
                </button>
              </div>
              <div className="flex items-center gap-0.5 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
                <button
                  type="button"
                  onClick={() => setSpecScale('linear')}
                  className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                    specScale === 'linear' ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  Linear
                </button>
                <button
                  type="button"
                  onClick={() => setSpecScale('db')}
                  className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                    specScale === 'db' ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  dBV
                </button>
              </div>
            </div>
          </div>
          <PlotlyChart
            height={260}
            data={[
              {
                x: specDirect.f,
                y: specScale === 'linear' ? specDirect.y : toDbArray(specDirect.y),
                type: 'scatter',
                mode: 'lines',
                name: '|S_direct(f)|',
                line: { color: FM_COLORS.directFm, width: 1.8 },
              },
              {
                x: specArmstrong.f,
                y: specScale === 'linear' ? specArmstrong.y : toDbArray(specArmstrong.y),
                type: 'scatter',
                mode: 'lines',
                name: '|S_armstrong(f)|',
                line: { color: FM_COLORS.armstrongFm, width: 1.5, dash: 'dash' },
              },
              {
                x: specSelected.f,
                y: specScale === 'linear' ? specSelected.y : toDbArray(specSelected.y),
                type: 'scatter',
                mode: 'lines',
                name: 'Active TX Spectrum',
                line: { color: '#0f172a', width: 1.1, dash: 'dot' },
              },
            ]}
            layout={{
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [sMin, sMax] },
              yaxis: {
                title: { text: specScale === 'linear' ? 'Magnitude (V)' : 'Magnitude (dBV)' },
                rangemode: specScale === 'linear' ? 'tozero' : undefined,
              },
            }}
          />
        </div>
      </div>

      {/* Bessel Function Sideband Distribution */}
      {isSingleSinusoid && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Bessel Function Sideband Distribution — Ac·|Jn(β)| (β = {tx.betaF.toFixed(3)})
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              J₀(β) carrier nulls occur near β ≈{' '}
              {KNOWN_J0_NULL_BETAS.map((b) => b.toFixed(2)).join(', ')}. Significant pairs (|Jn| ≥
              0.01): {tx.besselSignificantPairs}.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <PlotlyChart
              height={240}
              data={besselBarData}
              layout={{
                title: { text: 'Theoretical Bessel Sidebands at fc ± n·fm' },
                xaxis: { title: { text: 'Frequency (Hz)' } },
                yaxis: { title: { text: 'Amplitude Ac·|Jn(β)| (V)' }, rangemode: 'tozero' },
              }}
            />
            <div className="max-h-60 overflow-y-auto rounded border border-slate-200 dark:border-slate-700/60">
              <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700/60 text-xs font-mono tabular-nums">
                <thead className="sticky top-0 bg-slate-50 dark:bg-[#162033] text-left text-[10px] font-semibold uppercase text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Order n</th>
                    <th className="px-3 py-2">Jn(β)</th>
                    <th className="px-3 py-2">Amplitude (V)</th>
                    <th className="px-3 py-2">Freqs (Hz)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
                  {tx.besselRows.map((row) => (
                    <tr key={row.order} className={row.isSignificant ? '' : 'opacity-50'}>
                      <td className="px-3 py-1.5 font-semibold text-slate-800 dark:text-slate-200">n = {row.order}</td>
                      <td className="px-3 py-1.5 text-slate-700 dark:text-slate-300">{row.besselCoeff.toFixed(4)}</td>
                      <td className="px-3 py-1.5 text-slate-900 dark:text-slate-100">
                        {row.carrierOrSidebandVoltageV.toFixed(4)}
                      </td>
                      <td className="px-3 py-1.5 text-slate-600 dark:text-slate-400">
                        {row.order === 0
                          ? `${row.upperFreqHz.toFixed(0)}`
                          : `${row.lowerFreqHz.toFixed(0)}, ${row.upperFreqHz.toFixed(0)}`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Expandable Processing Blocks: Direct VCO & Indirect Armstrong */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
            <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
            <span>Direct VCO-Based FM Blocks</span>
          </div>

          <ExpandableDspBlock
            stepLabel="VCO-1"
            title="Message Scaling / Pre-Gain"
            subtitle="Applies Direct VCO message scaling gain gm"
            equation={`m_g(t) = ${config.tx.directMessageGain.toFixed(2)} · m(t)`}
            parameterChips={[{ label: 'g_m', value: `${config.tx.directMessageGain.toFixed(2)}×` }]}
            tSec={tx.t}
            inputWave={tx.rawMessage}
            outputWave={tx.directMessageAfterGain}
            inputLabel="m(t)"
            outputLabel="m_g(t)"
            spectrumMaxHz={Math.min(fs * 0.49, Math.max(300, analysis.messageBandwidthHz * 5))}
            inputStats={tx.stats.rawMessage}
            outputStats={tx.stats.directMessageAfterGain}
            inputColor={FM_COLORS.originalMessage}
            outputColor="#0284c7"
          />

          <ExpandableDspBlock
            stepLabel="VCO-2"
            title="VCO Frequency Deviation Control"
            subtitle="Maps scaled message into clamped Δf(t) = kf·s_scale·m_g(t)"
            equation={`Δf_vco(t) = clip(kf·${config.tx.vcoSensitivityScale.toFixed(2)}·m_g(t), ±${config.tx.vcoFreqRangeHz.toFixed(0)} Hz)`}
            parameterChips={[
              { label: 'kf', value: `${config.tx.kfHzPerV.toFixed(1)} Hz/V` },
              { label: 'Range', value: `±${config.tx.vcoFreqRangeHz.toFixed(0)} Hz` },
            ]}
            tSec={tx.t}
            inputWave={tx.directMessageAfterGain}
            outputWave={tx.directFreqControlHz}
            inputLabel="m_g(t) (V)"
            outputLabel="Δf_vco(t) (Hz)"
            spectrumMaxHz={Math.min(fs * 0.49, Math.max(300, analysis.messageBandwidthHz * 5))}
            inputStats={tx.stats.directMessageAfterGain}
            outputStats={tx.stats.directFreqControlHz}
            inputColor="#0284c7"
            outputColor={FM_COLORS.instFreq}
          />

          <ExpandableDspBlock
            stepLabel="VCO-3"
            title="VCO Phase Integrator & Carrier Synthesis"
            subtitle="Accumulates instantaneous phase θ_vco(t) = ∫ 2π(f_vco + Δf)dt and synthesizes cos(θ_vco)"
            equation={`s_core(t) = Ac · cos(2π∫(fc + Δf_vco)dt)`}
            parameterChips={[
              { label: 'Ac', value: `${config.tx.carrierAmplitudeV.toFixed(2)} V` },
              {
                label: 'Center',
                value: `${(config.tx.linkVcoCenterToFc ? config.tx.carrierFrequencyHz : config.tx.vcoCenterFreqHz).toFixed(0)} Hz`,
              },
            ]}
            tSec={tx.t}
            inputWave={tx.carrier}
            outputWave={tx.directModulatorCore}
            inputLabel="Carrier c(t)"
            outputLabel="VCO Core s_core(t)"
            inputSpectrum={tx.spectra.carrier}
            outputSpectrum={tx.spectra.directModulatorCore}
            spectrumMaxHz={sMax}
            inputStats={tx.stats.carrier}
            outputStats={tx.stats.directModulatorCore}
            inputColor={FM_COLORS.carrier}
            outputColor={FM_COLORS.directFm}
          />

          <ExpandableDspBlock
            stepLabel="VCO-4"
            title="Direct FM Output Stage"
            subtitle="Final RF output scaling for Direct VCO transmitter"
            equation={`s_direct(t) = ${config.tx.directOutputGain.toFixed(2)} · s_core(t)`}
            parameterChips={[{ label: 'g_out', value: `${config.tx.directOutputGain.toFixed(2)}×` }]}
            tSec={tx.t}
            inputWave={tx.directModulatorCore}
            outputWave={tx.directFmOutput}
            inputLabel="VCO Core"
            outputLabel="Direct FM Output"
            inputSpectrum={tx.spectra.directModulatorCore}
            outputSpectrum={tx.spectra.directFmOutput}
            spectrumMaxHz={sMax}
            inputStats={tx.stats.directModulatorCore}
            outputStats={tx.stats.directFmOutput}
            outputColor={FM_COLORS.directFm}
            defaultExpanded={tx.method === 'direct-vco'}
          />
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
            <Layers className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
            <span>Indirect Armstrong FM Blocks (Integrator → NBFM → ×N Multipliers → Mixer)</span>
          </div>

          <ExpandableDspBlock
            stepLabel="ARM-1"
            title="Message Gain & Continuous-Time Integrator"
            subtitle="Integrates m(t) before phase modulation so θ_i(t) depends on ∫m(τ)dτ"
            equation={`y_int(t) = ${config.tx.armstrongIntegratorGain.toFixed(2)} · ∫(${config.tx.armstrongMessageGain.toFixed(2)}·m(τ)) dτ`}
            parameterChips={[
              { label: 'g_m', value: `${config.tx.armstrongMessageGain.toFixed(2)}×` },
              { label: 'g_int', value: `${config.tx.armstrongIntegratorGain.toFixed(2)}×` },
            ]}
            tSec={tx.t}
            inputWave={tx.armstrongMessageAfterGain}
            outputWave={tx.armstrongIntegratedMessage}
            inputLabel="Scaled m(t)"
            outputLabel="∫m(τ) dτ (V·s)"
            inputSpectrum={tx.spectra.rawMessage}
            outputSpectrum={tx.spectra.armstrongIntegrated}
            spectrumMaxHz={Math.min(fs * 0.49, Math.max(300, analysis.messageBandwidthHz * 5))}
            inputStats={tx.stats.armstrongMessageAfterGain}
            outputStats={tx.stats.armstrongIntegrated}
            outputColor={FM_COLORS.integratedMessage}
          />

          <ExpandableDspBlock
            stepLabel="ARM-2"
            title="Quadrature Product Modulator & Narrowband FM Core"
            subtitle="Combines in-phase c_I and quadrature −θ_nb·c_Q with amplitude limiter"
            equation={`s_NBFM(t) = Limiter(Ac0 cos(ω₀t) − Ac0 θ_nb(t) sin(ω₀t)) | β₀ = ${tx.armstrongInitialBeta.toFixed(3)}`}
            parameterChips={[
              { label: 'fc0', value: `${config.tx.armstrongInitialCarrierHz.toFixed(0)} Hz` },
              { label: 'β₀', value: tx.armstrongInitialBeta.toFixed(3) },
            ]}
            tSec={tx.t}
            inputWave={tx.armstrongProductModOut}
            outputWave={tx.armstrongNbFmSignal}
            inputLabel="Product θ_nb·c_Q"
            outputLabel="NBFM Signal"
            inputSpectrum={tx.spectra.armstrongProductModOut}
            outputSpectrum={tx.spectra.armstrongNbFmSignal}
            spectrumMaxHz={Math.min(
              fs * 0.49,
              Math.max(config.tx.armstrongInitialCarrierHz * 2.5, 600)
            )}
            inputStats={tx.stats.armstrongProductModOut}
            outputStats={tx.stats.armstrongNbFmSignal}
            outputColor="#0284c7"
          />

          {tx.armstrongMultiplierStages.map((stage, idx) => (
            <ExpandableDspBlock
              key={stage.stageIndex}
              stepLabel={`ARM-M${stage.stageIndex}`}
              title={`${stage.label} Output`}
              subtitle={
                stage.aliasedNote ??
                `Multiplies carrier and frequency deviation by ×${stage.factor} (Cumulative ×${stage.cumulativeFactor})`
              }
              equation={`fc = ${stage.carrierFreqHz.toFixed(0)} Hz | Δf = ${stage.peakFreqDevHz.toFixed(1)} Hz | β = ${stage.modulationIndexBeta.toFixed(3)}`}
              parameterChips={[
                { label: 'Factor', value: `×${stage.factor}` },
                { label: 'fc', value: `${stage.carrierFreqHz.toFixed(0)} Hz` },
                { label: 'β', value: stage.modulationIndexBeta.toFixed(3) },
              ]}
              tSec={tx.t}
              inputWave={
                idx === 0
                  ? tx.armstrongNbFmSignal
                  : tx.armstrongMultiplierStages[idx - 1].waveform
              }
              outputWave={stage.waveform}
              inputLabel={idx === 0 ? 'NBFM Signal' : `Stage ${idx}`}
              outputLabel={`Stage ${stage.stageIndex} Out`}
              inputSpectrum={
                idx === 0
                  ? tx.spectra.armstrongNbFmSignal
                  : tx.spectra.transmitted
              }
              outputSpectrum={stage.spectrum}
              spectrumMaxHz={Math.min(fs * 0.49, Math.max(stage.carrierFreqHz * 1.4, sMax))}
              inputStats={
                idx === 0
                  ? tx.stats.armstrongNbFmSignal
                  : tx.armstrongMultiplierStages[idx - 1].stats
              }
              outputStats={stage.stats}
              outputColor={FM_COLORS.armstrongFm}
            />
          ))}

          <ExpandableDspBlock
            stepLabel="ARM-MIX"
            title="Final Frequency Mixer + BPF & Armstrong Output"
            subtitle="Translates multiplied carrier to target fc while keeping Δf and β intact"
            equation={`fc_final = ${tx.armstrongFinalCarrierHz.toFixed(0)} Hz | Δf = ${tx.armstrongMultipliedDevHz.toFixed(1)} Hz | g_out = ${config.tx.armstrongOutputGain.toFixed(2)}×`}
            parameterChips={[
              { label: 'fc_out', value: `${tx.armstrongFinalCarrierHz.toFixed(0)} Hz` },
              { label: '×Total', value: `×${tx.armstrongTotalMultiplier}` },
            ]}
            tSec={tx.t}
            inputWave={
              tx.armstrongMultiplierStages[tx.armstrongMultiplierStages.length - 1]?.waveform ??
              tx.armstrongNbFmSignal
            }
            outputWave={tx.armstrongFinalFmOutput}
            inputLabel="Multiplier Out"
            outputLabel="Armstrong FM Output"
            inputSpectrum={tx.spectra.armstrongNbFmSignal}
            outputSpectrum={tx.spectra.armstrongFinalFmOutput}
            spectrumMaxHz={sMax}
            inputStats={tx.stats.armstrongNbFmSignal}
            outputStats={tx.stats.armstrongFinalFmOutput}
            outputColor={FM_COLORS.armstrongFm}
            defaultExpanded={tx.method === 'armstrong'}
          />
        </div>
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 3: COMMUNICATION CHANNEL PANEL
// =========================================================================

export function FmChannelStagePanel({
  config,
  channel,
}: {
  config: FmEndToEndConfig;
  channel: FmChannelStageResult;
}) {
  const ch = channel.rawChannel;
  const fc =
    config.tx.method === 'direct-vco'
      ? config.tx.linkVcoCenterToFc
        ? config.tx.carrierFrequencyHz
        : config.tx.vcoCenterFreqHz
      : config.tx.armstrongLinkFinalToFc
        ? config.tx.carrierFrequencyHz
        : config.tx.armstrongFinalCarrierHz;

  const waveView = useMemo(
    () =>
      decimateMulti(
        channel.t,
        [
          channel.inputSignal,
          channel.finalOutput,
          ch.awgnNoise,
          ch.thermalNoise,
          ch.impulseNoise,
          ch.narrowbandInterference,
        ],
        1100
      ),
    [channel, ch]
  );

  const fMin = Math.max(0, fc - Math.max(500, config.tx.kfHzPerV * 6));
  const fMax = Math.min(channel.fs * 0.49, fc + Math.max(500, config.tx.kfHzPerV * 6));
  const specBefore = sliceSpec(
    channel.spectra.input.freqsSingle,
    channel.spectra.input.ampSingle,
    fMax,
    fMin
  );
  const specAfter = sliceSpec(
    channel.spectra.finalOutput.freqsSingle,
    channel.spectra.finalOutput.ampSingle,
    fMax,
    fMin
  );
  const specBlockMax = Math.min(channel.fs * 0.49, Math.max(fc * 2.1, 1400));

  const noiseData: Data[] = [
    {
      x: waveView.tMs,
      y: waveView.cols[2],
      type: 'scatter',
      mode: 'lines',
      name: 'AWGN',
      line: { color: '#ef4444', width: 1.2 },
    },
    {
      x: waveView.tMs,
      y: waveView.cols[3],
      type: 'scatter',
      mode: 'lines',
      name: 'Thermal (kTB)',
      line: { color: '#f97316', width: 1.2 },
    },
    {
      x: waveView.tMs,
      y: waveView.cols[4],
      type: 'scatter',
      mode: 'lines',
      name: 'Impulse',
      line: { color: '#9333ea', width: 1.3 },
    },
    {
      x: waveView.tMs,
      y: waveView.cols[5],
      type: 'scatter',
      mode: 'lines',
      name: 'Interferer',
      line: { color: '#0891b2', width: 1.2 },
    },
  ];

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Stage 3: Communication Channel ({ch.mode === 'ideal' ? 'Ideal Bypass' : 'Impaired Passband Channel'})
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Automatically fed by Stage 2 FM Transmitter. Final output r(t) is forwarded directly to
              both Stage 4 FM receivers in parallel.
            </p>
          </div>
          <span className="rounded border border-amber-200 dark:border-amber-400/30 bg-amber-50 dark:bg-amber-500/12 px-2.5 py-1 font-mono text-xs font-semibold text-amber-800 dark:text-amber-300">
            Channel SNR: {Number.isFinite(ch.outputSnrDb) ? `${ch.outputSnrDb.toFixed(1)} dB` : '∞ dB'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono tabular-nums">
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">Signal Power</div>
            <div className="mt-0.5 text-xs font-bold text-slate-900 dark:text-slate-100">
              Tx {fmtPower(ch.transmittedPowerW)} → Rx {fmtPower(ch.attenuatedSignalPowerW)}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">Total Noise Power</div>
            <div className="mt-0.5 text-xs font-bold text-slate-900 dark:text-slate-100">{fmtPower(ch.noisePowerW)}</div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">Channel Bandwidth</div>
            <div className="mt-0.5 text-xs font-bold text-slate-900 dark:text-slate-100">
              {Number.isFinite(ch.effectiveBandwidthHz) ? `${ch.effectiveBandwidthHz.toFixed(0)} Hz` : 'Unlimited'}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">Gain / Phase / Drift</div>
            <div className="mt-0.5 text-xs font-bold text-slate-900 dark:text-slate-100">
              {ch.effectiveGain.toFixed(2)}× · {ch.phaseDistortionDeg.toFixed(0)}° ·{' '}
              {channel.channelFreqOffsetHz.toFixed(0)} Hz
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={270}
            data={[
              {
                x: waveView.tMs,
                y: waveView.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Channel Input s_FM(t)',
                line: { color: FM_COLORS.directFm, width: 1.9 },
              },
              {
                x: waveView.tMs,
                y: waveView.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Received FM r(t)',
                line: { color: FM_COLORS.channelOutput, width: 1.5, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '1. Before vs. After Channel Time Waveform' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={270}
            data={noiseData}
            layout={{
              title: { text: `2. Additive Noise & Interference (P_n = ${fmtPower(ch.noisePowerW)})` },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Noise (V)' } },
            }}
          />
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
        <PlotlyChart
          height={270}
          data={[
            {
              x: specBefore.f,
              y: specBefore.y,
              type: 'scatter',
              mode: 'lines',
              name: '|S_FM(f)| Input',
              line: { color: FM_COLORS.directFm, width: 1.9 },
            },
            {
              x: specAfter.f,
              y: specAfter.y,
              type: 'scatter',
              mode: 'lines',
              name: '|R(f)| Received Output',
              line: { color: FM_COLORS.channelOutput, width: 1.6, dash: 'dash' },
            },
          ]}
          layout={{
            title: { text: '3. Before vs. After Channel Magnitude Spectrum' },
            xaxis: { title: { text: 'Frequency (Hz)' }, range: [fMin, fMax] },
            yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
          }}
        />
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
          <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
          <span>Channel Stage-by-Stage Signals</span>
        </div>

        <ExpandableDspBlock
          stepLabel="CH-1"
          title="Gain / Attenuation Stage"
          subtitle="Applies propagation gain / loss to transmitted FM wave"
          equation={`y_gain(t) = ${ch.effectiveGain.toFixed(3)} · s_FM(t)`}
          parameterChips={[{ label: 'Gain', value: `${ch.effectiveGain.toFixed(3)}×` }]}
          tSec={channel.t}
          inputWave={channel.inputSignal}
          outputWave={ch.afterGainSignal}
          inputLabel="Channel Input"
          outputLabel="After Gain"
          inputSpectrum={channel.spectra.input}
          outputSpectrum={channel.spectra.afterGain}
          spectrumMaxHz={specBlockMax}
          inputStats={channel.stats.input}
          outputStats={channel.stats.afterGain}
          defaultExpanded
        />

        <ExpandableDspBlock
          stepLabel="CH-2"
          title="Bandwidth Limitation Stage"
          subtitle="Band-limits FM passband around fc"
          equation={
            Number.isFinite(ch.effectiveBandwidthHz)
              ? `B_ch = ${ch.effectiveBandwidthHz.toFixed(0)} Hz`
              : 'Unlimited Bandwidth'
          }
          parameterChips={[
            {
              label: 'BW',
              value: Number.isFinite(ch.effectiveBandwidthHz) ? `${ch.effectiveBandwidthHz.toFixed(0)} Hz` : 'Unlimited',
            },
          ]}
          tSec={channel.t}
          inputWave={ch.afterGainSignal}
          outputWave={ch.afterBandwidthSignal}
          inputLabel="After Gain"
          outputLabel="After BW Filter"
          inputSpectrum={channel.spectra.afterGain}
          outputSpectrum={channel.spectra.afterBandwidth}
          spectrumMaxHz={specBlockMax}
          inputStats={channel.stats.afterGain}
          outputStats={channel.stats.afterBandwidth}
        />

        <ExpandableDspBlock
          stepLabel="CH-3"
          title="Phase Distortion & Carrier Frequency Drift"
          subtitle="Applies channel phase shift, carrier offset, and selective tilt"
          equation={`Δθ_ch = ${ch.phaseDistortionDeg.toFixed(0)}°, Δf_ch = ${channel.channelFreqOffsetHz.toFixed(1)} Hz`}
          parameterChips={[
            { label: 'Δθ', value: `${ch.phaseDistortionDeg.toFixed(0)}°` },
            { label: 'Δf', value: `${channel.channelFreqOffsetHz.toFixed(1)} Hz` },
          ]}
          tSec={channel.t}
          inputWave={ch.afterBandwidthSignal}
          outputWave={ch.afterPhaseSignal}
          inputLabel="After BW Filter"
          outputLabel="After Phase/Drift"
          inputSpectrum={channel.spectra.afterBandwidth}
          outputSpectrum={channel.spectra.afterPhase}
          spectrumMaxHz={specBlockMax}
          inputStats={channel.stats.afterBandwidth}
          outputStats={channel.stats.afterPhase}
        />

        <ExpandableDspBlock
          stepLabel="CH-4"
          title="AWGN & Thermal Noise (kTB)"
          subtitle="Adds broadband Gaussian noise and physical thermal floor"
          equation={`P_AWGN = ${fmtPower(ch.awgnPowerW)} | P_thermal = ${fmtPower(ch.thermalNoisePowerW)}`}
          parameterChips={[
            { label: 'AWGN', value: fmtPower(ch.awgnPowerW) },
            { label: 'Thermal', value: fmtPower(ch.thermalNoisePowerW) },
          ]}
          tSec={channel.t}
          inputWave={ch.afterAwgnSignal}
          outputWave={ch.afterThermalSignal}
          inputLabel="After AWGN"
          outputLabel="After Thermal"
          inputSpectrum={channel.spectra.afterAwgn}
          outputSpectrum={channel.spectra.afterThermal}
          spectrumMaxHz={specBlockMax}
          inputStats={channel.stats.afterAwgn}
          outputStats={channel.stats.afterThermal}
        />

        <ExpandableDspBlock
          stepLabel="CH-5"
          title="Impulse Noise Stage"
          subtitle="Adds stochastic impulse bursts"
          equation={`P_impulse = ${fmtPower(ch.impulsePowerW)}`}
          parameterChips={[{ label: 'Impulse', value: fmtPower(ch.impulsePowerW) }]}
          tSec={channel.t}
          inputWave={ch.afterThermalSignal}
          outputWave={ch.afterImpulseSignal}
          inputLabel="After Thermal"
          outputLabel="After Impulse"
          inputSpectrum={channel.spectra.afterThermal}
          outputSpectrum={channel.spectra.afterImpulse}
          spectrumMaxHz={specBlockMax}
          inputStats={channel.stats.afterThermal}
          outputStats={channel.stats.afterImpulse}
        />

        <ExpandableDspBlock
          stepLabel="CH-6"
          title="Narrowband Interference & Final Received Signal r(t)"
          subtitle="Final received FM signal feeding Stage 4 receivers"
          equation={`r(t) = y_clean + n_total | SNR = ${Number.isFinite(ch.outputSnrDb) ? `${ch.outputSnrDb.toFixed(1)} dB` : '∞'}`}
          parameterChips={[
            { label: 'Interf.', value: fmtPower(ch.interferencePowerW) },
            { label: 'Out SNR', value: Number.isFinite(ch.outputSnrDb) ? `${ch.outputSnrDb.toFixed(1)} dB` : '∞' },
          ]}
          tSec={channel.t}
          inputWave={ch.afterImpulseSignal}
          outputWave={channel.finalOutput}
          inputLabel="After Impulse"
          outputLabel="Received r(t)"
          inputSpectrum={channel.spectra.afterImpulse}
          outputSpectrum={channel.spectra.finalOutput}
          spectrumMaxHz={specBlockMax}
          inputStats={channel.stats.afterImpulse}
          outputStats={channel.stats.finalOutput}
          outputColor={FM_COLORS.channelOutput}
          defaultExpanded
        />
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 4A: PLL-BASED FM DEMODULATOR PANEL
// =========================================================================

export function FmPllReceiverPanel({
  config,
  analysis,
  pll,
  inputSource,
  audioData,
  origAudioUrl,
  recPllAudioUrl,
  fullAudioResult,
  fullAudioProgress,
  fullAudioError,
  fullVideoResult,
  fullVideoProgress,
  fullVideoError,
  videoFrames,
  selectedFrameIdx,
  onSelectFrameIdx,
  extractionMode,
  videoComponent,
  scanPosition,
  roiX,
  roiY,
  roiRadius,
  videoRecAudioUrl,
}: {
  config: FmEndToEndConfig;
  analysis: FmAnalysisStageResult;
  pll: FmPllReceiverStageResult;
  inputSource: 'math' | 'audio' | 'video';
  audioData: MultiChannelAudioData;
  origAudioUrl: string | null;
  recPllAudioUrl: string | null;
  fullAudioResult: FullAudioFmResult | null;
  fullAudioProgress: { pct: number; detail: string } | null;
  fullAudioError: string | null;
  fullVideoResult: FullVideoFmResult | null;
  fullVideoProgress: { pct: number; detail: string } | null;
  fullVideoError: string | null;
  videoFrames: ExtractedVideoFrameData[];
  selectedFrameIdx: number;
  onSelectFrameIdx: (idx: number) => void;
  extractionMode: VideoExtractionMode;
  videoComponent: VideoComponentChoice;
  scanPosition: number;
  roiX: number;
  roiY: number;
  roiRadius: number;
  videoRecAudioUrl: string | null;
}) {
  const waveFull = useMemo(
    () =>
      decimateMulti(
        pll.t,
        [
          pll.phaseDetectorOut,
          pll.phaseErrorRad,
          pll.loopFilterOutHz,
          pll.ncoFreqHzTrace,
          pll.ncoPhaseRadTrace,
          pll.estimatedFreqDevHz,
          analysis.freqDeviationHz,
          pll.recoveredMessage,
          analysis.message,
        ],
        1200
      ),
    [pll, analysis]
  );

  const loZoomCount = Math.min(pll.t.length, Math.max(120, Math.round(pll.fs * 0.015)));
  const waveLoZoom = useMemo(
    () =>
      decimateMulti(
        pll.t.subarray(0, loZoomCount),
        [
          pll.frontEndSignal.subarray(0, loZoomCount),
          pll.localOscillator.subarray(0, loZoomCount),
        ],
        900
      ),
    [pll.t, pll.frontEndSignal, pll.localOscillator, loZoomCount]
  );

  const specMaxBb = Math.min(
    pll.fs * 0.49,
    Math.max(config.pll.outputLpfCutoffHz * 2.4, analysis.messageBandwidthHz * 4, 250)
  );
  const sOrig = sliceSpec(
    analysis.spectra.message.freqsSingle,
    analysis.spectra.message.ampSingle,
    specMaxBb
  );
  const sRec = sliceSpec(
    pll.spectra.recoveredMessage.freqsSingle,
    pll.spectra.recoveredMessage.ampSingle,
    specMaxBb
  );

  const tm = pll.telemetry;

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50/70 dark:bg-emerald-500/15 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {tm.locked ? (
              <Lock className="h-4 w-4 text-emerald-700 dark:text-emerald-300" />
            ) : (
              <Unlock className="h-4 w-4 text-amber-700 dark:text-amber-300" />
            )}
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Receiver A: Closed-Loop PLL FM Demodulator
            </h2>
          </div>
          <span
            className={`inline-flex items-center gap-1 rounded border px-2.5 py-0.5 font-mono text-[11px] font-semibold ${
              tm.locked
                ? 'border-emerald-300 dark:border-emerald-400/40 bg-emerald-100 dark:bg-emerald-500/20 text-emerald-900 dark:text-emerald-200'
                : 'border-amber-300 dark:border-amber-400/40 bg-amber-100 dark:bg-amber-500/20 text-amber-900 dark:text-amber-200'
            }`}
          >
            {tm.locked && <CheckCircle2 className="h-3 w-3" />}
            {tm.lockStatusLabel}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6 font-mono text-xs tabular-nums">
          <div className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Tracked Carrier f̂_c</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">{tm.estimatedCarrierFreqHz.toFixed(2)} Hz</div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Target {tm.targetRxFreqHz.toFixed(1)} Hz</div>
          </div>
          <div className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Residual Freq Err</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">{tm.residualFreqErrorHz.toFixed(2)} Hz</div>
          </div>
          <div className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">RMS Phase Error</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">{tm.residualPhaseErrorDeg.toFixed(2)}°</div>
          </div>
          <div className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Steady Corr (ρ)</div>
            <div className="font-bold text-emerald-700 dark:text-emerald-300">{pll.metrics.steadyCorrelation.toFixed(4)}</div>
          </div>
          <div className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Output SNR</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">
              {Number.isFinite(pll.metrics.steadyOutputSnrDb)
                ? `${pll.metrics.steadyOutputSnrDb.toFixed(1)} dB`
                : '∞'}
            </div>
          </div>
          <div className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">RMSE / Acq Time</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">
              {pll.metrics.steadyRmse.toFixed(4)} V ·{' '}
              {tm.acquisitionTimeMs !== null ? `${tm.acquisitionTimeMs.toFixed(1)} ms` : '—'}
            </div>
          </div>
        </div>
      </div>

      {inputSource === 'audio' && (
        <FullAudioPlayersCard
          audioData={audioData}
          origUrl={origAudioUrl}
          recUrl={recPllAudioUrl}
          fullResult={fullAudioResult?.pllSuperhetCompat ?? null}
          progress={fullAudioProgress}
          error={fullAudioError}
        />
      )}

      {inputSource === 'video' && (
        <SynchronizedVideoComparisonPlayer
          frames={videoFrames}
          selectedFrameIdx={selectedFrameIdx}
          onFrameIdxChange={onSelectFrameIdx}
          extractionMode={extractionMode}
          videoComponent={videoComponent}
          scanPosition={scanPosition}
          roiX={roiX}
          roiY={roiY}
          roiRadius={roiRadius}
          fullResult={fullVideoResult?.pllVideoCompat ?? null}
          progress={fullVideoProgress}
          error={fullVideoError}
          recAudioUrl={videoRecAudioUrl}
        />
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: waveLoZoom.tMs,
                y: waveLoZoom.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Front-End Limiter FM r_fe(t)',
                line: { color: FM_COLORS.channelOutput, width: 1.8 },
              },
              {
                x: waveLoZoom.tMs,
                y: waveLoZoom.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'PLL NCO cos(θ_nco)',
                line: { color: FM_COLORS.carrier, width: 1.6, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '1. Front-End FM Signal vs. PLL NCO (Zoomed RF)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Normalized Amplitude' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: waveFull.tMs,
                y: waveFull.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Phase Detector Out v_d(t)',
                line: { color: '#7c3aed', width: 1.7 },
              },
              {
                x: waveFull.tMs,
                y: waveFull.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Phase Error φ_e(t) (rad)',
                line: { color: FM_COLORS.error, width: 1.4, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '2. Phase Detector Output & Residual Phase Error' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V / rad)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: waveFull.tMs,
                y: waveFull.cols[3],
                type: 'scatter',
                mode: 'lines',
                name: 'NCO Frequency f_nco(t) (Hz)',
                line: { color: FM_COLORS.pllSignal, width: 1.9 },
              },
              {
                x: waveFull.tMs,
                y: waveFull.cols[2].map((df) => tm.initialNcoFreqHz + df),
                type: 'scatter',
                mode: 'lines',
                name: 'Loop Filter Control f_init + Δf_lf(t)',
                line: { color: '#0284c7', width: 1.3, dash: 'dot' },
              },
            ]}
            layout={{
              title: {
                text: `3. Loop-Filter Control & NCO Frequency (Tracked fc = ${tm.estimatedCarrierFreqHz.toFixed(1)} Hz)`,
              },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Frequency (Hz)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: waveFull.tMs,
                y: waveFull.cols[6],
                type: 'scatter',
                mode: 'lines',
                name: 'True Δf(t) = kf·m(t)',
                line: { color: FM_COLORS.instFreq, width: 1.8 },
              },
              {
                x: waveFull.tMs,
                y: waveFull.cols[5],
                type: 'scatter',
                mode: 'lines',
                name: 'PLL Extracted Δf̂(t) (Hz)',
                line: { color: FM_COLORS.pllSignal, width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '4. PLL Extracted Frequency Deviation Δf̂(t) vs. True Δf(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Deviation (Hz)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: waveFull.tMs,
                y: waveFull.cols[4],
                type: 'scatter',
                mode: 'lines',
                name: 'NCO Accumulated Phase θ_nco(t)',
                line: { color: '#334155', width: 1.9 },
              },
            ]}
            layout={{
              title: { text: '5. NCO Accumulated Phase θ_nco(t) vs. Time' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Phase (rad)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: sOrig.f,
                y: sOrig.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Original |M(f)|',
                line: { color: FM_COLORS.originalMessage, width: 1.8 },
              },
              {
                x: sRec.f,
                y: sRec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'PLL Recovered |M̂_PLL(f)|',
                line: { color: FM_COLORS.pllSignal, width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '6. Original vs. PLL Recovered Baseband Spectrum' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxBb] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
        <PlotlyChart
          height={280}
          data={[
            {
              x: waveFull.tMs,
              y: waveFull.cols[8],
              type: 'scatter',
              mode: 'lines',
              name: 'Original Message m(t)',
              line: { color: FM_COLORS.originalMessage, width: 2.0 },
            },
            {
              x: waveFull.tMs,
              y: waveFull.cols[7],
              type: 'scatter',
              mode: 'lines',
              name: `PLL Demodulated m̂_PLL(t) (ρ=${pll.metrics.steadyCorrelation.toFixed(4)})`,
              line: { color: FM_COLORS.pllSignal, width: 1.8, dash: 'dash' },
            },
          ]}
          layout={{
            title: { text: '7. Final PLL FM Demodulated Message vs. Original m(t)' },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          }}
        />
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
          <Layers className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>Expandable PLL Stage-by-Stage Block Outputs</span>
        </div>

        <ExpandableDspBlock
          stepLabel="PLL-1"
          title="Front-End Bandpass & Hard Limiter"
          subtitle="Strips channel envelope fluctuations while preserving FM zero-crossings"
          equation={config.pll.limiterEnabled ? 'r_fe(t) = tanh_norm(BPF(r(t)))' : 'r_fe(t) = AGC_norm(BPF(r(t)))'}
          parameterChips={[{ label: 'Limiter', value: config.pll.limiterEnabled ? 'ON' : 'OFF' }]}
          tSec={pll.t}
          inputWave={pll.receivedInput}
          outputWave={pll.frontEndSignal}
          inputLabel="Received r(t)"
          outputLabel="Front-End Out"
          inputSpectrum={pll.spectra.receivedInput}
          outputSpectrum={pll.spectra.frontEndSignal}
          spectrumMaxHz={Math.min(pll.fs * 0.49, config.tx.carrierFrequencyHz * 2)}
          inputStats={pll.stats.receivedInput}
          outputStats={pll.stats.frontEndSignal}
        />

        <ExpandableDspBlock
          stepLabel="PLL-2"
          title="Phase Detector & Error Signal"
          subtitle="Multiplies front-end FM signal with quadrature NCO and rejects 2·fc component"
          equation={`v_d(t) = Kd·sin(φ_i − θ_nco) (Kd = ${config.pll.phaseDetectorGain.toFixed(2)})`}
          parameterChips={[{ label: 'Kd', value: config.pll.phaseDetectorGain.toFixed(2) }]}
          tSec={pll.t}
          inputWave={pll.localOscillator}
          outputWave={pll.phaseDetectorOut}
          inputLabel="NCO cos(θ_nco)"
          outputLabel="PD Output"
          inputSpectrum={pll.spectra.localOscillator}
          outputSpectrum={pll.spectra.phaseDetectorOut}
          spectrumMaxHz={Math.min(pll.fs * 0.49, config.tx.carrierFrequencyHz * 2)}
          inputStats={pll.stats.localOscillator}
          outputStats={pll.stats.phaseDetectorOut}
        />

        <ExpandableDspBlock
          stepLabel="PLL-3"
          title="PI Loop Filter & Frequency Deviation Extraction"
          subtitle="Tracks instantaneous frequency f_i(t) via NCO; subtracts carrier center for Δf̂(t)"
          equation={`Kp = ${tm.kpUsedHzPerRad.toFixed(1)} | Ki = ${tm.kiUsedHzPerRadSec.toFixed(0)} | f̂c = ${tm.estimatedCarrierFreqHz.toFixed(1)} Hz`}
          parameterChips={[
            { label: 'Kp', value: tm.kpUsedHzPerRad.toFixed(1) },
            { label: 'Ki', value: tm.kiUsedHzPerRadSec.toFixed(0) },
          ]}
          tSec={pll.t}
          inputWave={pll.phaseDetectorOut}
          outputWave={pll.estimatedFreqDevHz}
          inputLabel="PD Output"
          outputLabel="Δf̂_PLL(t) (Hz)"
          inputSpectrum={pll.spectra.phaseDetectorOut}
          outputSpectrum={pll.spectra.estimatedFreqDevHz}
          spectrumMaxHz={specMaxBb}
          inputStats={pll.stats.phaseDetectorOut}
          outputStats={pll.stats.estimatedFreqDevHz}
        />

        <ExpandableDspBlock
          stepLabel="PLL-4"
          title="Baseband Scaling (÷ kf), DC Restoration & Final Output"
          subtitle="Converts tracked frequency deviation Δf̂(t) directly into m̂_PLL(t)"
          equation={`m̂_PLL(t) = ${config.pll.outputGain.toFixed(2)} · Δf̂_PLL(t) / kf`}
          parameterChips={[{ label: 'g_out', value: `${config.pll.outputGain.toFixed(2)}×` }]}
          tSec={pll.t}
          inputWave={pll.estimatedFreqDevHz}
          outputWave={pll.recoveredMessage}
          inputLabel="Δf̂_PLL(t) (Hz)"
          outputLabel="Recovered m̂_PLL(t) (V)"
          inputSpectrum={pll.spectra.estimatedFreqDevHz}
          outputSpectrum={pll.spectra.recoveredMessage}
          spectrumMaxHz={specMaxBb}
          inputStats={pll.stats.estimatedFreqDevHz}
          outputStats={pll.stats.recoveredMessage}
          outputColor={FM_COLORS.pllSignal}
          defaultExpanded
        />
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 4B: FM DISCRIMINATOR RECEIVER PANEL
// =========================================================================

export function FmDiscReceiverPanel({
  config,
  analysis,
  disc,
  inputSource,
  audioData,
  origAudioUrl,
  recDiscAudioUrl,
  fullAudioResult,
  fullAudioProgress,
  fullAudioError,
  fullVideoResult,
  fullVideoProgress,
  fullVideoError,
  videoFrames,
  selectedFrameIdx,
  onSelectFrameIdx,
  extractionMode,
  videoComponent,
  scanPosition,
  roiX,
  roiY,
  roiRadius,
  videoRecAudioUrl,
}: {
  config: FmEndToEndConfig;
  analysis: FmAnalysisStageResult;
  disc: FmDiscReceiverStageResult;
  inputSource: 'math' | 'audio' | 'video';
  audioData: MultiChannelAudioData;
  origAudioUrl: string | null;
  recDiscAudioUrl: string | null;
  fullAudioResult: FullAudioFmResult | null;
  fullAudioProgress: { pct: number; detail: string } | null;
  fullAudioError: string | null;
  fullVideoResult: FullVideoFmResult | null;
  fullVideoProgress: { pct: number; detail: string } | null;
  fullVideoError: string | null;
  videoFrames: ExtractedVideoFrameData[];
  selectedFrameIdx: number;
  onSelectFrameIdx: (idx: number) => void;
  extractionMode: VideoExtractionMode;
  videoComponent: VideoComponentChoice;
  scanPosition: number;
  roiX: number;
  roiY: number;
  roiRadius: number;
  videoRecAudioUrl: string | null;
}) {
  const waveFull = useMemo(
    () =>
      decimateMulti(
        disc.t,
        [
          disc.estimatedInstFreqHz,
          analysis.instantaneousFreqHz,
          disc.estimatedFreqDevHz,
          disc.filteredFreqDevHz,
          disc.dcRestoredMessage,
          disc.recoveredMessage,
          analysis.message,
        ],
        1200
      ),
    [disc, analysis]
  );

  const rfZoomCount = Math.min(disc.t.length, Math.max(120, Math.round(disc.fs * 0.015)));
  const waveRfZoom = useMemo(
    () =>
      decimateMulti(
        disc.t.subarray(0, rfZoomCount),
        [
          disc.bandpassInput.subarray(0, rfZoomCount),
          disc.intermediateSignal.subarray(0, rfZoomCount),
        ],
        900
      ),
    [disc.t, disc.bandpassInput, disc.intermediateSignal, rfZoomCount]
  );

  const specMaxBb = Math.min(
    disc.fs * 0.49,
    Math.max(config.discriminator.outputLpfCutoffHz * 2.5, analysis.messageBandwidthHz * 4, 250)
  );
  const specMaxRf = Math.min(disc.fs * 0.49, Math.max(config.tx.carrierFrequencyHz * 2.2, 1200));

  const sOrig = sliceSpec(
    analysis.spectra.message.freqsSingle,
    analysis.spectra.message.ampSingle,
    specMaxBb
  );
  const sRec = sliceSpec(
    disc.spectra.recoveredMessage.freqsSingle,
    disc.spectra.recoveredMessage.ampSingle,
    specMaxBb
  );

  const discLabel =
    disc.type === 'phase-diff'
      ? 'Complex Phase-Difference Discriminator'
      : disc.type === 'diff-envelope'
        ? 'Differentiator + Envelope FM Discriminator'
        : 'Quadrature Delay-Line Discriminator';

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-pink-200 dark:border-pink-400/30 bg-pink-50/70 dark:bg-pink-500/15 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-pink-700 dark:text-pink-300" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Receiver B: FM Discriminator ({discLabel})
            </h2>
          </div>
          <span className="rounded border border-pink-200 dark:border-pink-400/30 bg-white dark:bg-[#131C2E] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-pink-800 dark:text-pink-300">
            Corr ρ = {disc.metrics.correlation.toFixed(4)} · RMSE = {disc.metrics.rmse.toFixed(4)} V
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6 font-mono text-xs tabular-nums">
          <div className="rounded border border-pink-200 dark:border-pink-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Correlation (ρ)</div>
            <div className="font-bold text-pink-700 dark:text-pink-300">{disc.metrics.correlation.toFixed(4)}</div>
          </div>
          <div className="rounded border border-pink-200 dark:border-pink-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">RMSE / MSE</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">{disc.metrics.rmse.toFixed(4)} V</div>
          </div>
          <div className="rounded border border-pink-200 dark:border-pink-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Output SNR</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">
              {Number.isFinite(disc.metrics.outputSnrDb) ? `${disc.metrics.outputSnrDb.toFixed(1)} dB` : '∞'}
            </div>
          </div>
          <div className="rounded border border-pink-200 dark:border-pink-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Detected fc</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">
              {disc.metrics.estimatedCarrierFreqHz.toFixed(1)} Hz
            </div>
          </div>
          <div className="rounded border border-pink-200 dark:border-pink-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Peak Δf̂ Detected</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">
              {disc.metrics.peakDetectedFreqDevHz.toFixed(1)} Hz
            </div>
          </div>
          <div className="rounded border border-pink-200 dark:border-pink-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Recovery Delay</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">{disc.metrics.recoveryDelayMs.toFixed(2)} ms</div>
          </div>
        </div>
      </div>

      {inputSource === 'audio' && (
        <FullAudioPlayersCard
          audioData={audioData}
          origUrl={origAudioUrl}
          recUrl={recDiscAudioUrl}
          fullResult={fullAudioResult?.discSuperhetCompat ?? null}
          progress={fullAudioProgress}
          error={fullAudioError}
        />
      )}

      {inputSource === 'video' && (
        <SynchronizedVideoComparisonPlayer
          frames={videoFrames}
          selectedFrameIdx={selectedFrameIdx}
          onFrameIdxChange={onSelectFrameIdx}
          extractionMode={extractionMode}
          videoComponent={videoComponent}
          scanPosition={scanPosition}
          roiX={roiX}
          roiY={roiY}
          roiRadius={roiRadius}
          fullResult={fullVideoResult?.discVideoCompat ?? null}
          progress={fullVideoProgress}
          error={fullVideoError}
          recAudioUrl={videoRecAudioUrl}
        />
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: waveRfZoom.tMs,
                y: waveRfZoom.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'BPF + Limiter Signal',
                line: { color: FM_COLORS.channelOutput, width: 1.7 },
              },
              {
                x: waveRfZoom.tMs,
                y:
                  disc.type === 'diff-envelope'
                    ? waveRfZoom.cols[1].map(
                        (v) => v / Math.max(1, 2 * Math.PI * config.tx.carrierFrequencyHz)
                      )
                    : waveRfZoom.cols[1],
                type: 'scatter',
                mode: 'lines',
                name:
                  disc.type === 'diff-envelope'
                    ? 'Scaled Differentiator Out'
                    : disc.type === 'quadrature'
                      ? 'Quadrature Phase Cross-Product'
                      : 'Analytic Δθ[n] (rad)',
                line: { color: FM_COLORS.integratedMessage, width: 1.6, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '1. Discriminator Front-End & Intermediate Detection Signal (Zoomed)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: waveFull.tMs,
                y: waveFull.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'True Inst. Freq f_i(t) (Hz)',
                line: { color: FM_COLORS.instFreq, width: 1.8 },
              },
              {
                x: waveFull.tMs,
                y: waveFull.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Disc. Estimated f̂_i(t) (Hz)',
                line: { color: FM_COLORS.discSignal, width: 1.7, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '2. Instantaneous Frequency Estimate f̂_i(t) vs. True f_i(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Frequency (Hz)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: waveFull.tMs,
                y: waveFull.cols[2],
                type: 'scatter',
                mode: 'lines',
                name: 'Raw Extracted Δf̂(t) (Hz)',
                line: { color: '#94a3b8', width: 1.4 },
              },
              {
                x: waveFull.tMs,
                y: waveFull.cols[3],
                type: 'scatter',
                mode: 'lines',
                name: `Filtered Δf̂_LPF(t) (${config.discriminator.lpfType})`,
                line: { color: FM_COLORS.discSignal, width: 1.9 },
              },
            ]}
            layout={{
              title: { text: '3. Extracted Frequency Deviation Before & After Post-Detection LPF' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Deviation (Hz)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: sOrig.f,
                y: sOrig.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Original |M(f)|',
                line: { color: FM_COLORS.originalMessage, width: 1.8 },
              },
              {
                x: sRec.f,
                y: sRec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Discriminator Recovered |M̂_disc(f)|',
                line: { color: FM_COLORS.discSignal, width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '4. Original vs. Discriminator Recovered Baseband Spectrum' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxBb] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
        <PlotlyChart
          height={280}
          data={[
            {
              x: waveFull.tMs,
              y: waveFull.cols[6],
              type: 'scatter',
              mode: 'lines',
              name: 'Original Message m(t)',
              line: { color: FM_COLORS.originalMessage, width: 2.0 },
            },
            {
              x: waveFull.tMs,
              y: waveFull.cols[5],
              type: 'scatter',
              mode: 'lines',
              name: `Discriminator Recovered m̂_disc(t) (ρ=${disc.metrics.correlation.toFixed(4)})`,
              line: { color: FM_COLORS.discSignal, width: 1.8, dash: 'dash' },
            },
          ]}
          layout={{
            title: { text: '5. Final FM Discriminator Recovered Message vs. Original m(t)' },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          }}
        />
      </div>

      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
          <Layers className="h-3.5 w-3.5 text-pink-600 dark:text-pink-400" />
          <span>Expandable FM Discriminator Block Outputs</span>
        </div>

        <ExpandableDspBlock
          stepLabel="DISC-1"
          title="Passband Filter & Amplitude Limiter (+ Zonal BPF)"
          subtitle="Isolates FM carrier passband, strips envelope ripples, and removes limiter harmonics"
          equation={`BW = ${config.discriminator.bandpassBandwidthHz.toFixed(0)} Hz | Limiter = ${config.discriminator.limiterEnabled ? 'ON' : 'OFF'}`}
          parameterChips={[
            { label: 'BW', value: `${config.discriminator.bandpassBandwidthHz.toFixed(0)} Hz` },
            { label: 'Limiter', value: config.discriminator.limiterEnabled ? 'ON' : 'OFF' },
          ]}
          tSec={disc.t}
          inputWave={disc.receivedInput}
          outputWave={disc.bandpassInput}
          inputLabel="Received r(t)"
          outputLabel="BPF + Limiter Out"
          inputSpectrum={disc.spectra.receivedInput}
          outputSpectrum={disc.spectra.bandpassInput}
          spectrumMaxHz={specMaxRf}
          inputStats={disc.stats.receivedInput}
          outputStats={disc.stats.bandpassInput}
        />

        <ExpandableDspBlock
          stepLabel="DISC-2"
          title={`Discriminator Core (${disc.type})`}
          subtitle="Extracts instantaneous frequency f̂_i(t) and subtracts carrier reference for Δf̂(t)"
          equation={`Δf̂(t) = ${config.discriminator.discriminatorSensitivity.toFixed(2)}·(f̂_i(t) − f_ref)`}
          parameterChips={[
            { label: 'Method', value: disc.type },
            { label: 'Sens', value: `${config.discriminator.discriminatorSensitivity.toFixed(2)}×` },
          ]}
          tSec={disc.t}
          inputWave={disc.bandpassInput}
          outputWave={disc.estimatedFreqDevHz}
          inputLabel="BPF + Limiter Out"
          outputLabel="Raw Δf̂(t) (Hz)"
          inputSpectrum={disc.spectra.bandpassInput}
          outputSpectrum={disc.spectra.estimatedFreqDevHz}
          spectrumMaxHz={specMaxBb}
          inputStats={disc.stats.bandpassInput}
          outputStats={disc.stats.estimatedFreqDevHz}
          outputColor={FM_COLORS.instFreq}
        />

        <ExpandableDspBlock
          stepLabel="DISC-3"
          title="Post-Detection Baseband LPF"
          subtitle="Suppresses out-of-band discriminator noise above message bandwidth"
          equation={`LPF(${config.discriminator.lpfType}, order ${config.discriminator.lpfOrder}) @ ${config.discriminator.outputLpfCutoffHz.toFixed(0)} Hz`}
          parameterChips={[
            { label: 'Filter', value: config.discriminator.lpfType },
            { label: 'Cutoff', value: `${config.discriminator.outputLpfCutoffHz.toFixed(0)} Hz` },
          ]}
          tSec={disc.t}
          inputWave={disc.estimatedFreqDevHz}
          outputWave={disc.filteredFreqDevHz}
          inputLabel="Raw Δf̂(t)"
          outputLabel="Filtered Δf̂(t)"
          inputSpectrum={disc.spectra.estimatedFreqDevHz}
          outputSpectrum={disc.spectra.filteredFreqDevHz}
          spectrumMaxHz={specMaxBb}
          inputStats={disc.stats.estimatedFreqDevHz}
          outputStats={disc.stats.filteredFreqDevHz}
        />

        <ExpandableDspBlock
          stepLabel="DISC-4"
          title="Scaling (÷ kf), DC Restoration & Final Output"
          subtitle="Scales filtered frequency deviation by 1/kf directly into recovered message m̂(t)"
          equation={`m̂_disc(t) = ${config.discriminator.outputGain.toFixed(2)} · DC_Restore(Δf̂_LPF / kf)`}
          parameterChips={[
            { label: 'DC Rest', value: config.discriminator.dcRestorationEnabled ? 'ON' : 'OFF' },
            { label: 'g_out', value: `${config.discriminator.outputGain.toFixed(2)}×` },
          ]}
          tSec={disc.t}
          inputWave={disc.filteredFreqDevHz}
          outputWave={disc.recoveredMessage}
          inputLabel="Filtered Δf̂(t)"
          outputLabel="Final m̂_disc(t) (V)"
          inputSpectrum={disc.spectra.filteredFreqDevHz}
          outputSpectrum={disc.spectra.recoveredMessage}
          spectrumMaxHz={specMaxBb}
          inputStats={disc.stats.filteredFreqDevHz}
          outputStats={disc.stats.recoveredMessage}
          outputColor={FM_COLORS.discSignal}
          defaultExpanded
        />
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 4C: PARALLEL RECEIVER COMPARISON PANEL
// =========================================================================

export function FmReceiverComparisonPanel({
  analysis,
  pll,
  disc,
  inputSource,
  audioData,
  origAudioUrl,
  recPllAudioUrl,
  recDiscAudioUrl,
  fullAudioResult,
  fullAudioProgress,
  fullAudioError,
  fullVideoResult,
  fullVideoProgress,
  fullVideoError,
  selectedFrameIdx,
}: {
  analysis: FmAnalysisStageResult;
  pll: FmPllReceiverStageResult;
  disc: FmDiscReceiverStageResult;
  inputSource: 'math' | 'audio' | 'video';
  audioData: MultiChannelAudioData;
  origAudioUrl: string | null;
  recPllAudioUrl: string | null;
  recDiscAudioUrl: string | null;
  fullAudioResult: FullAudioFmResult | null;
  fullAudioProgress: { pct: number; detail: string } | null;
  fullAudioError: string | null;
  fullVideoResult: FullVideoFmResult | null;
  fullVideoProgress: { pct: number; detail: string } | null;
  fullVideoError: string | null;
  selectedFrameIdx: number;
}) {
  const waveView = useMemo(
    () =>
      decimateMulti(
        analysis.t,
        [
          analysis.message,
          pll.recoveredMessage,
          disc.recoveredMessage,
          pll.errorWaveform,
          disc.errorWaveform,
        ],
        1200
      ),
    [analysis, pll, disc]
  );

  const specMaxBb = Math.min(analysis.fs * 0.49, Math.max(analysis.messageBandwidthHz * 4, 250));
  const sOrig = sliceSpec(
    analysis.spectra.message.freqsSingle,
    analysis.spectra.message.ampSingle,
    specMaxBb
  );
  const sPll = sliceSpec(
    pll.spectra.recoveredMessage.freqsSingle,
    pll.spectra.recoveredMessage.ampSingle,
    specMaxBb
  );
  const sDisc = sliceSpec(
    disc.spectra.recoveredMessage.freqsSingle,
    disc.spectra.recoveredMessage.ampSingle,
    specMaxBb
  );

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-blue-200 dark:border-sky-400/30 bg-blue-50/70 dark:bg-sky-500/15 p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitCompare className="h-4 w-4 text-blue-700 dark:text-sky-300" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Parallel Receiver Comparison — PLL FM Demodulator vs. FM Discriminator ({disc.type})
            </h2>
          </div>
          <span className="rounded border border-blue-200 dark:border-sky-400/30 bg-white dark:bg-[#131C2E] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-blue-800 dark:text-sky-300">
            Shared Input r(t) · PLL {pll.telemetry.lockStatusLabel}
          </span>
        </div>
        <p className="text-xs text-slate-700 dark:text-slate-300">
          Both receivers process the exact same impaired Channel output r(t) simultaneously and are
          compared quantitatively against Stage 1 message m(t).
        </p>
      </div>

      <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] shadow-[var(--card-shadow)]">
        <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700/60 text-xs">
          <thead className="bg-slate-50 dark:bg-[#162033] text-left text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
            <tr>
              <th className="px-4 py-2.5">Performance Metric</th>
              <th className="px-4 py-2.5 text-emerald-700 dark:text-emerald-300">PLL FM Demodulator (Full Window)</th>
              <th className="px-4 py-2.5 text-teal-700 dark:text-teal-300">PLL (Post-Acq Steady State)</th>
              <th className="px-4 py-2.5 text-pink-700 dark:text-pink-300">FM Discriminator ({disc.type})</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50 font-mono tabular-nums">
            <tr>
              <td className="px-4 py-2 font-sans font-medium text-slate-700 dark:text-slate-300">
                Mean Squared Error (MSE)
              </td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{pll.metrics.mse.toExponential(3)} V²</td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{pll.metrics.steadyMse.toExponential(3)} V²</td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{disc.metrics.mse.toExponential(3)} V²</td>
            </tr>
            <tr>
              <td className="px-4 py-2 font-sans font-medium text-slate-700 dark:text-slate-300">
                Root Mean Squared Error (RMSE)
              </td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{pll.metrics.rmse.toFixed(4)} V</td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{pll.metrics.steadyRmse.toFixed(4)} V</td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{disc.metrics.rmse.toFixed(4)} V</td>
            </tr>
            <tr>
              <td className="px-4 py-2 font-sans font-medium text-slate-700 dark:text-slate-300">
                Correlation Coefficient (ρ)
              </td>
              <td className="px-4 py-2 font-semibold text-emerald-700 dark:text-emerald-300">
                {pll.metrics.correlation.toFixed(4)}
              </td>
              <td className="px-4 py-2 font-semibold text-teal-700 dark:text-teal-300">
                {pll.metrics.steadyCorrelation.toFixed(4)}
              </td>
              <td className="px-4 py-2 font-semibold text-pink-700 dark:text-pink-300">
                {disc.metrics.correlation.toFixed(4)}
              </td>
            </tr>
            <tr>
              <td className="px-4 py-2 font-sans font-medium text-slate-700 dark:text-slate-300">Output SNR</td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">
                {Number.isFinite(pll.metrics.outputSnrDb)
                  ? `${pll.metrics.outputSnrDb.toFixed(2)} dB`
                  : '∞'}
              </td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">
                {Number.isFinite(pll.metrics.steadyOutputSnrDb)
                  ? `${pll.metrics.steadyOutputSnrDb.toFixed(2)} dB`
                  : '∞'}
              </td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">
                {Number.isFinite(disc.metrics.outputSnrDb)
                  ? `${disc.metrics.outputSnrDb.toFixed(2)} dB`
                  : '∞'}
              </td>
            </tr>
            <tr>
              <td className="px-4 py-2 font-sans font-medium text-slate-700 dark:text-slate-300">
                Recovery / Acquisition Delay
              </td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">
                {pll.metrics.recoveryDelayMs !== null
                  ? `${pll.metrics.recoveryDelayMs.toFixed(2)} ms`
                  : 'Not Locked'}
              </td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{pll.telemetry.lockStatusLabel}</td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{disc.metrics.recoveryDelayMs.toFixed(2)} ms</td>
            </tr>
          </tbody>
        </table>
      </div>

      {inputSource === 'audio' && (
        <div className="space-y-3">
          {fullAudioProgress && (
            <div className="rounded-md border border-blue-200 dark:border-sky-400/30 bg-blue-50 dark:bg-sky-500/12 px-3 py-2 text-xs text-blue-900 dark:text-sky-200">
              {fullAudioProgress.detail} ({fullAudioProgress.pct}%)
            </div>
          )}
          {fullAudioError && (
            <div className="rounded border border-rose-200 dark:border-rose-400/30 bg-rose-50 dark:bg-rose-500/12 px-3 py-2 text-xs text-rose-800 dark:text-rose-300">
              {fullAudioError}
            </div>
          )}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <FullAudioPlayersCard
              audioData={audioData}
              origUrl={origAudioUrl}
              recUrl={recPllAudioUrl}
              fullResult={fullAudioResult?.pllSuperhetCompat ?? null}
              progress={null}
              error={null}
            />
            <FullAudioPlayersCard
              audioData={audioData}
              origUrl={origAudioUrl}
              recUrl={recDiscAudioUrl}
              fullResult={fullAudioResult?.discSuperhetCompat ?? null}
              progress={null}
              error={null}
            />
          </div>
        </div>
      )}

      {inputSource === 'video' && fullVideoResult && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-2 shadow-[var(--card-shadow)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Full Video Quality: PLL vs. FM Discriminator ({fullVideoResult.metrics.processedFrames}{' '}
              Frames)
            </h3>
            {fullVideoProgress && (
              <span className="font-mono text-xs text-blue-700 dark:text-sky-300">{fullVideoProgress.pct}%</span>
            )}
          </div>
          {fullVideoError && (
            <div className="rounded border border-rose-200 dark:border-rose-400/30 bg-rose-50 dark:bg-rose-500/12 px-3 py-1.5 text-xs text-rose-800 dark:text-rose-300">
              {fullVideoError}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono text-xs tabular-nums">
            <div className="rounded border border-emerald-100 dark:border-emerald-400/25 bg-emerald-50 dark:bg-emerald-500/12 p-2.5">
              <div className="text-[10px] text-emerald-700 dark:text-emerald-300">PLL Avg PSNR / SSIM</div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                {fullVideoResult.metrics.pllAvgPsnrDb.toFixed(2)} dB (SSIM{' '}
                {fullVideoResult.metrics.pllAvgSsim.toFixed(3)})
              </div>
            </div>
            <div className="rounded border border-pink-100 dark:border-pink-400/25 bg-pink-50 dark:bg-pink-500/12 p-2.5">
              <div className="text-[10px] text-pink-700 dark:text-pink-300">Discriminator Avg PSNR / SSIM</div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                {fullVideoResult.metrics.discAvgPsnrDb.toFixed(2)} dB (SSIM{' '}
                {fullVideoResult.metrics.discAvgSsim.toFixed(3)})
              </div>
            </div>
            <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Frame Correlation (PLL / Disc)</div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                {fullVideoResult.metrics.pllAvgCorrelation.toFixed(3)} /{' '}
                {fullVideoResult.metrics.discAvgCorrelation.toFixed(3)}
              </div>
            </div>
            <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Current Frame / Lock Rate</div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                #{selectedFrameIdx + 1} · {fullVideoResult.metrics.pllLockedFrames}/
                {fullVideoResult.metrics.processedFrames}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
        <PlotlyChart
          height={295}
          data={[
            {
              x: waveView.tMs,
              y: waveView.cols[0],
              type: 'scatter',
              mode: 'lines',
              name: 'Original m(t)',
              line: { color: FM_COLORS.originalMessage, width: 2.2 },
            },
            {
              x: waveView.tMs,
              y: waveView.cols[1],
              type: 'scatter',
              mode: 'lines',
              name: `PLL Recovered m̂_PLL(t) (ρ=${pll.metrics.steadyCorrelation.toFixed(3)})`,
              line: { color: FM_COLORS.pllSignal, width: 1.8, dash: 'dash' },
            },
            {
              x: waveView.tMs,
              y: waveView.cols[2],
              type: 'scatter',
              mode: 'lines',
              name: `Discriminator Recovered m̂_disc(t) (ρ=${disc.metrics.correlation.toFixed(3)})`,
              line: { color: FM_COLORS.discSignal, width: 1.7, dash: 'dot' },
            },
          ]}
          layout={{
            title: { text: '1. Synchronized Message Recovery: m(t) vs. PLL vs. FM Discriminator' },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          }}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: waveView.tMs,
                y: waveView.cols[3],
                type: 'scatter',
                mode: 'lines',
                name: 'PLL Error e_PLL(t)',
                line: { color: FM_COLORS.pllSignal, width: 1.7 },
              },
              {
                x: waveView.tMs,
                y: waveView.cols[4],
                type: 'scatter',
                mode: 'lines',
                name: 'Discriminator Error e_disc(t)',
                line: { color: FM_COLORS.discSignal, width: 1.6, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '2. Demodulation Error Waveforms (m̂(t) − m(t))' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Error (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: sOrig.f,
                y: sOrig.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Original |M(f)|',
                line: { color: FM_COLORS.originalMessage, width: 2.0 },
              },
              {
                x: sPll.f,
                y: sPll.y,
                type: 'scatter',
                mode: 'lines',
                name: '|M̂_PLL(f)|',
                line: { color: FM_COLORS.pllSignal, width: 1.8, dash: 'dash' },
              },
              {
                x: sDisc.f,
                y: sDisc.y,
                type: 'scatter',
                mode: 'lines',
                name: '|M̂_disc(f)|',
                line: { color: FM_COLORS.discSignal, width: 1.6, dash: 'dot' },
              },
            ]}
            layout={{
              title: { text: '3. Recovered Baseband Spectrum Comparison' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxBb] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>
      </div>
    </div>
  );
}
