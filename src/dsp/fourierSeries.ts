export type FourierSeriesSignalType =
  | 'square'
  | 'rectangular'
  | 'triangle'
  | 'sawtooth'
  | 'sine'
  | 'cosine'
  | 'half-rectified'
  | 'full-rectified';

export type FourierSeriesSymmetry = 'standard' | 'even' | 'odd';

export interface FourierSeriesParams {
  signalType: FourierSeriesSignalType;
  fundamentalFreqHz: number; // f0 (Hz), T0 = 1 / f0
  amplitude: number; // A (V)
  numHarmonics: number; // N >= 1
  dutyCycle: number; // D in [0.05, 0.95] for rectangular pulse train
  symmetry: FourierSeriesSymmetry; // 'even' | 'odd' | 'standard'
  dcOffset: number; // Extra DC offset C (V)
  cyclesToPlot: number; // Number of periods T0 to display
}

export interface FourierSeriesCoefficient {
  n: number; // Harmonic index 0..N
  freqHz: number; // n * f0
  an: number; // Trigonometric cosine coefficient
  bn: number; // Trigonometric sine coefficient
  trigMag: number; // sqrt(an^2 + bn^2) for n >= 1, |a0/2| for n = 0
  trigPhaseDeg: number; // -atan2(bn, an)
  cnRe: number; // Complex exponential coefficient Re{Cn} for n >= 0
  cnIm: number; // Complex exponential coefficient Im{Cn} for n >= 0
  cnMag: number; // |Cn|
  cnPhaseDeg: number; // arg(Cn) in degrees
}

export interface ComplexHarmonicBin {
  n: number; // -N .. +N
  freqHz: number; // n * f0
  re: number;
  im: number;
  magnitude: number;
  phaseDeg: number;
}

export interface HarmonicComponentWaveform {
  n: number;
  freqHz: number;
  y: number[];
}

export interface ConvergencePoint {
  nHarmonics: number;
  rmse: number;
  maxOvershootPct: number;
}

export interface FourierSeriesResult {
  t: number[];
  original: number[];
  reconstructedTrig: number[];
  reconstructedComplex: number[];
  errorSignal: number[];
  a0: number;
  c0: number;
  fundamentalFreqHz: number;
  fundamentalPeriodSec: number;
  coefficients: FourierSeriesCoefficient[]; // n = 0 .. N
  complexSpectrum: ComplexHarmonicBin[]; // n = -N .. +N
  individualHarmonics: HarmonicComponentWaveform[]; // n = 1 .. min(6, N)
  mse: number;
  rmse: number;
  maxAbsError: number;
  gibbsOvershootPct: number;
  isDiscontinuous: boolean;
  convergenceCurve: ConvergencePoint[];
  equationSummary: string;
}

export const DEFAULT_FOURIER_SERIES_PARAMS: FourierSeriesParams = {
  signalType: 'square',
  fundamentalFreqHz: 2.0,
  amplitude: 1.0,
  numHarmonics: 9,
  dutyCycle: 0.25,
  symmetry: 'odd',
  dcOffset: 0,
  cyclesToPlot: 2,
};

/**
 * Evaluates a periodic continuous-time signal x(t) with fundamental period T0 = 1/f0.
 */
