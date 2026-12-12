import { zeroPhaseLowPass4th } from './audioTx';
import { computeSpectrum } from './fft';
import type { SpectrumResult, WindowType } from './types';

export type AmReconstructionMethod = 'sinc' | 'zoh' | 'linear';

export interface AmSamplingParams {
  fm: number; // Message frequency (Hz)
  fc: number; // Carrier frequency (Hz)
  fs: number; // Sampling frequency (Hz)
  ac: number; // Carrier amplitude (V)
  mu: number; // Modulation index (unitless)
  antiAliasingFilterEnabled?: boolean;
  reconstructionMethod?: AmReconstructionMethod;
  windowType?: WindowType;
}

export interface SpectralComponentInfo {
  id: 'lsb' | 'carrier' | 'usb';
  label: string;
  originalFreqHz: number;
  signedFreqHz: number;
  aliasedFreqHz: number;
  theoreticalAmpV: number;
  exceedsNyquistLimit: boolean;
  foldsBack: boolean;
}

export interface AmSamplingMetrics {
  fm: number;
  fc: number;
  fs: number;
  ac: number;
  mu: number;
  fMaxHz: number;
  nyquistSamplingFreqHz: number; // 2 * (fc + fm)
  nyquistLimitHz: number; // fs / 2
  samplingMarginHz: number; // fs - 2 * (fc + fm)
  isNyquistSatisfied: boolean; // fs > 2 * (fc + fm)
  isCriticalBoundary: boolean;
  oversamplingRatio: number; // fs / nyquistSamplingFreqHz
  bandwidthHz: number; // 2 * fm
  carrierPowerW: number;
  sidebandPowerW: number;
  totalPowerW: number;
  reconstructionRmseV: number;
  reconstructionCorrelation: number;
  reconstructionErrorPct: number;
  antiAliasingFilterEnabled: boolean;
  reconstructionMethod: AmReconstructionMethod;
  components: SpectralComponentInfo[];
  hasSpectralOverlap: boolean;
}

export interface AmSamplingResult {
  // High-resolution continuous reference over display window [0, viewDurationSec]
  tViewMs: Float64Array;
  messageView: Float64Array;
  amContinuousView: Float64Array;
  envelopeUpperView: Float64Array;
  envelopeLowerView: Float64Array;
  reconstructedView: Float64Array;

  // Actual discrete samples over display window [0, viewDurationSec]
  tSampledViewMs: Float64Array;
  amSampledView: Float64Array;

  // Spectra computed from actual continuous reference vs actual discrete samples
  spectrumOriginal: SpectrumResult;
  spectrumSampled: SpectrumResult;

  viewDurationSec: number;
  fftDurationSec: number;
  metrics: AmSamplingMetrics;
}

/**
 * Exact folding / alias frequency in [0, fs / 2] for a real-valued sinusoid
 * of frequency f sampled at rate fs.
 */
export function computeAliasFrequency(freqHz: number, fs: number): number {
  if (!Number.isFinite(freqHz) || !Number.isFinite(fs) || fs <= 0) {
    return 0;
  }
  const absF = Math.abs(freqHz);
  return Math.abs(absF - fs * Math.round(absF / fs));
}

function evaluateAmSample(
  tSec: number,
  ac: number,
  mu: number,
  fm: number,
  fc: number
): number {
  return ac * (1 + mu * Math.cos(2 * Math.PI * fm * tSec)) * Math.cos(2 * Math.PI * fc * tSec);
}

function interpSampleAtTime(
  signal: Float64Array,
  tStart: number,
  dt: number,
  tSec: number
): number {
  const pos = (tSec - tStart) / dt;
  if (pos <= 0) return signal[0];
  const maxIdx = signal.length - 1;
  if (pos >= maxIdx) return signal[maxIdx];
  const i0 = Math.floor(pos);
  const frac = pos - i0;
  return signal[i0] * (1 - frac) + signal[i0 + 1] * frac;
}

