import { fftInPlace, nextPowerOfTwo } from './fft';
import {
  evalMathAst,
  validateMathExpression,
  type MathExprNode,
} from './mathExpression';

export type CTSignalType =
  | 'sine'
  | 'cosine'
  | 'exponential'
  | 'step'
  | 'impulse'
  | 'rect'
  | 'ramp'
  | 'square'
  | 'triangle'
  | 'sawtooth'
  | 'composite'
  | 'expression';

export type CTComponentType =
  | 'sine'
  | 'cosine'
  | 'square'
  | 'triangle'
  | 'sawtooth'
  | 'exponential'
  | 'step';

export interface CTCompositeComponent {
  enabled: boolean;
  type: CTComponentType;
  amplitude: number;
  frequencyHz: number;
  phaseDeg: number;
  timeShiftSec: number;
  expRate: number;
}

export interface CTSignalParams {
  signalType: CTSignalType;
  amplitude: number; // A (V)
  frequencyHz: number; // f (Hz)
  phaseDeg: number; // phi (degrees)
  timeShiftSec: number; // t0 (seconds)
  dcOffset: number; // C (V)
  expRate: number; // a (s^-1): negative = decaying, positive = growing
  causalExponential: boolean; // multiply exponential by u(t - t0) vs symmetric exp(-|a||t-t0|)
  durationSec: number; // Total observation window T (s), plotted over [-T/2, +T/2]
  impulseWidthSec: number; // Finite numerical approximation width epsilon for delta(t - t0)
  pulseWidthSec: number; // Duration tau (s) for rectangular pulse rect((t - t0)/tau)
  // Composite components (x1 + x2 + x3)
  comp1: CTCompositeComponent;
  comp2: CTCompositeComponent;
  comp3: CTCompositeComponent;
  // User-defined mathematical expression & sampling control
  expressionText?: string;
  samplingRateHz?: number;
  // Transform view controls
  maxFreqHz: number; // Frequency display span [-fmax, +fmax]
}

export interface CTSignalData {
  t: number[];
  x: number[];
  equationText: string;
  energyEstimate: number;
  meanValue: number;
  peakMax: number;
  peakMin: number;
  samplingRateHz?: number;
  expressionError?: string | null;
}

export interface CTFourierResult {
  f: number[];
  magnitude: number[];
  phaseDeg: number[];
  real: number[];
  imag: number[];
  dominantFrequencies: { frequencyHz: number; magnitude: number }[];
  theoreticalSummary: string;
  samplingFrequencyHz?: number;
  frequencyResolutionHz?: number;
  bandwidthHz?: number;
  fftCtftRelationNote?: string;
}

export interface CTHilbertResult {
  t: number[];
  x: number[];
  hilbert: number[];
  analyticReal: number[];
  analyticImag: number[];
  instantaneousAmplitude: number[];
  instantaneousPhaseDeg: number[];
  instantaneousFreqHz: number[];
  measuredPhaseShiftDeg: number | null;
  theoreticalRelationship: string;
}

function unitStep(u: number): number {
  if (u > 1e-12) return 1;
  if (u < -1e-12) return 0;
  return 0.5;
}

export function evaluateCompositeComponent(
  comp: CTCompositeComponent,
  t: number
): number {
  if (!comp.enabled) return 0;
  const tau = t - comp.timeShiftSec;
  const phiRad = (comp.phaseDeg * Math.PI) / 180;
  const theta = 2 * Math.PI * comp.frequencyHz * tau + phiRad;

  switch (comp.type) {
    case 'sine':
      return comp.amplitude * Math.sin(theta);
    case 'cosine':
      return comp.amplitude * Math.cos(theta);
    case 'square':
      return comp.amplitude * (Math.sin(theta) >= 0 ? 1 : -1);
    case 'triangle':
      return comp.amplitude * (2 / Math.PI) * Math.asin(Math.sin(theta));
    case 'sawtooth': {
      const cycles = comp.frequencyHz * tau + comp.phaseDeg / 360;
      const frac = ((cycles % 1) + 1) % 1;
      return comp.amplitude * (2 * frac - 1);
    }
    case 'exponential':
      return tau >= 0 ? comp.amplitude * Math.exp(comp.expRate * tau) : 0;
    case 'step':
      return comp.amplitude * unitStep(tau);
  }
}