export function evaluatePeriodicSignal(
  params: FourierSeriesParams,
  t: number
): number {
  const f0 = Math.max(0.1, params.fundamentalFreqHz);
  const T0 = 1 / f0;
  const A = params.amplitude;
  const C = params.dcOffset;

  // Apply symmetry shift in phase/time where applicable:
  // 'odd' centers square/rect/sawtooth as odd around t = 0
  // 'even' centers square/rect/triangle as even around t = 0
  // 'standard' uses natural phase starting at t = 0
  let tEff = t;
  if (params.symmetry === 'even') {
    if (params.signalType === 'square') tEff = t + T0 * 0.25;
    else if (params.signalType === 'sine') return A * Math.cos(2 * Math.PI * f0 * t) + C;
  } else if (params.symmetry === 'odd') {
    if (params.signalType === 'triangle') tEff = t + T0 * 0.25;
    else if (params.signalType === 'cosine') return A * Math.sin(2 * Math.PI * f0 * t) + C;
  }

  // Normalized phase u in [-0.5, 0.5)
  const rawPhase = (tEff / T0) % 1;
  const u01 = rawPhase < 0 ? rawPhase + 1 : rawPhase; // [0, 1)
  const uSym = u01 >= 0.5 ? u01 - 1 : u01; // [-0.5, 0.5)

  switch (params.signalType) {
    case 'square': {
      // Odd square wave over [-T0/2, T0/2): +A on (0, T0/2), -A on (-T0/2, 0)
      if (Math.abs(uSym) < 1e-12 || Math.abs(Math.abs(uSym) - 0.5) < 1e-12) {
        return C;
      }
      return (uSym > 0 ? A : -A) + C;
    }
    case 'rectangular': {
      const D = Math.min(0.95, Math.max(0.05, params.dutyCycle));
      if (params.symmetry === 'even') {
        // Symmetric pulse centered at t = 0 of width D*T0: x(t) = A for |t| < D*T0/2
        const halfD = D / 2;
        if (Math.abs(Math.abs(uSym) - halfD) < 1e-12) return 0.5 * A + C;
        return (Math.abs(uSym) < halfD ? A : 0) + C;
      }
      // Standard or odd-shifted pulse in [0, D*T0)
      const shift = params.symmetry === 'odd' ? (u01 + D * 0.5) % 1 : u01;
      if (Math.abs(shift) < 1e-12 || Math.abs(shift - D) < 1e-12) return 0.5 * A + C;
      return (shift < D ? A : 0) + C;
    }
    case 'triangle': {
      // Symmetric even triangle wave: +A at uSym=0, -A at |uSym|=0.5
      return A * (1 - 4 * Math.abs(uSym)) + C;
    }
    case 'sawtooth': {
      // Odd sawtooth wave: 2A * uSym on (-0.5, 0.5), 0 at jump uSym = ±0.5
      if (params.symmetry === 'even') {
        // Even triangle-like absolute ramp if forced even
        return A * (2 * Math.abs(uSym) * 2 - 1) + C;
      }
      if (Math.abs(Math.abs(uSym) - 0.5) < 1e-12) return C;
      return 2 * A * uSym + C;
    }
    case 'sine':
      return A * Math.sin(2 * Math.PI * f0 * t) + C;
    case 'cosine':
      return A * Math.cos(2 * Math.PI * f0 * t) + C;
    case 'half-rectified': {
      const s =
        params.symmetry === 'even'
          ? Math.cos(2 * Math.PI * f0 * t)
          : Math.sin(2 * Math.PI * f0 * t);
      return (s > 0 ? A * s : 0) + C;
    }
    case 'full-rectified': {
      const s =
        params.symmetry === 'even'
          ? Math.cos(2 * Math.PI * f0 * t)
          : Math.sin(2 * Math.PI * f0 * t);
      return A * Math.abs(s) + C;
    }
  }
}

/**
 * Computes real numerical Fourier Series coefficients and reconstruction using
 * composite trapezoidal quadrature over one fundamental period [-T0/2, T0/2]:
 *   a0 = (2/T0) * integral x(t) dt
 *   an = (2/T0) * integral x(t) cos(n*w0*t) dt
 *   bn = (2/T0) * integral x(t) sin(n*w0*t) dt
 *   Cn = (1/T0) * integral x(t) exp(-j*n*w0*t) dt
 */