function correlationAndRmse(
  ref: Float64Array,
  est: Float64Array
): { rmse: number; correlation: number; errorPct: number } {
  const n = Math.min(ref.length, est.length);
  if (n <= 2) {
    return { rmse: 0, correlation: 1, errorPct: 0 };
  }

  let sumRef = 0;
  let sumEst = 0;
  let sumRefSq = 0;
  let sumErrSq = 0;

  for (let i = 0; i < n; i++) {
    const r = ref[i];
    const e = est[i];
    sumRef += r;
    sumEst += e;
    sumRefSq += r * r;
    const d = e - r;
    sumErrSq += d * d;
  }

  const meanRef = sumRef / n;
  const meanEst = sumEst / n;

  let cov = 0;
  let varRef = 0;
  let varEst = 0;
  for (let i = 0; i < n; i++) {
    const dr = ref[i] - meanRef;
    const de = est[i] - meanEst;
    cov += dr * de;
    varRef += dr * dr;
    varEst += de * de;
  }

  const denom = Math.sqrt(varRef * varEst);
  const correlation = denom > 1e-12 ? cov / denom : 0;
  const rmse = Math.sqrt(sumErrSq / n);
  const rmsRef = Math.sqrt(sumRefSq / n);
  const errorPct = rmsRef > 1e-9 ? (rmse / rmsRef) * 100 : 0;

  return { rmse, correlation, errorPct };
}

/**
 * Simulates direct sampling and reconstruction of a conventional AM waveform:
 *   s(t) = Ac * [1 + mu * cos(2*pi*fm*t)] * cos(2*pi*fc*t)
 *
 * Uses actual discrete sampling at fs, optional pre-sampling anti-aliasing LPF,
 * FFT spectral analysis of both continuous reference and sampled sequence,
 * and Whittaker-Shannon windowed-sinc (or ZOH / linear) reconstruction.
 */
