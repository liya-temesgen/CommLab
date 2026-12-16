import { useMemo, useState } from 'react';
import type { Data } from 'plotly.js';
import { Radio, Sliders } from 'lucide-react';
import { ControlSlider } from './ControlSlider';
import {
  FullAudioPlayersCard,
  SynchronizedVideoComparisonPlayer,
} from './MultimediaSuperhetPanel';
import { PlotlyChart } from './PlotlyChart';
import type {
  ExtractedVideoFrameData,
  MultiChannelAudioData,
  VideoComponentChoice,
  VideoExtractionMode,
} from '../dsp/mediaInputs';
import { SIGNAL_COLORS } from '../dsp/signalColors';
import type {
  FullAudioSuperhetResult,
  FullVideoSuperhetResult,
} from '../dsp/superhetMedia';
import type {
  SuperhetAmDetectorType,
  SuperhetFilterType,
  SuperhetInjectionMode,
  SuperhetParams,
  SuperhetSimulationResult,
} from '../dsp/superheterodyne';
import type { SpectrumResult } from '../dsp/types';

export type SuperhetStageId = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

interface StageMeta {
  id: SuperhetStageId;
  shortTitle: string;
  title: string;
  subtitle: string;
  equation: string;
}

const SUPERHET_STAGES: StageMeta[] = [
  {
    id: 1,
    shortTitle: 'RF Preselector',
    title: 'Stage 1 — RF Preselector Bandpass Filter',
    subtitle:
      'Rejects image frequency (f_image) and strong out-of-band interferers before the first nonlinear mixing stage.',
    equation: 'f_image = f_RF ± 2·f_IF   |   |H_RF(f)| centered at f_RF',
  },
  {
    id: 2,
    shortTitle: 'RF Amp (LNA)',
    title: 'Stage 2 — Low-Noise RF Amplifier (LNA)',
    subtitle:
      'Sets receiver sensitivity and dominates Friis cascaded noise figure by amplifying weak RF signals prior to mixer loss.',
    equation: 'F_total = F_1 + (F_2 − 1)/G_1 + (F_3 − 1)/(G_1 G_2) + …',
  },
  {
    id: 3,
    shortTitle: 'Local Oscillator',
    title: 'Stage 3 — Tunable Local Oscillator (LO)',
    subtitle:
      'Generates a pure sinusoidal mixing reference shifted by f_IF above (high-side) or below (low-side) the desired RF carrier.',
    equation: 'High-side: f_LO = f_RF + f_IF   |   Low-side: f_LO = f_RF − f_IF',
  },
  {
    id: 4,
    shortTitle: 'Mixer',
    title: 'Stage 4 — Frequency Mixer (RF × LO)',
    subtitle:
      'Translates the modulated RF carrier to a fixed Intermediate Frequency (f_IF = |f_RF − f_LO|) alongside a sum image at f_RF + f_LO.',
    equation: 'v_mix(t) = K_mix · v_LNA(t) · cos(2π f_LO t + φ_LO)  →  f_diff, f_sum',
  },
  {
    id: 5,
    shortTitle: 'IF Filter',
    title: 'Stage 5 — Fixed Intermediate Frequency (IF) Filter',
    subtitle:
      'Provides sharp adjacent-channel selectivity and removes the mixer sum product (f_RF + f_LO) at a fixed IF center frequency.',
    equation: 'f_IF = |f_RF − f_LO|   |   Passband [f_IF − B_IF/2, f_IF + B_IF/2]',
  },
  {
    id: 6,
    shortTitle: 'IF Amp + AGC',
    title: 'Stage 6 — IF Amplifier & Automatic Gain Control (AGC)',
    subtitle:
      'Supplies high stable IF gain and compensates channel path loss g so detector drive stays within linear operating limits.',
    equation: 'G_AGC = 1 / (g · G_RF · G_LNA · G_mix · G_IF)',
  },
  {
    id: 7,
    shortTitle: 'Detector',
    title: 'Stage 7 — AM Envelope / Coherent Product Detector',
    subtitle:
      'Extracts the baseband message from the IF carrier via Diode-RC/analytic envelope tracking or synchronous IF multiplication.',
    equation: 'Envelope: |z_IF(t)| or Diode-RC τ   |   Coherent: v_IF(t)·2cos(2π f_IF t + Δφ)',
  },
  {
    id: 8,
    shortTitle: 'Baseband LPF',
    title: 'Stage 8 — Baseband Low-Pass Reconstruction Filter',
    subtitle:
      'Eliminates residual 2·f_IF carrier products and out-of-band noise above message cutoff W.',
    equation: 'm̂_BB(t) = LPF_{B_BB}{ v_det(t) }',
  },
  {
    id: 9,
    shortTitle: 'Audio Amp / Out',
    title: 'Stage 9 — Audio Amplifier & Recovered Output Stage',
    subtitle:
      'Applies final adjustable output stage gain (dB) to deliver the recovered waveform, audio playback, or reconstructed video frames.',
    equation: 'y_out(t) = 10^(G_audio,dB / 20) · m̂_BB(t)',
  },
];