export function computeFourierSeries(
  params: FourierSeriesParams,
  integrationSamplesPerPeriod = 2401,
  plotPointsPerPeriod = 450
): FourierSeriesResult {
  const f0 = Math.max(0.1, params.fundamentalFreqHz);
  const T0 = 1 / f0;
  const w0 = 2 * Math.PI * f0;
  const N = Math.max(1, Math.min(80, Math.round(params.numHarmonics)));

  // High-resolution quadrature grid over one period [-T0/2, T0/2]
  // Use midpoint rule (extremely accurate for periodic continuous & piecewise-smooth functions)
  const M = Math.max(800, integrationSamplesPerPeriod);
  const dtInt = T0 / M;
  const tInt = new Float64Array(M);
  const xInt = new Float64Array(M);
  for (let i = 0; i < M; i++) {
    const ti = -T0 / 2 + (i + 0.5) * dtInt;
    tInt[i] = ti;
    xInt[i] = evaluatePeriodicSignal(params, ti);
  }

  // Numerical integration for a0, an, bn and complex Cn
  let sum0 = 0;
  for (let i = 0; i < M; i++) sum0 += xInt[i];
  const a0 = (2 / M) * sum0;
  const c0 = a0 / 2;

  const coefficients: FourierSeriesCoefficient[] = [
    {
      n: 0,
      freqHz: 0,
      an: Math.abs(a0) < 1e-10 ? 0 : a0,
      bn: 0,
      trigMag: Math.abs(c0) < 1e-10 ? 0 : Math.abs(c0),
      trigPhaseDeg: c0 >= 0 ? 0 : 180,
      cnRe: Math.abs(c0) < 1e-10 ? 0 : c0,
      cnIm: 0,
      cnMag: Math.abs(c0) < 1e-10 ? 0 : Math.abs(c0),
      cnPhaseDeg: Math.abs(c0) < 1e-10 ? 0 : c0 >= 0 ? 0 : 180,
    },
  ];

  // Also compute up to maxN for convergence curve when N <= 40
  const maxNForCurve = Math.max(N, 30);
  const anAll = new Float64Array(maxNForCurve + 1);
  const bnAll = new Float64Array(maxNForCurve + 1);
  anAll[0] = a0;

  for (let n = 1; n <= maxNForCurve; n++) {
    let cosAcc = 0;
    let sinAcc = 0;
    const nw0 = n * w0;
    for (let i = 0; i < M; i++) {
      const angle = nw0 * tInt[i];
      const xi = xInt[i];
      cosAcc += xi * Math.cos(angle);
      sinAcc += xi * Math.sin(angle);
    }
    const rawAn = (2 / M) * cosAcc;
    const rawBn = (2 / M) * sinAcc;
    const an = Math.abs(rawAn) < 1e-10 ? 0 : rawAn;
    const bn = Math.abs(rawBn) < 1e-10 ? 0 : rawBn;
    anAll[n] = an;
    bnAll[n] = bn;

    if (n <= N) {
      // Complex exponential Cn = (1/T0) * integral x(t) e^{-j n w0 t} dt = (an - j bn)/2
      const cnRe = an / 2;
      const cnIm = -bn / 2;
      const cnMag = Math.hypot(cnRe, cnIm);
      const trigMag = Math.hypot(an, bn);
      const phaseThreshold = Math.max(1e-7, Math.abs(params.amplitude) * 1e-4);
      const cnPhaseDeg =
        cnMag > phaseThreshold ? (Math.atan2(cnIm, cnRe) * 180) / Math.PI : 0;
      const trigPhaseDeg =
        trigMag > phaseThreshold ? (Math.atan2(-bn, an) * 180) / Math.PI : 0;

      coefficients.push({
        n,
        freqHz: n * f0,
        an,
        bn,
        trigMag,
        trigPhaseDeg,
        cnRe,
        cnIm,
        cnMag,
        cnPhaseDeg,
      });
    }
  }

  // Two-sided complex exponential spectrum n = -N .. +N
  const complexSpectrum: ComplexHarmonicBin[] = [];
  for (let n = -N; n <= N; n++) {
    if (n === 0) {
      complexSpectrum.push({
        n: 0,
        freqHz: 0,
        re: coefficients[0].cnRe,
        im: 0,
        magnitude: coefficients[0].cnMag,
        phaseDeg: coefficients[0].cnPhaseDeg,
      });
    } else if (n > 0) {
      const c = coefficients[n];
      complexSpectrum.push({
        n,
        freqHz: n * f0,
        re: c.cnRe,
        im: c.cnIm,
        magnitude: c.cnMag,
        phaseDeg: c.cnPhaseDeg,
      });
    } else {
      // C_{-k} = conj(C_k) for real signals
      const c = coefficients[-n];
      const imConj = Math.abs(c.cnIm) < 1e-10 ? 0 : -c.cnIm;
      const phaseConj =
        c.cnMag > Math.max(1e-7, Math.abs(params.amplitude) * 1e-4)
          ? (Math.atan2(imConj, c.cnRe) * 180) / Math.PI
          : 0;
      complexSpectrum.push({
        n,
        freqHz: n * f0,
        re: c.cnRe,
        im: imConj,
        magnitude: c.cnMag,
        phaseDeg: phaseConj,
      });
    }
  }

  // Plot waveforms across `cyclesToPlot` periods centered around t = 0
  const cycles = Math.max(1, Math.min(4, Math.round(params.cyclesToPlot)));
  const totalT = cycles * T0;
  const P = Math.max(301, cycles * plotPointsPerPeriod + 1);
  const dtPlot = totalT / (P - 1);
  const tStart = -totalT / 2;

  const t: number[] = new Array(P);
  const original: number[] = new Array(P);
  const reconstructedTrig: number[] = new Array(P);
  const reconstructedComplex: number[] = new Array(P);
  const errorSignal: number[] = new Array(P);

  const maxIndiv = Math.min(6, N);
  const individualHarmonics: HarmonicComponentWaveform[] = [];
  for (let n = 1; n <= maxIndiv; n++) {
    individualHarmonics.push({
      n,
      freqHz: n * f0,
      y: new Array(P),
    });
  }

  let sumSqErr = 0;
  let maxAbsError = 0;
  let origMin = Infinity;
  let origMax = -Infinity;
  let recMin = Infinity;
  let recMax = -Infinity;

  for (let i = 0; i < P; i++) {
    const ti = tStart + i * dtPlot;
    t[i] = ti;
    const orig = evaluatePeriodicSignal(params, ti);
    original[i] = orig;
    if (orig < origMin) origMin = orig;
    if (orig > origMax) origMax = orig;

    // Trigonometric reconstruction: a0/2 + sum_{n=1}^N [an cos(n w0 t) + bn sin(n w0 t)]
    let trigVal = c0;
    for (let n = 1; n <= N; n++) {
      const c = coefficients[n];
      const ang = n * w0 * ti;
      const harm = c.an * Math.cos(ang) + c.bn * Math.sin(ang);
      trigVal += harm;
      if (n <= maxIndiv) {
        individualHarmonics[n - 1].y[i] = harm;
      }
    }

    // Complex exponential reconstruction: sum_{n=-N}^N Cn exp(j n w0 t)
    let compRe = 0;
    for (let k = 0; k < complexSpectrum.length; k++) {
      const bin = complexSpectrum[k];
      const ang = bin.n * w0 * ti;
      // Re{ (re + j im)(cos(ang) + j sin(ang)) } = re*cos - im*sin
      compRe += bin.re * Math.cos(ang) - bin.im * Math.sin(ang);
    }

    reconstructedTrig[i] = trigVal;
    reconstructedComplex[i] = compRe;
    const err = orig - trigVal;
    errorSignal[i] = err;
    sumSqErr += err * err;
    if (Math.abs(err) > maxAbsError) maxAbsError = Math.abs(err);
    if (trigVal < recMin) recMin = trigVal;
    if (trigVal > recMax) recMax = trigVal;
  }

  const mse = sumSqErr / P;
  const rmse = Math.sqrt(mse);

  const isDiscontinuous =
    params.signalType === 'square' ||
    params.signalType === 'rectangular' ||
    params.signalType === 'sawtooth';

  const stepJumpHeight = Math.max(1e-6, origMax - origMin);
  const overshootAbove = Math.max(0, recMax - origMax);
  const overshootBelow = Math.max(0, origMin - recMin);
  const gibbsOvershootPct =
    (Math.max(overshootAbove, overshootBelow) / stepJumpHeight) * 100;

  // Convergence curve across harmonic counts: 1, 2, 3, 5, 8, 12, 18, 25, ... up to maxNForCurve
  const sampleNList = Array.from(
    new Set([1, 2, 3, 5, 8, 12, 16, 20, 25, 30, N].filter((v) => v <= maxNForCurve))
  ).sort((a, b) => a - b);

  // Evaluate convergence over one period [ -T0/2, T0/2 ]
  const Pconv = 401;
  const tConv = new Float64Array(Pconv);
  const xConv = new Float64Array(Pconv);
  let cOrigMin = Infinity;
  let cOrigMax = -Infinity;
  for (let i = 0; i < Pconv; i++) {
    const ti = -T0 / 2 + (i / (Pconv - 1)) * T0;
    tConv[i] = ti;
    const xv = evaluatePeriodicSignal(params, ti);
    xConv[i] = xv;
    if (xv < cOrigMin) cOrigMin = xv;
    if (xv > cOrigMax) cOrigMax = xv;
  }
  const cJump = Math.max(1e-6, cOrigMax - cOrigMin);

  const convergenceCurve: ConvergencePoint[] = sampleNList.map((nLim) => {
    let sq = 0;
    let rMax = -Infinity;
    let rMin = Infinity;
    for (let i = 0; i < Pconv; i++) {
      let y = c0;
      for (let n = 1; n <= nLim; n++) {
        const ang = n * w0 * tConv[i];
        y += anAll[n] * Math.cos(ang) + bnAll[n] * Math.sin(ang);
      }
      const d = xConv[i] - y;
      sq += d * d;
      if (y > rMax) rMax = y;
      if (y < rMin) rMin = y;
    }
    const over = Math.max(0, rMax - cOrigMax, cOrigMin - rMin);
    return {
      nHarmonics: nLim,
      rmse: Math.sqrt(sq / Pconv),
      maxOvershootPct: (over / cJump) * 100,
    };
  });

  const equationSummary = `x_N(t) = (${c0.toFixed(3)}) + Σ_{n=1}^{${N}} [a_n cos(2πn·${f0.toFixed(2)}t) + b_n sin(2πn·${f0.toFixed(2)}t)]  |  T₀ = ${T0.toFixed(4)} s`;

  return {
    t,
    original,
    reconstructedTrig,
    reconstructedComplex,
    errorSignal,
    a0,
    c0,
    fundamentalFreqHz: f0,
    fundamentalPeriodSec: T0,
    coefficients,
    complexSpectrum,
    individualHarmonics,
    mse,
    rmse,
    maxAbsError,
    gibbsOvershootPct,
    isDiscontinuous,
    convergenceCurve,
    equationSummary,
  };
}