const exprAstCache = new Map<string, { ast: MathExprNode | null; error: string | null }>();

export function getValidatedCTExpression(expressionText?: string): {
  ast: MathExprNode | null;
  error: string | null;
} {
  const key = (expressionText ?? 'A * cos(2 * pi * f * t)').trim();
  const cached = exprAstCache.get(key);
  if (cached) return cached;
  const res = validateMathExpression(key);
  if (exprAstCache.size > 64) exprAstCache.clear();
  exprAstCache.set(key, res);
  return res;
}

export function evaluateCTSignal(params: CTSignalParams, t: number): number {
  const tau = t - params.timeShiftSec;
  const phiRad = (params.phaseDeg * Math.PI) / 180;
  const theta = 2 * Math.PI * params.frequencyHz * tau + phiRad;
  const A = params.amplitude;
  const C = params.dcOffset;

  switch (params.signalType) {
    case 'sine':
      return A * Math.sin(theta) + C;
    case 'cosine':
      return A * Math.cos(theta) + C;
    case 'exponential': {
      if (params.causalExponential) {
        return (tau >= 0 ? A * Math.exp(params.expRate * tau) : 0) + C;
      }
      // Symmetric two-sided exponential decay/growth around t0
      return A * Math.exp(-Math.abs(params.expRate) * Math.abs(tau)) + C;
    }
    case 'step':
      return A * unitStep(tau) + C;
    case 'impulse': {
      // Smooth unit-area Gaussian approximation of Dirac delta(t - t0)
      const eps = Math.max(0.004, params.impulseWidthSec);
      const norm = 1 / (eps * Math.sqrt(Math.PI));
      return A * norm * Math.exp(-(tau * tau) / (eps * eps)) + C;
    }
    case 'rect': {
      const halfW = Math.max(0.01, params.pulseWidthSec) / 2;
      const d = Math.abs(tau);
      if (d < halfW - 1e-12) return A + C;
      if (Math.abs(d - halfW) <= 1e-12) return 0.5 * A + C;
      return C;
    }
    case 'ramp':
      return (tau > 0 ? A * tau : 0) + C;
    case 'square':
      return A * (Math.sin(theta) >= 0 ? 1 : -1) + C;
    case 'triangle':
      return A * (2 / Math.PI) * Math.asin(Math.sin(theta)) + C;
    case 'sawtooth': {
      const cycles = params.frequencyHz * tau + params.phaseDeg / 360;
      const frac = ((cycles % 1) + 1) % 1;
      return A * (2 * frac - 1) + C;
    }
    case 'composite':
      return (
        evaluateCompositeComponent(params.comp1, t) +
        evaluateCompositeComponent(params.comp2, t) +
        evaluateCompositeComponent(params.comp3, t) +
        C
      );
    case 'expression': {
      const parsed = getValidatedCTExpression(params.expressionText);
      if (!parsed.ast) {
        return A * Math.cos(theta) + C;
      }
      const val = evalMathAst(parsed.ast, {
        t: tau,
        Am: A,
        fm: params.frequencyHz,
        phi: phiRad,
      });
      return Number.isFinite(val) ? Math.max(-100, Math.min(100, val)) + C : C;
    }
  }
}