function decimateIndices(length: number, maxPoints = 1300): number[] {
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

function sliceSpectrum(
  spec: SpectrumResult | undefined,
  fMin: number,
  fMax: number,
  maxPoints = 1100
): { f: number[]; a: number[] } {
  if (!spec) return { f: [], a: [] };
  const f: number[] = [];
  const a: number[] = [];
  const N = Math.min(spec.freqsSingle.length, spec.ampSingle.length);
  const stride = N > maxPoints ? Math.ceil(N / maxPoints) : 1;
  for (let i = 0; i < N; i += stride) {
    const fv = spec.freqsSingle[i];
    if (fv >= fMin && fv <= fMax) {
      f.push(fv);
      a.push(spec.ampSingle[i]);
    }
  }
  return { f, a };
}

export interface AmSuperhetReceiverPanelProps {
  params: SuperhetParams;
  onChange: (next: SuperhetParams) => void;
  result: SuperhetSimulationResult;
  inputSource: 'math' | 'audio' | 'video';
  audioData?: MultiChannelAudioData;
  origAudioUrl?: string | null;
  recAudioUrl?: string | null;
  fullAudioResult?: FullAudioSuperhetResult | null;
  fullAudioProgress?: { pct: number; detail: string } | null;
  fullAudioError?: string | null;
  videoFrames?: ExtractedVideoFrameData[];
  selectedFrameIdx?: number;
  onFrameIdxChange?: (idx: number) => void;
  extractionMode?: VideoExtractionMode;
  scanPosition?: number;
  roiX?: number;
  roiY?: number;
  roiRadius?: number;
  videoComponent?: VideoComponentChoice;
  fullVideoResult?: FullVideoSuperhetResult | null;
  fullVideoProgress?: { pct: number; detail: string } | null;
  fullVideoError?: string | null;
  videoRecAudioUrl?: string | null;
}

export function AmSuperhetReceiverPanel({
  params,
  onChange,
  result,
  inputSource,
  audioData,
  origAudioUrl = null,
  recAudioUrl = null,
  fullAudioResult = null,
  fullAudioProgress = null,
  fullAudioError = null,
  videoFrames = [],
  selectedFrameIdx = 0,
  onFrameIdxChange,
  extractionMode = 'horizontal',
  scanPosition = 60,
  roiX = 80,
  roiY = 80,
  roiRadius = 3,
  videoComponent = 'luminance',
  fullVideoResult = null,
  fullVideoProgress = null,
  fullVideoError = null,
  videoRecAudioUrl = null,
}: AmSuperhetReceiverPanelProps) {
  const [selectedStage, setSelectedStage] = useState<SuperhetStageId>(4);
  const isAudio = inputSource === 'audio';
  const m = result.metrics;

  const patch = (partial: Partial<SuperhetParams>) => {
    onChange({ ...params, ...partial });
  };

  const rfMin = isAudio ? 2000 : 80;
  const rfMax = isAudio ? 24000 : 1200;
  const rfStep = isAudio ? 250 : 10;
  const ifMin = isAudio ? 500 : 20;
  const ifMax = isAudio ? 9000 : 400;
  const ifStep = isAudio ? 100 : 5;
  const bwStep = isAudio ? 100 : 5;
  const lpfMin = isAudio ? 200 : 10;
  const lpfMax = isAudio ? 6000 : 400;
  const lpfStep = isAudio ? 100 : 5;

  const activeMeta =
    SUPERHET_STAGES.find((s) => s.id === selectedStage) ?? SUPERHET_STAGES[0];

  const { stageInLabel, stageOutLabel, stageInWave, stageOutWave, specIn, specOut, specFMax } =
    useMemo(() => {
      const N = result.t.length;
      const zeros = new Array<number>(N).fill(0);
      const specRfUpper = Math.min(
        m.fsUsedHz * 0.49,
        Math.max(m.rfFreqHz, m.loActualFreqHz, m.imageFreqHz, m.adjacentFreqHz) * 1.3
      );
      const specMixUpper = Math.min(m.fsUsedHz * 0.49, Math.max(m.sumFreqHz * 1.15, m.ifActualFreqHz * 3));
      const specBbUpper = Math.min(m.fsUsedHz * 0.49, Math.max(params.basebandLpfCutoffHz * 4, m.ifActualFreqHz * 2.2));

      switch (selectedStage) {
        case 1:
          return {
            stageInLabel: 'RX Antenna r(t)',
            stageOutLabel: 'RF Preselector Out',
            stageInWave: result.channelOutput,
            stageOutWave: result.rfPreselectorOut,
            specIn: result.spectrumChannelRx,
            specOut: result.spectrumRfOut,
            specFMax: specRfUpper,
          };
        case 2:
          return {
            stageInLabel: 'RF Preselector Out',
            stageOutLabel: 'LNA Out',
            stageInWave: result.rfPreselectorOut,
            stageOutWave: result.lnaOut,
            specIn: result.spectrumRfOut,
            specOut: result.spectrumLnaOut ?? result.spectrumRfOut,
            specFMax: specRfUpper,
          };
        case 3:
          return {
            stageInLabel: 'LNA RF Carrier Input',
            stageOutLabel: `LO Reference (${m.loActualFreqHz.toFixed(1)} Hz)`,
            stageInWave: result.lnaOut,
            stageOutWave: result.loSignal,
            specIn: result.spectrumLnaOut ?? result.spectrumRfOut,
            specOut: result.spectrumLo,
            specFMax: specRfUpper,
          };
        case 4:
          return {
            stageInLabel: 'LNA RF Signal',
            stageOutLabel: 'Mixer Output (IF + Sum)',
            stageInWave: result.lnaOut,
            stageOutWave: result.mixerOut,
            specIn: result.spectrumLnaOut ?? result.spectrumRfOut,
            specOut: result.spectrumMixerOut,
            specFMax: specMixUpper,
          };
        case 5:
          return {
            stageInLabel: 'Mixer Output',
            stageOutLabel: `IF Filter Out (${params.ifCenterFreqHz.toFixed(0)} Hz)`,
            stageInWave: result.mixerOut,
            stageOutWave: result.ifFilterOut,
            specIn: result.spectrumMixerOut,
            specOut: result.spectrumIfFiltered,
            specFMax: specMixUpper,
          };
        case 6:
          return {
            stageInLabel: 'IF Filter Out',
            stageOutLabel: 'IF Amp Out',
            stageInWave: result.ifFilterOut,
            stageOutWave: result.ifAmpOut,
            specIn: result.spectrumIfFiltered,
            specOut: result.spectrumIfAmpOut ?? result.spectrumIfFiltered,
            specFMax: Math.min(m.fsUsedHz * 0.49, Math.max(m.ifTargetFreqHz * 3, 200)),
          };
        case 7:
          return {
            stageInLabel: 'IF Amp Out',
            stageOutLabel: 'Detector Output',
            stageInWave: result.ifAmpOut,
            stageOutWave: result.detectorOut,
            specIn: result.spectrumIfAmpOut ?? result.spectrumIfFiltered,
            specOut: result.spectrumDetectorOut ?? result.spectrumRecovered,
            specFMax: Math.min(m.fsUsedHz * 0.49, Math.max(m.ifTargetFreqHz * 2.5, params.basebandLpfCutoffHz * 4)),
          };
        case 8:
          return {
            stageInLabel: 'Detector Output',
            stageOutLabel: 'Baseband LPF Out',
            stageInWave: result.detectorOut,
            stageOutWave: result.lpfOut ?? result.recoveredOutput,
            specIn: result.spectrumDetectorOut ?? result.spectrumRecovered,
            specOut: result.spectrumLpfOut ?? result.spectrumRecovered,
            specFMax: specBbUpper,
          };
        case 9:
        default:
          return {
            stageInLabel: 'Original TX Message m(t)',
            stageOutLabel: `Stage 9 Audio Out (${(params.audioAmpGainDb ?? 0).toFixed(1)} dB)`,
            stageInWave: result.originalMessage ?? zeros,
            stageOutWave: result.recoveredOutput,
            specIn: result.spectrumOrig,
            specOut: result.spectrumRecovered,
            specFMax: Math.min(m.fsUsedHz * 0.49, Math.max(params.basebandLpfCutoffHz * 3.5, 100)),
          };
      }
    }, [selectedStage, result, m, params.ifCenterFreqHz, params.basebandLpfCutoffHz, params.audioAmpGainDb]);

  const timePlotData = useMemo<Data[]>(() => {
    const N = Math.min(result.t.length, stageInWave.length, stageOutWave.length);
    const idxs = decimateIndices(N, 1200);
    const xT = idxs.map((i) => result.t[i]);
    return [
      {
        x: xT,
        y: idxs.map((i) => stageInWave[i]),
        type: 'scatter',
        mode: 'lines',
        name: stageInLabel,
        line: { color: SIGNAL_COLORS.originalMessage, width: 1.6 },
      },
      {
        x: xT,
        y: idxs.map((i) => stageOutWave[i]),
        type: 'scatter',
        mode: 'lines',
        name: stageOutLabel,
        line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8 },
      },
    ];
  }, [result.t, stageInWave, stageOutWave, stageInLabel, stageOutLabel]);

  const specPlotData = useMemo<Data[]>(() => {
    const sIn = sliceSpectrum(specIn, 0, specFMax);
    const sOut = sliceSpectrum(specOut, 0, specFMax);
    const traces: Data[] = [
      {
        x: sIn.f,
        y: sIn.a,
        type: 'scatter',
        mode: 'lines',
        name: `Input: ${stageInLabel}`,
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.5, dash: 'dot' },
      },
      {
        x: sOut.f,
        y: sOut.a,
        type: 'scatter',
        mode: 'lines',
        name: `Output: ${stageOutLabel}`,
        line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.9 },
      },
    ];

    // Overlay filter frequency response on Stage 1 (RF) or Stage 5 (IF)
    if (selectedStage === 1) {
      traces.push({
        x: result.rfResponseFreqsHz.filter((f) => f <= specFMax),
        y: result.rfResponseMag,
        type: 'scatter',
        mode: 'lines',
        name: '|H_RF(f)| Response',
        yaxis: 'y2',
        line: { color: SIGNAL_COLORS.filterResponse, width: 1.8 },
      });
    } else if (selectedStage === 5) {
      traces.push({
        x: result.ifResponseFreqsHz.filter((f) => f <= specFMax),
        y: result.ifResponseMag,
        type: 'scatter',
        mode: 'lines',
        name: '|H_IF(f)| Response',
        yaxis: 'y2',
        line: { color: SIGNAL_COLORS.filterResponse, width: 1.8 },
      });
    }

    return traces;
  }, [
    specIn,
    specOut,
    specFMax,
    stageInLabel,
    stageOutLabel,
    selectedStage,
    result.rfResponseFreqsHz,
    result.rfResponseMag,
    result.ifResponseFreqsHz,
    result.ifResponseMag,
  ]);

  const measuredStageGainDb = useMemo(() => {
    let pIn = 0;
    let pOut = 0;
    const len = Math.min(stageInWave.length, stageOutWave.length);
    for (let i = 0; i < len; i++) {
      pIn += stageInWave[i] * stageInWave[i];
      pOut += stageOutWave[i] * stageOutWave[i];
    }
    if (pIn <= 1e-18 || pOut <= 1e-18) return null;
    return 10 * Math.log10(pOut / pIn);
  }, [stageInWave, stageOutWave]);

  const freqMapData = useMemo<Data[]>(() => {
    const fMaxMap = Math.max(m.sumFreqHz * 1.08, m.imageFreqHz * 1.1, m.rfFreqHz * 1.5, 400);
    const tones = [
      { label: `IF (${m.ifActualFreqHz.toFixed(0)} Hz)`, f: m.ifActualFreqHz, h: 0.9, color: '#059669' },
      { label: `RF Desired (${m.rfFreqHz.toFixed(0)} Hz)`, f: m.rfFreqHz, h: 1.0, color: '#0284c7' },
      { label: `LO (${m.loActualFreqHz.toFixed(0)} Hz)`, f: m.loActualFreqHz, h: 0.95, color: '#7c3aed' },
      { label: `Image (${m.imageFreqHz.toFixed(0)} Hz)`, f: m.imageFreqHz, h: 0.72, color: '#dc2626' },
      { label: `Mixer Sum (${m.sumFreqHz.toFixed(0)} Hz)`, f: m.sumFreqHz, h: 0.55, color: '#ea580c' },
    ];
    const traces: Data[] = tones.map((t) => ({
      x: [t.f, t.f],
      y: [0, t.h],
      type: 'scatter',
      mode: 'lines+markers',
      name: t.label,
      line: { color: t.color, width: 2.5 },
      marker: { color: t.color, size: 7 },
    }));
    const rfPtsX: number[] = [];
    const rfPtsY: number[] = [];
    for (let i = 0; i < result.rfResponseFreqsHz.length; i++) {
      if (result.rfResponseFreqsHz[i] <= fMaxMap) {
        rfPtsX.push(result.rfResponseFreqsHz[i]);
        rfPtsY.push(result.rfResponseMag[i]);
      }
    }
    if (rfPtsX.length > 0) {
      traces.push({
        x: rfPtsX,
        y: rfPtsY,
        type: 'scatter',
        mode: 'lines',
        name: 'RF Preselector |H_RF(f)|',
        line: { color: '#0284c7', width: 1.5, dash: 'dot' },
      });
    }
    return traces;
  }, [m, result.rfResponseFreqsHz, result.rfResponseMag]);

  const loPhaseCurveData = useMemo<Data[]>(() => {
    const ph: number[] = [];
    const cosGain: number[] = [];
    const envGain: number[] = [];
    for (let deg = -180; deg <= 180; deg += 5) {
      ph.push(deg);
      cosGain.push(Math.cos((deg * Math.PI) / 180));
      envGain.push(1.0);
    }
    const curRad = (params.loPhaseDeg * Math.PI) / 180;
    const curY =
      params.amDetectorType === 'coherent' ? Math.cos(curRad) : 1.0;
    return [
      {
        x: ph,
        y: cosGain,
        type: 'scatter',
        mode: 'lines',
        name: 'Coherent Gain cos(Δφ)',
        line: { color: '#0284c7', width: 2.2 },
      },
      {
        x: ph,
        y: envGain,
        type: 'scatter',
        mode: 'lines',
        name: 'Envelope Detector Gain (Phase-Insensitive)',
        line: { color: '#059669', width: 1.6, dash: 'dash' },
      },
      {
        x: [-90, 90],
        y: [0, 0],
        type: 'scatter',
        mode: 'markers',
        name: 'Quadrature Null (±90°)',
        marker: { color: '#dc2626', size: 9, symbol: 'x' },
      },
      {
        x: [params.loPhaseDeg],
        y: [curY],
        type: 'scatter',
        mode: 'markers',
        name: `Active LO Δφ = ${params.loPhaseDeg}°`,
        marker: { color: '#7c3aed', size: 10 },
      },
    ];
  }, [params.loPhaseDeg, params.amDetectorType]);

  const renderStageControls = () => {
    switch (selectedStage) {
      case 1:
        return (
          <div className="space-y-3">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Bypass RF Preselector Filter</span>
              <input
                type="checkbox"
                checked={params.rfBypass}
                onChange={(e) => patch({ rfBypass: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
              />
            </label>
            <div className="grid grid-cols-3 gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
              {(['butterworth', 'chebyshev', 'ideal'] as SuperhetFilterType[]).map((ft) => (
                <button
                  key={ft}
                  type="button"
                  onClick={() => patch({ rfFilterType: ft })}
                  className={`rounded px-2 py-1 text-[11px] font-medium capitalize ${
                    params.rfFilterType === ft
                      ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {ft}
                </button>
              ))}
            </div>
            <ControlSlider
              label="RF Center Frequency"
              value={params.rfCenterFreqHz}
              min={rfMin}
              max={rfMax}
              step={rfStep}
              unit="Hz"
              decimals={0}
              onChange={(v) => patch({ rfCenterFreqHz: v })}
            />
            <ControlSlider
              label="RF Passband Bandwidth"
              value={params.rfBandwidthHz}
              min={isAudio ? 500 : 15}
              max={isAudio ? 16000 : 600}
              step={bwStep}
              unit="Hz"
              decimals={0}
              onChange={(v) => patch({ rfBandwidthHz: v })}
            />
            <ControlSlider
              label="RF Filter Order"
              value={params.rfFilterOrder}
              min={1}
              max={8}
              step={1}
              unit="pole"
              decimals={0}
              onChange={(v) => patch({ rfFilterOrder: v })}
            />
            <ControlSlider
              label="RF Preselector Passband Gain / Loss"
              value={params.rfPassGainDb ?? -0.8}
              min={-6}
              max={6}
              step={0.2}
              unit="dB"
              decimals={1}
              onChange={(v) => patch({ rfPassGainDb: v })}
            />
          </div>
        );
      case 2:
        return (
          <div className="space-y-3">
            <ControlSlider
              label="LNA Gain"
              value={params.lnaGainDb}
              min={0}
              max={30}
              step={0.5}
              unit="dB"
              decimals={1}
              onChange={(v) => patch({ lnaGainDb: v })}
            />
            <ControlSlider
              label="LNA Noise Figure (NF)"
              value={params.lnaNoiseFigureDb}
              min={0.5}
              max={12}
              step={0.5}
              unit="dB"
              decimals={1}
              onChange={(v) => patch({ lnaNoiseFigureDb: v })}
            />
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Enable Soft Nonlinearity (P1dB)</span>
              <input
                type="checkbox"
                checked={params.lnaCompressionEnabled}
                onChange={(e) => patch({ lnaCompressionEnabled: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
              />
            </label>
            {params.lnaCompressionEnabled && (
              <ControlSlider
                label="LNA P1dB Threshold"
                value={params.lnaP1dBV}
                min={0.5}
                max={12}
                step={0.5}
                unit="V"
                decimals={1}
                onChange={(v) => patch({ lnaP1dBV: v })}
              />
            )}
          </div>
        );
      case 3:
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
              {(['high-side', 'low-side'] as SuperhetInjectionMode[]).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => patch({ injectionMode: mode })}
                  className={`rounded px-2 py-1 text-[11px] font-medium ${
                    params.injectionMode === mode
                      ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {mode === 'high-side' ? 'High-Side (f_RF + f_IF)' : 'Low-Side (f_RF − f_IF)'}
                </button>
              ))}
            </div>
            <ControlSlider
              label="Target IF Frequency (f_IF)"
              value={params.ifTargetFreqHz}
              min={ifMin}
              max={ifMax}
              step={ifStep}
              unit="Hz"
              decimals={0}
              onChange={(v) => patch({ ifTargetFreqHz: v, ifCenterFreqHz: v })}
            />
            <ControlSlider
              label="LO Frequency Offset (Δf_LO)"
              value={params.loFreqOffsetHz}
              min={isAudio ? -500 : -30}
              max={isAudio ? 500 : 30}
              step={isAudio ? 10 : 1}
              unit="Hz"
              decimals={0}
              onChange={(v) => patch({ loFreqOffsetHz: v })}
            />
            <ControlSlider
              label="LO Drift Over Window"
              value={params.loDriftHz}
              min={isAudio ? -300 : -20}
              max={isAudio ? 300 : 20}
              step={isAudio ? 10 : 1}
              unit="Hz"
              decimals={0}
              onChange={(v) => patch({ loDriftHz: v })}
            />
            <ControlSlider
              label="LO Phase Error (Δφ_LO)"
              value={params.loPhaseDeg}
              min={-180}
              max={180}
              step={5}
              unit="deg"
              decimals={0}
              onChange={(v) => patch({ loPhaseDeg: v })}
            />
          </div>
        );
      case 4:
        return (
          <div className="space-y-3">
            <ControlSlider
              label="Mixer Conversion Gain"
              value={params.mixerConversionGainDb}
              min={-12}
              max={12}
              step={0.5}
              unit="dB"
              decimals={1}
              onChange={(v) => patch({ mixerConversionGainDb: v })}
            />
            <ControlSlider
              label="Mixer Noise Figure (NF)"
              value={params.mixerNoiseFigureDb}
              min={1}
              max={14}
              step={0.5}
              unit="dB"
              decimals={1}
              onChange={(v) => patch({ mixerNoiseFigureDb: v })}
            />
            <div className="space-y-2 border-t border-slate-100 dark:border-slate-700/50 pt-2">
              <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                <span>Inject Image Interferer ({m.imageFreqHz.toFixed(0)} Hz)</span>
                <input
                  type="checkbox"
                  checked={params.imageInterfererEnabled}
                  onChange={(e) => patch({ imageInterfererEnabled: e.target.checked })}
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                />
              </label>
              {params.imageInterfererEnabled && (
                <ControlSlider
                  label="Image Amplitude"
                  value={params.imageAmplitude}
                  min={0.1}
                  max={3.0}
                  step={0.1}
                  unit="V"
                  decimals={1}
                  onChange={(v) => patch({ imageAmplitude: v })}
                />
              )}
              <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                <span>Inject Adjacent Channel Signal</span>
                <input
                  type="checkbox"
                  checked={params.adjacentInterfererEnabled}
                  onChange={(e) => patch({ adjacentInterfererEnabled: e.target.checked })}
                  className="h-4 w-4 rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                />
              </label>
              {params.adjacentInterfererEnabled && (
                <>
                  <ControlSlider
                    label="Adjacent Offset"
                    value={params.adjacentOffsetHz}
                    min={isAudio ? 500 : 15}
                    max={isAudio ? 8000 : 250}
                    step={isAudio ? 100 : 5}
                    unit="Hz"
                    decimals={0}
                    onChange={(v) => patch({ adjacentOffsetHz: v })}
                  />
                  <ControlSlider
                    label="Adjacent Amplitude"
                    value={params.adjacentAmplitude}
                    min={0.1}
                    max={3.0}
                    step={0.1}
                    unit="V"
                    decimals={1}
                    onChange={(v) => patch({ adjacentAmplitude: v })}
                  />
                </>
              )}
            </div>
          </div>
        );
      case 5:
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
              {(['butterworth', 'chebyshev', 'ideal'] as SuperhetFilterType[]).map((ft) => (
                <button
                  key={ft}
                  type="button"
                  onClick={() => patch({ ifFilterType: ft })}
                  className={`rounded px-2 py-1 text-[11px] font-medium capitalize ${
                    params.ifFilterType === ft
                      ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {ft}
                </button>
              ))}
            </div>
            <ControlSlider
              label="IF Filter Center (f_IF)"
              value={params.ifCenterFreqHz}
              min={ifMin}
              max={ifMax}
              step={ifStep}
              unit="Hz"
              decimals={0}
              onChange={(v) => patch({ ifCenterFreqHz: v })}
            />
            <ControlSlider
              label="IF Bandwidth (B_IF)"
              value={params.ifBandwidthHz}
              min={isAudio ? 300 : 15}
              max={isAudio ? 12000 : 400}
              step={bwStep}
              unit="Hz"
              decimals={0}
              onChange={(v) => patch({ ifBandwidthHz: v })}
            />
            <ControlSlider
              label="IF Filter Order"
              value={params.ifFilterOrder}
              min={1}
              max={8}
              step={1}
              unit="pole"
              decimals={0}
              onChange={(v) => patch({ ifFilterOrder: v })}
            />
            <ControlSlider
              label="IF Passband Gain"
              value={params.ifPassbandGainDb}
              min={-6}
              max={12}
              step={0.5}
              unit="dB"
              decimals={1}
              onChange={(v) => patch({ ifPassbandGainDb: v })}
            />
          </div>
        );
      case 6:
        return (
          <div className="space-y-3">
            <ControlSlider
              label="IF Amplifier Gain"
              value={params.ifAmpGainDb}
              min={0}
              max={36}
              step={0.5}
              unit="dB"
              decimals={1}
              onChange={(v) => patch({ ifAmpGainDb: v })}
            />
            <ControlSlider
              label="IF Amplifier Noise Figure"
              value={params.ifAmpNoiseFigureDb}
              min={1}
              max={12}
              step={0.5}
              unit="dB"
              decimals={1}
              onChange={(v) => patch({ ifAmpNoiseFigureDb: v })}
            />
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Automatic Gain Control (AGC 1/g)</span>
              <input
                type="checkbox"
                checked={params.agcEnabled}
                onChange={(e) => patch({ agcEnabled: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
              <span>Enable IF Compression (P1dB)</span>
              <input
                type="checkbox"
                checked={params.ifAmpCompressionEnabled}
                onChange={(e) => patch({ ifAmpCompressionEnabled: e.target.checked })}
                className="h-4 w-4 rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
              />
            </label>
            {params.ifAmpCompressionEnabled && (
              <ControlSlider
                label="IF P1dB Threshold"
                value={params.ifAmpP1dBV}
                min={1}
                max={20}
                step={0.5}
                unit="V"
                decimals={1}
                onChange={(v) => patch({ ifAmpP1dBV: v })}
              />
            )}
          </div>
        );
      case 7:
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
              {(['envelope', 'coherent'] as SuperhetAmDetectorType[]).map((det) => (
                <button
                  key={det}
                  type="button"
                  onClick={() => patch({ amDetectorType: det })}
                  className={`rounded px-2 py-1 text-[11px] font-medium capitalize ${
                    params.amDetectorType === det
                      ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {det === 'envelope' ? 'Envelope Detector' : 'Coherent Product'}
                </button>
              ))}
            </div>
            {params.amDetectorType === 'envelope' && (
              <>
                <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                  <span>Use Diode-RC Peak Detector</span>
                  <input
                    type="checkbox"
                    checked={Boolean(params.useDiodeRcEnvelope)}
                    onChange={(e) => patch({ useDiodeRcEnvelope: e.target.checked })}
                    className="h-4 w-4 rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                  />
                </label>
                {params.useDiodeRcEnvelope && (
                  <ControlSlider
                    label="Diode RC Time Constant (τ)"
                    value={params.envelopeTauMs ?? 5}
                    min={isAudio ? 0.1 : 0.5}
                    max={isAudio ? 10 : 60}
                    step={isAudio ? 0.1 : 0.5}
                    unit="ms"
                    decimals={1}
                    onChange={(v) => patch({ envelopeTauMs: v })}
                  />
                )}
              </>
            )}
          </div>
        );
      case 8:
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
              {(['butterworth', 'chebyshev', 'ideal'] as SuperhetFilterType[]).map((ft) => (
                <button
                  key={ft}
                  type="button"
                  onClick={() => patch({ basebandLpfType: ft })}
                  className={`rounded px-2 py-1 text-[11px] font-medium capitalize ${
                    (params.basebandLpfType ?? 'butterworth') === ft
                      ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {ft}
                </button>
              ))}
            </div>
            <ControlSlider
              label="Baseband LPF Cutoff (f_c,BB)"
              value={params.basebandLpfCutoffHz}
              min={lpfMin}
              max={lpfMax}
              step={lpfStep}
              unit="Hz"
              decimals={0}
              onChange={(v) => patch({ basebandLpfCutoffHz: v })}
            />
            <ControlSlider
              label="Baseband LPF Order"
              value={params.basebandLpfOrder ?? 4}
              min={1}
              max={8}
              step={1}
              unit="pole"
              decimals={0}
              onChange={(v) => patch({ basebandLpfOrder: v })}
            />
          </div>
        );
      case 9:
      default:
        return (
          <div className="space-y-3">
            <ControlSlider
              label="Audio Output Amplifier Gain"
              value={params.audioAmpGainDb ?? 0}
              min={-20}
              max={20}
              step={0.5}
              unit="dB"
              decimals={1}
              helperText={`${Math.pow(10, (params.audioAmpGainDb ?? 0) / 20).toFixed(2)}× linear`}
              onChange={(v) => patch({ audioAmpGainDb: v })}
            />
            <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5 text-xs text-slate-600 dark:text-slate-400 space-y-1">
              <div className="font-semibold text-slate-800 dark:text-slate-200">End-to-End Receiver Readout</div>
              <div className="font-mono text-[11px] tabular-nums">
                Correlation ρ = {m.correlation.toFixed(4)} · Output SNR = {m.outputSnrDb.toFixed(2)} dB
              </div>
              <div className="font-mono text-[11px] tabular-nums">
                RMSE = {m.rmse.toFixed(4)} V · Friis NF = {m.cascadedNoiseFigureDb.toFixed(2)} dB
              </div>
            </div>
          </div>
        );
    }
  };

  return (
    <div className="space-y-5">
      {/* Full-Duration Audio or Full-Sequence Video Players inside Receiver */}
      {inputSource === 'audio' && audioData && (
        <FullAudioPlayersCard
          audioData={audioData}
          origUrl={origAudioUrl}
          recUrl={recAudioUrl}
          fullResult={fullAudioResult}
          progress={fullAudioProgress}
          error={fullAudioError}
        />
      )}

      {inputSource === 'video' && videoFrames.length > 0 && onFrameIdxChange && (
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
      )}

      {/* Interactive 9-Stage Superheterodyne Block Diagram */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-4 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-3">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-blue-600 dark:text-sky-400" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Interactive 9-Stage Superheterodyne AM Receiver
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Click any receiver stage below to inspect its time-domain signals, frequency spectrum,
                and stage-specific parameters.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2 py-0.5 text-slate-700 dark:text-slate-300">
              f_RF={m.rfFreqHz.toFixed(0)} Hz
            </span>
            <span className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2 py-0.5 text-slate-700 dark:text-slate-300">
              f_LO={m.loActualFreqHz.toFixed(0)} Hz
            </span>
            <span className="rounded border border-blue-200 dark:border-sky-400/30 bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 font-semibold text-blue-800 dark:text-sky-300">
              f_IF={m.ifActualFreqHz.toFixed(0)} Hz
            </span>
            <span className="rounded border border-amber-200 dark:border-amber-400/30 bg-amber-50 dark:bg-amber-500/12 px-2 py-0.5 text-amber-800 dark:text-amber-300">
              f_img={m.imageFreqHz.toFixed(0)} Hz
            </span>
            <span className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 px-2 py-0.5 font-semibold text-emerald-800 dark:text-emerald-300">
              Friis NF={m.cascadedNoiseFigureDb.toFixed(2)} dB
            </span>
          </div>
        </div>

        {/* Clickable 9-Stage Chain */}
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-9">
          {SUPERHET_STAGES.map((st) => {
            const active = st.id === selectedStage;
            return (
              <button
                key={st.id}
                type="button"
                onClick={() => setSelectedStage(st.id)}
                className={`flex flex-col items-start rounded-md border px-2.5 py-2 text-left transition ${
                  active
                    ? 'border-blue-600 dark:border-sky-400 bg-blue-50 dark:bg-sky-500/12 ring-1 ring-blue-600 dark:ring-sky-400'
                    : 'border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 hover:border-slate-300 dark:hover:border-slate-500/70 hover:bg-slate-100/70 dark:hover:bg-slate-800/80'
                }`}
              >
                <span
                  className={`font-mono text-[10px] font-bold ${
                    active ? 'text-blue-700 dark:text-sky-300' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  STAGE {st.id}
                </span>
                <span
                  className={`mt-0.5 text-[11px] font-semibold leading-tight ${
                    active ? 'text-blue-950 dark:text-sky-100' : 'text-slate-800 dark:text-slate-200'
                  }`}
                >
                  {st.shortTitle}
                </span>
              </button>
            );
          })}
        </div>

        {/* Active Stage Inspection Banner */}
        <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3.5 space-y-2">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{activeMeta.title}</h3>
              <p className="text-xs text-slate-600 dark:text-slate-400">{activeMeta.subtitle}</p>
            </div>
            <span className="rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-2.5 py-1 font-mono text-[11px] text-slate-700 dark:text-slate-300">
              {activeMeta.equation}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-2.5 pt-1 sm:grid-cols-6 font-mono text-[11px] tabular-nums">
            <div className="rounded bg-white dark:bg-[#131C2E] px-2.5 py-1.5 border border-slate-200 dark:border-slate-700/60">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Conv. Gain</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100">{m.conversionGainDb.toFixed(1)} dB</div>
            </div>
            <div className="rounded bg-white dark:bg-[#131C2E] px-2.5 py-1.5 border border-slate-200 dark:border-slate-700/60">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Stage ΔP (Meas.)</div>
              <div className="font-semibold text-blue-700 dark:text-sky-300">
                {measuredStageGainDb !== null
                  ? `${measuredStageGainDb >= 0 ? '+' : ''}${measuredStageGainDb.toFixed(2)} dB`
                  : '—'}
              </div>
            </div>
            <div className="rounded bg-white dark:bg-[#131C2E] px-2.5 py-1.5 border border-slate-200 dark:border-slate-700/60">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">RF Image Rej.</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100">{m.rfImageRejectionDb.toFixed(1)} dB</div>
            </div>
            <div className="rounded bg-white dark:bg-[#131C2E] px-2.5 py-1.5 border border-slate-200 dark:border-slate-700/60">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">IF Sum / Adj Rej.</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                {m.ifSumRejectionDb.toFixed(0)} / {m.ifAdjacentRejectionDb.toFixed(1)} dB
              </div>
            </div>
            <div className="rounded bg-white dark:bg-[#131C2E] px-2.5 py-1.5 border border-slate-200 dark:border-slate-700/60">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Sensitivity Floor</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100">{m.thermalSensitivityDbm.toFixed(1)} dBm</div>
            </div>
            <div className="rounded bg-white dark:bg-[#131C2E] px-2.5 py-1.5 border border-slate-200 dark:border-slate-700/60">
              <div className="text-[10px] text-slate-500 dark:text-slate-400">Output ρ / SNR</div>
              <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                {m.correlation.toFixed(3)} · {m.outputSnrDb.toFixed(1)} dB
              </div>
            </div>
          </div>
        </div>

        {/* Active Stage Controls + Live Stage Input/Output Plots */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
          <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50/50 dark:bg-[#162033]/60 p-3.5 xl:col-span-4 space-y-3">
            <div className="flex items-center gap-1.5 border-b border-slate-200 dark:border-slate-700/60 pb-2 text-xs font-semibold text-slate-800 dark:text-slate-200">
              <Sliders className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
              <span>Stage {selectedStage} Parameters</span>
            </div>
            {renderStageControls()}
          </div>

          <div className="space-y-4 xl:col-span-8">
            <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-2.5">
              <PlotlyChart
                height={265}
                data={timePlotData}
                layout={{
                  title: {
                    text: `Stage ${selectedStage} Time-Domain: ${stageInLabel} vs. ${stageOutLabel}`,
                  },
                  xaxis: { title: { text: 'Time (s)' } },
                  yaxis: { title: { text: 'Amplitude (V)' } },
                }}
              />
            </div>
            <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-2.5">
              <PlotlyChart
                height={275}
                data={specPlotData}
                layout={{
                  title: {
                    text: `Stage ${selectedStage} Frequency Spectrum: Input vs. Output`,
                  },
                  xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specFMax] },
                  yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
                  ...(selectedStage === 1 || selectedStage === 5
                    ? {
                        yaxis2: {
                          title: { text: '|H(f)| Gain' },
                          overlaying: 'y',
                          side: 'right',
                          rangemode: 'tozero',
                        },
                      }
                    : {}),
                }}
              />
            </div>
          </div>
        </div>

        {/* Interactive Frequency Conversion Diagram & LO Phase-Mismatch Sensitivity */}
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2 pt-2 border-t border-slate-100 dark:border-slate-700/50">
          <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-1.5">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              Frequency Conversion Map ({params.injectionMode === 'high-side' ? 'High-Side LO = RF + IF' : 'Low-Side LO = RF − IF'})
            </div>
            <PlotlyChart
              height={240}
              data={freqMapData}
              layout={{
                title: { text: `f_IF=${m.ifActualFreqHz.toFixed(0)}, f_RF=${m.rfFreqHz.toFixed(0)}, f_LO=${m.loActualFreqHz.toFixed(0)}, f_img=${m.imageFreqHz.toFixed(0)} Hz` },
                xaxis: { title: { text: 'Frequency (Hz)' }, rangemode: 'tozero' },
                yaxis: { title: { text: 'Normalized Marker / |H_RF|' }, range: [0, 1.15] },
              }}
            />
          </div>

          <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                LO Phase-Mismatch Sensitivity (Δφ_LO = {params.loPhaseDeg}°)
              </span>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {params.amDetectorType === 'coherent'
                  ? `cos(${params.loPhaseDeg}°) = ${Math.cos((params.loPhaseDeg * Math.PI) / 180).toFixed(3)}`
                  : 'Envelope Mode (Phase-Immune)'}
              </span>
            </div>
            <PlotlyChart
              height={240}
              data={loPhaseCurveData}
              layout={{
                title: { text: 'Coherent cos(Δφ) Scaling & Quadrature Null (±90°) vs. Envelope' },
                xaxis: { title: { text: 'LO Phase Offset Δφ (deg)' }, range: [-180, 180] },
                yaxis: { title: { text: 'Demodulator Amplitude Gain' }, range: [-1.15, 1.2] },
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