/**
 * Computes real Fourier Series coefficients and N-harmonic reconstruction for an arbitrary
 * sampled segment x[0..M-1] of fundamental period T0 = durationSec (using periodic extension).
 */
export function computeSampledFourierSeries(
  samples: ArrayLike<number>,
  durationSec: number,
  numHarmonics: number,
  startTimeSec = 0
): FourierSeriesResult {
  const M = Math.max(4, samples.length);
  const T0 = Math.max(1e-5, durationSec);
  const f0 = 1 / T0;
  const w0 = 2 * Math.PI * f0;
  const N = Math.max(1, Math.min(Math.min(80, Math.floor(M / 2)), Math.round(numHarmonics)));

  const xArr = new Float64Array(M);
  let sum0 = 0;
  let origMin = Infinity;
  let origMax = -Infinity;
  for (let i = 0; i < M; i++) {
    const v = samples[i];
    xArr[i] = v;
    sum0 += v;
    if (v < origMin) origMin = v;
    if (v > origMax) origMax = v;
  }

  const a0 = (2 / M) * sum0;
  const c0 = a0 / 2;
  const ampRef = Math.max(1e-4, origMax - origMin);

  const coefficients: FourierSeriesCoefficient[] = [
    {
      n: 0,
      freqHz: 0,
      an: Math.abs(a0) < 1e-10 ? 0 : a0,
      bn: 0,
      trigMag: Math.abs(c0) < 1e-10 ? 0 : Math.abs(c0),
      trigPhaseDeg: c0 >= 0 ? 0 : 180,
      cnRe: Math.abs(c0) < 1e-10 ? 0 : c0,
      cnIm: 0,
      cnMag: Math.abs(c0) < 1e-10 ? 0 : Math.abs(c0),
      cnPhaseDeg: Math.abs(c0) < 1e-10 ? 0 : c0 >= 0 ? 0 : 180,
    },
  ];

  const maxNForCurve = Math.max(N, Math.min(32, Math.floor(M / 2)));
  const anAll = new Float64Array(maxNForCurve + 1);
  const bnAll = new Float64Array(maxNForCurve + 1);
  anAll[0] = a0;

  for (let n = 1; n <= maxNForCurve; n++) {
    let cosAcc = 0;
    let sinAcc = 0;
    for (let i = 0; i < M; i++) {
      const ang = (2 * Math.PI * n * i) / M;
      const xi = xArr[i];
      cosAcc += xi * Math.cos(ang);
      sinAcc += xi * Math.sin(ang);
    }
    const an = (2 / M) * cosAcc;
    const bn = (2 / M) * sinAcc;
    anAll[n] = an;
    bnAll[n] = bn;

    if (n <= N) {
      const cnRe = an / 2;
      const cnIm = -bn / 2;
      const cnMag = Math.hypot(cnRe, cnIm);
      const trigMag = Math.hypot(an, bn);
      const phaseThresh = ampRef * 1e-4;
      coefficients.push({
        n,
        freqHz: n * f0,
        an,
        bn,
        trigMag,
        trigPhaseDeg: trigMag > phaseThresh ? (Math.atan2(-bn, an) * 180) / Math.PI : 0,
        cnRe,
        cnIm,
        cnMag,
        cnPhaseDeg: cnMag > phaseThresh ? (Math.atan2(cnIm, cnRe) * 180) / Math.PI : 0,
      });
    }
  }

  const complexSpectrum: ComplexHarmonicBin[] = [];
  for (let n = -N; n <= N; n++) {
    if (n === 0) {
      complexSpectrum.push({
        n: 0,
        freqHz: 0,
        re: c0,
        im: 0,
        magnitude: Math.abs(c0),
        phaseDeg: c0 >= 0 ? 0 : 180,
      });
    } else if (n > 0) {
      const c = coefficients[n];
      complexSpectrum.push({
        n,
        freqHz: n * f0,
        re: c.cnRe,
        im: c.cnIm,
        magnitude: c.cnMag,
        phaseDeg: c.cnPhaseDeg,
      });
    } else {
      const c = coefficients[-n];
      const imConj = -c.cnIm;
      complexSpectrum.push({
        n,
        freqHz: n * f0,
        re: c.cnRe,
        im: imConj,
        magnitude: c.cnMag,
        phaseDeg: c.cnMag > ampRef * 1e-4 ? (Math.atan2(imConj, c.cnRe) * 180) / Math.PI : 0,
      });
    }
  }

  const t: number[] = new Array(M);
  const original: number[] = new Array(M);
  const reconstructedTrig: number[] = new Array(M);
  const reconstructedComplex: number[] = new Array(M);
  const errorSignal: number[] = new Array(M);
  const maxIndiv = Math.min(6, N);
  const individualHarmonics: HarmonicComponentWaveform[] = [];
  for (let n = 1; n <= maxIndiv; n++) {
    individualHarmonics.push({ n, freqHz: n * f0, y: new Array(M) });
  }

  let sumSqErr = 0;
  let maxAbsError = 0;
  let recMin = Infinity;
  let recMax = -Infinity;

  for (let i = 0; i < M; i++) {
    const ti = startTimeSec + (i / M) * T0;
    t[i] = ti;
    original[i] = xArr[i];

    let trigVal = c0;
    for (let n = 1; n <= N; n++) {
      const ang = (2 * Math.PI * n * i) / M;
      const harm = anAll[n] * Math.cos(ang) + bnAll[n] * Math.sin(ang);
      trigVal += harm;
      if (n <= maxIndiv) {
        individualHarmonics[n - 1].y[i] = harm;
      }
    }

    reconstructedTrig[i] = trigVal;
    reconstructedComplex[i] = trigVal;
    const err = xArr[i] - trigVal;
    errorSignal[i] = err;
    sumSqErr += err * err;
    if (Math.abs(err) > maxAbsError) maxAbsError = Math.abs(err);
    if (trigVal < recMin) recMin = trigVal;
    if (trigVal > recMax) recMax = trigVal;
  }

  const mse = sumSqErr / M;
  const rmse = Math.sqrt(mse);
  const over = Math.max(0, recMax - origMax, origMin - recMin);
  const gibbsOvershootPct = (over / ampRef) * 100;

  const sampleNList = Array.from(
    new Set([1, 2, 3, 5, 8, 12, 16, 20, 25, 30, N].filter((v) => v <= maxNForCurve))
  ).sort((a, b) => a - b);

  const convergenceCurve: ConvergencePoint[] = sampleNList.map((nLim) => {
    let sq = 0;
    let rMax = -Infinity;
    let rMin = Infinity;
    for (let i = 0; i < M; i++) {
      let y = c0;
      for (let n = 1; n <= nLim; n++) {
        const ang = (2 * Math.PI * n * i) / M;
        y += anAll[n] * Math.cos(ang) + bnAll[n] * Math.sin(ang);
      }
      const d = xArr[i] - y;
      sq += d * d;
      if (y > rMax) rMax = y;
      if (y < rMin) rMin = y;
    }
    const ov = Math.max(0, rMax - origMax, origMin - rMin);
    return {
      nHarmonics: nLim,
      rmse: Math.sqrt(sq / M),
      maxOvershootPct: (ov / ampRef) * 100,
    };
  });

  const equationSummary = `x_N(t) = (${c0.toFixed(4)}) + Σ_{n=1}^{${N}} [a_n cos(2πn·${f0.toFixed(2)}t) + b_n sin(2πn·${f0.toFixed(2)}t)]  |  Periodic Segment T₀ = ${(T0 * 1000).toFixed(2)} ms`;

  return {
    t,
    original,
    reconstructedTrig,
    reconstructedComplex,
    errorSignal,
    a0,
    c0,
    fundamentalFreqHz: f0,
    fundamentalPeriodSec: T0,
    coefficients,
    complexSpectrum,
    individualHarmonics,
    mse,
    rmse,
    maxAbsError,
    gibbsOvershootPct,
    isDiscontinuous: false,
    convergenceCurve,
    equationSummary,
  };
}

