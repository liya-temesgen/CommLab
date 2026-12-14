import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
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
import type {
  AudioChannelChoice,
  ExtractedVideoFrameData,
  MultiChannelAudioData,
  VideoComponentChoice,
  VideoExtractionMode,
} from '../dsp/mediaInputs';
import { SIGNAL_COLORS, SIGNAL_FILLS } from '../dsp/signalColors';
import type { SsbScParams, SsbScResult } from '../dsp/ssbSc';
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

export function SsbTransmitterStagePanel({
  params,
  sim,
  inputSource,
  audioChannel,
  extractionMode,
  videoComponent,
}: {
  params: SsbScParams;
  sim: SsbScResult;
  inputSource: 'math' | 'audio' | 'video';
  audioChannel: AudioChannelChoice;
  extractionMode: VideoExtractionMode;
  videoComponent: VideoComponentChoice;
}) {
  const [showCarrier, setShowCarrier] = useState(false);
  const [showDsbOverlay, setShowDsbOverlay] = useState(true);
  const [zoomRf, setZoomRf] = useState(true);
  const [spectrumDomain, setSpectrumDomain] = useState<'double' | 'single'>('single');
  const [specScale, setSpecScale] = useState<'linear' | 'db'>('linear');
  const [expandAllBlocks, setExpandAllBlocks] = useState(false);

  const fc = sim.metrics.carrierFrequencyHz;
  const W = sim.metrics.messageBandwidthHz;
  const fs = sim.metrics.sampleRateHz;

  const maxPtsSamples =
    zoomRf && fc > 1500
      ? Math.min(sim.t.length, Math.max(256, Math.round(fs * (inputSource === 'math' ? 0.012 : 0.005))))
      : sim.t.length;

  const waveView = useMemo(() => {
    const subT = sim.t.subarray(0, maxPtsSamples);
    return decimateMulti(
      subT,
      [
        sim.transmitted.subarray(0, maxPtsSamples),
        sim.message.subarray(0, maxPtsSamples),
        sim.hilbertMessage.subarray(0, maxPtsSamples),
        sim.dsbSignal.subarray(0, maxPtsSamples),
        sim.carrierInPhase.subarray(0, maxPtsSamples),
        sim.inPhaseBranch.subarray(0, maxPtsSamples),
        sim.quadratureBranch.subarray(0, maxPtsSamples),
      ],
      1200
    );
  }, [
    sim.t,
    sim.transmitted,
    sim.message,
    sim.hilbertMessage,
    sim.dsbSignal,
    sim.carrierInPhase,
    sim.inPhaseBranch,
    sim.quadratureBranch,
    maxPtsSamples,
  ]);

  const txWaveTraces = useMemo<Data[]>(() => {
    const traces: Data[] = [
      {
        x: waveView.tMs,
        y: waveView.cols[0],
        type: 'scatter',
        mode: 'lines',
        name: `Transmitted SSB-${params.sideband} (Pure SC)`,
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.75 },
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
    if (showCarrier) {
      traces.push({
        x: waveView.tMs,
        y: waveView.cols[4],
        type: 'scatter',
        mode: 'lines',
        name: 'Carrier cos(ω_ct + φ_c)',
        line: { color: SIGNAL_COLORS.localOscillator, width: 1.0, dash: 'dot' },
      });
    }
    return traces;
  }, [waveView, params.sideband, showCarrier]);

  const specMaxRf = Math.min(fs * 0.48, fc + Math.max(W * 2.2, params.bpfBandwidthHz * 1.4, 2400));
  const specMinRf = spectrumDomain === 'double' ? -specMaxRf : Math.max(0, fc - Math.max(W * 2.2, params.bpfBandwidthHz * 1.4, 2400));

  const txSpecTraces = useMemo<Data[]>(() => {
    const pickSpec = (spec: typeof sim.spectrumTransmitted) => {
      const fRaw = spectrumDomain === 'double' ? spec.freqsDouble : spec.freqsSingle;
      const yRaw =
        specScale === 'db'
          ? spectrumDomain === 'double'
            ? Array.from(spec.ampDouble, (v) => 20 * Math.log10(Math.max(1e-6, v)))
            : spec.dbSingle
          : spectrumDomain === 'double'
            ? spec.ampDouble
            : spec.ampSingle;
      return sliceSpec(fRaw, yRaw, specMaxRf, specMinRf);
    };
    const ssbS = pickSpec(sim.spectrumTransmitted);
    const traces: Data[] = [];
    if (showDsbOverlay) {
      const dsbS = pickSpec(sim.spectrumDsb);
      traces.push({
        x: dsbS.f,
        y: dsbS.y,
        type: 'scatter',
        mode: 'lines',
        name: 'DSB-SC Reference |S_DSB(f)| (BW=2W)',
        line: { color: SIGNAL_COLORS.secondaryAccent, width: 1.4, dash: 'dot' },
      });
    }
    traces.push({
      x: ssbS.f,
      y: ssbS.y,
      type: 'scatter',
      mode: 'lines',
      name: `SSB-${params.sideband} |S_SSB(f)| (BW=W)`,
      line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.0 },
      fill: specScale === 'linear' ? 'tozeroy' : undefined,
      fillcolor: specScale === 'linear' ? SIGNAL_FILLS.transmittedSignal : undefined,
    });
    return traces;
  }, [sim.spectrumTransmitted, sim.spectrumDsb, spectrumDomain, specScale, specMaxRf, specMinRf, showDsbOverlay, params.sideband]);

  const bpfOverlayTraces = useMemo<Data[]>(() => {
    const fMin = Math.max(0, fc - Math.max(W * 2, params.bpfBandwidthHz * 1.3, 1800));
    const fMax = Math.min(fs * 0.48, fc + Math.max(W * 2, params.bpfBandwidthHz * 1.3, 1800));
    const dsbSlice = sliceSpec(sim.spectrumDsb.freqsSingle, sim.spectrumDsb.ampSingle, fMax, fMin);
    const ssbSlice = sliceSpec(sim.spectrumTransmitted.freqsSingle, sim.spectrumTransmitted.ampSingle, fMax, fMin);

    let maxDsb = 1e-6;
    for (const v of dsbSlice.y) if (v > maxDsb) maxDsb = v;
    const hSlice = sliceSpec(sim.filterResponseFreqs, sim.filterResponseMag, fMax, fMin);

    return [
      {
        x: dsbSlice.f,
        y: dsbSlice.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Pre-Filter DSB-SC |S_DSB(f)|',
        line: { color: SIGNAL_COLORS.secondaryAccent, width: 1.4, dash: 'dot' },
      },
      {
        x: ssbSlice.f,
        y: ssbSlice.y,
        type: 'scatter',
        mode: 'lines',
        name: `Filtered SSB-${params.sideband} |S_SSB(f)|`,
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.0 },
      },
      {
        x: hSlice.f,
        y: hSlice.y.map((v) => v * maxDsb),
        type: 'scatter',
        mode: 'lines',
        name: `BPF |H_BPF(f)| (${sim.metrics.bpfTypeUsed.toUpperCase()}, scaled)`,
        line: { color: '#d97706', width: 1.8, dash: 'dash' },
      },
    ];
  }, [sim.spectrumDsb, sim.spectrumTransmitted, sim.filterResponseFreqs, sim.filterResponseMag, sim.metrics.bpfTypeUsed, fc, W, fs, params.bpfBandwidthHz, params.sideband]);

  const txBlockMaxHz = Math.min(fs * 0.48, fc + Math.max(W * 2, 2400));

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-blue-600 dark:text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Stage 1 — SSB-SC Transmitter ({params.method === 'filtering' ? 'Filter Method' : 'Phase-Shift / Hilbert Method'} · {params.sideband})
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {inputSource === 'math'
                  ? `Math message (${params.messageWaveform}) -> Gain staging -> ${params.method === 'filtering' ? `${sim.metrics.bpfTypeUsed.toUpperCase()} Bandpass Filter` : `${sim.metrics.hilbertModeUsed === 'fir-hilbert' ? 'FIR Hilbert' : 'Analytic Hilbert'} + I/Q Combiner`} (Pure Suppressed Carrier)`
                  : inputSource === 'audio'
                    ? `Audio source (${audioChannel}) -> Gain staging -> ${params.sideband} Pure SSB-SC Modulator`
                    : `Video source (${extractionMode}/${videoComponent}) -> Gain staging -> ${params.sideband} Pure SSB-SC Modulator`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums">
            <span className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2 py-0.5 text-slate-800 dark:text-slate-200">
              B_SSB = {sim.metrics.ssbBandwidthHz.toFixed(0)} Hz (50% vs DSB)
            </span>
            <span className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 px-2 py-0.5 text-emerald-800 dark:text-emerald-300">
              Supp = {sim.metrics.sidebandSuppressionDb.toFixed(1)} dB
            </span>
            <span className="rounded border border-blue-200 dark:border-sky-400/30 bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 text-blue-800 dark:text-sky-300">
              Pure SC ({sim.metrics.carrierSuppressionDb.toFixed(0)} dB)
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 text-xs font-mono tabular-nums">
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Message Amp / P_m</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {sim.metrics.messagePeakV.toFixed(2)} Vpk · {fmtPower(sim.metrics.measuredMessagePowerW)}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">SSB TX Amp / Power</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {sim.metrics.txPeakV.toFixed(2)} Vpk · {fmtPower(sim.metrics.measuredSsbPowerW)}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Occupied / DSB BW</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {sim.metrics.occupiedBandwidthHz.toFixed(0)} / {sim.metrics.dsbBandwidthHz.toFixed(0)} Hz
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">USB / LSB Levels</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {sim.metrics.usbLevelV.toFixed(3)} / {sim.metrics.lsbLevelV.toFixed(3)} V
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Carrier Suppression</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {sim.metrics.carrierSuppressionDb.toFixed(1)} dB ({sim.metrics.residualCarrierV.toFixed(4)} V)
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Theoretical P_SSB</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {fmtPower(sim.metrics.theoreticalSsbPowerW)} ({(fs / 1000).toFixed(1)} kS/s)
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 dark:border-slate-700/50 pt-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
              <input type="checkbox" checked={zoomRf} onChange={(e) => setZoomRf(e.target.checked)} className="rounded" />
              Zoom RF Carrier Cycles
            </label>
            <label className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
              <input type="checkbox" checked={showCarrier} onChange={(e) => setShowCarrier(e.target.checked)} className="rounded" />
              Overlay cos(ω_ct)
            </label>
            <label className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300">
              <input type="checkbox" checked={showDsbOverlay} onChange={(e) => setShowDsbOverlay(e.target.checked)} className="rounded" />
              Compare vs DSB-SC
            </label>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded border border-slate-300 dark:border-slate-600/70 bg-slate-50 dark:bg-[#162033] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setSpectrumDomain('single')}
                className={`rounded px-2 py-0.5 font-medium ${spectrumDomain === 'single' ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}
              >
                Single-Sided
              </button>
              <button
                type="button"
                onClick={() => setSpectrumDomain('double')}
                className={`rounded px-2 py-0.5 font-medium ${spectrumDomain === 'double' ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}
              >
                Double-Sided
              </button>
            </div>
            <div className="inline-flex rounded border border-slate-300 dark:border-slate-600/70 bg-slate-50 dark:bg-[#162033] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setSpecScale('linear')}
                className={`rounded px-2 py-0.5 font-medium ${specScale === 'linear' ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}
              >
                Linear (V)
              </button>
              <button
                type="button"
                onClick={() => setSpecScale('db')}
                className={`rounded px-2 py-0.5 font-medium ${specScale === 'db' ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'}`}
              >
                dBV
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={285}
            data={txWaveTraces}
            layout={{
              title: { text: `Transmitted SSB-${params.sideband} Waveform vs. Message m(t)` },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={285}
            data={txSpecTraces}
            layout={{
              title: { text: `RF Spectrum |S_SSB(f)| (${params.sideband}) vs. DSB-SC` },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [specMinRf, specMaxRf] },
              yaxis: {
                title: { text: specScale === 'db' ? 'Magnitude (dBV)' : 'Magnitude (V)' },
                rangemode: specScale === 'linear' ? 'tozero' : undefined,
              },
            }}
          />
        </div>
      </div>

      {params.method === 'filtering' ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
            <PlotlyChart
              height={260}
              data={[
                {
                  x: waveView.tMs,
                  y: waveView.cols[3],
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Pre-Filter DSB-SC s_DSB(t)',
                  line: { color: SIGNAL_COLORS.secondaryAccent, width: 1.3 },
                },
                {
                  x: waveView.tMs,
                  y: waveView.cols[0],
                  type: 'scatter',
                  mode: 'lines',
                  name: `Post-BPF SSB-${params.sideband}`,
                  line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.75 },
                },
              ]}
              layout={{
                title: { text: 'Filter Method: Balanced Modulator DSB-SC vs. Bandpass-Filtered SSB' },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Voltage (V)' } },
              }}
            />
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
            <PlotlyChart
              height={260}
              data={bpfOverlayTraces}
              layout={{
                title: {
                  text: `Sideband BPF Response |H_BPF(f)| [${sim.metrics.effectiveBpfLowHz.toFixed(0)}–${sim.metrics.effectiveBpfHighHz.toFixed(0)} Hz]`,
                },
                xaxis: { title: { text: 'Frequency (Hz)' } },
                yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
              }}
            />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
            <PlotlyChart
              height={260}
              data={[
                {
                  x: waveView.tMs,
                  y: waveView.cols[1],
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Message m(t)',
                  line: { color: SIGNAL_COLORS.originalMessage, width: 1.8 },
                },
                {
                  x: waveView.tMs,
                  y: waveView.cols[2],
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Hilbert −90° Transform m̂_H(t)',
                  line: { color: SIGNAL_COLORS.ifSignal, width: 1.7, dash: 'dash' },
                },
              ]}
              layout={{
                title: { text: 'Phase-Shift Method: Message m(t) & 90° Hilbert Transform m̂_H(t)' },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Amplitude (V)' } },
              }}
            />
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
            <PlotlyChart
              height={260}
              data={[
                {
                  x: waveView.tMs,
                  y: waveView.cols[5],
                  type: 'scatter',
                  mode: 'lines',
                  name: 'I-Branch ½Ac·m(t)·cos(ω_ct)',
                  line: { color: SIGNAL_COLORS.localOscillator, width: 1.5 },
                },
                {
                  x: waveView.tMs,
                  y: waveView.cols[6],
                  type: 'scatter',
                  mode: 'lines',
                  name: `Q-Branch ½Ac·m̂_H(t)·sin(ω_ct + ${params.phaseShiftErrorDeg.toFixed(1)}°)`,
                  line: { color: SIGNAL_COLORS.secondaryAccent, width: 1.5, dash: 'dash' },
                },
                {
                  x: waveView.tMs,
                  y: waveView.cols[0],
                  type: 'scatter',
                  mode: 'lines',
                  name: `Combined ${params.sideband} (I ${params.sideband === 'USB' ? '−' : '+'} Q)`,
                  line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.9 },
                },
              ]}
              layout={{
                title: { text: `I-Path, Q-Path & Sideband Combiner Output (${params.sideband})` },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Voltage (V)' } },
              }}
            />
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
            <PlotlyChart
              height={250}
              data={[
                {
                  x: sliceSpec(sim.spectrumMessage.freqsSingle, sim.spectrumMessage.ampSingle, Math.min(fs * 0.45, Math.max(W * 2.5, 2200)), 0).f,
                  y: sliceSpec(sim.spectrumMessage.freqsSingle, sim.spectrumMessage.ampSingle, Math.min(fs * 0.45, Math.max(W * 2.5, 2200)), 0).y,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Original |M(f)|',
                  line: { color: SIGNAL_COLORS.originalMessage, width: 1.8 },
                },
                {
                  x: sliceSpec(sim.spectrumHilbert.freqsSingle, sim.spectrumHilbert.ampSingle, Math.min(fs * 0.45, Math.max(W * 2.5, 2200)), 0).f,
                  y: sliceSpec(sim.spectrumHilbert.freqsSingle, sim.spectrumHilbert.ampSingle, Math.min(fs * 0.45, Math.max(W * 2.5, 2200)), 0).y,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Hilbert |M̂_H(f)|',
                  line: { color: SIGNAL_COLORS.ifSignal, width: 1.6, dash: 'dash' },
                },
              ]}
              layout={{
                title: { text: 'Hilbert Transformer Magnitude Check (|M(f)| vs. |M̂_H(f)|)' },
                xaxis: { title: { text: 'Frequency (Hz)' } },
                yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
              }}
            />
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
            <PlotlyChart
              height={250}
              data={[
                {
                  x: sliceSpec(sim.spectrumInPhaseBranch.freqsSingle, sim.spectrumInPhaseBranch.ampSingle, txBlockMaxHz, Math.max(0, fc - Math.max(W * 2.2, 2200))).f,
                  y: sliceSpec(sim.spectrumInPhaseBranch.freqsSingle, sim.spectrumInPhaseBranch.ampSingle, txBlockMaxHz, Math.max(0, fc - Math.max(W * 2.2, 2200))).y,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'I-Branch |I(f)| (Both Sidebands)',
                  line: { color: SIGNAL_COLORS.localOscillator, width: 1.5, dash: 'dot' },
                },
                {
                  x: sliceSpec(sim.spectrumQuadratureBranch.freqsSingle, sim.spectrumQuadratureBranch.ampSingle, txBlockMaxHz, Math.max(0, fc - Math.max(W * 2.2, 2200))).f,
                  y: sliceSpec(sim.spectrumQuadratureBranch.freqsSingle, sim.spectrumQuadratureBranch.ampSingle, txBlockMaxHz, Math.max(0, fc - Math.max(W * 2.2, 2200))).y,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Q-Branch |Q(f)| (Both Sidebands)',
                  line: { color: SIGNAL_COLORS.secondaryAccent, width: 1.5, dash: 'dash' },
                },
                {
                  x: sliceSpec(sim.spectrumTransmitted.freqsSingle, sim.spectrumTransmitted.ampSingle, txBlockMaxHz, Math.max(0, fc - Math.max(W * 2.2, 2200))).f,
                  y: sliceSpec(sim.spectrumTransmitted.freqsSingle, sim.spectrumTransmitted.ampSingle, txBlockMaxHz, Math.max(0, fc - Math.max(W * 2.2, 2200))).y,
                  type: 'scatter',
                  mode: 'lines',
                  name: `Combined ${params.sideband} (δ=${params.phaseShiftErrorDeg.toFixed(0)}°, Supp=${sim.metrics.sidebandSuppressionDb.toFixed(1)} dB)`,
                  line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.0 },
                },
              ]}
              layout={{
                title: { text: `Quadrature Branch Cancellation Spectrum (δ = ${params.phaseShiftErrorDeg.toFixed(1)}°)` },
                xaxis: { title: { text: 'Frequency (Hz)' } },
                yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
              }}
            />
          </div>
        </div>
      )}

      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-blue-600 dark:text-sky-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Sequential Transmitter Block Inspection ({params.method === 'filtering' ? 'Filter Method — 6 Stages' : 'Phase-Shift Method — 7 Stages'})
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setExpandAllBlocks((v) => !v)}
            className="flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B]"
          >
            {expandAllBlocks ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {expandAllBlocks ? 'Collapse All Blocks' : 'Expand All Blocks'}
          </button>
        </div>

        <div className="space-y-2.5">
          <ExpandableDspBlock
            key={`tx1-${expandAllBlocks}`}
            defaultExpanded={expandAllBlocks}
            stepLabel="TX-1"
            title="Original Message Source"
            subtitle="Baseband message m(t) conditioned from active math, audio, or video input"
            equation={`m(t),   BW W = ${W.toFixed(0)} Hz`}
            parameterChips={[
              { label: 'Am', value: `${params.messageAmplitude.toFixed(2)} V` },
              { label: 'W', value: `${W.toFixed(0)} Hz` },
            ]}
            tSec={sim.t}
            inputWave={sim.rawMessage}
            outputWave={sim.message}
            inputLabel="Raw Input"
            outputLabel="m(t)"
            inputSpectrum={sim.spectrumMessage}
            outputSpectrum={sim.spectrumMessage}
            spectrumMaxHz={Math.min(fs * 0.48, Math.max(W * 3, 2500))}
            inputStats={sim.txStats.rawMessage}
            outputStats={sim.txStats.message}
          />

          <ExpandableDspBlock
            key={`tx2-${expandAllBlocks}`}
            defaultExpanded={expandAllBlocks}
            stepLabel="TX-2"
            title="Message Input Gain Stage"
            subtitle="Applies message scaling gain G_m prior to carrier modulation"
            equation={`m_g(t) = G_m · m(t),   G_m = ${(params.messageInputGain ?? 1).toFixed(2)}`}
            parameterChips={[
              { label: 'G_m', value: (params.messageInputGain ?? 1).toFixed(2) },
              { label: 'V_rms', value: `${sim.txStats.gainedMessage.rmsV.toFixed(3)} V` },
            ]}
            tSec={sim.t}
            inputWave={sim.message}
            outputWave={sim.gainedMessage}
            inputLabel="m(t)"
            outputLabel="G_m·m(t)"
            inputSpectrum={sim.spectrumMessage}
            outputSpectrum={sim.spectrumGainedMessage}
            spectrumMaxHz={Math.min(fs * 0.48, Math.max(W * 3, 2500))}
            inputStats={sim.txStats.message}
            outputStats={sim.txStats.gainedMessage}
          />

          {params.method === 'filtering' ? (
            <>
              <ExpandableDspBlock
                key={`tx3f-${expandAllBlocks}`}
                defaultExpanded={expandAllBlocks}
                stepLabel="TX-3"
                title="Local RF Carrier Oscillator & Gain"
                subtitle="Generates phase-aligned cosine carrier c_g(t) = G_c·cos(2πfct + φ_c)"
                equation={`c_g(t) = G_c cos(2π·${fc.toFixed(0)}t + ${params.carrierPhaseDeg.toFixed(0)}°)`}
                parameterChips={[
                  { label: 'fc', value: `${fc.toFixed(0)} Hz` },
                  { label: 'Ac', value: `${params.carrierAmplitude.toFixed(2)} V` },
                  { label: 'G_c', value: (params.carrierInputGain ?? 1).toFixed(2) },
                ]}
                tSec={sim.t}
                inputWave={sim.carrierInPhase}
                outputWave={sim.gainedCarrier}
                inputLabel="cos(ω_ct+φ_c)"
                outputLabel="G_c·cos(ω_ct+φ_c)"
                inputSpectrum={sim.spectrumCarrier}
                outputSpectrum={sim.spectrumGainedCarrier}
                spectrumMaxHz={txBlockMaxHz}
                inputStats={sim.txStats.carrier}
                outputStats={sim.txStats.gainedCarrier}
              />
              <ExpandableDspBlock
                key={`tx4f-${expandAllBlocks}`}
                defaultExpanded={expandAllBlocks}
                stepLabel="TX-4"
                title="Balanced Product Modulator (DSB-SC Generation)"
                subtitle="Generates pre-filter DSB-SC containing both USB and LSB"
                equation="s_DSB(t) = G_mod · Ac · (G_m m(t)) · (G_c cos(2πfct + φ_c))"
                parameterChips={[
                  { label: 'G_mod', value: (params.productModulatorGain ?? 1).toFixed(2) },
                  { label: 'BW', value: `${(2 * W).toFixed(0)} Hz` },
                ]}
                tSec={sim.t}
                inputWave={sim.gainedMessage}
                outputWave={sim.dsbSignal}
                inputLabel="G_m·m(t)"
                outputLabel="s_DSB(t)"
                inputSpectrum={sim.spectrumGainedMessage}
                outputSpectrum={sim.spectrumDsb}
                spectrumMaxHz={txBlockMaxHz}
                inputStats={sim.txStats.gainedMessage}
                outputStats={sim.txStats.dsbSignal}
              />
              <ExpandableDspBlock
                key={`tx5f-${expandAllBlocks}`}
                defaultExpanded={expandAllBlocks}
                stepLabel="TX-5"
                title={`Sideband-Selective Bandpass Filter (${params.sideband})`}
                subtitle="Passes desired sideband and rejects opposite sideband in time and frequency"
                equation={`H_BPF(f): [${sim.metrics.effectiveBpfLowHz.toFixed(0)} Hz, ${sim.metrics.effectiveBpfHighHz.toFixed(0)} Hz] (${sim.metrics.bpfTypeUsed}, Order ${params.bpfOrder ?? 6})`}
                parameterChips={[
                  { label: 'Type', value: sim.metrics.bpfTypeUsed },
                  { label: 'Supp', value: `${sim.metrics.sidebandSuppressionDb.toFixed(1)} dB` },
                ]}
                tSec={sim.t}
                inputWave={sim.dsbSignal}
                outputWave={sim.preOutputSsbSignal}
                inputLabel="Filter In s_DSB(t)"
                outputLabel={`Filter Out s_${params.sideband}(t)`}
                inputSpectrum={sim.spectrumDsb}
                outputSpectrum={sim.spectrumPreOutputSsb}
                spectrumMaxHz={txBlockMaxHz}
                inputStats={sim.txStats.dsbSignal}
                outputStats={sim.txStats.preOutputSsb}
              />
              <ExpandableDspBlock
                key={`tx6f-${expandAllBlocks}`}
                defaultExpanded={expandAllBlocks}
                stepLabel="TX-6"
                title={`Final SSB-${params.sideband} Output Stage (Pure Suppressed Carrier)`}
                subtitle="Applies final TX output gain G_out with complete carrier suppression"
                equation={`s_tx(t) = G_out · s_${params.sideband}(t)`}
                parameterChips={[
                  { label: 'G_out', value: (params.outputGain ?? 1).toFixed(2) },
                  { label: 'P_tx', value: fmtPower(sim.metrics.measuredSsbPowerW) },
                ]}
                tSec={sim.t}
                inputWave={sim.preOutputSsbSignal}
                outputWave={sim.transmitted}
                inputLabel="BPF Out"
                outputLabel="Final s_tx(t)"
                inputSpectrum={sim.spectrumPreOutputSsb}
                outputSpectrum={sim.spectrumTransmitted}
                spectrumMaxHz={txBlockMaxHz}
                inputStats={sim.txStats.preOutputSsb}
                outputStats={sim.txStats.transmitted}
              />
            </>
          ) : (
            <>
              <ExpandableDspBlock
                key={`tx3p-${expandAllBlocks}`}
                defaultExpanded={expandAllBlocks}
                stepLabel="TX-3"
                title="Hilbert −90° Transform"
                subtitle="Shifts every positive message frequency component by −90°"
                equation="m̂_H(t) = H{G_m · m(t)} = (1/πt) * (G_m · m(t))"
                parameterChips={[
                  { label: 'Mode', value: sim.metrics.hilbertModeUsed },
                  {
                    label: 'Taps',
                    value: params.hilbertMode === 'fir-hilbert' ? `${params.hilbertOrder ?? 255}` : 'FFT Analytic',
                  },
                ]}
                tSec={sim.t}
                inputWave={sim.gainedMessage}
                outputWave={sim.hilbertGainedMessage}
                inputLabel="G_m·m(t)"
                outputLabel="G_m·m̂_H(t)"
                inputSpectrum={sim.spectrumGainedMessage}
                outputSpectrum={sim.spectrumHilbertGained}
                spectrumMaxHz={Math.min(fs * 0.48, Math.max(W * 3, 2500))}
                inputStats={sim.txStats.gainedMessage}
                outputStats={sim.txStats.hilbertGainedMessage}
              />
              <ExpandableDspBlock
                key={`tx4p-${expandAllBlocks}`}
                defaultExpanded={expandAllBlocks}
                stepLabel="TX-4"
                title="In-Phase Path: Message × Cosine Carrier"
                subtitle="Modulates gained message m_g(t) onto cos(2πfct + φ_c)"
                equation="I(t) = (Ac/2) · G_mod · (G_m m(t)) · (G_c cos(2πfct + φ_c))"
                parameterChips={[
                  { label: 'fc', value: `${fc.toFixed(0)} Hz` },
                  { label: 'G_mod', value: (params.productModulatorGain ?? 1).toFixed(2) },
                ]}
                tSec={sim.t}
                inputWave={sim.gainedMessage}
                outputWave={sim.inPhaseBranch}
                inputLabel="G_m·m(t)"
                outputLabel="I(t) = m×cos"
                inputSpectrum={sim.spectrumGainedMessage}
                outputSpectrum={sim.spectrumInPhaseBranch}
                spectrumMaxHz={txBlockMaxHz}
                inputStats={sim.txStats.gainedMessage}
                outputStats={sim.txStats.inPhaseBranch}
              />
              <ExpandableDspBlock
                key={`tx5p-${expandAllBlocks}`}
                defaultExpanded={expandAllBlocks}
                stepLabel="TX-5"
                title="Quadrature Path: Hilbert Message × Sine Carrier"
                subtitle="Modulates Hilbert-transformed message m̂_H(t) onto sin(2πfct + φ_c + δ)"
                equation={`Q(t) = (Ac/2) · G_mod · (G_m m̂_H(t)) · (G_c sin(2πfct + φ_c + ${params.phaseShiftErrorDeg.toFixed(1)}°))`}
                parameterChips={[
                  { label: 'Phase Err δ', value: `${params.phaseShiftErrorDeg.toFixed(1)}°` },
                  { label: 'V_rms', value: `${sim.txStats.quadratureBranch.rmsV.toFixed(3)} V` },
                ]}
                tSec={sim.t}
                inputWave={sim.hilbertGainedMessage}
                outputWave={sim.quadratureBranch}
                inputLabel="G_m·m̂_H(t)"
                outputLabel="Q(t) = m̂_H×sin"
                inputSpectrum={sim.spectrumHilbertGained}
                outputSpectrum={sim.spectrumQuadratureBranch}
                spectrumMaxHz={txBlockMaxHz}
                inputStats={sim.txStats.hilbertGainedMessage}
                outputStats={sim.txStats.quadratureBranch}
              />
              <ExpandableDspBlock
                key={`tx6p-${expandAllBlocks}`}
                defaultExpanded={expandAllBlocks}
                stepLabel="TX-6"
                title={`Phase-Shift Combiner Stage (${params.sideband}: I ${params.sideband === 'USB' ? '−' : '+'} Q)`}
                subtitle="Cancels opposite sideband by subtracting (USB) or adding (LSB) quadrature branches"
                equation={`s_comb(t) = I(t) ${params.sideband === 'USB' ? '−' : '+'} Q(t)`}
                parameterChips={[
                  { label: 'Sideband', value: params.sideband },
                  { label: 'Supp', value: `${sim.metrics.sidebandSuppressionDb.toFixed(1)} dB` },
                ]}
                tSec={sim.t}
                inputWave={sim.inPhaseBranch}
                outputWave={sim.preOutputSsbSignal}
                inputLabel="I(t) Branch"
                outputLabel={`I ${params.sideband === 'USB' ? '−' : '+'} Q`}
                inputSpectrum={sim.spectrumInPhaseBranch}
                outputSpectrum={sim.spectrumPreOutputSsb}
                spectrumMaxHz={txBlockMaxHz}
                inputStats={sim.txStats.inPhaseBranch}
                outputStats={sim.txStats.preOutputSsb}
              />
              <ExpandableDspBlock
                key={`tx7p-${expandAllBlocks}`}
                defaultExpanded={expandAllBlocks}
                stepLabel="TX-7"
                title={`Final SSB-${params.sideband} Output Stage (Pure Suppressed Carrier)`}
                subtitle="Applies output gain G_out with complete carrier suppression"
                equation={`s_tx(t) = G_out · s_comb(t)`}
                parameterChips={[
                  { label: 'G_out', value: (params.outputGain ?? 1).toFixed(2) },
                  { label: 'P_tx', value: fmtPower(sim.metrics.measuredSsbPowerW) },
                ]}
                tSec={sim.t}
                inputWave={sim.preOutputSsbSignal}
                outputWave={sim.transmitted}
                inputLabel="Combiner Out"
                outputLabel="Final s_tx(t)"
                inputSpectrum={sim.spectrumPreOutputSsb}
                outputSpectrum={sim.spectrumTransmitted}
                spectrumMaxHz={txBlockMaxHz}
                inputStats={sim.txStats.preOutputSsb}
                outputStats={sim.txStats.transmitted}
              />
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function SsbChannelStagePanel({
  params,
  sim,
}: {
  params: SsbScParams;
  sim: SsbScResult;
}) {
  const [expandAll, setExpandAll] = useState(false);
  const fc = sim.metrics.carrierFrequencyHz;
  const W = sim.metrics.messageBandwidthHz;
  const fs = sim.metrics.sampleRateHz;
  const cd = sim.channelDetail;
  const specMaxHz = Math.min(fs * 0.48, fc + Math.max(W * 2.4, 2400));
  const specMinHz = Math.max(0, fc - Math.max(W * 2.4, 2400));

  return (
    <div className="space-y-4">
      <ChannelAnalysisPanel
        title={`Stage 2 — SSB-${params.sideband} Communication Channel (Gain, Bandwidth, Phase/Drift & Multi-Noise)`}
        channelMode={params.channelMode ?? 'impaired'}
        t={sim.t}
        transmitted={sim.transmitted}
        received={sim.received}
        noise={sim.noise}
        channelFreqsHz={sim.channelFreqsHz}
        channelResponseMag={sim.channelResponseMag}
        spectrumTx={sim.spectrumTransmitted}
        spectrumRx={sim.spectrumReceived}
        minSpectrumFreqHz={specMinHz}
        maxSpectrumFreqHz={specMaxHz}
        txPowerW={cd.transmittedPowerW}
        rxPowerW={sim.metrics.receivedPowerW}
        noisePowerW={cd.noisePowerW}
        measuredSnrDb={cd.measuredSnrDb}
        effectiveBandwidthHz={cd.effectiveBandwidthHz}
        effectiveGain={cd.effectiveGain}
        phaseDistortionDeg={cd.phaseDistortionDeg}
        freqOffsetHz={params.channelFreqOffsetHz ?? 0}
        hasFreqSelective={cd.hasFreqSelective}
        thermalNoise={cd.thermalNoise}
        awgnNoise={cd.awgnNoise}
        impulseNoise={cd.impulseNoise}
        narrowbandNoise={cd.narrowbandInterference}
        inputSnrDb={cd.inputSnrDb}
        outputSnrDb={cd.outputSnrDb}
        thermalTheoreticalPowerW={cd.thermalTheoreticalPowerW}
        thermalNoisePowerDbm={cd.thermalNoisePowerDbm}
        thermalNoisePowerW={cd.thermalNoisePowerW}
        awgnPowerW={cd.awgnPowerW}
        impulsePowerW={cd.impulsePowerW}
        interferencePowerW={cd.interferencePowerW}
      />

      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-blue-600 dark:text-sky-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
              Sequential Channel Impairment Stages (CH-A → CH-G)
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setExpandAll((v) => !v)}
            className="flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B]"
          >
            {expandAll ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {expandAll ? 'Collapse All Stages' : 'Expand All Stages'}
          </button>
        </div>

        <div className="space-y-2.5">
          <ExpandableDspBlock
            key={`cha-${expandAll}`}
            defaultExpanded={expandAll}
            stepLabel="CH-A"
            title="Channel Gain / Attenuation"
            subtitle="Path propagation gain or attenuation factor g"
            equation={`y_A(t) = g · s_tx(t),   g = ${cd.effectiveGain.toFixed(3)}`}
            tSec={sim.t}
            inputWave={sim.transmitted}
            outputWave={cd.afterGainSignal}
            inputLabel="TX s(t)"
            outputLabel="After Gain"
            inputSpectrum={sim.channelSpectra.input}
            outputSpectrum={sim.channelSpectra.afterGain}
            spectrumMaxHz={specMaxHz}
            inputStats={sim.channelStats.input}
            outputStats={sim.channelStats.afterGain}
          />
          <ExpandableDspBlock
            key={`chb-${expandAll}`}
            defaultExpanded={expandAll}
            stepLabel="CH-B"
            title="Band-Limiting & Frequency-Selective Response"
            subtitle="Passband filtering centered on active sideband plus tilt/multipath notch"
            equation={`B_eff = ${cd.effectiveBandwidthHz.toFixed(0)} Hz`}
            tSec={sim.t}
            inputWave={cd.afterGainSignal}
            outputWave={cd.afterBandwidthSignal}
            inputLabel="After Gain"
            outputLabel="After BW/FreqSel"
            inputSpectrum={sim.channelSpectra.afterGain}
            outputSpectrum={sim.channelSpectra.afterBandwidth}
            spectrumMaxHz={specMaxHz}
            inputStats={sim.channelStats.afterGain}
            outputStats={sim.channelStats.afterBandwidth}
          />
          <ExpandableDspBlock
            key={`chc-${expandAll}`}
            defaultExpanded={expandAll}
            stepLabel="CH-C"
            title="Phase Distortion & Carrier Frequency Drift"
            subtitle="Hilbert phase rotation Δθ_ch and passband Doppler/LO drift Δf_ch"
            equation={`Δθ_ch = ${cd.phaseDistortionDeg.toFixed(1)}°,  Δf_ch = ${(params.channelFreqOffsetHz ?? 0).toFixed(1)} Hz`}
            tSec={sim.t}
            inputWave={cd.afterBandwidthSignal}
            outputWave={cd.afterPhaseSignal}
            inputLabel="After BW"
            outputLabel="After Phase/Drift"
            inputSpectrum={sim.channelSpectra.afterBandwidth}
            outputSpectrum={sim.channelSpectra.afterPhase}
            spectrumMaxHz={specMaxHz}
            inputStats={sim.channelStats.afterBandwidth}
            outputStats={sim.channelStats.afterPhase}
          />
          <ExpandableDspBlock
            key={`chd-${expandAll}`}
            defaultExpanded={expandAll}
            stepLabel="CH-D"
            title="Additive White Gaussian Noise (AWGN)"
            subtitle="Zero-mean Gaussian channel noise calibrated by SNR or noise power"
            equation={`P_AWGN = ${fmtPower(cd.awgnPowerW)}`}
            tSec={sim.t}
            inputWave={cd.afterPhaseSignal}
            outputWave={cd.afterAwgnSignal}
            inputLabel="Clean Ch"
            outputLabel="+ AWGN"
            inputSpectrum={sim.channelSpectra.afterPhase}
            outputSpectrum={sim.channelSpectra.afterAwgn}
            spectrumMaxHz={specMaxHz}
            inputStats={sim.channelStats.afterPhase}
            outputStats={sim.channelStats.afterAwgn}
          />
          <ExpandableDspBlock
            key={`che-${expandAll}`}
            defaultExpanded={expandAll}
            stepLabel="CH-E"
            title="Thermal Noise (k·T·B)"
            subtitle="Physical receiver front-end thermal noise floor"
            equation={`N_th = k·T·B (${(params.temperatureK ?? 290).toFixed(0)} K, ${(params.noiseBandwidthHz ?? 4000).toFixed(0)} Hz)`}
            tSec={sim.t}
            inputWave={cd.afterAwgnSignal}
            outputWave={cd.afterThermalSignal}
            inputLabel="+ AWGN"
            outputLabel="+ Thermal"
            inputSpectrum={sim.channelSpectra.afterAwgn}
            outputSpectrum={sim.channelSpectra.afterThermal}
            spectrumMaxHz={specMaxHz}
            inputStats={sim.channelStats.afterAwgn}
            outputStats={sim.channelStats.afterThermal}
          />
          <ExpandableDspBlock
            key={`chf-${expandAll}`}
            defaultExpanded={expandAll}
            stepLabel="CH-F"
            title="Impulse Noise"
            subtitle="Burst transient spikes modeled by arrival rate and pulse width"
            equation={`P_imp = ${fmtPower(cd.impulsePowerW)}`}
            tSec={sim.t}
            inputWave={cd.afterThermalSignal}
            outputWave={cd.afterImpulseSignal}
            inputLabel="+ Thermal"
            outputLabel="+ Impulse"
            inputSpectrum={sim.channelSpectra.afterThermal}
            outputSpectrum={sim.channelSpectra.afterImpulse}
            spectrumMaxHz={specMaxHz}
            inputStats={sim.channelStats.afterThermal}
            outputStats={sim.channelStats.afterImpulse}
          />
          <ExpandableDspBlock
            key={`chg-${expandAll}`}
            defaultExpanded={expandAll}
            stepLabel="CH-G"
            title="Narrowband RF Interference"
            subtitle="Co-channel / adjacent continuous-wave interferer producing final r(t)"
            equation={`f_int = ${(params.narrowbandFreqHz ?? fc + 400).toFixed(0)} Hz,  P_int = ${fmtPower(cd.interferencePowerW)}`}
            tSec={sim.t}
            inputWave={cd.afterImpulseSignal}
            outputWave={cd.afterInterferenceSignal}
            inputLabel="+ Impulse"
            outputLabel="RX r(t)"
            inputSpectrum={sim.channelSpectra.afterImpulse}
            outputSpectrum={sim.channelSpectra.afterInterference}
            spectrumMaxHz={specMaxHz}
            inputStats={sim.channelStats.afterImpulse}
            outputStats={sim.channelStats.afterInterference}
          />
        </div>
      </div>
    </div>
  );
}

export function SsbCoherentReceiverPanel({
  params,
  sim,
  inputSource,
  audioData,
  audioOrigUrl,
  audioRecUrl,
  fullAudioResult,
  fullAudioProgress,
  fullAudioError,
  videoFrames,
  fullVideoResult,
  fullVideoProgress,
  fullVideoError,
  selectedFrameIdx,
  onFrameIdxChange,
  extractionMode,
  scanPosition,
  roiX,
  roiY,
  roiRadius,
  videoComponent,
  videoRecAudioUrl,
}: {
  params: SsbScParams;
  sim: SsbScResult;
  inputSource: 'math' | 'audio' | 'video';
  audioData: MultiChannelAudioData;
  audioOrigUrl: string | null;
  audioRecUrl: string | null;
  fullAudioResult: FullAudioSuperhetResult | null;
  fullAudioProgress: { pct: number; detail: string } | null;
  fullAudioError: string | null;
  videoFrames: ExtractedVideoFrameData[];
  fullVideoResult: FullVideoSuperhetResult | null;
  fullVideoProgress: { pct: number; detail: string } | null;
  fullVideoError: string | null;
  selectedFrameIdx: number;
  onFrameIdxChange: (idx: number) => void;
  extractionMode: VideoExtractionMode;
  scanPosition: number;
  roiX: number;
  roiY: number;
  roiRadius: number;
  videoComponent: VideoComponentChoice;
  videoRecAudioUrl: string | null;
}) {
  const [expandBlocks, setExpandBlocks] = useState(false);
  const fc = sim.metrics.carrierFrequencyHz;
  const W = sim.metrics.messageBandwidthHz;
  const fs = sim.metrics.sampleRateHz;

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
          sim.coherentErrorWaveform,
        ],
        1200
      ),
    [
      sim.t,
      sim.received,
      sim.productOutput,
      sim.lpfOutput,
      sim.recoveredMessage,
      sim.message,
      sim.coherentErrorWaveform,
    ]
  );

  const zoomLoN = Math.min(sim.t.length, Math.max(200, Math.round(fs * 0.004)));
  const loZoom = useMemo(
    () =>
      decimateMulti(
        sim.t.subarray(0, zoomLoN),
        [sim.received.subarray(0, zoomLoN), sim.localOscillator.subarray(0, zoomLoN)],
        900
      ),
    [sim.t, sim.received, sim.localOscillator, zoomLoN]
  );

  const specBbMax = Math.min(fs * 0.45, Math.max(W * 2.5, params.lpfCutoffHz * 1.4, 2400));
  const specMixMax = Math.min(fs * 0.48, 2 * fc + W * 1.8);
  const recSpec = sliceSpec(sim.spectrumRecovered.freqsSingle, sim.spectrumRecovered.ampSingle, specBbMax, 0);
  const msgSpec = sliceSpec(sim.spectrumMessage.freqsSingle, sim.spectrumMessage.ampSingle, specBbMax, 0);
  const mixSpec = sliceSpec(sim.spectrumProduct.freqsSingle, sim.spectrumProduct.ampSingle, specMixMax, 0);

  return (
    <div className="space-y-4">
      {inputSource === 'audio' && (
        <>
          <FullAudioPlayersCard
            audioData={audioData}
            origUrl={audioOrigUrl}
            recUrl={audioRecUrl}
            fullResult={fullAudioResult}
            progress={fullAudioProgress}
            error={fullAudioError}
          />
          <MultimediaPerformanceSection
            fullAudioResult={fullAudioResult}
            fullVideoResult={null}
            selectedFrameIdx={selectedFrameIdx}
          />
        </>
      )}

      {inputSource === 'video' && (
        <>
          <SynchronizedVideoComparisonPlayer
            frames={videoFrames}
            fullResult={fullVideoResult}
            progress={fullVideoProgress}
            error={fullVideoError}
            selectedFrameIdx={selectedFrameIdx}
            onFrameIdxChange={onFrameIdxChange}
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
        </>
      )}

      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-700 dark:text-emerald-300" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Stage 3A — Coherent Product Detector ({params.sideband} SSB-SC)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Received r(t) → Local Oscillator c_LO(t) → Product Mixer 2·G_mult·r(t)·c_LO(t) → Baseband LPF → Output Gain
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums">
            <span className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2 py-0.5 text-slate-700 dark:text-slate-300">
              f_LO = {((params.loFrequencyHz ?? fc) + params.loFreqOffsetHz).toFixed(1)} Hz
            </span>
            <span className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 px-2 py-0.5 text-emerald-800 dark:text-emerald-300">
              ρ = {sim.metrics.correlation.toFixed(4)}
            </span>
            <span className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2 py-0.5 text-slate-700 dark:text-slate-300">
              SNR_out = {sim.metrics.recoveredSnrDb.toFixed(1)} dB
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8 text-xs font-mono tabular-nums">
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Correlation (ρ)</div>
            <div className="mt-0.5 font-semibold text-emerald-700 dark:text-emerald-300">{sim.metrics.correlation.toFixed(4)}</div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">MSE / RMSE</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {sim.metrics.mseV2.toExponential(2)} / {sim.metrics.rmseV.toFixed(4)} V
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Recovered Amp</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {sim.metrics.recoveredPeakV.toFixed(2)} Vpk ({sim.metrics.recoveredRmsV.toFixed(2)} Vrms)
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Channel / Out SNR</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {Number.isFinite(sim.metrics.channelSnrDb) ? `${sim.metrics.channelSnrDb.toFixed(1)}` : '∞'} / {sim.metrics.recoveredSnrDb.toFixed(1)} dB
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Carrier / SB Supp</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {sim.metrics.carrierSuppressionDb.toFixed(1)} / {sim.metrics.sidebandSuppressionDb.toFixed(1)} dB
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Occupied BW</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">{sim.metrics.occupiedBandwidthHz.toFixed(0)} Hz</div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Shifted Tone 1</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">{sim.metrics.shiftedTone1Hz.toFixed(1)} Hz</div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Delay / Aligned ρ</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {sim.metrics.recoveryDelayMs.toFixed(2)} ms · {sim.metrics.alignedCorrelation.toFixed(3)}
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={255}
            data={[
              {
                x: loZoom.tMs,
                y: loZoom.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Received r(t)',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.5 },
              },
              {
                x: loZoom.tMs,
                y: loZoom.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Local Oscillator c_LO(t)',
                line: { color: SIGNAL_COLORS.localOscillator, width: 1.5, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'Received SSB Signal r(t) & Local Oscillator c_LO(t) (Zoomed)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={255}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Mixer Out 2·G_mult·r(t)·c_LO(t)',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.2 },
              },
              {
                x: fullView.tMs,
                y: fullView.cols[2],
                type: 'scatter',
                mode: 'lines',
                name: 'LPF Output',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.9 },
              },
            ]}
            layout={{
              title: { text: 'Product Mixer Output vs. Baseband Low-Pass Filter Output' },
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
                y: fullView.cols[4],
                type: 'scatter',
                mode: 'lines',
                name: 'Original Message m(t)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 2.0 },
              },
              {
                x: fullView.tMs,
                y: fullView.cols[3],
                type: 'scatter',
                mode: 'lines',
                name: 'Recovered m̂(t)',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'Original Message m(t) vs. Coherent Recovered m̂(t)' },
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
                x: msgSpec.f,
                y: msgSpec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Original |M(f)|',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.9 },
              },
              {
                x: recSpec.f,
                y: recSpec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Recovered |M̂(f)|',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'Baseband Spectrum Comparison (|M(f)| vs. |M̂(f)|)' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specBbMax] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={240}
            data={[
              {
                x: mixSpec.f,
                y: mixSpec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Product Mixer Spectrum',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.6 },
              },
            ]}
            layout={{
              title: { text: `Product Mixer Spectrum (Baseband + 2fc = ${2 * fc} Hz)` },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMixMax] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={240}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[5],
                type: 'scatter',
                mode: 'lines',
                name: 'Error e(t) = m̂(t) − m(t)',
                line: { color: SIGNAL_COLORS.noise, width: 1.5 },
                fill: 'tozeroy',
                fillcolor: SIGNAL_FILLS.noise,
              },
            ]}
            layout={{
              title: { text: `Demodulation Error Waveform e(t) [RMSE = ${sim.metrics.rmseV.toFixed(4)} V]` },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Error (V)' } },
            }}
          />
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-2.5 shadow-[var(--card-shadow)]">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
            Sequential Coherent Receiver Blocks (4 Stages)
          </span>
          <button
            type="button"
            onClick={() => setExpandBlocks((v) => !v)}
            className="flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B]"
          >
            {expandBlocks ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {expandBlocks ? 'Collapse Blocks' : 'Expand Blocks'}
          </button>
        </div>

        <ExpandableDspBlock
          key={`coh1-${expandBlocks}`}
          defaultExpanded={expandBlocks}
          stepLabel="COH-1"
          title="Received SSB-SC Signal & Local Oscillator"
          subtitle="Compares channel-impaired input r(t) against receiver local oscillator c_LO(t)"
          equation={`c_LO(t) = ${params.loAmplitude.toFixed(2)} cos(2π·${((params.loFrequencyHz ?? fc) + params.loFreqOffsetHz).toFixed(1)}t + ${((params.loPhaseDeg ?? 0) + params.loPhaseErrorDeg).toFixed(1)}°)`}
          tSec={sim.t}
          inputWave={sim.received}
          outputWave={sim.localOscillator}
          inputLabel="Received r(t)"
          outputLabel="Local Osc c_LO(t)"
          inputSpectrum={sim.spectrumReceived}
          outputSpectrum={sim.spectrumLo}
          spectrumMaxHz={Math.min(fs * 0.48, fc + Math.max(W * 2.5, 2500))}
          inputStats={sim.coherentStats.received}
          outputStats={sim.coherentStats.lo}
        />

        <ExpandableDspBlock
          key={`coh2-${expandBlocks}`}
          defaultExpanded={expandBlocks}
          stepLabel="COH-2"
          title="Coherent Product Multiplier"
          subtitle="Mixes received SSB signal with local oscillator to translate down to baseband + 2fc"
          equation={`v_mix(t) = 2 · G_mult · r(t) · c_LO(t),   G_mult = ${(params.rxMultiplierGain ?? 1).toFixed(2)}`}
          tSec={sim.t}
          inputWave={sim.received}
          outputWave={sim.productOutput}
          inputLabel="r(t)"
          outputLabel="Mixer Out"
          inputSpectrum={sim.spectrumReceived}
          outputSpectrum={sim.spectrumProduct}
          spectrumMaxHz={specMixMax}
          inputStats={sim.coherentStats.received}
          outputStats={sim.coherentStats.product}
        />

        <ExpandableDspBlock
          key={`coh3-${expandBlocks}`}
          defaultExpanded={expandBlocks}
          stepLabel="COH-3"
          title="Baseband Low-Pass Filter"
          subtitle="Rejects upper 2fc mixer image while passing recovered baseband spectrum"
          equation={`LPF(${params.lpfType}, order ${params.lpfOrder}, fc=${params.lpfCutoffHz} Hz)`}
          tSec={sim.t}
          inputWave={sim.productOutput}
          outputWave={sim.lpfOutput}
          inputLabel="Mixer Out"
          outputLabel="LPF Out"
          inputSpectrum={sim.spectrumProduct}
          outputSpectrum={sim.spectrumLpf}
          spectrumMaxHz={specMixMax}
          inputStats={sim.coherentStats.product}
          outputStats={sim.coherentStats.lpf}
        />

        <ExpandableDspBlock
          key={`coh4-${expandBlocks}`}
          defaultExpanded={expandBlocks}
          stepLabel="COH-4"
          title="AGC & Final Output Gain"
          subtitle="Normalizes channel attenuation and scales final recovered message m̂(t)"
          equation={`m̂(t) = G_rx_out · norm(v_LPF(t)),   G_rx_out = ${(params.rxOutputGain ?? 1).toFixed(2)}`}
          tSec={sim.t}
          inputWave={sim.lpfOutput}
          outputWave={sim.recoveredMessage}
          inputLabel="LPF Out"
          outputLabel="Recovered m̂(t)"
          inputSpectrum={sim.spectrumLpf}
          outputSpectrum={sim.spectrumRecovered}
          spectrumMaxHz={specBbMax}
          inputStats={sim.coherentStats.lpf}
          outputStats={sim.coherentStats.recovered}
        />
      </div>
    </div>
  );
}

