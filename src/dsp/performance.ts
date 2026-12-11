export interface SignalWaveformStats {
  peakMax: number;
  peakMin: number;
  peakAbs: number;
  rms: number;
  mean: number;
  avgPowerW: number;
}

export interface PerformanceComparisonResult {
  errorSignal: Float64Array;
  mse: number;
  rmse: number;
  peakError: number;
  correlation: number;
  outputSnrDb: number;
  origStats: SignalWaveformStats;
  recStats: SignalWaveformStats;
}

export interface PerformanceTableRow {
  parameter: string;
  measured: string;
  expected: string;
  unit: string;
  notes: string;
}

export function computeSignalStats(
  samples: ArrayLike<number>
): SignalWaveformStats {
  const N = samples.length;
  if (N === 0) {
    return {
      peakMax: 0,
      peakMin: 0,
      peakAbs: 0,
      rms: 0,
      mean: 0,
      avgPowerW: 0,
    };
  }

  let peakMax = -Infinity;
  let peakMin = Infinity;
  let peakAbs = 0;
  let sum = 0;
  let sumSq = 0;

  for (let i = 0; i < N; i++) {
    const v = samples[i];
    if (v > peakMax) peakMax = v;
    if (v < peakMin) peakMin = v;
    const a = Math.abs(v);
    if (a > peakAbs) peakAbs = a;
    sum += v;
    sumSq += v * v;
  }

  const mean = sum / N;
  const avgPowerW = sumSq / N;
  const rms = Math.sqrt(avgPowerW);

  return { peakMax, peakMin, peakAbs, rms, mean, avgPowerW };
}

export function computePerformanceComparison(
  orig: ArrayLike<number>,
  rec: ArrayLike<number>,
  edgeSkipFraction = 0.03
): PerformanceComparisonResult {
  const N = Math.min(orig.length, rec.length);
  const errorSignal = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    errorSignal[i] = rec[i] - orig[i];
  }

  const origStats = computeSignalStats(orig);
  const recStats = computeSignalStats(rec);

  if (N === 0) {
    return {
      errorSignal,
      mse: 0,
      rmse: 0,
      peakError: 0,
      correlation: 1,
      outputSnrDb: 80,
      origStats,
      recStats,
    };
  }

  const skip = N > 40 ? Math.floor(N * Math.max(0, Math.min(0.2, edgeSkipFraction))) : 0;
  const start = skip;
  const end = Math.max(start + 1, N - skip);
  const count = end - start;

  let sumErrSq = 0;
  let sumRefSq = 0;
  let sumRef = 0;
  let sumRec = 0;
  let peakError = 0;

  for (let i = start; i < end; i++) {
    const r = orig[i];
    const y = rec[i];
    const e = y - r;
    const absE = Math.abs(e);
    if (absE > peakError) peakError = absE;
    sumErrSq += e * e;
    sumRefSq += r * r;
    sumRef += r;
    sumRec += y;
  }

  const mse = sumErrSq / count;
  const rmse = Math.sqrt(mse);
  const meanR = sumRef / count;
  const meanY = sumRec / count;

  let cov = 0;
  let varR = 0;
  let varY = 0;
  for (let i = start; i < end; i++) {
    const dr = orig[i] - meanR;
    const dy = rec[i] - meanY;
    cov += dr * dy;
    varR += dr * dr;
    varY += dy * dy;
  }

  const correlation =
    varR > 1e-12 && varY > 1e-12 ? cov / Math.sqrt(varR * varY) : 0;
  const refPower = sumRefSq / count;
  const outputSnrDb =
    mse > 1e-15 && refPower > 0
      ? Math.min(120, 10 * Math.log10(refPower / mse))
      : 100;

  return {
    errorSignal,
    mse,
    rmse,
    peakError,
    correlation,
    outputSnrDb,
    origStats,
    recStats,
  };
}