export interface VideoFrameFourierSeriesResult {
  width: number;
  height: number;
  numHarmonics: number;
  reconstructedRgba: Uint8ClampedArray;
  mse: number;
  rmse: number;
  psnrDb: number;
}

/**
 * Applies 1D row-by-row Fourier Series partial-sum reconstruction (up to N harmonics)
 * to a video frame's luminance or color channel(s) so students can visually inspect
 * spatial harmonic synthesis as N varies.
 */
export function reconstructVideoFrameFourierSeries(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  component: 'luminance' | 'red' | 'green' | 'blue' | 'rgb',
  numHarmonics: number
): VideoFrameFourierSeriesResult {
  const N = Math.max(1, Math.min(Math.floor(width / 2), Math.round(numHarmonics)));
  const recRgba = new Uint8ClampedArray(width * height * 4);
  const channels = component === 'rgb' ? 3 : 1;

  // Precompute cosine/sine basis tables for fast row transform
  const cosTable = new Float64Array((N + 1) * width);
  const sinTable = new Float64Array((N + 1) * width);
  for (let n = 1; n <= N; n++) {
    for (let x = 0; x < width; x++) {
      const ang = (2 * Math.PI * n * x) / width;
      cosTable[n * width + x] = Math.cos(ang);
      sinTable[n * width + x] = Math.sin(ang);
    }
  }

  let sqErr = 0;
  const totalCount = width * height * channels;

  for (let y = 0; y < height; y++) {
    for (let ch = 0; ch < channels; ch++) {
      const row = new Float64Array(width);
      let sum = 0;
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        let v: number;
        if (component === 'rgb') {
          v = rgba[idx + ch] / 255;
        } else if (component === 'red') {
          v = rgba[idx] / 255;
        } else if (component === 'green') {
          v = rgba[idx + 1] / 255;
        } else if (component === 'blue') {
          v = rgba[idx + 2] / 255;
        } else {
          v = (0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]) / 255;
        }
        row[x] = v;
        sum += v;
      }

      const c0 = sum / width;
      const recRow = new Float64Array(width);
      recRow.fill(c0);

      for (let n = 1; n <= N; n++) {
        let cosAcc = 0;
        let sinAcc = 0;
        const off = n * width;
        for (let x = 0; x < width; x++) {
          cosAcc += row[x] * cosTable[off + x];
          sinAcc += row[x] * sinTable[off + x];
        }
        const an = (2 / width) * cosAcc;
        const bn = (2 / width) * sinAcc;
        for (let x = 0; x < width; x++) {
          recRow[x] += an * cosTable[off + x] + bn * sinTable[off + x];
        }
      }

      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const clamped = Math.max(0, Math.min(1, recRow[x]));
        const u8 = Math.round(clamped * 255);
        const diff = (clamped - row[x]) * 255;
        sqErr += diff * diff;

        if (component === 'rgb') {
          recRgba[idx + ch] = u8;
          recRgba[idx + 3] = 255;
        } else if (component === 'red') {
          recRgba[idx] = u8;
          recRgba[idx + 3] = 255;
        } else if (component === 'green') {
          recRgba[idx + 1] = u8;
          recRgba[idx + 3] = 255;
        } else if (component === 'blue') {
          recRgba[idx + 2] = u8;
          recRgba[idx + 3] = 255;
        } else {
          recRgba[idx] = u8;
          recRgba[idx + 1] = u8;
          recRgba[idx + 2] = u8;
          recRgba[idx + 3] = 255;
        }
      }
    }
  }

  const mse = sqErr / Math.max(1, totalCount);
  const rmse = Math.sqrt(mse);
  const psnrDb = mse > 1e-6 ? 10 * Math.log10((255 * 255) / mse) : 60;

  return {
    width,
    height,
    numHarmonics: N,
    reconstructedRgba: recRgba,
    mse,
    rmse,
    psnrDb,
  };
}