export function SsbCarrierRecoveryPanel({
  params,
  sim,
}: {
  params: SsbScParams;
  sim: SsbScResult;
}) {
  const [expandBlocks, setExpandBlocks] = useState(false);
  const cr = sim.carrierRecoveryStage;
  const diag = cr.diagnostics;
  const fs = cr.fs;
  const W = sim.metrics.messageBandwidthHz;

  const fullView = useMemo(
    () =>
      decimateMulti(
        cr.t,
        [
          cr.receivedInput,
          cr.acquisitionStageOut,
          cr.phaseDetectorOut,
          cr.loopFilterOutHz,
          cr.ncoFreqHzTrace,
          cr.phaseErrorDegTrace,
          cr.recoveredMessage,
          cr.referenceMessage,
          cr.errorWaveform,
        ],
        1200
      ),
    [cr]
  );

  const tailStart = Math.max(0, cr.t.length - Math.max(120, Math.round(fs * 0.0035)));
  const carrierTailView = useMemo(
    () =>
      decimateMulti(
        cr.t.subarray(tailStart),
        [cr.recoveredCarrier.subarray(tailStart), cr.trueRxCarrier.subarray(tailStart)],
        700
      ),
    [cr.t, cr.recoveredCarrier, cr.trueRxCarrier, tailStart]
  );

  const targetFreqLine = useMemo(
    () => fullView.tMs.map(() => diag.targetRxCarrierFreqHz),
    [fullView.tMs, diag.targetRxCarrierFreqHz]
  );

  const specBbMax = Math.min(fs * 0.45, Math.max(W * 2.5, params.lpfCutoffHz * 1.4, 2400));
  const refMsgSpec = useMemo(
    () =>
      sliceSpec(
        sim.spectrumMessage.freqsSingle,
        sim.spectrumMessage.ampSingle,
        specBbMax,
        0
      ),
    [sim.spectrumMessage, specBbMax]
  );
  const crRecSpec = sliceSpec(
    cr.spectrumRecoveredMessage.freqsSingle,
    cr.spectrumRecoveredMessage.ampSingle,
    specBbMax,
    0
  );

  const lockBadge =
    diag.lockStatus === 'LOCKED'
      ? {
          cls: 'border-emerald-300 dark:border-emerald-400/40 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-900 dark:text-emerald-200',
          icon: <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-300" />,
          label: 'LOCKED — Blind Frequency & Phase Synchronized',
        }
      : diag.lockStatus === 'TRACKING'
        ? {
            cls: 'border-blue-300 dark:border-sky-400/40 bg-blue-50 dark:bg-sky-500/12 text-blue-900 dark:text-sky-200',
            icon: <Activity className="h-4 w-4 text-blue-700 dark:text-sky-300" />,
            label: 'TRACKING — Carrier Frequency Tracked (Phase Ambiguous / Residual Offset)',
          }
        : diag.lockStatus === 'ACQUIRING'
          ? {
              cls: 'border-amber-300 dark:border-amber-400/40 bg-amber-50 dark:bg-amber-500/12 text-amber-900 dark:text-amber-200',
              icon: <Lock className="h-4 w-4 text-amber-700 dark:text-amber-300" />,
              label: 'ACQUIRING — Blind Frequency / Phase Loop Converging',
            }
          : {
              cls: 'border-rose-300 dark:border-rose-400/40 bg-rose-50 dark:bg-rose-500/12 text-rose-900 dark:text-rose-200',
              icon: <Unlock className="h-4 w-4 text-rose-700 dark:text-rose-300" />,
              label: diag.blindObservable
                ? 'UNLOCKED — Outside Pull-In Range or Low SNR'
                : 'UNLOCKED — Blind Carrier Unobservable (Single-Tone Spectrum)',
            };

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Stage 3B — Blind SSB-SC Carrier Recovery Loop ({cr.mode === 'blind-analytic-hos' ? 'Analytic FLL + 4th-Order HOS PLL' : 'Analytic Spectral-Centroid FLL'})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {cr.mode === 'blind-analytic-hos'
                ? 'Received r(t) → Analytic Hilbert r+jH{r} → Spectral FLL + 4th-Order Kurtosis PD → PI Loop Filter → VCO/NCO (Feedback) → Coherent Detector'
                : 'Received r(t) → Analytic Hilbert r+jH{r} → Cross-Product Analytic FLL → PI Loop Filter → VCO/NCO (Feedback) → Coherent Detector'}
            </p>
          </div>
          <div className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold ${lockBadge.cls}`}>
            {lockBadge.icon}
            <span>{lockBadge.label}</span>
          </div>
        </div>

        <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3">
          <svg viewBox="0 0 760 148" className="w-full h-auto diagram-svg" role="img" aria-label="Blind SSB-SC Carrier Recovery Closed-Loop Block Diagram">
            {/* Forward Path to Coherent Detector */}
            <rect x="8" y="16" width="84" height="38" rx="5" fill="#fff" stroke="#cbd5e1" />
            <text x="50" y="34" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10">Received r(t)</text>
            <text x="50" y="47" textAnchor="middle" fill="#64748b" fontSize="8.5">{cr.stats.received.rmsV.toFixed(2)} Vrms</text>
            <line x1="92" y1="35" x2="145" y2="35" stroke="#475569" strokeWidth="1.5" />
            <line x1="118" y1="35" x2="118" y2="104" stroke="#475569" strokeWidth="1.5" />

            {/* Sync Multiplier */}
            <circle cx="164" cy="35" r="16" fill="#ecfdf5" stroke="#059669" strokeWidth="1.7" />
            <text x="164" y="40" textAnchor="middle" fill="#047857" fontWeight="700" fontSize="13">×</text>
            <line x1="180" y1="35" x2="235" y2="35" stroke="#475569" strokeWidth="1.5" />
            <rect x="237" y="16" width="110" height="38" rx="5" fill="#fff" stroke="#cbd5e1" />
            <text x="292" y="34" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10">Baseband LPF</text>
            <text x="292" y="47" textAnchor="middle" fill="#64748b" fontSize="8.5">fc={(params.crOutputCutoffHz ?? params.lpfCutoffHz).toFixed(0)} Hz</text>
            <line x1="347" y1="35" x2="405" y2="35" stroke="#475569" strokeWidth="1.5" />
            <rect x="407" y="16" width="118" height="38" rx="5" fill="#ecfdf5" stroke="#059669" />
            <text x="466" y="34" textAnchor="middle" fill="#065f46" fontWeight="600" fontSize="10">Recovered m̂_CR(t)</text>
            <text x="466" y="47" textAnchor="middle" fill="#047857" fontSize="8.5">ρ={cr.metrics.correlation.toFixed(3)} · SNR {cr.metrics.outputSnrDb.toFixed(1)}dB</text>

            {/* Feedback Blind FLL/HOS Branch */}
            <line x1="118" y1="104" x2="145" y2="104" stroke="#475569" strokeWidth="1.5" />
            <rect x="147" y="85" width="108" height="38" rx="5" fill="#fffbeb" stroke="#d97706" />
            <text x="201" y="102" textAnchor="middle" fill="#92400e" fontWeight="600" fontSize="9.5">
              Hilbert Analytic Stage
            </text>
            <text x="201" y="115" textAnchor="middle" fill="#b45309" fontSize="8.5">
              r(t) + jH&#123;r(t)&#125;
            </text>
            <line x1="255" y1="104" x2="282" y2="104" stroke="#475569" strokeWidth="1.5" />
            <rect x="284" y="85" width="106" height="38" rx="5" fill="#fff" stroke="#dc2626" />
            <text x="337" y="102" textAnchor="middle" fill="#991b1b" fontWeight="600" fontSize="9.5">
              {cr.mode === 'blind-analytic-hos' ? 'Blind FLL + HOS PD' : 'Analytic Cross-FLL'}
            </text>
            <text x="337" y="115" textAnchor="middle" fill="#dc2626" fontSize="8.5">Kd={(params.crPhaseDetectorGain ?? 1).toFixed(1)} · φe={diag.steadyStatePhaseErrDeg.toFixed(1)}°</text>
            <line x1="390" y1="104" x2="417" y2="104" stroke="#475569" strokeWidth="1.5" />
            <rect x="419" y="85" width="110" height="38" rx="5" fill="#fff" stroke="#4f46e5" />
            <text x="474" y="102" textAnchor="middle" fill="#3730a3" fontWeight="600" fontSize="9.5">PI Loop Filter</text>
            <text x="474" y="115" textAnchor="middle" fill="#4f46e5" fontSize="8.5">Kp={diag.kpUsed.toFixed(0)} Ki={diag.kiUsed.toFixed(0)}</text>
            <line x1="529" y1="104" x2="556" y2="104" stroke="#475569" strokeWidth="1.5" />
            <rect x="558" y="85" width="128" height="38" rx="5" fill="#f0fdfa" stroke="#0d9488" />
            <text x="622" y="102" textAnchor="middle" fill="#115e59" fontWeight="600" fontSize="9.5">VCO / NCO Carrier</text>
            <text x="622" y="115" textAnchor="middle" fill="#0d9488" fontSize="8.5">f̂={diag.estimatedFreqHz.toFixed(1)} Hz</text>

            {/* Feedback line back to PD & forward feed to Sync Mixer */}
            <path d="M 622 123 L 622 140 L 337 140 L 337 125" stroke="#0d9488" strokeWidth="1.6" fill="none" strokeDasharray="4,2" />
            <polygon points="333,128 337,122 341,128" fill="#0d9488" />
            <text x="480" y="137" textAnchor="middle" fill="#0f766e" fontSize="8.5" fontWeight="600">Closed-Loop Carrier Feedback cos/sin(θ_NCO)</text>
            <path d="M 622 85 L 622 66 L 164 66 L 164 53" stroke="#0d9488" strokeWidth="1.6" fill="none" />
            <polygon points="160,56 164,50 168,56" fill="#0d9488" />
          </svg>
        </div>

        <div className="flex items-start gap-2 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-3 py-2 text-xs text-slate-700 dark:text-slate-300">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
          <span>{diag.limitationNote}</span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-4 text-xs font-mono tabular-nums">
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Estimated / Target Carrier Freq</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {diag.estimatedFreqHz.toFixed(1)} / {diag.targetRxCarrierFreqHz.toFixed(1)} Hz
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Frequency Error (Δf)</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {diag.residualFreqErrHz >= 0 ? '+' : ''}
              {diag.residualFreqErrHz.toFixed(2)} Hz
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Estimated / True Carrier Phase</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {diag.estimatedPhaseDeg.toFixed(1)}° / {diag.trueRxPhaseDeg.toFixed(1)}°
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Phase Error / Jitter</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {diag.steadyStatePhaseErrDeg.toFixed(1)}° (±{diag.steadyStatePhaseStdDeg.toFixed(1)}°)
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Blind Obs / Harmonic Peaks / ΔK</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {diag.blindObservable ? 'Observable' : 'Ambiguous'} · {diag.harmonicPeaksCount} pk · {diag.hosContrast.toFixed(2)}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Lock Time / PI (Kp, Ki)</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {diag.lockTimeMs !== null ? `${diag.lockTimeMs.toFixed(1)} ms` : '—'} · {diag.kpUsed.toFixed(0)} / {diag.kiUsed.toFixed(0)}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Recovered Peak / RMSE</div>
            <div className="mt-0.5 font-semibold text-slate-900 dark:text-slate-100">
              {cr.stats.recoveredMessage.peakV.toFixed(3)} V · {cr.metrics.rmseV.toFixed(3)} V
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-2.5">
            <div className="text-[10px] font-sans text-slate-500 dark:text-slate-400">Recovered ρ / Output SNR</div>
            <div className="mt-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
              {cr.metrics.correlation.toFixed(4)} / {cr.metrics.outputSnrDb.toFixed(1)} dB
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={240}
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
              title: { text: '1. Received SSB Input r(t) to Carrier Recovery Loop' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={240}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Analytic Hilbert H{r(t)}',
                line: { color: '#d97706', width: 1.5 },
              },
            ]}
            layout={{
              title: { text: '2. Analytic Signal Quadrature Branch H{r(t)}' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={240}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[2],
                type: 'scatter',
                mode: 'lines',
                name: 'Phase/Freq Detector e(t)',
                line: { color: SIGNAL_COLORS.noise, width: 1.6 },
              },
            ]}
            layout={{
              title: { text: '3. Phase / Frequency Detector Error Output e(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Error Signal' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={240}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[3],
                type: 'scatter',
                mode: 'lines',
                name: 'Loop Filter Control Δf_ctrl(t)',
                line: { color: SIGNAL_COLORS.secondaryAccent, width: 1.75 },
              },
            ]}
            layout={{
              title: { text: '4. PI Loop Filter Output (Frequency Control Δf_ctrl)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Control Offset (Hz)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={250}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[4],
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
                name: `Target RX Carrier (${diag.targetRxCarrierFreqHz.toFixed(1)} Hz)`,
                line: { color: '#dc2626', width: 1.4, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '5. NCO Frequency Acquisition f_NCO(t) vs. Target RX Carrier' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Frequency (Hz)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={250}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[5],
                type: 'scatter',
                mode: 'lines',
                name: 'Phase Error φ_e(t) (deg)',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.9 },
              },
            ]}
            layout={{
              title: { text: '6. Carrier Phase Error Trajectory φ_e(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Phase Error (deg)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={255}
            data={[
              {
                x: carrierTailView.tMs,
                y: carrierTailView.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'True RX Carrier cos(θ_rx)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.8 },
              },
              {
                x: carrierTailView.tMs,
                y: carrierTailView.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Recovered Carrier cos(θ_NCO)',
                line: { color: SIGNAL_COLORS.localOscillator, width: 1.7, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '7. Steady-State Recovered Carrier vs. True RX Carrier (Zoomed)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={255}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[7],
                type: 'scatter',
                mode: 'lines',
                name: 'Original m(t)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.9 },
              },
              {
                x: fullView.tMs,
                y: fullView.cols[6],
                type: 'scatter',
                mode: 'lines',
                name: 'Synchronized Demodulated m̂_CR(t)',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '8. Synchronized Carrier-Recovered Output m̂_CR(t) vs. Original m(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={235}
            data={[
              {
                x: refMsgSpec.f,
                y: refMsgSpec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Original |M(f)|',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.8 },
              },
              {
                x: crRecSpec.f,
                y: crRecSpec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Carrier-Recovered |M̂_CR(f)|',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '9. Demodulated Baseband Spectrum vs. Original |M(f)|' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specBbMax] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={235}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[8],
                type: 'scatter',
                mode: 'lines',
                name: 'Error e_CR(t)',
                line: { color: SIGNAL_COLORS.noise, width: 1.5 },
                fill: 'tozeroy',
                fillcolor: SIGNAL_FILLS.noise,
              },
            ]}
            layout={{
              title: { text: `10. Carrier Recovery Demodulation Error [RMSE = ${cr.metrics.rmseV.toFixed(4)} V]` },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Error (V)' } },
            }}
          />
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-2.5 shadow-[var(--card-shadow)]">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
            Carrier Recovery Loop Stage Inspection
          </span>
          <button
            type="button"
            onClick={() => setExpandBlocks((v) => !v)}
            className="flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B]"
          >
            {expandBlocks ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {expandBlocks ? 'Collapse Blocks' : 'Expand Blocks'}
          </button>
        </div>
        <ExpandableDspBlock
          key={`cr1-${expandBlocks}`}
          defaultExpanded={expandBlocks}
          stepLabel="CR-1"
          title="Analytic Signal Quadrature Stage (Hilbert)"
          subtitle="Forms analytic signal r(t) + jH{r(t)} with single-sided carrier spectrum"
          tSec={cr.t}
          inputWave={cr.receivedInput}
          outputWave={cr.acquisitionStageOut}
          inputLabel="r(t)"
          outputLabel="H{r(t)}"
          inputSpectrum={cr.spectrumReceived}
          outputSpectrum={cr.spectrumAcquisition}
          spectrumMaxHz={Math.min(fs * 0.48, sim.metrics.carrierFrequencyHz + W * 2)}
          inputStats={cr.stats.received}
          outputStats={cr.stats.acquisitionStage}
        />
        <ExpandableDspBlock
          key={`cr2-${expandBlocks}`}
          defaultExpanded={expandBlocks}
          stepLabel="CR-2"
          title={cr.mode === 'blind-analytic-hos' ? 'Blind FLL & 4th-Order HOS Phase Detector' : 'Blind Analytic Cross-Product Frequency Detector'}
          subtitle={`Tracks blind carrier frequency and phase error without pilot tone (Kd = ${(params.crPhaseDetectorGain ?? 1).toFixed(1)}×)`}
          tSec={cr.t}
          inputWave={cr.acquisitionStageOut}
          outputWave={cr.phaseDetectorOut}
          inputLabel="H{r(t)}"
          outputLabel="e_PD(t)"
          inputSpectrum={cr.spectrumAcquisition}
          outputSpectrum={cr.spectrumPhaseDetector}
          spectrumMaxHz={Math.min(fs * 0.48, sim.metrics.carrierFrequencyHz + W * 2)}
          inputStats={cr.stats.acquisitionStage}
          outputStats={cr.stats.phaseDetector}
        />
        <ExpandableDspBlock
          key={`cr3-${expandBlocks}`}
          defaultExpanded={expandBlocks}
          stepLabel="CR-3"
          title="PI Loop Filter & Frequency Control"
          subtitle={`Proportional-Integral loop filter (Kp=${diag.kpUsed.toFixed(1)}, Ki=${diag.kiUsed.toFixed(0)}, fn=${diag.fnHz.toFixed(1)} Hz)`}
          tSec={cr.t}
          inputWave={cr.phaseDetectorOut}
          outputWave={cr.loopFilterOutHz}
          inputLabel="e_PD(t)"
          outputLabel="Δf_ctrl(t) [Hz]"
          inputSpectrum={cr.spectrumPhaseDetector}
          outputSpectrum={cr.spectrumLoopFilter}
          spectrumMaxHz={specBbMax}
          inputStats={cr.stats.phaseDetector}
          outputStats={cr.stats.loopFilter}
        />
        <ExpandableDspBlock
          key={`cr4-${expandBlocks}`}
          defaultExpanded={expandBlocks}
          stepLabel="CR-4"
          title="VCO / NCO Recovered Carrier Oscillator"
          subtitle={`Synthesizes phase-tracked carrier f̂=${diag.estimatedFreqHz.toFixed(2)} Hz vs. target ${diag.targetRxCarrierFreqHz.toFixed(2)} Hz`}
          tSec={cr.t}
          inputWave={cr.trueRxCarrier}
          outputWave={cr.recoveredCarrier}
          inputLabel="True RX Carrier"
          outputLabel="Recovered cos(θ_NCO)"
          inputSpectrum={cr.spectrumReceived}
          outputSpectrum={cr.spectrumRecoveredCarrier}
          spectrumMaxHz={Math.min(fs * 0.48, sim.metrics.carrierFrequencyHz + W * 2)}
          inputStats={cr.stats.received}
          outputStats={cr.stats.recoveredCarrier}
        />
        <ExpandableDspBlock
          key={`cr5-${expandBlocks}`}
          defaultExpanded={expandBlocks}
          stepLabel="CR-5"
          title="Synchronized Coherent Mixer"
          subtitle="Multiplies received SSB signal r(t) by NCO recovered carrier 2·cos(θ_NCO)"
          tSec={cr.t}
          inputWave={cr.receivedInput}
          outputWave={cr.syncMultiplierOut}
          inputLabel="r(t)"
          outputLabel="v_sync(t)"
          inputSpectrum={cr.spectrumReceived}
          outputSpectrum={cr.spectrumSyncMultiplier}
          spectrumMaxHz={Math.min(fs * 0.48, sim.metrics.carrierFrequencyHz * 2.2 + W * 2)}
          inputStats={cr.stats.received}
          outputStats={cr.stats.syncMultiplier}
        />
        <ExpandableDspBlock
          key={`cr6-${expandBlocks}`}
          defaultExpanded={expandBlocks}
          stepLabel="CR-6"
          title="Baseband Low-Pass Filter & Output Gain"
          subtitle="Rejects 2fc image component and restores baseband amplitude via AGC/output scaling"
          tSec={cr.t}
          inputWave={cr.syncLpfOut}
          outputWave={cr.recoveredMessage}
          inputLabel="LPF Out"
          outputLabel="m̂_CR(t)"
          inputSpectrum={cr.spectrumSyncLpf}
          outputSpectrum={cr.spectrumRecoveredMessage}
          spectrumMaxHz={specBbMax}
          inputStats={cr.stats.syncLpf}
          outputStats={cr.stats.recoveredMessage}
        />
      </div>
    </div>
  );
}

export function SsbUsbLsbComparisonPanel({
  params,
  sim,
}: {
  params: SsbScParams;
  sim: SsbScResult;
}) {
  const fc = sim.metrics.carrierFrequencyHz;
  const W = sim.metrics.messageBandwidthHz;
  const fs = sim.metrics.sampleRateHz;
  const cmp = sim.usbVsLsbComparison;

  const specMax = Math.min(fs * 0.48, fc + Math.max(W * 2.2, 2400));
  const specMin = Math.max(0, fc - Math.max(W * 2.2, 2400));

  const dsbS = sliceSpec(sim.spectrumDsb.freqsSingle, sim.spectrumDsb.ampSingle, specMax, specMin);
  const usbS = sliceSpec(sim.spectrumUsb.freqsSingle, sim.spectrumUsb.ampSingle, specMax, specMin);
  const lsbS = sliceSpec(sim.spectrumLsb.freqsSingle, sim.spectrumLsb.ampSingle, specMax, specMin);

  const zoomN = Math.min(sim.t.length, Math.max(256, Math.round(fs * 0.008)));
  const rfZoom = useMemo(
    () =>
      decimateMulti(
        sim.t.subarray(0, zoomN),
        [sim.usbSignal.subarray(0, zoomN), sim.lsbSignal.subarray(0, zoomN)],
        900
      ),
    [sim.t, sim.usbSignal, sim.lsbSignal, zoomN]
  );

  const recFull = useMemo(
    () =>
      decimateMulti(
        sim.t,
        [sim.message, cmp.usb.recoveredMessage, cmp.lsb.recoveredMessage],
        1000
      ),
    [sim.t, sim.message, cmp.usb.recoveredMessage, cmp.lsb.recoveredMessage]
  );

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitCompare className="h-4 w-4 text-blue-600 dark:text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Stage 3C — USB vs. LSB Comparative Analysis (Identical TX, Channel &amp; RX Settings)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Active TX Sideband: <span className="font-semibold text-slate-900 dark:text-slate-100">{params.sideband}</span> · Both sidebands evaluated under identical gain, filter, noise, and LO error parameters
              </p>
            </div>
          </div>
          <span className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2.5 py-1 text-[11px] font-mono text-slate-700 dark:text-slate-300 tabular-nums">
            B_USB = B_LSB = {W.toFixed(0)} Hz vs B_DSB = {(2 * W).toFixed(0)} Hz (50% reduction)
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono tabular-nums">
            <thead className="border-b border-slate-200 dark:border-slate-700/60 text-[11px] font-sans uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-2 pr-4">Metric</th>
                <th className="py-2 pr-4 text-blue-800 dark:text-sky-300">USB (fc .. fc+W)</th>
                <th className="py-2 pr-4 text-emerald-800 dark:text-emerald-300">LSB (fc−W .. fc)</th>
                <th className="py-2">DSB-SC Reference</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50 text-slate-800 dark:text-slate-200">
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-600 dark:text-slate-400">Spectral Bandwidth</td>
                <td className="py-2 pr-4">{W.toFixed(1)} Hz (Meas: {cmp.usb.occupiedBandwidthHz.toFixed(1)} Hz)</td>
                <td className="py-2 pr-4">{W.toFixed(1)} Hz (Meas: {cmp.lsb.occupiedBandwidthHz.toFixed(1)} Hz)</td>
                <td className="py-2">{(2 * W).toFixed(1)} Hz (2× SSB)</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-600 dark:text-slate-400">Desired / Image Level</td>
                <td className="py-2 pr-4">{cmp.usb.desiredSidebandPeakV.toFixed(3)} / {cmp.usb.suppressedSidebandPeakV.toFixed(4)} V</td>
                <td className="py-2 pr-4">{cmp.lsb.desiredSidebandPeakV.toFixed(3)} / {cmp.lsb.suppressedSidebandPeakV.toFixed(4)} V</td>
                <td className="py-2">Symmetric USB &amp; LSB</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-600 dark:text-slate-400">Sideband / Carrier Suppression</td>
                <td className="py-2 pr-4">{cmp.usb.sidebandSuppressionDb.toFixed(2)} dB / {sim.metrics.carrierSuppressionDb.toFixed(1)} dB</td>
                <td className="py-2 pr-4">{cmp.lsb.sidebandSuppressionDb.toFixed(2)} dB / {sim.metrics.carrierSuppressionDb.toFixed(1)} dB</td>
                <td className="py-2">0.00 dB / {sim.metrics.carrierSuppressionDb.toFixed(1)} dB</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-600 dark:text-slate-400">Transmitted Mean Power</td>
                <td className="py-2 pr-4">{fmtPower(cmp.usb.measuredPowerW)}</td>
                <td className="py-2 pr-4">{fmtPower(cmp.lsb.measuredPowerW)}</td>
                <td className="py-2">{fmtPower(sim.metrics.theoreticalDsbPowerW)}</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-600 dark:text-slate-400">Recovered Correlation (ρ)</td>
                <td className="py-2 pr-4">{cmp.usb.correlation.toFixed(5)}</td>
                <td className="py-2 pr-4">{cmp.lsb.correlation.toFixed(5)}</td>
                <td className="py-2">—</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-600 dark:text-slate-400">Recovered MSE / RMSE</td>
                <td className="py-2 pr-4">{cmp.usb.mseV2.toExponential(2)} / {cmp.usb.rmseV.toFixed(4)} V</td>
                <td className="py-2 pr-4">{cmp.lsb.mseV2.toExponential(2)} / {cmp.lsb.rmseV.toFixed(4)} V</td>
                <td className="py-2">—</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-600 dark:text-slate-400">Recovered SNR / Delay</td>
                <td className="py-2 pr-4">{cmp.usb.outputSnrDb.toFixed(2)} dB · {cmp.usb.recoveryDelayMs.toFixed(2)} ms</td>
                <td className="py-2 pr-4">{cmp.lsb.outputSnrDb.toFixed(2)} dB · {cmp.lsb.recoveryDelayMs.toFixed(2)} ms</td>
                <td className="py-2">—</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-600 dark:text-slate-400">LO Offset Tone Shift (Δf={params.loFreqOffsetHz.toFixed(1)} Hz)</td>
                <td className="py-2 pr-4">|f_i − Δf| = {Math.abs(params.messageFrequency - params.loFreqOffsetHz).toFixed(1)} Hz</td>
                <td className="py-2 pr-4">|f_i + Δf| = {Math.abs(params.messageFrequency + params.loFreqOffsetHz).toFixed(1)} Hz</td>
                <td className="py-2">cos(2πΔft) beating</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={275}
            data={[
              {
                x: dsbS.f,
                y: dsbS.y,
                type: 'scatter',
                mode: 'lines',
                name: 'DSB-SC |S_DSB(f)|',
                line: { color: SIGNAL_COLORS.secondaryAccent, width: 1.4, dash: 'dot' },
              },
              {
                x: usbS.f,
                y: usbS.y,
                type: 'scatter',
                mode: 'lines',
                name: 'USB |S_USB(f)|',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.0 },
              },
              {
                x: lsbS.f,
                y: lsbS.y,
                type: 'scatter',
                mode: 'lines',
                name: 'LSB |S_LSB(f)|',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.9, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'USB vs. LSB vs. DSB-SC RF Spectral Occupancy' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [specMin, specMax] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={275}
            data={[
              {
                x: rfZoom.tMs,
                y: rfZoom.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 's_USB(t)',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.6 },
              },
              {
                x: rfZoom.tMs,
                y: rfZoom.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 's_LSB(t)',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.5, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'Transmitted RF Waveforms: s_USB(t) vs. s_LSB(t) (Zoomed)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
        <PlotlyChart
          height={250}
          data={[
            {
              x: recFull.tMs,
              y: recFull.cols[0],
              type: 'scatter',
              mode: 'lines',
              name: 'Original m(t)',
              line: { color: SIGNAL_COLORS.originalMessage, width: 2.0 },
            },
            {
              x: recFull.tMs,
              y: recFull.cols[1],
              type: 'scatter',
              mode: 'lines',
              name: 'Recovered from USB',
              line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.7, dash: 'dash' },
            },
            {
              x: recFull.tMs,
              y: recFull.cols[2],
              type: 'scatter',
              mode: 'lines',
              name: 'Recovered from LSB',
              line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.7, dash: 'dot' },
            },
          ]}
          layout={{
            title: { text: 'Demodulated Baseband Comparison: Original m(t) vs. USB & LSB Recovered' },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          }}
        />
      </div>
    </div>
  );
}
