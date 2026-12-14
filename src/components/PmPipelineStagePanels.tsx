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
  AudioChannelChoice,
  ExtractedVideoFrameData,
  MultiChannelAudioData,
  VideoComponentChoice,
  VideoExtractionMode,
} from '../dsp/mediaInputs';
import type {
  PmAnalysisStageResult,
  PmChannelStageResult,
  PmDiscReceiverStageResult,
  PmEndToEndConfig,
  PmPllReceiverStageResult,
  PmTransmitterStageResult,
} from '../dsp/pmEndToEnd';
import type { FullAudioPmResult, FullVideoPmResult } from '../dsp/pmMedia';
import { SIGNAL_COLORS } from '../dsp/signalColors';

const PM_COLORS = {
  originalMessage: SIGNAL_COLORS.originalMessage,
  differentiatedMessage: '#0d9488',
  carrier: SIGNAL_COLORS.localOscillator,
  phaseDeviation: '#7c3aed',
  instFreq: '#d97706',
  directPm: SIGNAL_COLORS.transmittedSignal,
  indirectPm: '#0891b2',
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

export function PmAnalysisStagePanel({
  config,
  analysis,
  inputSource,
  audioChannel,
  extractionMode,
  videoComponent,
}: {
  config: PmEndToEndConfig;
  analysis: PmAnalysisStageResult;
  inputSource: 'math' | 'audio' | 'video';
  audioChannel: AudioChannelChoice;
  extractionMode: VideoExtractionMode;
  videoComponent: VideoComponentChoice;
}) {
  const [phaseViewMode, setPhaseViewMode] = useState<'wrapped' | 'unwrapped'>('wrapped');
  const [specScale, setSpecScale] = useState<'linear' | 'db'>('linear');

  const waveView = useMemo(
    () =>
      decimateMulti(
        analysis.t,
        [
          analysis.message,
          analysis.phaseContributionRad,
          analysis.phaseDeviationRad,
          analysis.instantaneousPhaseWrappedRad,
          analysis.instantaneousPhaseUnwrappedRad,
          analysis.freqDeviationHz,
          analysis.instantaneousFreqHz,
          analysis.messageDerivative,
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
      ? `Audio Input (${audioChannel} channel · fs=${analysis.fs.toLocaleString()} Hz)`
      : inputSource === 'video'
        ? `Video Input (${extractionMode} · ${videoComponent})`
        : config.message.sourceMode === 'ct'
          ? `CT Signal (${config.message.ctConfig.signalType})`
          : `Mathematical Waveform (${config.message.waveform})`;

  return (
    <div className="space-y-4">
      {/* Stage 1 Header & Calculated Parameters */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-blue-600 dark:text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Stage 1: Message Input &amp; Instantaneous Angle Analysis
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Source: {sourceDesc} · Automatically feeds Stage 2 PM Transmitter (kp ={' '}
              {config.tx.kpRadPerV.toFixed(2)} rad/V, fc = {analysis.carrierFrequencyHz.toFixed(0)} Hz).
            </p>
          </div>
          <span
            className={`rounded border px-2.5 py-1 font-mono text-xs font-semibold ${
              analysis.regime === 'NBPM'
                ? 'border-sky-200 dark:border-sky-400/30 bg-sky-50 dark:bg-sky-500/12 text-sky-800 dark:text-sky-200'
                : analysis.regime === 'Transition'
                  ? 'border-amber-200 dark:border-amber-400/30 bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300'
                  : 'border-violet-200 dark:border-violet-400/30 bg-violet-50 dark:bg-violet-500/12 text-violet-800 dark:text-violet-300'
            }`}
          >
            {analysis.regime} (βp = {analysis.modulationIndexBetaP.toFixed(3)} rad)
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 font-mono tabular-nums">
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">
              Message Amplitude (Am)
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
              Message Freq (fm / W)
            </div>
            <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
              {analysis.messageFrequencyHz.toFixed(1)} Hz
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              BW ≈ {analysis.messageBandwidthHz.toFixed(1)} Hz
            </div>
          </div>

          <div className="rounded border border-violet-200 dark:border-violet-400/30 bg-violet-50/60 dark:bg-violet-500/12 p-2.5">
            <div className="text-[11px] font-sans font-medium text-violet-700 dark:text-violet-300">
              Max Phase Dev (Δφ_max)
            </div>
            <div className="mt-0.5 text-sm font-bold text-violet-900 dark:text-violet-200">
              {analysis.maxPhaseDeviationRad.toFixed(3)} rad
            </div>
            <div className="text-[10px] text-violet-700 dark:text-violet-300">
              {((analysis.maxPhaseDeviationRad * 180) / Math.PI).toFixed(1)}°
            </div>
          </div>

          <div className="rounded border border-amber-200 dark:border-amber-400/30 bg-amber-50/60 dark:bg-amber-500/12 p-2.5">
            <div className="text-[11px] font-sans font-medium text-amber-800 dark:text-amber-300">
              Max Freq Dev (Δf_max)
            </div>
            <div className="mt-0.5 text-sm font-bold text-amber-900 dark:text-amber-200">
              {analysis.maxFreqDeviationHz.toFixed(2)} Hz
            </div>
            <div className="text-[10px] text-amber-700 dark:text-amber-300">(kp/2π)·max|dm/dt|</div>
          </div>

          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">
              Carrier Freq (fc)
            </div>
            <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
              {analysis.carrierFrequencyHz.toFixed(0)} Hz
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              φc = {config.tx.carrierPhaseDeg.toFixed(0)}°
            </div>
          </div>

          <div className="rounded border border-blue-200 dark:border-sky-400/30 bg-blue-50/60 dark:bg-sky-500/12 p-2.5">
            <div className="text-[11px] font-sans font-medium text-blue-700 dark:text-sky-300">
              Modulation Index (βp)
            </div>
            <div className="mt-0.5 text-sm font-bold text-blue-900 dark:text-sky-200">
              {analysis.modulationIndexBetaP.toFixed(3)} rad
            </div>
            <div className="text-[10px] text-blue-700 dark:text-sky-300">
              Carson BW ≈ {analysis.carsonBandwidthHz.toFixed(1)} Hz
            </div>
          </div>
        </div>
      </div>

      {/* 1. Original Message Signal & Spectrum */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={275}
            data={[
              {
                x: waveView.tMs,
                y: waveView.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Original Message m(t)',
                line: { color: PM_COLORS.originalMessage, width: 2.0 },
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
              Message Magnitude Spectrum |M(f)|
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
            height={245}
            data={[
              {
                x: sMsg.f,
                y: specScale === 'linear' ? sMsg.y : toDbArray(sMsg.y),
                type: 'scatter',
                mode: 'lines',
                name: '|M(f)|',
                line: { color: PM_COLORS.originalMessage, width: 1.9 },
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

      {/* 2. Instantaneous Phase & Message-Dependent Phase Contribution */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-2 shadow-[var(--card-shadow)]">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              B1. Total Instantaneous Phase φ_i(t) = 2π·fc·t + φc + kp·m(t)
            </span>
            <div className="flex items-center gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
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
            </div>
          </div>
          <PlotlyChart
            height={250}
            data={[
              {
                x: waveView.tMs,
                y: phaseViewMode === 'wrapped' ? waveView.cols[3] : waveView.cols[4],
                type: 'scatter',
                mode: 'lines',
                name: phaseViewMode === 'wrapped' ? 'Wrapped φ_i(t) (rad)' : 'Unwrapped φ_i(t) (rad)',
                line: { color: '#475569', width: 1.7 },
              },
            ]}
            layout={{
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Phase φ_i(t) (rad)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={280}
            data={[
              {
                x: waveView.tMs,
                y: waveView.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Message Phase φ_m(t) = kp·m(t) (rad)',
                line: { color: PM_COLORS.phaseDeviation, width: 2.0 },
              },
            ]}
            layout={{
              title: {
                text: `B2. Message-Dependent Phase Contribution φ_m(t) = kp·m(t) (kp = ${config.tx.kpRadPerV.toFixed(2)} rad/V)`,
              },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'φ_m(t) (rad)' } },
            }}
          />
        </div>
      </div>

      {/* 3. Phase Deviation & Instantaneous Frequency Deviation */}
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
                name: 'Phase Deviation Δφ(t) = kp·m(t)',
                line: { color: PM_COLORS.phaseDeviation, width: 2.0 },
                fill: 'tozeroy',
                fillcolor: 'rgba(124, 58, 237, 0.08)',
              },
            ]}
            layout={{
              title: {
                text: `C. Phase Deviation Δφ(t) (Max = ${analysis.maxPhaseDeviationRad.toFixed(3)} rad)`,
              },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Δφ(t) (rad)' } },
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
                name: 'Freq Deviation Δf(t) = (kp/2π)·dm/dt',
                line: { color: PM_COLORS.differentiatedMessage, width: 2.0 },
              },
            ]}
            layout={{
              title: {
                text: `D. Instantaneous Frequency Deviation Δf(t) (Max = ${analysis.maxFreqDeviationHz.toFixed(2)} Hz)`,
              },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Δf(t) (Hz)' } },
            }}
          />
        </div>
      </div>

      {/* 4. Instantaneous Frequency & Message Derivative */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={275}
            data={[
              {
                x: waveView.tMs,
                y: waveView.cols[6],
                type: 'scatter',
                mode: 'lines',
                name: 'Instantaneous Frequency f_i(t) = fc + Δf(t)',
                line: { color: PM_COLORS.instFreq, width: 2.0 },
              },
              {
                x: [waveView.tMs[0] ?? 0, waveView.tMs[waveView.tMs.length - 1] ?? 1],
                y: [analysis.carrierFrequencyHz, analysis.carrierFrequencyHz],
                type: 'scatter',
                mode: 'lines',
                name: `Carrier fc = ${analysis.carrierFrequencyHz.toFixed(0)} Hz`,
                line: { color: '#64748b', width: 1.3, dash: 'dash' },
              },
            ]}
            layout={{
              title: {
                text: `E. Instantaneous Frequency f_i(t) = fc + Δf(t) (Center fc = ${analysis.carrierFrequencyHz.toFixed(0)} Hz)`,
              },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'f_i(t) (Hz)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={275}
            data={[
              {
                x: waveView.tMs,
                y: waveView.cols[7],
                type: 'scatter',
                mode: 'lines',
                name: 'Message Derivative dm(t)/dt (V/s)',
                line: { color: PM_COLORS.differentiatedMessage, width: 1.8 },
              },
            ]}
            layout={{
              title: { text: 'Numerical / Analytic Message Derivative dm(t)/dt (V/s)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'dm/dt (V/s)' } },
            }}
          />
        </div>
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 2: PM TRANSMITTER PANEL (Direct PM & Indirect VCO-Based PM)
// =========================================================================

export function PmTransmitterStagePanel({
  config,
  analysis,
  tx,
  inputSource,
  onSelectPresetBeta,
}: {
  config: PmEndToEndConfig;
  analysis: PmAnalysisStageResult;
  tx: PmTransmitterStageResult;
  inputSource: 'math' | 'audio' | 'video';
  onSelectPresetBeta: (beta: number) => void;
}) {
  const [zoomRf, setZoomRf] = useState(true);
  const [specDomain, setSpecDomain] = useState<'single' | 'double'>('double');
  const [specScale, setSpecScale] = useState<'linear' | 'db'>('linear');

  const fc = config.tx.carrierFrequencyHz;
  const fs = tx.fs;
  const maxSamples =
    zoomRf && tx.t.length > 400
      ? Math.min(tx.t.length, Math.max(240, Math.round(fs * Math.min(0.04, 16 / Math.max(40, fc)))))
      : tx.t.length;

  const fullWave = useMemo(
    () =>
      decimateMulti(
        tx.t,
        [
          tx.rawMessage,
          tx.directMessageAfterGain,
          tx.activePhaseDeviation,
          tx.activeInstFreqHz,
          tx.indirectDifferentiatorOut,
          tx.indirectVcoFreqControlHz,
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
          tx.directPmOutput.subarray(0, maxSamples),
          tx.indirectPmOutput.subarray(0, maxSamples),
          tx.transmitted.subarray(0, maxSamples),
        ],
        1200
      ),
    [tx, maxSamples]
  );

  const bwHalf = Math.max(
    tx.carsonBandwidthHz * 0.9,
    analysis.messageBandwidthHz * 4,
    200
  );
  const sMin = specDomain === 'double' ? -Math.min(fs * 0.49, fc + bwHalf) : Math.max(0, fc - bwHalf);
  const sMax = Math.min(fs * 0.49, fc + bwHalf);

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
        ? sliceSpec(tx.spectra.directPmOutput.freqsDouble, tx.spectra.directPmOutput.ampDouble, sMax, sMin)
        : sliceSpec(tx.spectra.directPmOutput.freqsSingle, tx.spectra.directPmOutput.ampSingle, sMax, sMin),
    [tx.spectra.directPmOutput, specDomain, sMin, sMax]
  );

  const specIndirect = useMemo(
    () =>
      specDomain === 'double'
        ? sliceSpec(tx.spectra.indirectPmOutput.freqsDouble, tx.spectra.indirectPmOutput.ampDouble, sMax, sMin)
        : sliceSpec(tx.spectra.indirectPmOutput.freqsSingle, tx.spectra.indirectPmOutput.ampSingle, sMax, sMin),
    [tx.spectra.indirectPmOutput, specDomain, sMin, sMax]
  );

  const besselBarData: Data[] = useMemo(() => {
    const freqs: number[] = [];
    const amps: number[] = [];
    tx.besselRows.forEach((row) => {
      if (row.order === 0) {
        freqs.push(row.upperFreqHz);
        amps.push(row.amplitudeV);
      } else {
        if (row.lowerFreqHz >= 0) {
          freqs.push(row.lowerFreqHz);
          amps.push(row.amplitudeV);
        }
        freqs.push(row.upperFreqHz);
        amps.push(row.amplitudeV);
      }
    });
    return [
      {
        x: freqs,
        y: amps,
        type: 'bar',
        name: 'Theoretical Bessel |Jn(βp)|·Ac',
        marker: { color: PM_COLORS.phaseDeviation },
        width: Math.max(2, (config.message.frequencyHz || 25) * 0.25),
      },
    ];
  }, [tx.besselRows, config.message.frequencyHz]);

  const isSingleSinusoid =
    inputSource === 'math' &&
    config.message.sourceMode === 'classic' &&
    (config.message.waveform === 'cosine' || config.message.waveform === 'sine');

  return (
    <div className="space-y-4">
      {/* Stage 2 Summary + Direct vs Indirect Equivalence */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-3">
          <div>
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-blue-600 dark:text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Stage 2: PM Transmitter ({tx.method === 'direct' ? 'Direct PM Modulator' : 'Indirect VCO-Based PM Modulator'})
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Both Direct PM and Differentiator + VCO Indirect PM run simultaneously so you can verify exact phase-modulation equivalence and inspect every block.
            </p>
          </div>
          <span className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 px-2.5 py-1 font-mono text-xs font-semibold text-emerald-800 dark:text-emerald-300">
            Direct vs Indirect ρ = {tx.directVsIndirectCorrelation.toFixed(5)} · max|Δs| ={' '}
            {tx.directVsIndirectMaxDiffV.toFixed(4)} V
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono tabular-nums">
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">
              Modulation Index (βp)
            </div>
            <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
              {tx.betaP.toFixed(3)} rad
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">kp = {config.tx.kpRadPerV.toFixed(2)} rad/V</div>
          </div>

          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">
              Peak Phase &amp; Freq Dev
            </div>
            <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
              {tx.peakPhaseDevRad.toFixed(2)} rad · {tx.peakFreqDevHz.toFixed(1)} Hz
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">fc = {fc.toFixed(0)} Hz</div>
          </div>

          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">
              Carson Bandwidth
            </div>
            <div className="mt-0.5 text-sm font-bold text-slate-900 dark:text-slate-100">
              {tx.carsonBandwidthHz.toFixed(1)} Hz
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">2(βp + 1)W</div>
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

      {/* NBPM vs WBPM Dynamic Classification Panel + Presets */}
      <div className="rounded-lg border border-blue-200 dark:border-sky-400/30 bg-blue-50/60 dark:bg-sky-500/12 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              NBPM vs. WBPM Classification Panel — Active Regime:{' '}
              <span
                className={
                  tx.regime === 'NBPM'
                    ? 'text-sky-700 dark:text-sky-300'
                    : tx.regime === 'Transition'
                      ? 'text-amber-700 dark:text-amber-300'
                      : 'text-violet-700 dark:text-violet-300'
                }
              >
                {tx.regime} (βp = {tx.betaP.toFixed(3)} rad)
              </span>
            </h3>
            <p className="mt-0.5 text-xs text-slate-700 dark:text-slate-300">
              NBPM vs. WBPM depends strictly on the <span className="font-semibold">modulation index βp = kp·Am</span> (phase deviation depth), <span className="font-semibold">not</span> carrier frequency fc alone. When βp ≪ 1, only J₀ and ±J₁ sidebands carry significant energy (Carson BW ≈ 2fm); as βp grows ≥ 1, higher-order Bessel sidebands Jn(βp) spread widely across fc ± n·fm.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
            Quick βp Presets:
          </span>
          {[
            { beta: 0.05, label: 'βp = 0.05 (Very Small NBPM)' },
            { beta: 0.1, label: 'βp = 0.1 (NBPM)' },
            { beta: 0.5, label: 'βp = 0.5 (Transition)' },
            { beta: 1.0, label: 'βp = 1.0 (WBPM Onset)' },
            { beta: 2.0, label: 'βp = 2.0 (WBPM)' },
            { beta: 5.0, label: 'βp = 5.0 (Deep WBPM)' },
          ].map((preset) => (
            <button
              key={preset.beta}
              type="button"
              onClick={() => onSelectPresetBeta(preset.beta)}
              className={`rounded border px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                Math.abs(tx.betaP - preset.beta) < 0.04
                  ? 'border-blue-600 dark:border-sky-400 bg-blue-600 text-white'
                  : 'border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] text-slate-700 dark:text-slate-300 hover:border-blue-400 dark:hover:border-sky-400/70'
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>

      {/* Stage 2 Core Graphs: Message & Gain, Carrier & Phase Dev, Instantaneous Freq, Direct vs Indirect */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: fullWave.tMs,
                y: fullWave.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Original Message m(t)',
                line: { color: PM_COLORS.originalMessage, width: 1.8 },
              },
              {
                x: fullWave.tMs,
                y: fullWave.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Message After Gain gm·m(t)',
                line: { color: '#0284c7', width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '1. Original Message m(t) & Message After Gain' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: fullWave.tMs,
                y: fullWave.cols[2],
                type: 'scatter',
                mode: 'lines',
                name: 'Active Phase Deviation Δφ(t) (rad)',
                line: { color: PM_COLORS.phaseDeviation, width: 2.0 },
              },
            ]}
            layout={{
              title: {
                text: `2. Modulator Phase Deviation Δφ(t) (Peak = ${tx.peakPhaseDevRad.toFixed(3)} rad)`,
              },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Phase Deviation (rad)' } },
            }}
          />
        </div>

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
                line: { color: PM_COLORS.instFreq, width: 2.0 },
              },
              {
                x: fullWave.tMs,
                y: fullWave.cols[5].map((df) => fc + df),
                type: 'scatter',
                mode: 'lines',
                name: 'VCO Control f_c + Δf_vco(t)',
                line: { color: PM_COLORS.indirectPm, width: 1.5, dash: 'dot' },
              },
            ]}
            layout={{
              title: { text: '3. Instantaneous Frequency & VCO Frequency-Control Trajectory' },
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
                x: rfWave.tMs,
                y: rfWave.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: `Unmodulated Carrier c(t) (fc=${fc} Hz)`,
                line: { color: PM_COLORS.carrier, width: 1.4 },
              },
              {
                x: rfWave.tMs,
                y: rfWave.cols[3],
                type: 'scatter',
                mode: 'lines',
                name: `Selected TX Output (${tx.method === 'direct' ? 'Direct' : 'Indirect'})`,
                line: { color: PM_COLORS.directPm, width: 1.9 },
              },
            ]}
            layout={{
              title: { text: '4. Carrier Oscillator c(t) vs. Final PM Output' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>
      </div>

      {/* Direct PM vs Indirect VCO-Based PM Waveform Overlay + Spectrum */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-2 shadow-[var(--card-shadow)]">
          <div className="flex items-center justify-between px-1">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              5. Direct PM Output vs. Indirect (VCO-Based) PM Output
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
            height={265}
            data={[
              {
                x: rfWave.tMs,
                y: rfWave.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Direct PM s_direct(t)',
                line: { color: PM_COLORS.directPm, width: 2.0 },
              },
              {
                x: rfWave.tMs,
                y: rfWave.cols[2],
                type: 'scatter',
                mode: 'lines',
                name: 'Indirect VCO PM s_indirect(t)',
                line: { color: PM_COLORS.indirectPm, width: 1.7, dash: 'dash' },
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
              6. PM Passband Magnitude Spectrum (Direct, Indirect &amp; Selected TX)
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
            height={265}
            data={[
              {
                x: specDirect.f,
                y: specScale === 'linear' ? specDirect.y : toDbArray(specDirect.y),
                type: 'scatter',
                mode: 'lines',
                name: '|S_direct(f)|',
                line: { color: PM_COLORS.directPm, width: 1.8 },
              },
              {
                x: specIndirect.f,
                y: specScale === 'linear' ? specIndirect.y : toDbArray(specIndirect.y),
                type: 'scatter',
                mode: 'lines',
                name: '|S_indirect(f)|',
                line: { color: PM_COLORS.indirectPm, width: 1.5, dash: 'dash' },
              },
              {
                x: specSelected.f,
                y: specScale === 'linear' ? specSelected.y : toDbArray(specSelected.y),
                type: 'scatter',
                mode: 'lines',
                name: 'Selected TX Spectrum',
                line: { color: '#0f172a', width: 1.2, dash: 'dot' },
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

      {/* Bessel Sideband Distribution (for sinusoidal PM) */}
      {isSingleSinusoid && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Bessel Function Sideband Distribution — Ac·|Jn(βp)| (βp = {tx.betaP.toFixed(3)})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Carrier J₀ null targets occur near βp ≈ {KNOWN_J0_NULL_BETAS.map((b) => b.toFixed(2)).join(', ')}. Active carrier component: {tx.besselCarrierAmpV.toFixed(3)} V.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <PlotlyChart
              height={240}
              data={besselBarData}
              layout={{
                title: { text: 'Theoretical Bessel Sideband Amplitudes at fc ± n·fm' },
                xaxis: { title: { text: 'Frequency (Hz)' } },
                yaxis: { title: { text: 'Amplitude Ac·|Jn(βp)| (V)' }, rangemode: 'tozero' },
              }}
            />

            <div className="max-h-60 overflow-y-auto rounded border border-slate-200 dark:border-slate-700/60">
              <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700/60 text-xs font-mono tabular-nums">
                <thead className="sticky top-0 bg-slate-50 dark:bg-[#162033] text-left text-[10px] font-semibold uppercase text-slate-600 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Order n</th>
                    <th className="px-3 py-2">Jn(βp)</th>
                    <th className="px-3 py-2">Amplitude (V)</th>
                    <th className="px-3 py-2">Freqs (Hz)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50">
                  {tx.besselRows.map((row) => (
                    <tr key={row.order}>
                      <td className="px-3 py-1.5 font-semibold text-slate-800 dark:text-slate-200">n = {row.order}</td>
                      <td className="px-3 py-1.5 text-slate-700 dark:text-slate-300">{row.jn.toFixed(4)}</td>
                      <td className="px-3 py-1.5 text-slate-900 dark:text-slate-100">{row.amplitudeV.toFixed(4)}</td>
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

      {/* Expandable Processing Blocks: Direct PM & Indirect VCO PM */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
            <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
            <span>Direct PM Modulator Blocks</span>
          </div>

          <ExpandableDspBlock
            stepLabel="TX-D1"
            title="Direct Message Gain"
            subtitle="Applies Direct PM message gain gm to input message m(t)"
            equation={`m_g(t) = ${config.tx.directMessageGain.toFixed(2)} · m(t)`}
            parameterChips={[{ label: 'g_m', value: `${config.tx.directMessageGain.toFixed(2)}×` }]}
            tSec={tx.t}
            inputWave={tx.rawMessage}
            outputWave={tx.directMessageAfterGain}
            inputLabel="m(t)"
            outputLabel="m_g(t)"
            inputSpectrum={tx.spectra.rawMessage}
            outputSpectrum={tx.spectra.directMessageAfterGain}
            spectrumMaxHz={Math.min(fs * 0.49, Math.max(300, analysis.messageBandwidthHz * 5))}
            inputStats={tx.stats.rawMessage}
            outputStats={tx.stats.directMessageAfterGain}
            inputColor={PM_COLORS.originalMessage}
            outputColor="#0284c7"
          />

          <ExpandableDspBlock
            stepLabel="TX-D2"
            title="Phase Sensitivity & Deviation Block"
            subtitle="Scales message by phase sensitivity kp (rad/V) to produce Δφ(t)"
            equation={`Δφ(t) = kp · m_g(t) (${config.tx.kpRadPerV.toFixed(2)} rad/V)`}
            parameterChips={[
              { label: 'kp', value: `${config.tx.kpRadPerV.toFixed(2)} rad/V` },
              { label: 'Peak Δφ', value: `${tx.stats.directPhaseDeviation.peakV.toFixed(2)} rad` },
            ]}
            tSec={tx.t}
            inputWave={tx.directMessageAfterGain}
            outputWave={tx.directPhaseDeviation}
            inputLabel="m_g(t) (V)"
            outputLabel="Δφ(t) (rad)"
            spectrumMaxHz={Math.min(fs * 0.49, Math.max(300, analysis.messageBandwidthHz * 5))}
            inputStats={tx.stats.directMessageAfterGain}
            outputStats={tx.stats.directPhaseDeviation}
            inputColor="#0284c7"
            outputColor={PM_COLORS.phaseDeviation}
          />

          <ExpandableDspBlock
            stepLabel="TX-D3"
            title="Carrier Oscillator & Phase Modulator Core"
            subtitle="Modulates carrier cosine phase with Δφ(t) = kp·m_g(t)"
            equation={`s_core(t) = ${config.tx.directModulatorGain.toFixed(2)}·Ac·cos(2πfct + φc + Δφ(t))`}
            parameterChips={[
              { label: 'Ac', value: `${config.tx.carrierAmplitudeV.toFixed(2)} V` },
              { label: 'fc', value: `${fc.toFixed(0)} Hz` },
            ]}
            tSec={tx.t}
            inputWave={tx.carrier}
            outputWave={tx.directModulatorCore}
            inputLabel="Carrier c(t)"
            outputLabel="Modulator Core"
            inputSpectrum={tx.spectra.carrier}
            outputSpectrum={tx.spectra.directModulatorCore}
            spectrumMaxHz={sMax}
            inputStats={tx.stats.carrier}
            outputStats={tx.stats.directModulatorCore}
            inputColor={PM_COLORS.carrier}
            outputColor={PM_COLORS.directPm}
          />

          <ExpandableDspBlock
            stepLabel="TX-D4"
            title="Direct PM Output Scaling"
            subtitle="Final Direct PM signal after output gain g_out"
            equation={`s_direct(t) = ${config.tx.directOutputGain.toFixed(2)} · s_core(t)`}
            parameterChips={[{ label: 'g_out', value: `${config.tx.directOutputGain.toFixed(2)}×` }]}
            tSec={tx.t}
            inputWave={tx.directModulatorCore}
            outputWave={tx.directPmOutput}
            inputLabel="s_core(t)"
            outputLabel="Direct PM s_direct(t)"
            inputSpectrum={tx.spectra.directModulatorCore}
            outputSpectrum={tx.spectra.directPmOutput}
            spectrumMaxHz={sMax}
            inputStats={tx.stats.directModulatorCore}
            outputStats={tx.stats.directPmOutput}
            inputColor="#0284c7"
            outputColor={PM_COLORS.directPm}
            defaultExpanded={tx.method === 'direct'}
          />
        </div>

        <div className="space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
            <Layers className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
            <span>Indirect PM Modulator (VCO-Based) Blocks</span>
          </div>

          <ExpandableDspBlock
            stepLabel="TX-V1"
            title="Indirect Message Gain"
            subtitle="Scales input m(t) before differentiator stage"
            equation={`m_vco(t) = ${config.tx.indirectMessageGain.toFixed(2)} · m(t)`}
            parameterChips={[{ label: 'g_m,vco', value: `${config.tx.indirectMessageGain.toFixed(2)}×` }]}
            tSec={tx.t}
            inputWave={tx.rawMessage}
            outputWave={tx.indirectMessageAfterGain}
            inputLabel="m(t)"
            outputLabel="m_vco(t)"
            spectrumMaxHz={Math.min(fs * 0.49, Math.max(300, analysis.messageBandwidthHz * 5))}
            inputStats={tx.stats.rawMessage}
            outputStats={tx.stats.indirectMessageAfterGain}
            inputColor={PM_COLORS.originalMessage}
            outputColor="#0891b2"
          />

          <ExpandableDspBlock
            stepLabel="TX-V2"
            title="Message Differentiator"
            subtitle={`Computes dm/dt (${config.tx.differentiatorMode}) so VCO phase integral yields PM`}
            equation={`d(t) = ${config.tx.differentiatorGain.toFixed(2)} · d/dt[m_vco(t)]`}
            parameterChips={[
              { label: 'Mode', value: config.tx.differentiatorMode },
              { label: 'g_diff', value: `${config.tx.differentiatorGain.toFixed(2)}×` },
            ]}
            tSec={tx.t}
            inputWave={tx.indirectMessageAfterGain}
            outputWave={tx.indirectDifferentiatorOut}
            inputLabel="m_vco(t)"
            outputLabel="Differentiator d(t)"
            spectrumMaxHz={Math.min(fs * 0.49, Math.max(300, analysis.messageBandwidthHz * 5))}
            inputStats={tx.stats.indirectMessageAfterGain}
            outputStats={tx.stats.indirectDifferentiatorOut}
            inputColor="#0891b2"
            outputColor={PM_COLORS.differentiatedMessage}
          />

          <ExpandableDspBlock
            stepLabel="TX-V3"
            title="VCO Sensitivity & Frequency-Control Input"
            subtitle="Converts d(t) into VCO instantaneous frequency deviation Δf_vco(t)"
            equation={`Δf_vco(t) = g_ctrl · (kp/2π) · s_vco · d(t)`}
            parameterChips={[
              { label: 's_vco', value: `${config.tx.vcoSensitivityScale.toFixed(2)}×` },
              { label: 'g_ctrl', value: `${config.tx.vcoFreqControlGain.toFixed(2)}×` },
            ]}
            tSec={tx.t}
            inputWave={tx.indirectDifferentiatorOut}
            outputWave={tx.indirectVcoFreqControlHz}
            inputLabel="d(t) (V/s)"
            outputLabel="Δf_vco(t) (Hz)"
            spectrumMaxHz={Math.min(fs * 0.49, Math.max(300, analysis.messageBandwidthHz * 5))}
            inputStats={tx.stats.indirectDifferentiatorOut}
            outputStats={tx.stats.indirectVcoFreqControlHz}
            inputColor={PM_COLORS.differentiatedMessage}
            outputColor={PM_COLORS.instFreq}
          />

          <ExpandableDspBlock
            stepLabel="TX-V4"
            title="VCO Phase Accumulation & Indirect PM Output"
            subtitle="Integrates 2π(f_vco,c + Δf_vco)dt and synthesizes output cosine"
            equation={`s_indirect(t) = ${config.tx.indirectOutputGain.toFixed(2)}·Ac·cos(φ_vco(t))`}
            parameterChips={[
              { label: 'f_vco', value: `${(config.tx.linkVcoCenterToFc ? fc : config.tx.vcoCenterFreqHz).toFixed(0)} Hz` },
              { label: 'g_out', value: `${config.tx.indirectOutputGain.toFixed(2)}×` },
            ]}
            tSec={tx.t}
            inputWave={tx.carrier}
            outputWave={tx.indirectPmOutput}
            inputLabel="Carrier Ref c(t)"
            outputLabel="Indirect PM s_indirect(t)"
            inputSpectrum={tx.spectra.carrier}
            outputSpectrum={tx.spectra.indirectPmOutput}
            spectrumMaxHz={sMax}
            inputStats={tx.stats.carrier}
            outputStats={tx.stats.indirectPmOutput}
            inputColor={PM_COLORS.carrier}
            outputColor={PM_COLORS.indirectPm}
            defaultExpanded={tx.method === 'indirect'}
          />
        </div>
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 3: COMMUNICATION CHANNEL PANEL (No Transfer-Function Graph)
// =========================================================================

export function PmChannelStagePanel({
  config,
  channel,
  inputSource,
}: {
  config: PmEndToEndConfig;
  channel: PmChannelStageResult;
  inputSource: 'math' | 'audio' | 'video';
}) {
  const ch = channel.rawChannel;
  const fc = config.tx.carrierFrequencyHz;
  const span = inputSource === 'audio' ? 5000 : 500;
  const fMin = Math.max(0, fc - span);
  const fMax = Math.min(channel.fs * 0.49, fc + span);
  const specBlockMax = Math.min(
    channel.fs * 0.49,
    Math.max(fc * 2.1, config.channel.narrowbandFreqHz + 400, 1200)
  );

  const waveView = useMemo(
    () =>
      decimateMulti(
        channel.t,
        [
          channel.inputSignal,
          ch.received,
          ch.noise,
          ch.awgnNoise,
          ch.thermalNoise,
          ch.impulseNoise,
          ch.narrowbandInterference,
        ],
        1200
      ),
    [channel, ch]
  );

  const specBefore = sliceSpec(channel.spectra.input.freqsSingle, channel.spectra.input.ampSingle, fMax, fMin);
  const specAfter = sliceSpec(
    channel.spectra.finalOutput.freqsSingle,
    channel.spectra.finalOutput.ampSingle,
    fMax,
    fMin
  );

  const noiseData: Data[] = [
    {
      x: waveView.tMs,
      y: waveView.cols[2],
      type: 'scatter',
      mode: 'lines',
      name: 'Total Channel Noise n(t)',
      line: { color: SIGNAL_COLORS.noise, width: 1.5 },
    },
  ];
  if (ch.thermalNoisePowerW > 0) {
    noiseData.push({
      x: waveView.tMs,
      y: waveView.cols[4],
      type: 'scatter',
      mode: 'lines',
      name: 'Thermal (kTB)',
      line: { color: '#ea580c', width: 1.1, dash: 'dot' },
    });
  }
  if (ch.impulsePowerW > 0) {
    noiseData.push({
      x: waveView.tMs,
      y: waveView.cols[5],
      type: 'scatter',
      mode: 'lines',
      name: 'Impulse Bursts',
      line: { color: '#b91c1c', width: 1.3 },
    });
  }
  if (ch.interferencePowerW > 0) {
    noiseData.push({
      x: waveView.tMs,
      y: waveView.cols[6],
      type: 'scatter',
      mode: 'lines',
      name: 'Narrowband Interference',
      line: { color: '#7c3aed', width: 1.2 },
    });
  }

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Stage 3: PM Communication Channel (TX Output s_tx(t) → Both Receivers r(t))
            </h2>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              Real channel propagation DSP: gain/attenuation, passband bandwidth limit, phase distortion, frequency drift, AWGN, thermal noise (kTB), impulse noise, and narrowband interference.
            </p>
          </div>
          <span className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2.5 py-1 font-mono text-xs font-medium text-slate-700 dark:text-slate-300">
            {channel.mode === 'ideal' ? 'IDEAL CHANNEL' : 'IMPAIRED CHANNEL'}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 font-mono tabular-nums">
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">Signal Power (TX→RX)</div>
            <div className="mt-0.5 text-xs font-bold text-slate-900 dark:text-slate-100">
              {fmtPower(ch.transmittedPowerW)} → {fmtPower(channel.stats.finalOutput.meanPowerW)}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">Total Noise Power</div>
            <div className="mt-0.5 text-xs font-bold text-slate-900 dark:text-slate-100">{fmtPower(ch.noisePowerW)}</div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">Input SNR</div>
            <div className="mt-0.5 text-xs font-bold text-slate-900 dark:text-slate-100">
              {Number.isFinite(ch.inputSnrDb) ? `${ch.inputSnrDb.toFixed(2)} dB` : 'Noise-Free'}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[11px] font-sans font-medium text-slate-500 dark:text-slate-400">Output SNR</div>
            <div className="mt-0.5 text-xs font-bold text-slate-900 dark:text-slate-100">
              {Number.isFinite(ch.outputSnrDb) ? `${ch.outputSnrDb.toFixed(2)} dB` : 'Noise-Free'}
            </div>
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

      {/* Main Channel Plots: Time Overlay, Noise Breakdown, Spectrum Overlay */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={275}
            data={[
              {
                x: waveView.tMs,
                y: waveView.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Channel Input s_tx(t)',
                line: { color: PM_COLORS.directPm, width: 1.9 },
              },
              {
                x: waveView.tMs,
                y: waveView.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Final Received PM r(t)',
                line: { color: PM_COLORS.channelOutput, width: 1.6, dash: 'dash' },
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
            height={275}
            data={noiseData}
            layout={{
              title: {
                text: `2. Channel Additive Noise & Interference (Total P_n = ${fmtPower(ch.noisePowerW)})`,
              },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Noise Voltage (V)' } },
            }}
          />
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
        <PlotlyChart
          height={275}
          data={[
            {
              x: specBefore.f,
              y: specBefore.y,
              type: 'scatter',
              mode: 'lines',
              name: '|S_tx(f)| Channel Input',
              line: { color: PM_COLORS.directPm, width: 1.9 },
            },
            {
              x: specAfter.f,
              y: specAfter.y,
              type: 'scatter',
              mode: 'lines',
              name: '|R_rx(f)| Final Received PM',
              line: { color: PM_COLORS.channelOutput, width: 1.6, dash: 'dash' },
            },
          ]}
          layout={{
            title: { text: '3. Before vs. After Channel Magnitude Spectrum' },
            xaxis: { title: { text: 'Frequency (Hz)' }, range: [fMin, fMax] },
            yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
          }}
        />
      </div>

      {/* Sequential Channel Stage Blocks */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
          <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
          <span>Channel Stage-by-Stage Signals (Time &amp; Spectrum After Every Block)</span>
        </div>

        <ExpandableDspBlock
          stepLabel="CH-1"
          title="Gain / Attenuation Stage"
          subtitle="Propagation gain / dB loss applied to PM transmitter output"
          equation={`y_gain(t) = ${ch.effectiveGain.toFixed(3)} · s_tx(t) (${(20 * Math.log10(Math.max(1e-6, ch.effectiveGain))).toFixed(1)} dB)`}
          parameterChips={[
            { label: 'Gain', value: `${ch.effectiveGain.toFixed(3)}×` },
            { label: 'dB', value: `${(20 * Math.log10(Math.max(1e-6, ch.effectiveGain))).toFixed(1)} dB` },
          ]}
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
          subtitle="Passband channel filter centered at fc"
          equation={
            Number.isFinite(ch.effectiveBandwidthHz)
              ? `B_ch = ${ch.effectiveBandwidthHz.toFixed(0)} Hz around fc = ${fc} Hz`
              : 'Unlimited Bandwidth (Bypassed)'
          }
          parameterChips={[
            {
              label: 'BW',
              value: Number.isFinite(ch.effectiveBandwidthHz)
                ? `${ch.effectiveBandwidthHz.toFixed(0)} Hz`
                : 'Unlimited',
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
          title="Phase Distortion & Carrier Drift Stage"
          subtitle="Applies channel phase shift, frequency offset, and selective fading"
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
          title="AWGN & Thermal Noise (kTB) Stage"
          subtitle="Cumulative broadband Gaussian noise + physical thermal floor"
          equation={`P_AWGN = ${fmtPower(ch.awgnPowerW)} | P_thermal = ${fmtPower(ch.thermalNoisePowerW)}`}
          parameterChips={[
            { label: 'AWGN', value: fmtPower(ch.awgnPowerW) },
            { label: 'Thermal', value: fmtPower(ch.thermalNoisePowerW) },
          ]}
          tSec={channel.t}
          inputWave={ch.afterAwgnSignal}
          outputWave={ch.afterThermalSignal}
          inputLabel="After AWGN"
          outputLabel="After AWGN + Thermal"
          inputSpectrum={channel.spectra.afterAwgn}
          outputSpectrum={channel.spectra.afterThermal}
          spectrumMaxHz={specBlockMax}
          inputStats={channel.stats.afterAwgn}
          outputStats={channel.stats.afterThermal}
        />

        <ExpandableDspBlock
          stepLabel="CH-5"
          title="Impulse Noise Stage"
          subtitle="Adds stochastic high-amplitude burst impulses"
          equation={`P_impulse = ${fmtPower(ch.impulsePowerW)}`}
          parameterChips={[{ label: 'Impulse', value: fmtPower(ch.impulsePowerW) }]}
          tSec={channel.t}
          inputWave={ch.afterThermalSignal}
          outputWave={ch.afterImpulseSignal}
          inputLabel="After AWGN+Thermal"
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
          subtitle="Final received PM signal feeding both Stage 4 receivers simultaneously"
          equation={`r(t) = y_clean(t) + n_total(t) | Output SNR = ${Number.isFinite(ch.outputSnrDb) ? `${ch.outputSnrDb.toFixed(1)} dB` : '∞'}`}
          parameterChips={[
            { label: 'Interf.', value: fmtPower(ch.interferencePowerW) },
            { label: 'Out SNR', value: Number.isFinite(ch.outputSnrDb) ? `${ch.outputSnrDb.toFixed(1)} dB` : '∞' },
          ]}
          tSec={channel.t}
          inputWave={ch.afterImpulseSignal}
          outputWave={channel.finalOutput}
          inputLabel="After Impulse"
          outputLabel="Final Received r(t)"
          inputSpectrum={channel.spectra.afterImpulse}
          outputSpectrum={channel.spectra.finalOutput}
          spectrumMaxHz={specBlockMax}
          inputStats={channel.stats.afterImpulse}
          outputStats={channel.stats.finalOutput}
          outputColor={PM_COLORS.channelOutput}
          defaultExpanded
        />
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 4A: PLL-BASED PHASE DEMODULATOR PANEL
// =========================================================================

export function PmPllReceiverPanel({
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
  videoObjectUrl,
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
  config: PmEndToEndConfig;
  analysis: PmAnalysisStageResult;
  pll: PmPllReceiverStageResult;
  inputSource: 'math' | 'audio' | 'video';
  audioData: MultiChannelAudioData;
  origAudioUrl: string | null;
  recPllAudioUrl: string | null;
  fullAudioResult: FullAudioPmResult | null;
  fullAudioProgress: { pct: number; detail: string } | null;
  fullAudioError: string | null;
  fullVideoResult: FullVideoPmResult | null;
  fullVideoProgress: { pct: number; detail: string } | null;
  fullVideoError: string | null;
  videoObjectUrl: string | null;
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
          pll.receivedInput,
          pll.localOscillator,
          pll.phaseDetectorOut,
          pll.phaseErrorRad,
          pll.loopFilterOutHz,
          pll.ncoFreqHzTrace,
          pll.ncoPhaseRadTrace,
          pll.recoveredPhaseDevRad,
          analysis.phaseDeviationRad,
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
      {/* PLL Telemetry Banner */}
      <div className="rounded-lg border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50/70 dark:bg-emerald-500/15 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {tm.locked ? (
              <Lock className="h-4 w-4 text-emerald-700 dark:text-emerald-300" />
            ) : (
              <Unlock className="h-4 w-4 text-amber-700 dark:text-amber-300" />
            )}
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Receiver A: Closed-Loop PLL Phase Demodulator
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
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Estimated Carrier f̂_c</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">{tm.estimatedCarrierFreqHz.toFixed(2)} Hz</div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Target {tm.targetRxFreqHz.toFixed(1)} Hz</div>
          </div>
          <div className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Estimated Phase φ̂₀</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">{tm.estimatedPhaseDeg.toFixed(1)}°</div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Init {config.pll.initialPhaseDeg.toFixed(0)}°</div>
          </div>
          <div className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Residual Freq Error</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">{tm.residualFreqErrorHz.toFixed(2)} Hz</div>
          </div>
          <div className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Residual Phase Error</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">{tm.residualPhaseErrorDeg.toFixed(2)}°</div>
          </div>
          <div className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Steady Corr (ρ) / SNR</div>
            <div className="font-bold text-emerald-700 dark:text-emerald-300">
              {pll.metrics.steadyCorrelation.toFixed(4)} ·{' '}
              {Number.isFinite(pll.metrics.steadyOutputSnrDb)
                ? `${pll.metrics.steadyOutputSnrDb.toFixed(1)} dB`
                : '∞'}
            </div>
          </div>
          <div className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-white dark:bg-[#131C2E] p-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">MSE / RMSE / Acq</div>
            <div className="font-bold text-slate-900 dark:text-slate-100">
              {pll.metrics.rmse.toFixed(4)} V ·{' '}
              {tm.acquisitionTimeMs !== null ? `${tm.acquisitionTimeMs.toFixed(1)} ms` : '—'}
            </div>
          </div>
        </div>
      </div>

      {/* Audio & Video Playback (Full Duration) */}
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

      {/* PLL Internal Loop & Demodulation Plots */}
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
                name: 'Front-End PM r_fe(t)',
                line: { color: PM_COLORS.channelOutput, width: 1.8 },
              },
              {
                x: waveLoZoom.tMs,
                y: waveLoZoom.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'PLL Local Oscillator / NCO cos(θ_nco)',
                line: { color: PM_COLORS.carrier, width: 1.6, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '1. Received PM Signal vs. PLL Local Oscillator (Zoomed RF)' },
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
                y: waveFull.cols[2],
                type: 'scatter',
                mode: 'lines',
                name: 'Phase Detector Output v_d(t) (V)',
                line: { color: '#7c3aed', width: 1.7 },
              },
              {
                x: waveFull.tMs,
                y: waveFull.cols[3],
                type: 'scatter',
                mode: 'lines',
                name: 'Phase-Error Signal φ_e(t) (rad)',
                line: { color: PM_COLORS.error, width: 1.4, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '2. Phase Detector Output & Residual Phase-Error Signal' },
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
                y: waveFull.cols[5],
                type: 'scatter',
                mode: 'lines',
                name: 'NCO Frequency f_nco(t) (Hz)',
                line: { color: PM_COLORS.pllSignal, width: 1.9 },
              },
              {
                x: waveFull.tMs,
                y: waveFull.cols[4].map((df) => tm.initialNcoFreqHz + df),
                type: 'scatter',
                mode: 'lines',
                name: 'Loop Filter Control f_init + Δf_lf(t)',
                line: { color: '#0284c7', width: 1.3, dash: 'dot' },
              },
            ]}
            layout={{
              title: {
                text: `3. Loop-Filter Output & NCO Frequency vs. Time (Est. fc = ${tm.estimatedCarrierFreqHz.toFixed(1)} Hz)`,
              },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'NCO Frequency (Hz)' } },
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
                name: 'NCO Accumulated Phase θ_nco(t) (rad)',
                line: { color: '#334155', width: 1.9 },
              },
            ]}
            layout={{
              title: { text: '4. NCO Accumulated Phase θ_nco(t) vs. Time' },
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
                x: waveFull.tMs,
                y: waveFull.cols[8],
                type: 'scatter',
                mode: 'lines',
                name: 'True Phase Deviation kp·m(t)',
                line: { color: PM_COLORS.phaseDeviation, width: 1.8 },
              },
              {
                x: waveFull.tMs,
                y: waveFull.cols[7],
                type: 'scatter',
                mode: 'lines',
                name: 'PLL Recovered Phase Deviation φ̂_m(t)',
                line: { color: PM_COLORS.pllSignal, width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '5. Extracted Phase Deviation φ̂_m(t) vs. Original Δφ(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Phase Deviation (rad)' } },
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
                line: { color: PM_COLORS.originalMessage, width: 1.8 },
              },
              {
                x: sRec.f,
                y: sRec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'PLL Recovered |M̂_PLL(f)|',
                line: { color: PM_COLORS.pllSignal, width: 1.8, dash: 'dash' },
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
              y: waveFull.cols[10],
              type: 'scatter',
              mode: 'lines',
              name: 'Original Message m(t)',
              line: { color: PM_COLORS.originalMessage, width: 2.0 },
            },
            {
              x: waveFull.tMs,
              y: waveFull.cols[9],
              type: 'scatter',
              mode: 'lines',
              name: `PLL Recovered m̂_PLL(t) = φ̂_m/kp (ρ=${pll.metrics.steadyCorrelation.toFixed(4)})`,
              line: { color: PM_COLORS.pllSignal, width: 1.8, dash: 'dash' },
            },
          ]}
          layout={{
            title: { text: '7. Final PLL Demodulated Message vs. Original m(t)' },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          }}
        />
      </div>

      {/* Expandable PLL Block Outputs */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
          <Layers className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>Expandable PLL Stage-by-Stage Block Outputs</span>
        </div>

        <ExpandableDspBlock
          stepLabel="PLL-1"
          title="Front-End Bandpass & Limiter"
          subtitle="Strips AM noise/gain variations while preserving zero crossings"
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
          subtitle="Multiplies front-end signal with NCO quadrature carrier and strips 2·fc term"
          equation={`v_d(t) = Kd · sin(φ_i − θ_nco) (Kd = ${config.pll.phaseDetectorGain.toFixed(2)})`}
          parameterChips={[{ label: 'Kd', value: config.pll.phaseDetectorGain.toFixed(2) }]}
          tSec={pll.t}
          inputWave={pll.localOscillator}
          outputWave={pll.phaseDetectorOut}
          inputLabel="NCO LO cos(θ_nco)"
          outputLabel="Phase Detector Out"
          inputSpectrum={pll.spectra.localOscillator}
          outputSpectrum={pll.spectra.phaseDetectorOut}
          spectrumMaxHz={Math.min(pll.fs * 0.49, config.tx.carrierFrequencyHz * 2)}
          inputStats={pll.stats.localOscillator}
          outputStats={pll.stats.phaseDetectorOut}
        />

        <ExpandableDspBlock
          stepLabel="PLL-3"
          title="PI Loop Filter & Phase Deviation Extraction"
          subtitle="Closed-loop PI control steers NCO frequency; carrier ramp subtracted autonomously"
          equation={`Kp=${tm.kpUsedHzPerRad.toFixed(1)} Hz/rad | Ki=${tm.kiUsedHzPerRadSec.toFixed(0)} Hz/rad·s`}
          parameterChips={[
            { label: 'Kp', value: tm.kpUsedHzPerRad.toFixed(1) },
            { label: 'Ki', value: tm.kiUsedHzPerRadSec.toFixed(0) },
          ]}
          tSec={pll.t}
          inputWave={pll.phaseDetectorOut}
          outputWave={pll.recoveredPhaseDevRad}
          inputLabel="Phase Detector Out"
          outputLabel="Recovered Δφ̂(t) (rad)"
          inputSpectrum={pll.spectra.phaseDetectorOut}
          outputSpectrum={pll.spectra.recoveredPhaseDevRad}
          spectrumMaxHz={specMaxBb}
          inputStats={pll.stats.phaseDetectorOut}
          outputStats={pll.stats.recoveredPhaseDevRad}
        />

        <ExpandableDspBlock
          stepLabel="PLL-4"
          title="Message Output Scaling & Post-LPF"
          subtitle="Divides extracted phase deviation by kp and scales by output gain"
          equation={`m̂_PLL(t) = ${config.pll.outputGain.toFixed(2)} · φ̂_m(t) / kp`}
          parameterChips={[{ label: 'g_out', value: `${config.pll.outputGain.toFixed(2)}×` }]}
          tSec={pll.t}
          inputWave={pll.recoveredPhaseDevRad}
          outputWave={pll.recoveredMessage}
          inputLabel="φ̂_m(t) (rad)"
          outputLabel="Final m̂_PLL(t) (V)"
          inputSpectrum={pll.spectra.recoveredPhaseDevRad}
          outputSpectrum={pll.spectra.recoveredMessage}
          spectrumMaxHz={specMaxBb}
          inputStats={pll.stats.recoveredPhaseDevRad}
          outputStats={pll.stats.recoveredMessage}
          outputColor={PM_COLORS.pllSignal}
          defaultExpanded
        />
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 4B: DIFFERENTIATOR + FM DISCRIMINATOR + INTEGRATOR PANEL
// =========================================================================

export function PmDiscReceiverPanel({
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
  videoObjectUrl,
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
  config: PmEndToEndConfig;
  analysis: PmAnalysisStageResult;
  disc: PmDiscReceiverStageResult;
  inputSource: 'math' | 'audio' | 'video';
  audioData: MultiChannelAudioData;
  origAudioUrl: string | null;
  recDiscAudioUrl: string | null;
  fullAudioResult: FullAudioPmResult | null;
  fullAudioProgress: { pct: number; detail: string } | null;
  fullAudioError: string | null;
  fullVideoResult: FullVideoPmResult | null;
  fullVideoProgress: { pct: number; detail: string } | null;
  fullVideoError: string | null;
  videoObjectUrl: string | null;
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
          disc.receivedInput,
          disc.differentiatorOut,
          disc.fmDiscriminatorFreqDevHz,
          analysis.freqDeviationHz,
          disc.scalingStageOut,
          disc.integratorOut,
          disc.dcRestoredOut,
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
          disc.differentiatorOut.subarray(0, rfZoomCount),
        ],
        900
      ),
    [disc.t, disc.bandpassInput, disc.differentiatorOut, rfZoomCount]
  );

  const specMaxBb = Math.min(
    disc.fs * 0.49,
    Math.max(config.discriminator.outputLpfCutoffHz * 2.5, analysis.messageBandwidthHz * 4, 250)
  );
  const specMaxRf = Math.min(
    disc.fs * 0.49,
    Math.max(config.tx.carrierFrequencyHz * 2.2, 1200)
  );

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

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-pink-200 dark:border-pink-400/30 bg-pink-50/70 dark:bg-pink-500/15 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-pink-700 dark:text-pink-300" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Receiver B: Differentiator + FM Discriminator + Integrator &amp; DC Restoration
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
              {Number.isFinite(disc.metrics.outputSnrDb)
                ? `${disc.metrics.outputSnrDb.toFixed(1)} dB`
                : '∞'}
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

      {/* Audio & Video Playback (Full Duration) */}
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

      {/* Stage-by-Stage Discriminator Plots */}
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
                name: 'Normalized Bandpass Input',
                line: { color: PM_COLORS.channelOutput, width: 1.7 },
              },
              {
                x: waveRfZoom.tMs,
                y: waveRfZoom.cols[1].map((v) => v / Math.max(1, 2 * Math.PI * config.tx.carrierFrequencyHz)),
                type: 'scatter',
                mode: 'lines',
                name: 'Scaled Differentiator ds/dt ÷ (2πfc)',
                line: { color: PM_COLORS.differentiatedMessage, width: 1.7, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '1. Discriminator Front-End & RF Differentiator Output (Zoomed)' },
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
                y: waveFull.cols[3],
                type: 'scatter',
                mode: 'lines',
                name: 'True Freq Dev Δf(t) = (kp/2π)·dm/dt',
                line: { color: PM_COLORS.instFreq, width: 1.8 },
              },
              {
                x: waveFull.tMs,
                y: waveFull.cols[2],
                type: 'scatter',
                mode: 'lines',
                name: 'FM Discriminator Output Δf̂(t) (Hz)',
                line: { color: PM_COLORS.discSignal, width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '2. FM Discriminator Frequency Deviation Estimate Δf̂(t) vs. True Δf(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Frequency Deviation (Hz)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={265}
            data={[
              {
                x: waveFull.tMs,
                y: waveFull.cols[5],
                type: 'scatter',
                mode: 'lines',
                name: 'Integrator Output ∫m̂′(t)dt (Before DC Rest.)',
                line: { color: '#7c3aed', width: 1.7 },
              },
              {
                x: waveFull.tMs,
                y: waveFull.cols[6],
                type: 'scatter',
                mode: 'lines',
                name: 'After DC Restoration',
                line: { color: PM_COLORS.discSignal, width: 1.7, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '3. Integrator Output & DC Restoration Stage' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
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
                line: { color: PM_COLORS.originalMessage, width: 1.8 },
              },
              {
                x: sRec.f,
                y: sRec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Discriminator Recovered |M̂_disc(f)|',
                line: { color: PM_COLORS.discSignal, width: 1.8, dash: 'dash' },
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
              y: waveFull.cols[8],
              type: 'scatter',
              mode: 'lines',
              name: 'Original Message m(t)',
              line: { color: PM_COLORS.originalMessage, width: 2.0 },
            },
            {
              x: waveFull.tMs,
              y: waveFull.cols[7],
              type: 'scatter',
              mode: 'lines',
              name: `Discriminator Recovered m̂_disc(t) (ρ=${disc.metrics.correlation.toFixed(4)})`,
              line: { color: PM_COLORS.discSignal, width: 1.8, dash: 'dash' },
            },
          ]}
          layout={{
            title: { text: '5. Final Differentiator + FM Discriminator + Integrator Recovered Message' },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          }}
        />
      </div>

      {/* Expandable Discriminator Block Outputs */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
          <Layers className="h-3.5 w-3.5 text-pink-600 dark:text-pink-400" />
          <span>Expandable Differentiator + FM Discriminator Block Outputs</span>
        </div>

        <ExpandableDspBlock
          stepLabel="DISC-1"
          title="Discriminator Bandpass & Normalization"
          subtitle="Selects PM passband around fc and normalizes envelope amplitude"
          equation={`BW_disc = ${config.discriminator.discriminatorBandwidthHz.toFixed(0)} Hz`}
          parameterChips={[
            { label: 'BW', value: `${config.discriminator.discriminatorBandwidthHz.toFixed(0)} Hz` },
          ]}
          tSec={disc.t}
          inputWave={disc.receivedInput}
          outputWave={disc.bandpassInput}
          inputLabel="Received r(t)"
          outputLabel="BP Normalized"
          inputSpectrum={disc.spectra.receivedInput}
          outputSpectrum={disc.spectra.bandpassInput}
          spectrumMaxHz={specMaxRf}
          inputStats={disc.stats.receivedInput}
          outputStats={disc.stats.bandpassInput}
        />

        <ExpandableDspBlock
          stepLabel="DISC-2"
          title="Signal Differentiator"
          subtitle={`Applies ${config.discriminator.differentiatorMode} differentiation to convert phase modulation into AM+FM slope`}
          equation={`y_diff(t) = ${config.discriminator.differentiatorGain.toFixed(2)} · d/dt[r_bp(t)]`}
          parameterChips={[
            { label: 'Mode', value: config.discriminator.differentiatorMode },
            { label: 'g_diff', value: `${config.discriminator.differentiatorGain.toFixed(2)}×` },
          ]}
          tSec={disc.t}
          inputWave={disc.bandpassInput}
          outputWave={disc.differentiatorOut}
          inputLabel="BP Normalized"
          outputLabel="Differentiator Out"
          inputSpectrum={disc.spectra.bandpassInput}
          outputSpectrum={disc.spectra.differentiatorOut}
          spectrumMaxHz={specMaxRf}
          inputStats={disc.stats.bandpassInput}
          outputStats={disc.stats.differentiatorOut}
          outputColor={PM_COLORS.differentiatedMessage}
        />

        <ExpandableDspBlock
          stepLabel="DISC-3"
          title="FM Discriminator (Envelope Detection of Differentiated Carrier)"
          subtitle="Extracts instantaneous frequency deviation Δf̂(t) proportional to dm/dt"
          equation={`Δf̂(t) ≈ (kp/2π)·dm/dt | Peak = ${disc.metrics.peakDetectedFreqDevHz.toFixed(1)} Hz`}
          parameterChips={[
            { label: 'Sens', value: `${config.discriminator.discriminatorSensitivity.toFixed(2)}×` },
            { label: 'Env LPF', value: `${config.discriminator.envelopeLpfCutoffHz.toFixed(0)} Hz` },
          ]}
          tSec={disc.t}
          inputWave={disc.differentiatorOut}
          outputWave={disc.fmDiscriminatorFreqDevHz}
          inputLabel="Differentiator Out"
          outputLabel="Δf̂(t) (Hz)"
          inputSpectrum={disc.spectra.differentiatorOut}
          outputSpectrum={disc.spectra.fmDiscriminatorFreqDevHz}
          spectrumMaxHz={specMaxBb}
          inputStats={disc.stats.differentiatorOut}
          outputStats={disc.stats.fmDiscriminatorFreqDevHz}
          outputColor={PM_COLORS.discSignal}
        />

        <ExpandableDspBlock
          stepLabel="DISC-4"
          title="Scaling & Integrator Stage"
          subtitle="Scales Δf̂(t) by 2π/kp and integrates dm̂/dt back to message m̂(t)"
          equation={`m̂_int(t) = ∫ (2π/kp)·Δf̂(τ) dτ (${config.discriminator.integratorMode})`}
          parameterChips={[
            { label: 'Mode', value: config.discriminator.integratorMode },
            { label: 'τ_int', value: `${config.discriminator.integratorTauSec.toFixed(2)} s` },
          ]}
          tSec={disc.t}
          inputWave={disc.scalingStageOut}
          outputWave={disc.integratorOut}
          inputLabel="Scaled dm̂/dt"
          outputLabel="Integrator Out"
          inputSpectrum={disc.spectra.fmDiscriminatorFreqDevHz}
          outputSpectrum={disc.spectra.integratorOut}
          spectrumMaxHz={specMaxBb}
          inputStats={disc.stats.scalingStageOut}
          outputStats={disc.stats.integratorOut}
        />

        <ExpandableDspBlock
          stepLabel="DISC-5"
          title="DC Restoration, Post-LPF & Final Output"
          subtitle="Removes integration drift and applies post-detection baseband filter"
          equation={`m̂_disc(t) = ${config.discriminator.outputGain.toFixed(2)} · LPF(DC_restored)`}
          parameterChips={[
            { label: 'DC Rest', value: config.discriminator.dcRestorationEnabled ? 'ON' : 'OFF' },
            { label: 'g_out', value: `${config.discriminator.outputGain.toFixed(2)}×` },
          ]}
          tSec={disc.t}
          inputWave={disc.integratorOut}
          outputWave={disc.recoveredMessage}
          inputLabel="Integrator Out"
          outputLabel="Final m̂_disc(t) (V)"
          inputSpectrum={disc.spectra.integratorOut}
          outputSpectrum={disc.spectra.recoveredMessage}
          spectrumMaxHz={specMaxBb}
          inputStats={disc.stats.integratorOut}
          outputStats={disc.stats.recoveredMessage}
          outputColor={PM_COLORS.discSignal}
          defaultExpanded
        />
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 4C: PARALLEL RECEIVER COMPARISON PANEL
// =========================================================================

export function PmReceiverComparisonPanel({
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
  analysis: PmAnalysisStageResult;
  pll: PmPllReceiverStageResult;
  disc: PmDiscReceiverStageResult;
  inputSource: 'math' | 'audio' | 'video';
  audioData: MultiChannelAudioData;
  origAudioUrl: string | null;
  recPllAudioUrl: string | null;
  recDiscAudioUrl: string | null;
  fullAudioResult: FullAudioPmResult | null;
  fullAudioProgress: { pct: number; detail: string } | null;
  fullAudioError: string | null;
  fullVideoResult: FullVideoPmResult | null;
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

  const specMaxBb = Math.min(
    analysis.fs * 0.49,
    Math.max(analysis.messageBandwidthHz * 4, 250)
  );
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
              Parallel Receiver Comparison — PLL Demodulator vs. Differentiator + FM Discriminator
            </h2>
          </div>
          <span className="rounded border border-blue-200 dark:border-sky-400/30 bg-white dark:bg-[#131C2E] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-blue-800 dark:text-sky-300">
            Shared Input r(t) · PLL {pll.telemetry.lockStatusLabel}
          </span>
        </div>
        <p className="text-xs text-slate-700 dark:text-slate-300">
          Both receivers process the exact same impaired Channel output r(t) in parallel and are evaluated against Stage 1 original message m(t) over identical measurement intervals.
        </p>
      </div>

      {/* Metrics Comparison Table */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] shadow-[var(--card-shadow)]">
        <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700/60 text-xs">
          <thead className="bg-slate-50 dark:bg-[#162033] text-left text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
            <tr>
              <th className="px-4 py-2.5">Performance Metric</th>
              <th className="px-4 py-2.5 text-emerald-700 dark:text-emerald-300">PLL Demodulator (Full Window)</th>
              <th className="px-4 py-2.5 text-teal-700 dark:text-teal-300">PLL (Post-Acquisition Steady State)</th>
              <th className="px-4 py-2.5 text-pink-700 dark:text-pink-300">Differentiator + FM Discriminator</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50 font-mono tabular-nums">
            <tr>
              <td className="px-4 py-2 font-sans font-medium text-slate-700 dark:text-slate-300">Mean Squared Error (MSE)</td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{pll.metrics.mse.toExponential(3)} V²</td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{pll.metrics.steadyMse.toExponential(3)} V²</td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{disc.metrics.mse.toExponential(3)} V²</td>
            </tr>
            <tr>
              <td className="px-4 py-2 font-sans font-medium text-slate-700 dark:text-slate-300">Root Mean Squared Error (RMSE)</td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{pll.metrics.rmse.toFixed(4)} V</td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{pll.metrics.steadyRmse.toFixed(4)} V</td>
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">{disc.metrics.rmse.toFixed(4)} V</td>
            </tr>
            <tr>
              <td className="px-4 py-2 font-sans font-medium text-slate-700 dark:text-slate-300">Correlation Coefficient (ρ)</td>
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
              <td className="px-4 py-2 text-slate-900 dark:text-slate-100">
                {disc.metrics.recoveryDelayMs.toFixed(2)} ms
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Audio Comparison Players when Audio is Active */}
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

      {/* Video Comparison Metrics when Video is Active */}
      {inputSource === 'video' && fullVideoResult && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-2 shadow-[var(--card-shadow)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Full Video Quality: PLL vs. Differentiator + FM Discriminator ({fullVideoResult.metrics.processedFrames} Frames)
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
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Frame #{selectedFrameIdx + 1} PSNR</div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                PLL {fullVideoResult.pllVideoCompat.frames[selectedFrameIdx]?.psnrDb.toFixed(1) ?? '—'} ·
                Disc {fullVideoResult.discVideoCompat.frames[selectedFrameIdx]?.psnrDb.toFixed(1) ?? '—'} dB
              </div>
            </div>
            <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">PLL Locked Frames</div>
              <div className="font-bold text-slate-900 dark:text-slate-100">
                {fullVideoResult.metrics.pllLockedFrames}/{fullVideoResult.metrics.processedFrames}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Waveform Overlay */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
        <PlotlyChart
          height={310}
          data={[
            {
              x: waveView.tMs,
              y: waveView.cols[0],
              type: 'scatter',
              mode: 'lines',
              name: 'Original Message m(t)',
              line: { color: PM_COLORS.originalMessage, width: 2.2 },
            },
            {
              x: waveView.tMs,
              y: waveView.cols[1],
              type: 'scatter',
              mode: 'lines',
              name: `PLL Recovered m̂_PLL(t) (ρ=${pll.metrics.steadyCorrelation.toFixed(3)})`,
              line: { color: PM_COLORS.pllSignal, width: 1.8, dash: 'dash' },
            },
            {
              x: waveView.tMs,
              y: waveView.cols[2],
              type: 'scatter',
              mode: 'lines',
              name: `Discriminator m̂_disc(t) (ρ=${disc.metrics.correlation.toFixed(3)})`,
              line: { color: PM_COLORS.discSignal, width: 1.8, dash: 'dot' },
            },
          ]}
          layout={{
            title: {
              text: 'Original Message vs. PLL vs. Differentiator + FM Discriminator Waveforms',
            },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          }}
        />
      </div>

      {/* Spectra & Error Comparison */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={270}
            data={[
              {
                x: sOrig.f,
                y: sOrig.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Original |M(f)|',
                line: { color: PM_COLORS.originalMessage, width: 2.0 },
              },
              {
                x: sPll.f,
                y: sPll.y,
                type: 'scatter',
                mode: 'lines',
                name: 'PLL |M̂_PLL(f)|',
                line: { color: PM_COLORS.pllSignal, width: 1.7, dash: 'dash' },
              },
              {
                x: sDisc.f,
                y: sDisc.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Discriminator |M̂_disc(f)|',
                line: { color: PM_COLORS.discSignal, width: 1.7, dash: 'dot' },
              },
            ]}
            layout={{
              title: { text: 'Recovered Baseband Magnitude Spectra Overlay' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxBb] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={270}
            data={[
              {
                x: waveView.tMs,
                y: waveView.cols[3],
                type: 'scatter',
                mode: 'lines',
                name: `PLL Error (RMSE=${pll.metrics.rmse.toFixed(4)} V)`,
                line: { color: PM_COLORS.pllSignal, width: 1.5 },
              },
              {
                x: waveView.tMs,
                y: waveView.cols[4],
                type: 'scatter',
                mode: 'lines',
                name: `Discriminator Error (RMSE=${disc.metrics.rmse.toFixed(4)} V)`,
                line: { color: PM_COLORS.discSignal, width: 1.5, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'Instantaneous Recovery Error e(t) = m̂(t) − m(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Error (V)' } },
            }}
          />
        </div>
      </div>
    </div>
  );
}