export function formatCTEquation(params: CTSignalParams): string {
  const A = params.amplitude.toFixed(2);
  const f = params.frequencyHz.toFixed(2);
  const phi = params.phaseDeg.toFixed(0);
  const t0 = params.timeShiftSec;
  const tTerm =
    Math.abs(t0) < 1e-4
      ? 't'
      : t0 > 0
        ? `(t − ${t0.toFixed(2)})`
        : `(t + ${Math.abs(t0).toFixed(2)})`;
  const dcTerm =
    Math.abs(params.dcOffset) < 1e-4
      ? ''
      : params.dcOffset > 0
        ? ` + ${params.dcOffset.toFixed(2)}`
        : ` − ${Math.abs(params.dcOffset).toFixed(2)}`;
  const phaseTerm =
    Math.abs(params.phaseDeg) < 1e-4
      ? ''
      : params.phaseDeg > 0
        ? ` + ${phi}°`
        : ` − ${Math.abs(params.phaseDeg).toFixed(0)}°`;

  switch (params.signalType) {
    case 'sine':
      return `x(t) = ${A} sin(2π·${f}·${tTerm}${phaseTerm})${dcTerm}`;
    case 'cosine':
      return `x(t) = ${A} cos(2π·${f}·${tTerm}${phaseTerm})${dcTerm}`;
    case 'exponential':
      if (params.causalExponential) {
        return `x(t) = ${A} e^(${params.expRate.toFixed(2)}·${tTerm}) u${tTerm === 't' ? '(t)' : tTerm}${dcTerm}`;
      }
      return `x(t) = ${A} e^(−${Math.abs(params.expRate).toFixed(2)}|${tTerm.replace(/[()]/g, '')}|)${dcTerm}`;
    case 'step':
      return `x(t) = ${A} u${tTerm === 't' ? '(t)' : tTerm}${dcTerm}`;
    case 'impulse':
      return `x(t) = ${A} δ${tTerm === 't' ? '(t)' : tTerm}${dcTerm}   [numerical ε = ${params.impulseWidthSec.toFixed(3)} s]`;
    case 'rect':
      return `x(t) = ${A} rect(${tTerm} / ${params.pulseWidthSec.toFixed(2)})${dcTerm}`;
    case 'ramp':
      return `x(t) = ${A}·${tTerm}·u${tTerm === 't' ? '(t)' : tTerm}${dcTerm}`;
    case 'square':
      return `x(t) = ${A} sgn(sin(2π·${f}·${tTerm}${phaseTerm}))${dcTerm}`;
    case 'triangle':
      return `x(t) = (2·${A}/π) arcsin(sin(2π·${f}·${tTerm}${phaseTerm}))${dcTerm}`;
    case 'sawtooth':
      return `x(t) = ${A} sawtooth(2π·${f}·${tTerm}${phaseTerm})${dcTerm}`;
    case 'composite': {
      const parts: string[] = [];
      const formatComp = (c: CTCompositeComponent) => {
        if (!c.enabled) return;
        const cT =
          Math.abs(c.timeShiftSec) < 1e-4
            ? 't'
            : `(t − ${c.timeShiftSec.toFixed(2)})`;
        const cPhi =
          Math.abs(c.phaseDeg) < 1e-4
            ? ''
            : c.phaseDeg > 0
              ? ` + ${c.phaseDeg.toFixed(0)}°`
              : ` − ${Math.abs(c.phaseDeg).toFixed(0)}°`;
        if (c.type === 'sine' || c.type === 'cosine') {
          const fn = c.type === 'sine' ? 'sin' : 'cos';
          parts.push(`${c.amplitude.toFixed(2)} ${fn}(2π·${c.frequencyHz.toFixed(1)}·${cT}${cPhi})`);
        } else if (c.type === 'exponential') {
          parts.push(`${c.amplitude.toFixed(2)} e^(${c.expRate.toFixed(1)}·${cT})u(${cT})`);
        } else if (c.type === 'step') {
          parts.push(`${c.amplitude.toFixed(2)} u(${cT})`);
        } else {
          parts.push(`${c.amplitude.toFixed(2)} ${c.type}(2π·${c.frequencyHz.toFixed(1)}·${cT})`);
        }
      };
      formatComp(params.comp1);
      formatComp(params.comp2);
      formatComp(params.comp3);
      return `x(t) = ${parts.length > 0 ? parts.join(' + ') : '0.00'}${dcTerm}`;
    }
    case 'expression': {
      const expr = (params.expressionText ?? 'A * cos(2 * pi * f * t)').trim();
      return `x(t) = ${expr}${dcTerm}`;
    }
  }
}