export interface PeriodicExtensionData {
  segmentT: number[];
  segmentY: number[];
  extendedT: number[];
  extendedY: number[];
  boundaryTimes: number[];
  boundaryJumpAmp: number;
  peakToPeakAmp: number;
  boundaryJumpPct: number;
  periodDurationSec: number;
  repetitions: number;
}

/**
 * Constructs the true periodic extension of a finite sampled segment `samples`
 * over `repetitions` periods by repeating the exact segment samples without
 * smoothing away boundary discontinuities.
 */
export function buildPeriodicExtensionData(
  samples: ArrayLike<number>,
  durationSec: number,
  startTimeSec = 0,
  repetitions = 4,
  maxPointsPerRep = 350
): PeriodicExtensionData {
  const M = Math.max(2, samples.length);
  const T = Math.max(1e-6, durationSec);
  const reps = Math.max(2, Math.min(6, Math.round(repetitions)));

  let yMin = Infinity;
  let yMax = -Infinity;
  for (let i = 0; i < M; i++) {
    const v = samples[i];
    if (v < yMin) yMin = v;
    if (v > yMax) yMax = v;
  }
  const peakToPeakAmp = Math.max(1e-9, yMax - yMin);
  const boundaryJumpAmp = Math.abs(samples[M - 1] - samples[0]);
  const boundaryJumpPct = (boundaryJumpAmp / peakToPeakAmp) * 100;

  const stride = M <= maxPointsPerRep ? 1 : Math.ceil(M / maxPointsPerRep);
  const segmentT: number[] = [];
  const segmentY: number[] = [];
  for (let i = 0; i < M; i += stride) {
    segmentT.push(startTimeSec + (i / M) * T);
    segmentY.push(samples[i]);
  }
  if ((M - 1) % stride !== 0) {
    segmentT.push(startTimeSec + ((M - 1) / M) * T);
    segmentY.push(samples[M - 1]);
  }

  const extendedT: number[] = [];
  const extendedY: number[] = [];
  const boundaryTimes: number[] = [];

  for (let rep = 0; rep <= reps; rep++) {
    boundaryTimes.push(startTimeSec + rep * T);
  }

  for (let rep = 0; rep < reps; rep++) {
    const repOffset = startTimeSec + rep * T;
    for (let j = 0; j < segmentT.length; j++) {
      extendedT.push(repOffset + (segmentT[j] - startTimeSec));
      extendedY.push(segmentY[j]);
    }
  }

  return {
    segmentT,
    segmentY,
    extendedT,
    extendedY,
    boundaryTimes,
    boundaryJumpAmp,
    peakToPeakAmp,
    boundaryJumpPct,
    periodDurationSec: T,
    repetitions: reps,
  };
}