export function simulateAmSamplingAndAliasing(
  rawParams: AmSamplingParams
): AmSamplingResult {
  const fm = Math.max(1, Number.isFinite(rawParams.fm) ? rawParams.fm : 25);
  const fc = Math.max(10, Number.isFinite(rawParams.fc) ? rawParams.fc : 400);
  const fs = Math.max(20, Number.isFinite(rawParams.fs) ? rawParams.fs : 1200);
  const ac = Math.max(0.1, Number.isFinite(rawParams.ac) ? rawParams.ac : 2.0);
  const mu = Math.max(0, Math.min(2.5, Number.isFinite(rawParams.mu) ? rawParams.mu : 0.6));
  const antiAliasingFilterEnabled = Boolean(rawParams.antiAliasingFilterEnabled);
  const reconstructionMethod: AmReconstructionMethod =
    rawParams.reconstructionMethod ?? 'sinc';
  const windowType: WindowType = rawParams.windowType ?? 'hann';

  const fMaxHz = fc + fm;
  const nyquistSamplingFreqHz = 2 * fMaxHz;
  const nyquistLimitHz = fs / 2;
  const samplingMarginHz = fs - nyquistSamplingFreqHz;
  const isNyquistSatisfied = fs > nyquistSamplingFreqHz;
  const isCriticalBoundary =
    Math.abs(samplingMarginHz) <= Math.max(15, 0.03 * nyquistSamplingFreqHz);
  const oversamplingRatio = fs / nyquistSamplingFreqHz;

  // Display window: ~2.5 message periods clamped to [35 ms, 110 ms]
  const viewDurationSec = Math.max(0.035, Math.min(0.11, 2.5 / Math.max(5, fm)));

  // Spectrum observation window: long enough to separate fc - fm, fc, fc + fm cleanly
  const fftDurationSec = Math.max(
    0.4,
    Math.min(1.0, Math.max(6 / Math.max(5, fm), 48 / fs))
  );

  // High-resolution continuous reference rate (always well above Nyquist of AM signal)
  const fRef = Math.min(
    64000,
    Math.max(16000, Math.ceil((16 * fMaxHz) / 1000) * 1000)
  );
  const dtRef = 1 / fRef;

  // 1. Continuous-time reference for spectrum (length nRefSpec)
  const nRefSpec = Math.max(1024, Math.round(fftDurationSec * fRef));
  const amContinuousSpec = new Float64Array(nRefSpec);
  for (let i = 0; i < nRefSpec; i++) {
    amContinuousSpec[i] = evaluateAmSample(i * dtRef, ac, mu, fm, fc);
  }

  // 2. Display-window continuous-time reference (downsampled cleanly to <= 1600 pts for Plotly)
  const rawViewRefCount = Math.max(200, Math.round(viewDurationSec * fRef));
  const strideView = Math.max(1, Math.ceil(rawViewRefCount / 1400));
  const nViewPts = Math.max(120, Math.floor(rawViewRefCount / strideView) + 1);
  const tViewSec = new Float64Array(nViewPts);
  const tViewMs = new Float64Array(nViewPts);
  const messageView = new Float64Array(nViewPts);
  const amContinuousView = new Float64Array(nViewPts);
  const envelopeUpperView = new Float64Array(nViewPts);
  const envelopeLowerView = new Float64Array(nViewPts);

  for (let i = 0; i < nViewPts; i++) {
    const tSec = Math.min(viewDurationSec, i * strideView * dtRef);
    tViewSec[i] = tSec;
    tViewMs[i] = tSec * 1000;
    const msgNorm = Math.cos(2 * Math.PI * fm * tSec);
    messageView[i] = msgNorm;
    const envSigned = ac * (1 + mu * msgNorm);
    amContinuousView[i] = envSigned * Math.cos(2 * Math.PI * fc * tSec);
    envelopeUpperView[i] = Math.abs(envSigned);
    envelopeLowerView[i] = -Math.abs(envSigned);
  }

  // 3. Optional anti-aliasing pre-filter (idealized 4th-order zero-phase LPF at 0.45*fs before ADC)
  const sincHalfWidth = 40;
  const padSec = (sincHalfWidth + 4) / fs;
  let preFilteredGrid: Float64Array | null = null;
  let preFilteredStartSec = 0;
  if (antiAliasingFilterEnabled) {
    preFilteredStartSec = -padSec;
    const totalSpanSec = Math.max(fftDurationSec, viewDurationSec) + 2 * padSec;
    const nPre = Math.max(256, Math.round(totalSpanSec * fRef));
    const rawPre = new Float64Array(nPre);
    for (let i = 0; i < nPre; i++) {
      const tSec = preFilteredStartSec + i * dtRef;
      rawPre[i] = evaluateAmSample(tSec, ac, mu, fm, fc);
    }
    const aaCutoff = Math.max(5, Math.min(fRef * 0.44, fs * 0.46));
    preFilteredGrid = zeroPhaseLowPass4th(rawPre, fRef, aaCutoff);
  }

  const sampleContinuousAt = (tSec: number): number => {
    if (preFilteredGrid) {
      return interpSampleAtTime(preFilteredGrid, preFilteredStartSec, dtRef, tSec);
    }
    return evaluateAmSample(tSec, ac, mu, fm, fc);
  };

  // 4. Actual discrete sampling at rate fs for FFT spectrum [0, fftDurationSec)
  const nSampledSpec = Math.max(32, Math.floor(fftDurationSec * fs));
  const amSampledSpec = new Float64Array(nSampledSpec);
  for (let k = 0; k < nSampledSpec; k++) {
    amSampledSpec[k] = sampleContinuousAt(k / fs);
  }

  // 5. Actual discrete samples inside visible display window [0, viewDurationSec]
  const nSampledView = Math.max(2, Math.floor(viewDurationSec * fs) + 1);
  const tSampledViewMs = new Float64Array(nSampledView);
  const amSampledView = new Float64Array(nSampledView);
  for (let k = 0; k < nSampledView; k++) {
    const tk = k / fs;
    tSampledViewMs[k] = tk * 1000;
    amSampledView[k] = sampleContinuousAt(tk);
  }

  // 6. Extended sample buffer for edge-free windowed-sinc reconstruction over [0, viewDurationSec]
  const padSamples = sincHalfWidth + 2;
  const totalExtSamples = nSampledView + 2 * padSamples;
  const sampledExtended = new Float64Array(totalExtSamples);
  for (let idx = 0; idx < totalExtSamples; idx++) {
    const k = idx - padSamples;
    sampledExtended[idx] = sampleContinuousAt(k / fs);
  }

  // 7. Reconstruct continuous waveform from the discrete samples
  const reconstructedView = new Float64Array(nViewPts);
  for (let i = 0; i < nViewPts; i++) {
    const tSec = tViewSec[i];
    const u = tSec * fs;

    if (reconstructionMethod === 'zoh') {
      const k = Math.max(0, Math.min(nSampledView - 1, Math.floor(u + 1e-9)));
      reconstructedView[i] = amSampledView[k];
    } else if (reconstructionMethod === 'linear') {
      const k0 = Math.max(0, Math.min(nSampledView - 1, Math.floor(u)));
      const k1 = Math.min(nSampledView - 1, k0 + 1);
      const frac = Math.max(0, Math.min(1, u - k0));
      reconstructedView[i] =
        amSampledView[k0] * (1 - frac) + amSampledView[k1] * frac;
    } else {
      // Practical Blackman-windowed Sinc reconstruction LPF (cutoff 0.475 * fs)
      // Passes all components <= 0.44*fs with <0.1 dB ripple while showing real
      // transition-band roll-off right at the critical Nyquist boundary (0.50*fs).
      const fcNorm = 0.475;
      const kCenter = Math.round(u);
      let acc = 0;
      for (let dk = -sincHalfWidth; dk <= sincHalfWidth; dk++) {
        const k = kCenter + dk;
        const dist = u - k;
        const absDist = Math.abs(dist);
        if (absDist > sincHalfWidth) continue;

        const sincVal =
          absDist < 1e-9
            ? 2 * fcNorm
            : Math.sin(2 * Math.PI * fcNorm * dist) / (Math.PI * dist);
        // Symmetric Blackman window centered at dist = 0 with half-width sincHalfWidth
        const ratio = dist / sincHalfWidth;
        const win =
          0.42 +
          0.5 * Math.cos(Math.PI * ratio) +
          0.08 * Math.cos(2 * Math.PI * ratio);

        const extIdx = Math.max(0, Math.min(totalExtSamples - 1, k + padSamples));
        acc += sampledExtended[extIdx] * sincVal * win;
      }
      reconstructedView[i] = acc;
    }
  }

  // 8. Compute spectra from the true continuous reference and the actual sampled sequence
  const spectrumOriginal = computeSpectrum(
    amContinuousSpec,
    fRef,
    windowType,
    16384
  );
  const spectrumSampled = computeSpectrum(
    amSampledSpec,
    fs,
    windowType,
    8192
  );

  // 9. Spectral component tracking (LSB, Carrier, USB + exact folded alias frequencies)
  const lsbSigned = fc - fm;
  const lsbAbs = Math.abs(lsbSigned);
  const rawComponents: Array<{
    id: 'lsb' | 'carrier' | 'usb';
    label: string;
    originalFreqHz: number;
    signedFreqHz: number;
    theoreticalAmpV: number;
  }> = [
    {
      id: 'lsb',
      label: 'Lower Sideband (fc − fm)',
      originalFreqHz: lsbAbs,
      signedFreqHz: lsbSigned,
      theoreticalAmpV: (mu * ac) / 2,
    },
    {
      id: 'carrier',
      label: 'Carrier (fc)',
      originalFreqHz: fc,
      signedFreqHz: fc,
      theoreticalAmpV: ac,
    },
    {
      id: 'usb',
      label: 'Upper Sideband (fc + fm)',
      originalFreqHz: fc + fm,
      signedFreqHz: fc + fm,
      theoreticalAmpV: (mu * ac) / 2,
    },
  ];

  const components: SpectralComponentInfo[] = rawComponents.map((comp) => {
    const aliasedFreqHz = computeAliasFrequency(comp.originalFreqHz, fs);
    const exceedsNyquistLimit = comp.originalFreqHz >= nyquistLimitHz - 1e-6;
    const foldsBack = comp.originalFreqHz > nyquistLimitHz + 1e-6;
    return {
      ...comp,
      aliasedFreqHz,
      exceedsNyquistLimit,
      foldsBack,
    };
  });

  // Check if any aliased peak lands close to another original or aliased component
  let hasSpectralOverlap = false;
  for (let i = 0; i < components.length; i++) {
    for (let j = i + 1; j < components.length; j++) {
      if (Math.abs(components[i].aliasedFreqHz - components[j].aliasedFreqHz) < Math.max(4, fm * 0.15)) {
        hasSpectralOverlap = true;
      }
    }
  }

  // 10. Reconstruction fidelity against the original continuous-time AM waveform
  const recStats = correlationAndRmse(amContinuousView, reconstructedView);

  const carrierPowerW = (ac * ac) / 2;
  const sidebandPowerW = carrierPowerW * ((mu * mu) / 2);
  const totalPowerW = carrierPowerW + sidebandPowerW;

  return {
    tViewMs,
    messageView,
    amContinuousView,
    envelopeUpperView,
    envelopeLowerView,
    reconstructedView,
    tSampledViewMs,
    amSampledView,
    spectrumOriginal,
    spectrumSampled,
    viewDurationSec,
    fftDurationSec,
    metrics: {
      fm,
      fc,
      fs,
      ac,
      mu,
      fMaxHz,
      nyquistSamplingFreqHz,
      nyquistLimitHz,
      samplingMarginHz,
      isNyquistSatisfied,
      isCriticalBoundary,
      oversamplingRatio,
      bandwidthHz: 2 * fm,
      carrierPowerW,
      sidebandPowerW,
      totalPowerW,
      reconstructionRmseV: recStats.rmse,
      reconstructionCorrelation: recStats.correlation,
      reconstructionErrorPct: recStats.errorPct,
      antiAliasingFilterEnabled,
      reconstructionMethod,
      components,
      hasSpectralOverlap,
    },
  };
}