export function generateCTSignal(params: CTSignalParams, numPoints = 1001): CTSignalData {
  const T = Math.max(0.2, params.durationSec);
  let effectiveFreqHz = 0;
  if (
    params.signalType === 'sine' ||
    params.signalType === 'cosine' ||
    params.signalType === 'square' ||
    params.signalType === 'triangle' ||
    params.signalType === 'sawtooth'
  ) {
    effectiveFreqHz = Math.max(0, params.frequencyHz);
  } else if (params.signalType === 'composite') {
    effectiveFreqHz = Math.max(
      params.comp1.enabled ? params.comp1.frequencyHz : 0,
      params.comp2.enabled ? params.comp2.frequencyHz : 0,
      params.comp3.enabled ? params.comp3.frequencyHz : 0
    );
  }
  const samplingCount =
    params.samplingRateHz && params.samplingRateHz > 0
      ? Math.round(T * params.samplingRateHz) + 1
      : 0;
  const smoothCycleCount =
    effectiveFreqHz > 0 ? Math.ceil(T * effectiveFreqHz * 40) + 1 : 0;
  const resolvedCount = Math.min(
    8001,
    Math.max(numPoints, samplingCount, smoothCycleCount)
  );
  const tStart = -T / 2;
  const dt = T / (resolvedCount - 1);
  const samplingRateHz = (resolvedCount - 1) / T;

  const t: number[] = new Array(resolvedCount);
  const x: number[] = new Array(resolvedCount);

  let energySum = 0;
  let meanSum = 0;
  let peakMax = -Infinity;
  let peakMin = Infinity;

  for (let i = 0; i < resolvedCount; i++) {
    const ti = tStart + i * dt;
    const xi = evaluateCTSignal(params, ti);
    t[i] = ti;
    x[i] = xi;
    const weight = i === 0 || i === resolvedCount - 1 ? 0.5 : 1;
    energySum += weight * xi * xi * dt;
    meanSum += xi;
    if (xi > peakMax) peakMax = xi;
    if (xi < peakMin) peakMin = xi;
  }

  const exprCheck =
    params.signalType === 'expression'
      ? getValidatedCTExpression(params.expressionText).error
      : null;

  return {
    t,
    x,
    equationText: formatCTEquation(params),
    energyEstimate: energySum,
    meanValue: meanSum / resolvedCount,
    peakMax,
    peakMin,
    samplingRateHz,
    expressionError: exprCheck,
  };
}

/**
 * Computes the Continuous-Time Fourier Transform over [-T/2, T/2] via direct
 * composite trapezoidal numerical integration:
 *   X(f) = integral_{-T/2}^{+T/2} x(t) * exp(-j * 2 * pi * f * t) dt
 */
export function computeContinuousFourierTransform(
  params: CTSignalParams,
  numTimePoints = 1001,
  numFreqPoints = 401
): CTFourierResult {
  const T = Math.max(0.2, params.durationSec);
  const resolvedTimePoints =
    params.samplingRateHz && params.samplingRateHz > 0
      ? Math.min(8001, Math.max(33, Math.round(T * params.samplingRateHz) + 1))
      : numTimePoints;
  const tStart = -T / 2;
  const dt = T / (resolvedTimePoints - 1);
  const samplingFrequencyHz = 1 / dt;

  const tVals = new Float64Array(resolvedTimePoints);
  const xWeighted = new Float64Array(resolvedTimePoints);
  for (let i = 0; i < resolvedTimePoints; i++) {
    const ti = tStart + i * dt;
    tVals[i] = ti;
    const w = i === 0 || i === resolvedTimePoints - 1 ? 0.5 * dt : dt;
    xWeighted[i] = evaluateCTSignal(params, ti) * w;
  }

  const fMax = Math.max(2, params.maxFreqHz);
  const f: number[] = new Array(numFreqPoints);
  const real: number[] = new Array(numFreqPoints);
  const imag: number[] = new Array(numFreqPoints);
  const magnitude: number[] = new Array(numFreqPoints);
  const phaseDeg: number[] = new Array(numFreqPoints);

  let maxMag = 0;
  for (let k = 0; k < numFreqPoints; k++) {
    const fk = -fMax + (2 * fMax * k) / (numFreqPoints - 1);
    f[k] = fk;
    const twoPiF = 2 * Math.PI * fk;

    let reAcc = 0;
    let imAcc = 0;
    for (let i = 0; i < resolvedTimePoints; i++) {
      const xw = xWeighted[i];
      if (xw === 0) continue;
      const angle = twoPiF * tVals[i];
      reAcc += xw * Math.cos(angle);
      imAcc -= xw * Math.sin(angle);
    }

    real[k] = reAcc;
    imag[k] = imAcc;
    const mag = Math.hypot(reAcc, imAcc);
    magnitude[k] = mag;
    if (mag > maxMag) maxMag = mag;
  }

  // Compute clean phase in degrees, suppressing atan2 numerical jitter where |X(f)| ≈ 0
  const phaseThreshold = Math.max(1e-7, maxMag * 0.015);
  for (let k = 0; k < numFreqPoints; k++) {
    if (magnitude[k] >= phaseThreshold) {
      const reClean = Math.abs(real[k]) < 1e-10 ? 0 : real[k];
      const imClean = Math.abs(imag[k]) < 1e-10 ? 0 : imag[k];
      phaseDeg[k] = (Math.atan2(imClean, reClean) * 180) / Math.PI;
    } else {
      phaseDeg[k] = 0;
    }
  }

  // Find dominant local peaks in [-fMax, +fMax]
  const peaks: { frequencyHz: number; magnitude: number }[] = [];
  for (let k = 1; k < numFreqPoints - 1; k++) {
    if (
      magnitude[k] >= magnitude[k - 1] &&
      magnitude[k] >= magnitude[k + 1] &&
      magnitude[k] > maxMag * 0.08
    ) {
      peaks.push({ frequencyHz: f[k], magnitude: magnitude[k] });
    }
  }
  // Check DC boundary or edges if needed
  peaks.sort((a, b) => b.magnitude - a.magnitude);
  const dominantFrequencies = peaks.slice(0, 6);

  // Estimate 99% energy / significant spectral bandwidth for f >= 0
  let posEnergyTotal = 0;
  for (let k = 0; k < numFreqPoints; k++) {
    if (f[k] >= 0) posEnergyTotal += magnitude[k] * magnitude[k];
  }
  let accEnergy = 0;
  let bandwidthHz = 0;
  if (posEnergyTotal > 1e-18) {
    for (let k = 0; k < numFreqPoints; k++) {
      if (f[k] < 0) continue;
      accEnergy += magnitude[k] * magnitude[k];
      if (accEnergy >= 0.99 * posEnergyTotal) {
        bandwidthHz = f[k];
        break;
      }
    }
  }
  const frequencyResolutionHz = 1 / T;

  let theoreticalSummary = '';
  switch (params.signalType) {
    case 'cosine':
      theoreticalSummary = `Infinite-duration cos(2πf₀t) transforms to impulses (A/2)[δ(f−f₀) + δ(f+f₀)]. Over finite window T, each impulse broadens into a sinc lobe of peak A·T/2 = ${(
        (params.amplitude * T) /
        2
      ).toFixed(2)} V·s at f = ±${params.frequencyHz.toFixed(1)} Hz.`;
      break;
    case 'sine':
      theoreticalSummary = `Infinite-duration sin(2πf₀t) transforms to purely imaginary odd-symmetric impulses (A/2j)[δ(f−f₀) − δ(f+f₀)] with ±90° phase at ±f₀ (for t₀ = 0, φ = 0).`;
      break;
    case 'exponential':
      if (params.causalExponential && params.expRate < 0) {
        const a = Math.abs(params.expRate);
        theoreticalSummary = `Causal decaying exponential A·e^(−at)u(t) has exact CTFT X(f) = A / (a + j2πf), giving DC peak A/a = ${(
          params.amplitude / a
        ).toFixed(2)} V·s and phase −arctan(2πf/a).`;
      } else if (!params.causalExponential) {
        const a = Math.abs(params.expRate);
        theoreticalSummary = `Two-sided exponential A·e^(−a|t|) has purely real CTFT X(f) = 2Aa / (a² + (2πf)²) with DC peak 2A/a = ${(
          (2 * params.amplitude) /
          Math.max(0.01, a)
        ).toFixed(2)} V·s.`;
      } else {
        theoreticalSummary = `An unbounded growing exponential (a > 0) does not converge over (−∞, ∞); the plot shows the finite-window transform over [−T/2, T/2].`;
      }
      break;
    case 'impulse':
      theoreticalSummary = `Ideal impulse A·δ(t − t₀) has CTFT X(f) = A·e^(−j2πft₀): constant flat magnitude |X(f)| = ${Math.abs(
        params.amplitude
      ).toFixed(2)} and linear phase −2πft₀. Notice the finite Gaussian width ε causes gentle high-frequency roll-off.`;
      break;
    case 'rect': {
      const tau = Math.max(0.01, params.pulseWidthSec);
      theoreticalSummary = `Rectangular pulse A·rect((t − t₀)/τ) of width τ = ${tau.toFixed(
        2
      )} s transforms to X(f) = A·τ·sinc(fτ)·e^(−j2πft₀), with DC peak ${(
        params.amplitude * tau
      ).toFixed(3)} V·s and spectral nulls at ±${(1 / tau).toFixed(1)}, ±${(2 / tau).toFixed(
        1
      )} Hz, …`;
      break;
    }
    case 'square':
      theoreticalSummary = `Square wave has odd-harmonic spectral components at ±f₀, ±3f₀, ±5f₀, … with amplitudes decaying inversely with harmonic order (1/n).`;
      break;
    case 'triangle':
      theoreticalSummary = `Triangular wave has odd-harmonic spectral components at ±f₀, ±3f₀, ±5f₀, … decaying rapidly as 1/n² because the waveform is continuous.`;
      break;
    case 'sawtooth':
      theoreticalSummary = `Sawtooth wave contains both even and odd harmonics at ±f₀, ±2f₀, ±3f₀, … with amplitudes decaying as 1/n.`;
      break;
    case 'composite':
      theoreticalSummary = `By linearity of the Fourier Transform, X(f) = X₁(f) + X₂(f) + … — the spectrum is the complex sum of the individual signal spectra.`;
      break;
    case 'expression':
      theoreticalSummary = `Numerical CTFT of custom expression x(t) = ${(params.expressionText ?? '').trim()} over [−T/2, T/2] with sampling interval Δt = ${(
        dt * 1000
      ).toFixed(3)} ms (fs = ${samplingFrequencyHz.toFixed(1)} Hz).`;
      break;
    default:
      theoreticalSummary = `Computed via direct numerical quadrature X(f) = ∫ x(t)e^(−j2πft) dt over the observation interval [−T/2, T/2].`;
  }

  return {
    f,
    magnitude,
    phaseDeg,
    real,
    imag,
    dominantFrequencies,
    theoreticalSummary,
    samplingFrequencyHz,
    frequencyResolutionHz,
    bandwidthHz,
    fftCtftRelationNote: `Numerical quadrature X(f) ≈ Δt · Σ x[n]e^(−j2πfnΔt) with Δt = ${(
      dt * 1000
    ).toFixed(3)} ms (fs = ${samplingFrequencyHz.toFixed(
      1
    )} Hz) and Rayleigh resolution Δf = 1/T = ${frequencyResolutionHz.toFixed(3)} Hz.`,
  };
}

function isPeriodicType(params: CTSignalParams): boolean {
  if (
    params.signalType === 'sine' ||
    params.signalType === 'cosine' ||
    params.signalType === 'square' ||
    params.signalType === 'triangle' ||
    params.signalType === 'sawtooth'
  ) {
    return true;
  }
  if (params.signalType === 'composite') {
    const check = (c: CTCompositeComponent) =>
      !c.enabled || (c.type !== 'exponential' && c.type !== 'step');
    return check(params.comp1) && check(params.comp2) && check(params.comp3);
  }
  return false;
}

/**
 * Computes the Continuous-Time Hilbert Transform H{x(t)} = (1/pi) P.V. integral x(tau)/(t-tau) dtau
 * and the Analytic Signal z(t) = x(t) + j H{x(t)}.
 * Uses wide-domain analytic continuation (3x/5x domain) with DC removal (since H{C} = 0)
 * so non-integer-cycle signals do not exhibit boundary wraparound ringing inside [-T/2, +T/2].
 */
export function computeContinuousHilbert(
  params: CTSignalParams,
  numPoints = 801
): CTHilbertResult {
  const T = Math.max(0.2, params.durationSec);
  const count =
    params.samplingRateHz && params.samplingRateHz > 0
      ? Math.min(4001, Math.max(33, Math.round(T * params.samplingRateHz) + 1))
      : numPoints;
  const dt = T / (count - 1);
  const tStart = -T / 2;

  // Extend evaluation over a 5x wider symmetric domain [-2.5T, +2.5T]
  // to eliminate boundary effects inside the displayed [-T/2, +T/2] interval.
  const padEachSide = Math.round(count * 2);
  const totalDomainLen = count + 2 * padEachSide;
  const fftLen = nextPowerOfTwo(totalDomainLen);

  const periodic = isPeriodicType(params);
  const re = new Float64Array(fftLen);
  const im = new Float64Array(fftLen);

  // Subtract DC offset C during Hilbert evaluation since H{C} = 0 theoretically
  const paramsNoDc: CTSignalParams = { ...params, dcOffset: 0 };

  for (let i = 0; i < totalDomainLen; i++) {
    const ti = tStart + (i - padEachSide) * dt;
    let val = evaluateCTSignal(paramsNoDc, ti);
    if (!periodic) {
      // Smooth cosine taper near outer ends of the 5x domain for transients
      const edgeDist = Math.min(i, totalDomainLen - 1 - i);
      const taperWidth = Math.floor(padEachSide * 0.25);
      if (edgeDist < taperWidth) {
        val *= 0.5 * (1 - Math.cos((Math.PI * edgeDist) / taperWidth));
      }
    }
    re[i] = val;
  }

  // Pad remaining fftLen tail smoothly if needed (already 0 for non-periodic; periodic uses power-of-2 continuation)
  if (periodic) {
    for (let i = totalDomainLen; i < fftLen; i++) {
      const ti = tStart + (i - padEachSide) * dt;
      re[i] = evaluateCTSignal(paramsNoDc, ti);
    }
  }

  // Analytic signal multiplier in frequency domain -> imaginary part is H{x(t)}
  fftInPlace(re, im, false);
  const halfN = fftLen >> 1;
  for (let k = 1; k < halfN; k++) {
    re[k] *= 2;
    im[k] *= 2;
  }
  for (let k = halfN + 1; k < fftLen; k++) {
    re[k] = 0;
    im[k] = 0;
  }
  fftInPlace(re, im, true);

  const t: number[] = new Array(count);
  const x: number[] = new Array(count);
  const hilbert: number[] = new Array(count);
  const analyticReal: number[] = new Array(count);
  const analyticImag: number[] = new Array(count);
  const instAmp: number[] = new Array(count);
  const instPhaseRad: number[] = new Array(count);
  const instPhaseDeg: number[] = new Array(count);
  const instFreqHz: number[] = new Array(count);

  for (let i = 0; i < count; i++) {
    const ti = tStart + i * dt;
    const xi = evaluateCTSignal(params, ti);
    const hi = im[padEachSide + i];

    t[i] = ti;
    x[i] = xi;
    hilbert[i] = hi;
    // Analytic signal z(t) = x(t) + j H{x(t)}
    analyticReal[i] = xi;
    analyticImag[i] = hi;

    instAmp[i] = Math.hypot(xi, hi);
    instPhaseRad[i] = Math.atan2(hi, xi);
  }

  // Unwrap instantaneous phase for smooth continuous-time phase & derivative
  const unwrapped = new Float64Array(count);
  unwrapped[0] = instPhaseRad[0];
  for (let i = 1; i < count; i++) {
    let diff = instPhaseRad[i] - instPhaseRad[i - 1];
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    unwrapped[i] = unwrapped[i - 1] + diff;
  }

  for (let i = 0; i < count; i++) {
    instPhaseDeg[i] = (unwrapped[i] * 180) / Math.PI;
  }

  // Central difference for instantaneous frequency f_i(t) = (1 / 2pi) * d(theta)/dt
  for (let i = 0; i < count; i++) {
    if (instAmp[i] < 1e-4) {
      instFreqHz[i] = 0;
    } else if (i === 0) {
      instFreqHz[i] = (unwrapped[1] - unwrapped[0]) / (2 * Math.PI * dt);
    } else if (i === count - 1) {
      instFreqHz[i] = (unwrapped[i] - unwrapped[i - 1]) / (2 * Math.PI * dt);
    } else {
      instFreqHz[i] = (unwrapped[i + 1] - unwrapped[i - 1]) / (4 * Math.PI * dt);
    }
  }

  // Estimate phase relationship between x(t) and x_hat(t) for pure sinusoids (DC removed)
  let measuredPhaseShiftDeg: number | null = null;
  if (
    (params.signalType === 'sine' || params.signalType === 'cosine') &&
    Math.abs(params.dcOffset) < 1e-3
  ) {
    let dot = 0;
    let normX = 0;
    let normH = 0;
    for (let i = 0; i < count; i++) {
      dot += x[i] * hilbert[i];
      normX += x[i] * x[i];
      normH += hilbert[i] * hilbert[i];
    }
    const corr = normX > 1e-9 && normH > 1e-9 ? dot / Math.sqrt(normX * normH) : 0;
    const angleDeg = (Math.acos(Math.max(-1, Math.min(1, corr))) * 180) / Math.PI;
    measuredPhaseShiftDeg = -angleDeg; // −90° lag
  }

  let theoreticalRelationship =
    'The Hilbert Transform shifts every positive frequency component by −90° (−π/2) and every negative frequency component by +90° (+π/2), acting as an ideal quadrature phase shifter.';
  if (params.signalType === 'cosine') {
    theoreticalRelationship =
      'For x(t) = A cos(2πft + φ), H{x(t)} = A sin(2πft + φ) = A cos(2πft + φ − 90°). The analytic signal is z(t) = A e^(j(2πft + φ)), yielding constant envelope |z(t)| = |A| and constant instantaneous frequency f.';
  } else if (params.signalType === 'sine') {
    theoreticalRelationship =
      'For x(t) = A sin(2πft + φ), H{x(t)} = −A cos(2πft + φ) = A sin(2πft + φ − 90°). Thus z(t) = −j A e^(j(2πft + φ)).';
  } else if (params.signalType === 'exponential' || params.signalType === 'step') {
    theoreticalRelationship =
      'For causal/non-periodic signals, H{x(t)} spreads energy before t = t₀ via the Cauchy integral (1/π) P.V. ∫ x(τ)/(t−τ) dτ, illustrating that an ideal Hilbert transformer is non-causal.';
  } else if (params.signalType === 'impulse') {
    theoreticalRelationship =
      'The ideal Dirac impulse δ(t) has Hilbert transform 1/(πt). Our narrow finite-width Gaussian pulse approximates this odd-symmetric 1/(πt) tail around t = t₀.';
  }

  return {
    t,
    x,
    hilbert,
    analyticReal,
    analyticImag,
    instantaneousAmplitude: instAmp,
    instantaneousPhaseDeg: instPhaseDeg,
    instantaneousFreqHz: instFreqHz,
    measuredPhaseShiftDeg,
    theoreticalRelationship,
  };
}
