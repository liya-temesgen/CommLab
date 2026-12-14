import { besselJ, buildBesselSpectrumTable, type BesselSidebandRow } from './angleMod';
import { simulateAM } from './am';
import { resampleSignal, zeroPhaseLowPass4th } from './audioTx';
import { simulateDsbSc } from './dsbSc';
import { computeFFT, computeIFFT, computeSpectrum, nextPowerOfTwo } from './fft';
import { simulateFm, type FmDetectorType } from './fm';
import { computePerformanceComparison } from './performance';
import { simulatePm } from './pm';
import { simulateSsbSc, type SsbGenerationMethod, type SsbSideband } from './ssbSc';
import type { SpectrumResult } from './types';
import {
  computeSuperhetFrequencyPlan,
  processLongAudioSegmentCompare,
  runSchemeSuperheterodyneResult,
  type CompareSuperhetConfig,
  type ReceiverArchitectureMode,
  type SuperhetFrequencyPlan,
} from './compareSuperhet';

export type ModulationSchemeId = 'am' | 'dsb' | 'ssb' | 'fm' | 'pm';

export type SharedMessageType =
  | 'sinusoid'
  | 'square'
  | 'triangle'
  | 'composite'
  | 'custom';

export interface SharedMessageConfig {
  type: SharedMessageType;
  amplitude: number; // Am (V)
  frequencyHz: number; // fm (Hz)
  phaseDeg: number; // phi_m (deg)
  comp2Amplitude: number; // Second composite tone amplitude (V)
  comp2FrequencyHz: number; // Second composite tone frequency (Hz)
  comp2PhaseDeg: number; // Second composite tone phase (deg)
  customExpression: string; // Math expression in t, Am, fm, pi, e
  customBandwidthHz: number; // Assumed/estimated bandwidth W for custom math signal (Hz)
  durationSec: number; // Window duration T (s)
}

export interface ComparisonSchemeParams {
  am: {
    modulationIndex: number; // mu
    demodulator: 'auto' | 'envelope' | 'coherent';
    envelopeTauAuto?: boolean;
    envelopeTauMs?: number;
    loPhaseErrorDeg?: number;
    loFreqOffsetHz?: number;
  };
  dsb: {
    loPhaseErrorDeg: number;
    loFreqOffsetHz?: number;
  };
  ssb: {
    sideband: SsbSideband;
    method: SsbGenerationMethod;
    loPhaseErrorDeg?: number;
    loFreqOffsetHz?: number;
  };
  fm: {
    kf: number; // Hz/V
    detector: FmDetectorType;
    pllBandwidthAuto?: boolean;
    pllBandwidthHz?: number;
    pllTrackingRangeAuto?: boolean;
    pllTrackingRangeHz?: number;
    limiterEnabled?: boolean;
    preEmphasisEnabled?: boolean;
    deEmphasisEnabled?: boolean;
    emphasisCutoffHz?: number;
  };
  pm: {
    kp: number; // rad/V
    demodulator: 'pll' | 'freq-int';
    pllBandwidthAuto?: boolean;
    pllBandwidthHz?: number;
    pllTrackingRangeAuto?: boolean;
    pllTrackingRangeHz?: number;
    phaseEstimationErrorDeg?: number;
    freqOffsetHz?: number;
    limiterEnabled?: boolean;
  };
}

export interface ComparisonChannelConfig {
  noiseEnabled: boolean;
  snrDb: number;
  channelGain: number;
  noiseSeed: number;
}

export interface ComparisonCarrierConfig {
  carrierAmplitude: number; // Ac (V)
  carrierFrequencyHz: number; // fc (Hz)
}

export interface CustomMathPreset {
  id: string;
  label: string;
  expression: string;
  bandwidthHz: number;
  description: string;
}

export const CUSTOM_MATH_PRESETS: CustomMathPreset[] = [
  {
    id: 'damped-cos',
    label: 'Damped Cosine',
    expression: 'Am * exp(-10 * t) * cos(2 * pi * fm * t)',
    bandwidthHz: 45,
    description: 'Exponentially decaying cosine burst',
  },
  {
    id: 'multi-tone',
    label: 'Three-Tone Chord',
    expression:
      'Am * (0.55 * cos(2 * pi * fm * t) + 0.30 * sin(2 * pi * 2 * fm * t) + 0.20 * cos(2 * pi * 3 * fm * t))',
    bandwidthHz: 90,
    description: 'Harmonic multi-tone baseband signal',
  },
  {
    id: 'sinc-pulse',
    label: 'Sinc Pulse',
    expression: 'Am * sinc(2.5 * fm * (t - 0.08))',
    bandwidthHz: 40,
    description: 'Band-limited Nyquist-style sinc pulse centered at t = 80 ms',
  },
  {
    id: 'am-beat',
    label: 'Two-Tone Beat',
    expression: 'Am * cos(2 * pi * 0.25 * fm * t) * cos(2 * pi * fm * t)',
    bandwidthHz: 45,
    description: 'Slowly modulated beat envelope around fm',
  },
  {
    id: 'odd-harmonics',
    label: 'Band-Limited Square (5th Harm.)',
    expression:
      'Am * (sin(2 * pi * fm * t) + (1/3) * sin(2 * pi * 3 * fm * t) + (1/5) * sin(2 * pi * 5 * fm * t))',
    bandwidthHz: 140,
    description: 'Fourier partial sum up to 5th harmonic',
  },
];

// ---------------------------------------------------------------------------
// Safe Sandboxed Mathematical Expression Parser (no eval / no Function)
// ---------------------------------------------------------------------------

type Token =
  | { type: 'num'; value: number }
  | { type: 'id'; value: string }
  | { type: 'op'; value: '+' | '-' | '*' | '/' | '^' }
  | { type: 'lparen' }
  | { type: 'rparen' }
  | { type: 'comma' };

type ExprNode =
  | { kind: 'num'; value: number }
  | { kind: 'var'; name: string }
  | { kind: 'unary'; op: '+' | '-'; arg: ExprNode }
  | { kind: 'binary'; op: '+' | '-' | '*' | '/' | '^'; left: ExprNode; right: ExprNode }
  | { kind: 'call'; fn: string; args: ExprNode[] };

const CONSTANTS: Record<string, number> = {
  pi: Math.PI,
  PI: Math.PI,
  e: Math.E,
  E: Math.E,
};

const FUNCTIONS: Record<string, (...args: number[]) => number> = {
  sin: (x) => Math.sin(x),
  cos: (x) => Math.cos(x),
  tan: (x) => Math.tan(x),
  abs: (x) => Math.abs(x),
  exp: (x) => Math.exp(Math.max(-50, Math.min(50, x))),
  sqrt: (x) => Math.sqrt(Math.max(0, x)),
  log: (x) => Math.log(Math.max(1e-12, x)),
  ln: (x) => Math.log(Math.max(1e-12, x)),
  sign: (x) => (x > 0 ? 1 : x < 0 ? -1 : 0),
  sgn: (x) => (x > 0 ? 1 : x < 0 ? -1 : 0),
  sinc: (x) => (Math.abs(x) < 1e-8 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)),
  step: (x) => (x > 1e-12 ? 1 : x < -1e-12 ? 0 : 0.5),
  u: (x) => (x > 1e-12 ? 1 : x < -1e-12 ? 0 : 0.5),
  rect: (x) => (Math.abs(x) < 0.5 ? 1 : Math.abs(x) === 0.5 ? 0.5 : 0),
  tri: (x) => (2 / Math.PI) * Math.asin(Math.sin(2 * Math.PI * x)),
  saw: (x) => 2 * (((x % 1) + 1) % 1) - 1,
  min: (a, b) => Math.min(a, b),
  max: (a, b) => Math.max(a, b),
  pow: (a, b) => Math.pow(a, b),
};

function tokenizeMath(input: string): Token[] {
  const raw: Token[] = [];
  let i = 0;
  const n = input.length;

  while (i < n) {
    const ch = input[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      let end = i;
      let sawDot = ch === '.';
      end++;
      while (end < n) {
        const c = input[end];
        if (c >= '0' && c <= '9') {
          end++;
        } else if (c === '.' && !sawDot) {
          sawDot = true;
          end++;
        } else if ((c === 'e' || c === 'E') && end + 1 < n) {
          const next = input[end + 1];
          if ((next >= '0' && next <= '9') || next === '+' || next === '-') {
            end += 2;
            while (end < n && input[end] >= '0' && input[end] <= '9') end++;
            break;
          } else {
            break;
          }
        } else {
          break;
        }
      }
      const numStr = input.slice(i, end);
      const val = Number(numStr);
      if (!Number.isFinite(val)) {
        throw new Error(`Invalid number "${numStr}"`);
      }
      raw.push({ type: 'num', value: val });
      i = end;
      continue;
    }

    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      let end = i + 1;
      while (end < n) {
        const c = input[end];
        if (
          (c >= 'a' && c <= 'z') ||
          (c >= 'A' && c <= 'Z') ||
          (c >= '0' && c <= '9') ||
          c === '_'
        ) {
          end++;
        } else {
          break;
        }
      }
      raw.push({ type: 'id', value: input.slice(i, end) });
      i = end;
      continue;
    }

    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      raw.push({ type: 'op', value: ch });
      i++;
      continue;
    }
    if (ch === '(') {
      raw.push({ type: 'lparen' });
      i++;
      continue;
    }
    if (ch === ')') {
      raw.push({ type: 'rparen' });
      i++;
      continue;
    }
    if (ch === ',') {
      raw.push({ type: 'comma' });
      i++;
      continue;
    }
    throw new Error(`Unexpected character "${ch}"`);
  }

  // Insert implicit multiplication for cases like 2t, 2(t), (t)(t), 2pi
  const tokens: Token[] = [];
  for (let k = 0; k < raw.length; k++) {
    const cur = raw[k];
    if (tokens.length > 0) {
      const prev = tokens[tokens.length - 1];
      const prevIsValue = prev.type === 'num' || prev.type === 'rparen';
      const prevIsId = prev.type === 'id';
      const curStartsFactor =
        cur.type === 'num' || cur.type === 'id' || cur.type === 'lparen';

      if (prevIsValue && curStartsFactor) {
        tokens.push({ type: 'op', value: '*' });
      } else if (prevIsId && cur.type === 'num') {
        tokens.push({ type: 'op', value: '*' });
      }
    }
    tokens.push(cur);
  }

  return tokens;
}

function compileMathExpression(expression: string): ExprNode {
  const trimmed = expression.trim();
  if (!trimmed) {
    throw new Error('Expression cannot be empty');
  }
  const tokens = tokenizeMath(trimmed);
  let pos = 0;

  const peek = (): Token | undefined => tokens[pos];
  const consume = (): Token => tokens[pos++];

  const parseAddSub = (): ExprNode => {
    let node = parseMulDiv();
    while (true) {
      const tok = peek();
      if (tok && tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
        consume();
        const right = parseMulDiv();
        node = { kind: 'binary', op: tok.value, left: node, right };
      } else {
        break;
      }
    }
    return node;
  };

  const parseMulDiv = (): ExprNode => {
    let node = parsePower();
    while (true) {
      const tok = peek();
      if (tok && tok.type === 'op' && (tok.value === '*' || tok.value === '/')) {
        consume();
        const right = parsePower();
        node = { kind: 'binary', op: tok.value, left: node, right };
      } else {
        break;
      }
    }
    return node;
  };

  const parsePower = (): ExprNode => {
    const base = parseUnary();
    const tok = peek();
    if (tok && tok.type === 'op' && tok.value === '^') {
      consume();
      const exp = parsePower();
      return { kind: 'binary', op: '^', left: base, right: exp };
    }
    return base;
  };

  const parseUnary = (): ExprNode => {
    const tok = peek();
    if (tok && tok.type === 'op' && (tok.value === '+' || tok.value === '-')) {
      consume();
      return { kind: 'unary', op: tok.value, arg: parseUnary() };
    }
    return parsePrimary();
  };

  const parsePrimary = (): ExprNode => {
    const tok = peek();
    if (!tok) throw new Error('Unexpected end of expression');

    if (tok.type === 'num') {
      consume();
      return { kind: 'num', value: tok.value };
    }

    if (tok.type === 'lparen') {
      consume();
      const inner = parseAddSub();
      const close = peek();
      if (!close || close.type !== 'rparen') {
        throw new Error('Missing closing parenthesis ")"');
      }
      consume();
      return inner;
    }

    if (tok.type === 'id') {
      consume();
      const next = peek();
      if (next && next.type === 'lparen') {
        const fnName = tok.value.toLowerCase();
        if (!(fnName in FUNCTIONS)) {
          throw new Error(`Unknown function "${tok.value}"`);
        }
        consume(); // '('
        const args: ExprNode[] = [];
        if (peek()?.type !== 'rparen') {
          args.push(parseAddSub());
          while (peek()?.type === 'comma') {
            consume();
            args.push(parseAddSub());
          }
        }
        const close = peek();
        if (!close || close.type !== 'rparen') {
          throw new Error(`Missing ")" after ${tok.value}(...)`);
        }
        consume();
        if (args.length === 0) {
          throw new Error(`Function ${tok.value}() requires at least one argument`);
        }
        return { kind: 'call', fn: fnName, args };
      }
      return { kind: 'var', name: tok.value };
    }

    throw new Error('Unexpected token in expression');
  };

  const ast = parseAddSub();
  if (pos < tokens.length) {
    throw new Error('Unexpected trailing tokens in expression');
  }
  return ast;
}

function evalAst(
  node: ExprNode,
  vars: { t: number; Am: number; fm: number }
): number {
  switch (node.kind) {
    case 'num':
      return node.value;
    case 'var': {
      if (node.name === 't') return vars.t;
      if (node.name === 'Am' || node.name === 'A' || node.name === 'am') return vars.Am;
      if (node.name === 'fm' || node.name === 'f') return vars.fm;
      if (node.name in CONSTANTS) return CONSTANTS[node.name];
      throw new Error(`Unknown variable "${node.name}" (use t, Am, fm, pi, e)`);
    }
    case 'unary': {
      const v = evalAst(node.arg, vars);
      return node.op === '-' ? -v : v;
    }
    case 'binary': {
      const l = evalAst(node.left, vars);
      const r = evalAst(node.right, vars);
      switch (node.op) {
        case '+':
          return l + r;
        case '-':
          return l - r;
        case '*':
          return l * r;
        case '/':
          return Math.abs(r) < 1e-12 ? 0 : l / r;
        case '^':
          return Math.pow(l, r);
      }
      break;
    }
    case 'call': {
      const fn = FUNCTIONS[node.fn];
      const evaluated = node.args.map((a) => evalAst(a, vars));
      return fn(...evaluated);
    }
  }
  return 0;
}

export function evaluateCustomMathExpression(
  expression: string,
  Am: number,
  fm: number,
  fs: number,
  durationSec: number
): { samples: Float64Array; error: string | null } {
  const N = Math.max(64, Math.round(fs * durationSec));
  const samples = new Float64Array(N);

  try {
    const ast = compileMathExpression(expression);
    // Validate variable names once at t = 0
    evalAst(ast, { t: 0, Am, fm });
    for (let n = 0; n < N; n++) {
      const t = n / fs;
      const v = evalAst(ast, { t, Am, fm });
      samples[n] = Number.isFinite(v) ? Math.max(-50, Math.min(50, v)) : 0;
    }
    return { samples, error: null };
  } catch (err) {
    // Fallback to cosine so plots stay valid while displaying exact syntax error
    for (let n = 0; n < N; n++) {
      samples[n] = Am * Math.cos(2 * Math.PI * fm * (n / fs));
    }
    return {
      samples,
      error: err instanceof Error ? err.message : 'Invalid mathematical expression',
    };
  }
}

// ---------------------------------------------------------------------------
// Shared Message Synthesis & Helper Utilities
// ---------------------------------------------------------------------------

export const SCHEME_META: Record<
  ModulationSchemeId,
  {
    name: string;
    shortName: string;
    color: string;
    equation: string;
    category: 'Linear AM' | 'Angle Modulation';
  }
> = {
  am: {
    name: 'Conventional AM (DSB-FC)',
    shortName: 'Conventional AM',
    color: '#2563eb',
    equation: 's(t) = Ac[1 + μ·m_n(t)]cos(2πfct)',
    category: 'Linear AM',
  },
  dsb: {
    name: 'DSB-SC (Suppressed Carrier)',
    shortName: 'DSB-SC',
    color: '#7c3aed',
    equation: 's(t) = Ac·m(t)cos(2πfct)',
    category: 'Linear AM',
  },
  ssb: {
    name: 'SSB-SC (Single Sideband)',
    shortName: 'SSB-SC',
    color: '#0d9488',
    equation: 's(t) = (Ac/2)[m(t)cos(ωct) ∓ m̂(t)sin(ωct)]',
    category: 'Linear AM',
  },
  fm: {
    name: 'Frequency Modulation (FM)',
    shortName: 'FM',
    color: '#059669',
    equation: 's(t) = Ac cos(2πfct + 2πkf ∫m(τ)dτ)',
    category: 'Angle Modulation',
  },
  pm: {
    name: 'Phase Modulation (PM)',
    shortName: 'PM',
    color: '#d97706',
    equation: 's(t) = Ac cos(2πfct + kp·m(t))',
    category: 'Angle Modulation',
  },
};

export interface BlockStageData {
  id: string;
  title: string;
  shortLabel: string;
  category:
    | 'generator'
    | 'modulator'
    | 'transmitter'
    | 'channel'
    | 'receiver'
    | 'demodulator'
    | 'output';
  equation: string;
  purpose: string;
  signalLabel: string;
  signalUnit: string;
  values: number[];
  params: { label: string; value: string }[];
  frequencies?: { label: string; value: string }[];
  spectrum?: SpectrumResult;
  spectrumFocusHz?: { minHz: number; maxHz: number };
  playableAudio?: Float32Array;
  playableSampleRate?: number;
}

export interface SchemeDiagnostics {
  // Bandwidth & FFT validation
  fftSize: number;
  fftDfHz: number;
  bandwidthThresholdPct: number;
  bandwidthExplanation: string;
  // Carrier & sideband measurements
  carrierPeakV: number;
  usbPeakV: number;
  lsbPeakV: number;
  // AM specific
  envelopeTauUsedMs?: number;
  envelopeTauRecommendedMs?: number;
  envelopeTauMaxNoClipMs?: number;
  envelopeRipplePct?: number;
  diagonalClippingPct?: number;
  // Angle modulation / Bessel / PLL specific
  beta?: number;
  peakFreqDevHz?: number;
  peakPhaseDevRad?: number;
  pllLocked?: boolean;
  pllBandwidthHz?: number;
  pllTrackingRangeHz?: number;
  pllTrackingErrorRadRms?: number;
  phaseEstimationErrorDeg?: number;
  fmThresholdActive?: boolean;
  besselRows?: BesselSidebandRow[];
  // Coherent LO errors
  loPhaseErrorDeg?: number;
  loFreqOffsetHz?: number;
  // Superheterodyne frequency plan (when active)
  superhetPlan?: SuperhetFrequencyPlan;
}

export interface FmEmphasisAnalysis {
  preEmphasisEnabled: boolean;
  deEmphasisEnabled: boolean;
  cutoffHz: number;
  tauMs: number;
  normGain: number;
  tMs: number[];
  originalMsg: number[];
  preEmphasizedMsg: number[];
  demodBeforeDeEmphasis: number[];
  recoveredWithConfig: number[];
  respFreqsHz: number[];
  preMagDb: number[];
  deMagDb: number[];
  combinedMagDb: number[];
  snrWithoutEmphasisDb: number;
  snrWithBothDb: number;
  snrActiveDb: number;
  snrImprovementDb: number;
  rmseBaselineV: number;
  rmseActiveV: number;
  spectrumDemodBeforeDe: SpectrumResult;
  spectrumRecoveredActive: SpectrumResult;
  spectrumRecoveredBaseline: SpectrumResult;
}

export interface SharedMessageOutput {
  fs: number;
  tMs: number[];
  samples: Float64Array; // AC-coupled message entering modulators
  rawSamples: Float64Array; // Original signal before DC removal
  peakAmplitudeV: number;
  rmsAmplitudeV: number;
  powerW: number;
  dcRemovedV: number;
  bandwidthHz: number;
  equationText: string;
  parseError: string | null;
  spectrum: SpectrumResult;
}

export interface ExternalSharedMessageInput {
  samples: Float64Array;
  sampleRate: number;
  durationSec: number;
  bandwidthHz: number;
  channelMode?: 'stereo' | 'mono' | 'left' | 'right';
  stereoLeftSamples?: Float64Array;
  stereoRightSamples?: Float64Array;
  label: string;
  equationText: string;
}

export interface TechniqueComparisonResult {
  id: ModulationSchemeId;
  name: string;
  shortName: string;
  color: string;
  equation: string;
  demodulatorUsed: string;
  modulationDetail: string;
  statusNote: string;
  // Time-domain arrays on uniform display grid (length <= 1400)
  tMs: number[];
  referenceMessage: number[];
  modulated: number[];
  received: number[];
  recovered: number[];
  error: number[];
  // Full selected-segment waveform arrays (for long audio >0.36s, matching full segment timeline)
  fullTMs?: number[];
  fullReference?: number[];
  fullRecovered?: number[];
  fullError?: number[];
  // Optional full-rate baseband arrays for lossless audio WAV A/B playback (mono or stereo pair)
  recoveredAudio?: Float32Array;
  recoveredAudioRight?: Float32Array;
  recoveredAudioRate?: number;
  // All intermediate DSP stages for the Interactive Block Diagram
  stages: BlockStageData[];
  // Technical diagnostics (FFT resolution, Bessel table, PLL lock, envelope ripple/clipping)
  diagnostics: SchemeDiagnostics;
  // Spectra
  spectrumMod: SpectrumResult;
  spectrumRx: SpectrumResult;
  spectrumRec: SpectrumResult;
  // Metrics
  metrics: {
    channelSnrDb: number;
    outputSnrDb: number;
    snrGainDb: number | null;
    mse: number;
    rmse: number;
    correlation: number;
    theoreticalBandwidthHz: number;
    measuredBandwidthHz: number;
    transmittedPowerW: number;
    receivedPowerW: number;
    noisePowerW: number;
    powerEfficiencyNote: string;
    modulationMetricLabel: string;
  };
}

export interface DirectBaselineMetric {
  outputSnrDb: number;
  rmse: number;
  correlation: number;
  demodulatorUsed: string;
}

export interface ComparisonExperimentResult {
  sharedMessage: SharedMessageOutput;
  results: TechniqueComparisonResult[];
  fmEmphasisAnalysis: FmEmphasisAnalysis | null;
  nyquistWarning: string | null;
  receiverArchitecture?: ReceiverArchitectureMode;
  superhetPlanSummary?: SuperhetFrequencyPlan | null;
  directBaseline?: Partial<Record<ModulationSchemeId, DirectBaselineMetric>>;
}

function decimateIndices(length: number, maxPoints = 1400): number[] {
  if (length <= maxPoints) {
    const out = new Array<number>(length);
    for (let i = 0; i < length; i++) out[i] = i;
    return out;
  }
  const out = new Array<number>(maxPoints);
  const step = (length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    out[i] = Math.round(i * step);
  }
  return out;
}

function formatMessageEquation(cfg: SharedMessageConfig): string {
  const Am = cfg.amplitude.toFixed(2);
  const fm = cfg.frequencyHz.toFixed(0);
  const phi =
    Math.abs(cfg.phaseDeg) < 0.5
      ? ''
      : cfg.phaseDeg > 0
        ? ` + ${cfg.phaseDeg.toFixed(0)}°`
        : ` − ${Math.abs(cfg.phaseDeg).toFixed(0)}°`;

  switch (cfg.type) {
    case 'sinusoid':
      return `m(t) = ${Am} cos(2π·${fm}t${phi})`;
    case 'square':
      return `m(t) = ${Am} sgn(sin(2π·${fm}t${phi}))`;
    case 'triangle':
      return `m(t) = (2·${Am}/π) arcsin(sin(2π·${fm}t${phi}))`;
    case 'composite': {
      const phi2 =
        Math.abs(cfg.comp2PhaseDeg) < 0.5
          ? ''
          : cfg.comp2PhaseDeg > 0
            ? ` + ${cfg.comp2PhaseDeg.toFixed(0)}°`
            : ` − ${Math.abs(cfg.comp2PhaseDeg).toFixed(0)}°`;
      return `m(t) = ${Am} cos(2π·${fm}t${phi}) + ${cfg.comp2Amplitude.toFixed(2)} cos(2π·${cfg.comp2FrequencyHz.toFixed(0)}t${phi2})`;
    }
    case 'custom':
      return `m(t) = ${cfg.customExpression.trim() || '0'}`;
  }
}

export function generateSharedMessageSignal(
  cfg: SharedMessageConfig,
  carrierFrequencyHz: number
): SharedMessageOutput {
  const fs = 16000;
  const duration = Math.max(0.04, Math.min(0.3, cfg.durationSec));
  const N = Math.max(128, Math.round(fs * duration));
  const Am = Math.max(0.1, cfg.amplitude);
  const fm = Math.max(2, cfg.frequencyHz);
  const phiRad = (cfg.phaseDeg * Math.PI) / 180;

  let rawSamples: Float64Array = new Float64Array(N);
  let parseError: string | null = null;

  if (cfg.type === 'custom') {
    const evalRes = evaluateCustomMathExpression(
      cfg.customExpression,
      Am,
      fm,
      fs,
      duration
    );
    rawSamples = evalRes.samples;
    parseError = evalRes.error;
  } else {
    const phi2Rad = (cfg.comp2PhaseDeg * Math.PI) / 180;
    for (let n = 0; n < N; n++) {
      const t = n / fs;
      const th = 2 * Math.PI * fm * t + phiRad;
      switch (cfg.type) {
        case 'sinusoid':
          rawSamples[n] = Am * Math.cos(th);
          break;
        case 'square':
          rawSamples[n] = Am * (Math.sin(th) >= 0 ? 1 : -1);
          break;
        case 'triangle':
          rawSamples[n] = Am * (2 / Math.PI) * Math.asin(Math.sin(th));
          break;
        case 'composite':
          rawSamples[n] =
            Am * Math.cos(th) +
            cfg.comp2Amplitude * Math.cos(2 * Math.PI * cfg.comp2FrequencyHz * t + phi2Rad);
          break;
      }
    }
  }

  let sum = 0;
  for (let n = 0; n < N; n++) sum += rawSamples[n];
  const rawMean = sum / N;
  const dcRemovedV = Math.abs(rawMean) > 1e-4 ? rawMean : 0;

  const samples = new Float64Array(N);
  let peakAmplitudeV = 0;
  let sumSq = 0;
  for (let n = 0; n < N; n++) {
    const v = rawSamples[n] - dcRemovedV;
    samples[n] = v;
    const a = Math.abs(v);
    if (a > peakAmplitudeV) peakAmplitudeV = a;
    sumSq += v * v;
  }

  // Fallback tiny epsilon if user entered constant 0
  if (peakAmplitudeV < 1e-6) {
    peakAmplitudeV = Am;
  }

  const powerW = sumSq / N;
  const rmsAmplitudeV = Math.sqrt(powerW);

  let rawBandwidthHz = fm;
  if (cfg.type === 'composite') {
    rawBandwidthHz = Math.max(fm, cfg.comp2FrequencyHz);
  } else if (cfg.type === 'square' || cfg.type === 'triangle') {
    rawBandwidthHz = fm * 5;
  } else if (cfg.type === 'custom') {
    rawBandwidthHz = Math.max(5, cfg.customBandwidthHz);
  }

  const maxAllowedBw = Math.max(15, carrierFrequencyHz * 0.42);
  const bandwidthHz = Math.min(maxAllowedBw, Math.max(5, rawBandwidthHz));

  const spectrum = computeSpectrum(samples, fs, 'hann', Math.min(8192, Math.max(2048, N * 2)));
  const idxs = decimateIndices(N, 1200);
  const tMs = idxs.map((i) => (i / fs) * 1000);

  return {
    fs,
    tMs,
    samples,
    rawSamples,
    peakAmplitudeV,
    rmsAmplitudeV,
    powerW,
    dcRemovedV,
    bandwidthHz,
    equationText: formatMessageEquation(cfg),
    parseError,
    spectrum,
  };
}

function measureOccupiedBandwidthAroundFc(
  spec: SpectrumResult,
  fc: number,
  maxSearchSpanHz: number
): number {
  const lo = Math.max(0, fc - maxSearchSpanHz);
  const hi = fc + maxSearchSpanHz;
  let peak = 0;
  for (let k = 1; k < spec.freqsSingle.length; k++) {
    const f = spec.freqsSingle[k];
    if (f >= lo && f <= hi && spec.ampSingle[k] > peak) {
      peak = spec.ampSingle[k];
    }
  }
  if (peak < 1e-9) return 0;
  const thresh = peak * 0.025;
  let fMin = fc;
  let fMax = fc;
  for (let k = 1; k < spec.freqsSingle.length; k++) {
    const f = spec.freqsSingle[k];
    if (f < lo || f > hi) continue;
    if (spec.ampSingle[k] >= thresh) {
      if (f < fMin) fMin = f;
      if (f > fMax) fMax = f;
    }
  }
  return Math.max(0, fMax - fMin);
}

/**
 * Applies a matched 1st-order pre-emphasis H_pe(f) = 1 + j*(f / f_pe)
 * or de-emphasis H_de(f) = 1 / (1 + j*(f / f_pe)) using exact discrete
 * backward-Euler differentiation & exponential integrator so there are zero
 * boundary wrap-around spikes and net clean reconstruction is >45 dB.
 */
function applyEmphasisFilterFFT(
  signal: Float64Array,
  fs: number,
  cutoffHz: number,
  mode: 'pre' | 'de',
  gainScale = 1.0
): Float64Array {
  const N = signal.length;
  const out = new Float64Array(N);
  if (N < 4) return new Float64Array(signal);

  const fPe = Math.max(2, cutoffHz);
  const dt = 1 / Math.max(100, fs);
  const alpha = 1 / (2 * Math.PI * fPe * dt);

  if (mode === 'pre') {
    const prevSlope = signal[1] - signal[0];
    const mPrev0 = signal[0] - prevSlope;
    out[0] = (signal[0] + alpha * (signal[0] - mPrev0)) * gainScale;
    for (let n = 1; n < N; n++) {
      out[n] = (signal[n] + alpha * (signal[n] - signal[n - 1])) * gainScale;
    }
  } else {
    let prev = signal[0];
    out[0] = prev * gainScale;
    const invDenom = 1 / (1 + alpha);
    for (let n = 1; n < N; n++) {
      prev = (signal[n] + alpha * prev) * invDenom;
      out[n] = prev * gainScale;
    }
  }

  return out;
}

function resampleArrayLinear(src: ArrayLike<number>, targetLen: number): Float64Array {
  const out = new Float64Array(targetLen);
  if (src.length === 0 || targetLen === 0) return out;
  if (src.length === 1) {
    out.fill(src[0]);
    return out;
  }
  for (let i = 0; i < targetLen; i++) {
    const pos = targetLen > 1 ? (i / (targetLen - 1)) * (src.length - 1) : 0;
    const i0 = Math.floor(pos);
    const i1 = Math.min(src.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = src[i0] * (1 - frac) + src[i1] * frac;
  }
  return out;
}

function computeRms(arr: ArrayLike<number>): number {
  if (arr.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < arr.length; i++) s += arr[i] * arr[i];
  return Math.sqrt(s / arr.length);
}

function formatStatsParams(arr: ArrayLike<number>, unit: string): { label: string; value: string }[] {
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (Math.abs(v) > peak) peak = Math.abs(v);
    sumSq += v * v;
  }
  const rms = arr.length > 0 ? Math.sqrt(sumSq / arr.length) : 0;
  const power = arr.length > 0 ? sumSq / arr.length : 0;
  return [
    { label: 'Peak', value: `${peak.toFixed(3)} ${unit}` },
    { label: 'RMS', value: `${rms.toFixed(3)} ${unit}` },
    { label: 'Avg Power', value: `${power.toFixed(4)} ${unit === 'V' ? 'W' : `${unit}²`}` },
  ];
}

function wrapToPi(rad: number): number {
  let x = (rad + Math.PI) % (2 * Math.PI);
  if (x < 0) x += 2 * Math.PI;
  return x - Math.PI;
}

function createSharedMessageFromExternal(
  ext: ExternalSharedMessageInput,
  carrierFrequencyHz: number
): SharedMessageOutput {
  const fs = Math.max(4000, ext.sampleRate);
  const N = Math.max(64, ext.samples.length);
  const rawSamples = new Float64Array(ext.samples);
  let sum = 0;
  for (let n = 0; n < N; n++) sum += rawSamples[n];
  const rawMean = sum / N;
  const dcRemovedV = Math.abs(rawMean) > 1e-4 ? rawMean : 0;

  const samples = new Float64Array(N);
  let peakAmplitudeV = 0;
  let sumSq = 0;
  for (let n = 0; n < N; n++) {
    const v = rawSamples[n] - dcRemovedV;
    samples[n] = v;
    const a = Math.abs(v);
    if (a > peakAmplitudeV) peakAmplitudeV = a;
    sumSq += v * v;
  }
  if (peakAmplitudeV < 1e-6) peakAmplitudeV = 1.0;

  const powerW = sumSq / N;
  const rmsAmplitudeV = Math.sqrt(powerW);
  const maxAllowedBw = Math.max(15, carrierFrequencyHz * 0.44);
  const bandwidthHz = Math.min(maxAllowedBw, Math.max(5, ext.bandwidthHz));

  const spectrum = computeSpectrum(samples, fs, 'hann', Math.min(8192, Math.max(2048, N * 2)));
  const idxs = decimateIndices(N, 1200);
  const tMs = idxs.map((i) => (i / fs) * 1000);

  return {
    fs,
    tMs,
    samples,
    rawSamples,
    peakAmplitudeV,
    rmsAmplitudeV,
    powerW,
    dcRemovedV,
    bandwidthHz,
    equationText: ext.equationText,
    parseError: null,
    spectrum,
  };
}

function buildRecoveredAudioBuffer(
  recovered: Float64Array,
  srcFs: number,
  targetFs: number,
  bandwidthHz: number
): Float32Array {
  const safeCutoff = Math.min(targetFs * 0.44, Math.max(40, bandwidthHz * 1.15));
  const resampled =
    Math.abs(srcFs - targetFs) < 1
      ? recovered
      : resampleSignal(recovered, srcFs, targetFs, safeCutoff);
  const out = new Float32Array(resampled.length);
  for (let i = 0; i < resampled.length; i++) {
    out[i] = resampled[i];
  }
  return out;
}

function stereoChannelsDiffer(left: Float64Array, right: Float64Array): boolean {
  const len = Math.min(left.length, right.length);
  const step = Math.max(1, Math.floor(len / 512));
  for (let i = 0; i < len; i += step) {
    if (Math.abs(left[i] - right[i]) > 1e-4) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Unified Multi-Technique Experiment Runner
// ---------------------------------------------------------------------------

export function runModulationComparison(input: {
  messageConfig: SharedMessageConfig;
  selectedSchemes: ModulationSchemeId[];
  carrier: ComparisonCarrierConfig;
  schemeParams: ComparisonSchemeParams;
  channel: ComparisonChannelConfig;
  externalMessage?: ExternalSharedMessageInput | null;
  longAudioData?: ExternalSharedMessageInput | null;
  includeFullRecovered?: boolean;
  receiverArchitecture?: ReceiverArchitectureMode;
  superhetConfig?: CompareSuperhetConfig;
}): ComparisonExperimentResult {
  const {
    messageConfig,
    selectedSchemes,
    carrier,
    schemeParams,
    channel,
    externalMessage,
    longAudioData,
    includeFullRecovered,
    receiverArchitecture = 'direct',
    superhetConfig,
  } = input;
  const Ac = Math.max(0.2, carrier.carrierAmplitude);
  const fc = Math.max(250, carrier.carrierFrequencyHz);

  // Use inspection slice when externalMessage is long, or synthesize/use sharedMessage directly
  const inspectExternal: ExternalSharedMessageInput | null = externalMessage
    ? externalMessage.durationSec > 0.36
      ? {
          ...externalMessage,
          samples: externalMessage.samples.slice(
            0,
            Math.max(128, Math.round(0.35 * externalMessage.sampleRate))
          ),
          durationSec: 0.35,
        }
      : externalMessage
    : null;

  const inspectMessage = inspectExternal
    ? createSharedMessageFromExternal(inspectExternal, fc)
    : generateSharedMessageSignal(messageConfig, fc);

  const longSrc =
    longAudioData && longAudioData.samples.length / Math.max(4000, longAudioData.sampleRate) > 0.36
      ? longAudioData
      : externalMessage && externalMessage.durationSec > 0.36
        ? externalMessage
        : null;

  const sharedMessage = longSrc
    ? createSharedMessageFromExternal(longSrc, fc)
    : inspectMessage;

  const W = inspectMessage.bandwidthHz;
  const AmEff = inspectMessage.peakAmplitudeV;
  const fm = inspectExternal ? Math.max(20, Math.min(W, W * 0.5)) : Math.max(2, messageConfig.frequencyHz);
  const T = inspectExternal
    ? Math.max(0.04, Math.min(0.4, inspectExternal.durationSec))
    : Math.max(0.04, Math.min(0.3, messageConfig.durationSec));
  const safeCondCutoffHz = Math.min(fc * 0.44, Math.max(W <= 250 ? W * 2.5 : W * 1.15, fm * 2.5, 110));
  const rxLpfCutoffHz = Math.min(fc * 0.65, Math.max(W <= 250 ? W * 2.4 : W * 1.2, fm * 2.5, 100));

  const nyquistWarning =
    fc < 2.2 * W
      ? `Carrier frequency fc (${fc} Hz) is close to message bandwidth W (${W.toFixed(0)} Hz). Increase fc or lower fm for cleaner sideband separation.`
      : null;

  const results: TechniqueComparisonResult[] = [];
  let fmEmphasisAnalysis: FmEmphasisAnalysis | null = null;
  let directBaseline: Partial<Record<ModulationSchemeId, DirectBaselineMetric>> | undefined;

  if (receiverArchitecture === 'superheterodyne' && superhetConfig) {
    const planSummary = computeSuperhetFrequencyPlan(fc, superhetConfig);
    directBaseline = {};
    const baselineExp = runModulationComparison({
      messageConfig,
      selectedSchemes,
      carrier,
      schemeParams,
      channel,
      externalMessage: inspectExternal,
      longAudioData: null,
      includeFullRecovered: false,
      receiverArchitecture: 'direct',
    });
    for (const br of baselineExp.results) {
      directBaseline[br.id] = {
        outputSnrDb: br.metrics.outputSnrDb,
        rmse: br.metrics.rmse,
        correlation: br.metrics.correlation,
        demodulatorUsed: br.demodulatorUsed,
      };
    }

    for (const schemeId of selectedSchemes) {
      const shRes = runSchemeSuperheterodyneResult({
        sharedMessage: inspectMessage,
        schemeId,
        carrier,
        schemeParams,
        channel,
        superhet: superhetConfig,
        includeFullRecovered: Boolean(includeFullRecovered && !longSrc),
      });

      const activeAudioSrc = longSrc ?? (externalMessage && includeFullRecovered ? externalMessage : null);
      if (longSrc && includeFullRecovered) {
        const longProcessed = processLongAudioSegmentCompare({
          fullSamples: sharedMessage.samples,
          sampleRate: sharedMessage.fs,
          W,
          schemeId,
          carrier,
          schemeParams,
          channel,
          receiverArchitecture: 'superheterodyne',
          superhet: superhetConfig,
        });
        shRes.fullTMs = longProcessed.tMsFull;
        shRes.fullReference = longProcessed.refFull;
        shRes.fullRecovered = longProcessed.recFull;
        shRes.fullError = longProcessed.errFull;
        shRes.recoveredAudio = longProcessed.recoveredAudio;
        shRes.recoveredAudioRate = sharedMessage.fs;

        if (
          longSrc.channelMode === 'stereo' &&
          longSrc.stereoLeftSamples &&
          longSrc.stereoRightSamples
        ) {
          if (stereoChannelsDiffer(longSrc.stereoLeftSamples, longSrc.stereoRightSamples)) {
            const leftProc = processLongAudioSegmentCompare({
              fullSamples: longSrc.stereoLeftSamples,
              sampleRate: sharedMessage.fs,
              W,
              schemeId,
              carrier,
              schemeParams,
              channel,
              receiverArchitecture: 'superheterodyne',
              superhet: superhetConfig,
            });
            const rightProc = processLongAudioSegmentCompare({
              fullSamples: longSrc.stereoRightSamples,
              sampleRate: sharedMessage.fs,
              W,
              schemeId,
              carrier,
              schemeParams,
              channel,
              receiverArchitecture: 'superheterodyne',
              superhet: superhetConfig,
            });
            shRes.recoveredAudio = leftProc.recoveredAudio;
            shRes.recoveredAudioRight = rightProc.recoveredAudio;
          } else {
            shRes.recoveredAudioRight = longProcessed.recoveredAudio;
          }
        }

        shRes.metrics = {
          ...shRes.metrics,
          outputSnrDb: longProcessed.outputSnrDb,
          mse: longProcessed.mse,
          rmse: longProcessed.rmse,
          correlation: longProcessed.correlation,
          channelSnrDb: longProcessed.channelSnrDb,
          snrGainDb:
            channel.noiseEnabled && Number.isFinite(longProcessed.channelSnrDb)
              ? longProcessed.outputSnrDb - longProcessed.channelSnrDb
              : null,
          transmittedPowerW: longProcessed.txPowerW,
          receivedPowerW: longProcessed.rxPowerW,
          noisePowerW: longProcessed.noisePowerW,
        };
        const outStage = shRes.stages[shRes.stages.length - 1];
        if (outStage) {
          outStage.playableAudio = longProcessed.recoveredAudio;
          outStage.playableSampleRate = sharedMessage.fs;
          const longSnrGain =
            channel.noiseEnabled && Number.isFinite(longProcessed.channelSnrDb)
              ? `${longProcessed.outputSnrDb - longProcessed.channelSnrDb >= 0 ? '+' : ''}${(
                  longProcessed.outputSnrDb - longProcessed.channelSnrDb
                ).toFixed(1)} dB`
              : 'Clean Ch.';
          outStage.params = [
            { label: 'Output SNR', value: `${longProcessed.outputSnrDb.toFixed(1)} dB` },
            { label: 'SNR Gain', value: longSnrGain },
            { label: 'TX Power', value: `${longProcessed.txPowerW.toFixed(3)} W` },
          ];
        }
        const msgStage = shRes.stages[0];
        if (msgStage) {
          msgStage.playableAudio = buildRecoveredAudioBuffer(sharedMessage.samples, sharedMessage.fs, sharedMessage.fs, W);
          msgStage.playableSampleRate = sharedMessage.fs;
        }
      } else if (includeFullRecovered) {
        if (
          activeAudioSrc?.channelMode === 'stereo' &&
          activeAudioSrc.stereoLeftSamples &&
          activeAudioSrc.stereoRightSamples &&
          stereoChannelsDiffer(activeAudioSrc.stereoLeftSamples, activeAudioSrc.stereoRightSamples)
        ) {
          const leftProc = processLongAudioSegmentCompare({
            fullSamples: activeAudioSrc.stereoLeftSamples,
            sampleRate: sharedMessage.fs,
            W,
            schemeId,
            carrier,
            schemeParams,
            channel,
            receiverArchitecture: 'superheterodyne',
            superhet: superhetConfig,
          });
          const rightProc = processLongAudioSegmentCompare({
            fullSamples: activeAudioSrc.stereoRightSamples,
            sampleRate: sharedMessage.fs,
            W,
            schemeId,
            carrier,
            schemeParams,
            channel,
            receiverArchitecture: 'superheterodyne',
            superhet: superhetConfig,
          });
          shRes.recoveredAudio = leftProc.recoveredAudio;
          shRes.recoveredAudioRight = rightProc.recoveredAudio;
          shRes.recoveredAudioRate = sharedMessage.fs;
        }
        const msgStage = shRes.stages[0];
        if (msgStage) {
          msgStage.playableAudio = buildRecoveredAudioBuffer(inspectMessage.samples, inspectMessage.fs, inspectMessage.fs, W);
          msgStage.playableSampleRate = inspectMessage.fs;
        }
      }
      results.push(shRes);
    }

    return {
      sharedMessage,
      results,
      fmEmphasisAnalysis: baselineExp.fmEmphasisAnalysis,
      nyquistWarning,
      receiverArchitecture: 'superheterodyne',
      superhetPlanSummary: planSummary,
      directBaseline,
    };
  }

  const basebandFocusHz = { minHz: 0, maxHz: Math.max(180, W * 2.6) };

  for (const schemeId of selectedSchemes) {
    if (schemeId === 'am') {
      const mu = Math.max(0.1, Math.min(1.8, schemeParams.am.modulationIndex));
      const amFs = Math.max(16000, Math.ceil((12 * (fc + W)) / 1000) * 1000);
      const autoTauMs = Math.max(
        3.5 * (1000 / fc),
        Math.min(7.5, 900 / Math.sqrt(fc * Math.max(5, W)))
      );
      const useAutoTau = schemeParams.am.envelopeTauAuto !== false;
      const tauMs = useAutoTau
        ? autoTauMs
        : Math.max(0.15, Math.min(35, schemeParams.am.envelopeTauMs ?? autoTauMs));

      const loPhaseErr = schemeParams.am.loPhaseErrorDeg ?? 0;
      const loFreqOff = schemeParams.am.loFreqOffsetHz ?? 0;

      const sim = simulateAM({
        messageWaveform: 'sinusoid',
        messageAmplitude: AmEff,
        messageFrequency: fm,
        carrierAmplitude: Ac,
        carrierFrequency: fc,
        modulationIndex: mu,
        linkModulationIndex: false,
        samplingRate: amFs,
        duration: T,
        envelopeTauMs: tauMs,
        loPhaseErrorDeg: loPhaseErr,
        loFreqOffsetHz: loFreqOff,
        windowType: 'hann',
        channelMode: 'impaired',
        channelGain: channel.channelGain,
        noiseEnabled: channel.noiseEnabled,
        channelSnrDb: channel.snrDb,
        noiseSeed: channel.noiseSeed,
        agcEnabled: true,
        lpfCutoffHz: rxLpfCutoffHz,
        messageBandwidthHz: safeCondCutoffHz,
        rawMessageSamples: inspectMessage.samples,
        rawMessageSampleRate: inspectMessage.fs,
      });

      const useCoherent = schemeParams.am.demodulator === 'coherent';
      const rawDemod = useCoherent
        ? sim.demodCoherent
        : zeroPhaseLowPass4th(sim.demodEnvelope, amFs, rxLpfCutoffHz);
      const scaleToMessage = AmEff / Math.max(1e-6, Ac * mu);
      const recoveredScaled = new Float64Array(rawDemod.length);
      for (let i = 0; i < rawDemod.length; i++) {
        recoveredScaled[i] = rawDemod[i] * scaleToMessage;
      }

      // Compute envelope ripple & diagonal clipping metrics directly from diodeEnvelopeRaw
      let rippleSqSum = 0;
      let diagClipCount = 0;
      const envStart = Math.floor(sim.t.length * 0.08);
      const envEnd = Math.ceil(sim.t.length * 0.92);
      const agcG = Math.max(0.01, channel.channelGain);
      const tauSec = tauMs / 1000;
      const decayF = Math.exp(-1 / (amFs * tauSec));
      for (let i = envStart; i < envEnd; i++) {
        const scaledDiode = sim.diodeEnvelopeRaw[i] / agcG;
        const diff = scaledDiode - sim.idealEnvelopeUpper[i];
        rippleSqSum += diff * diff;
        if (i > 0) {
          const prevDiode = sim.diodeEnvelopeRaw[i - 1];
          const vRect = Math.max(0, sim.received[i]);
          const expectedDecay = prevDiode * decayF;
          if (vRect < expectedDecay && sim.idealEnvelopeUpper[i] < sim.idealEnvelopeUpper[i - 1] - 1e-4) {
            // Check if RC decay fails to track downward envelope slope
            if (scaledDiode > sim.idealEnvelopeUpper[i] * 1.03) {
              diagClipCount++;
            }
          }
        }
      }
      const envCount = Math.max(1, envEnd - envStart);
      const envelopeRipplePct = (Math.sqrt(rippleSqSum / envCount) / Math.max(1e-6, Ac)) * 100;
      const diagonalClippingPct = (diagClipCount / envCount) * 100;
      const tauMaxNoClipMs =
        mu < 0.99
          ? (1000 * Math.sqrt(Math.max(0.01, 1 - mu * mu))) / (2 * Math.PI * Math.max(1, W) * mu)
          : 1000 / (2 * Math.PI * Math.max(1, W));

      // Compute coherent mixer stage array if needed for block diagram
      const loArr = new Float64Array(sim.t.length);
      const mixerArr = new Float64Array(sim.t.length);
      const loPhiRad = (loPhaseErr * Math.PI) / 180;
      for (let i = 0; i < sim.t.length; i++) {
        const lo = 2 * Math.cos(2 * Math.PI * (fc + loFreqOff) * sim.t[i] + loPhiRad);
        loArr[i] = lo;
        mixerArr[i] = sim.received[i] * lo;
      }

      const perf = computePerformanceComparison(sim.message, recoveredScaled, 0.05);
      const idxs = decimateIndices(sim.t.length, 1400);
      const chSnr = sim.metrics.channelMeasuredSnrDb;
      const snrGainDb =
        channel.noiseEnabled && Number.isFinite(chSnr) ? perf.outputSnrDb - chSnr : null;

      const demodLabel = useCoherent
        ? 'Coherent Product Detector + LPF'
        : 'Diode + RC Envelope Detector + LPF';
      let statusNote = `${sim.metrics.modulationRegime} · η = ${sim.metrics.powerEfficiencyPct.toFixed(1)}%`;
      if (mu > 1.02 && !useCoherent) {
        statusNote = 'Over-modulated (μ > 1): phase reversal & envelope clipping distortion';
      } else if (mu > 1.02 && useCoherent) {
        statusNote = 'Over-modulated (μ > 1): recovered cleanly via coherent RX';
      } else if (!useCoherent && diagonalClippingPct > 8) {
        statusNote = `Diagonal clipping (${diagonalClippingPct.toFixed(0)}%): RC τ=${tauMs.toFixed(1)} ms too large`;
      } else if (!useCoherent && tauMs < 2.2 * (1000 / fc)) {
        statusNote = `Carrier ripple high (${envelopeRipplePct.toFixed(1)}%): RC τ=${tauMs.toFixed(1)} ms too small`;
      }

      const amFftSize = Math.min(4096, Math.max(2048, nextPowerOfTwo(sim.t.length)));
      const amRecSpec = computeSpectrum(recoveredScaled, amFs, 'hann', sim.spectrumModulated.fftSize);
      const amRxIntermSpec = useCoherent
        ? computeSpectrum(mixerArr, amFs, 'hann', amFftSize)
        : computeSpectrum(sim.diodeEnvelopeRaw, amFs, 'hann', amFftSize);
      const amRfFocus = {
        minHz: Math.max(0, fc - Math.max(W * 2.5, 220)),
        maxHz: fc + Math.max(W * 2.5, 220),
      };
      const amMixFocus = {
        minHz: 0,
        maxHz: Math.min(amFs * 0.48, 2 * fc + Math.max(W * 2.5, 250)),
      };
      const origAudioAm = includeFullRecovered && !longSrc
        ? buildRecoveredAudioBuffer(inspectMessage.samples, inspectMessage.fs, sharedMessage.fs, W)
        : undefined;
      const recAudioAm = includeFullRecovered && !longSrc
        ? buildRecoveredAudioBuffer(recoveredScaled, amFs, sharedMessage.fs, W)
        : undefined;

      const stages: BlockStageData[] = [
        {
          id: 'msg-gen',
          title: 'Message Generator',
          shortLabel: 'Message m(t)',
          category: 'generator',
          equation: inspectMessage.equationText,
          purpose: 'Generates the shared baseband information waveform m(t) normalized and AC-coupled before modulation.',
          signalLabel: 'm(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.message[i]),
          params: [
            ...formatStatsParams(sim.message, 'V'),
            { label: 'Bandwidth W', value: `${W.toFixed(0)} Hz` },
          ],
          frequencies: [{ label: 'Baseband W', value: `${W.toFixed(0)} Hz` }],
          spectrum: inspectMessage.spectrum,
          spectrumFocusHz: basebandFocusHz,
          playableAudio: origAudioAm,
          playableSampleRate: origAudioAm ? sharedMessage.fs : undefined,
        },
        {
          id: 'carrier-osc',
          title: 'Carrier Oscillator',
          shortLabel: 'Carrier c(t)',
          category: 'modulator',
          equation: `c(t) = ${Ac.toFixed(2)} cos(2π·${fc}t)`,
          purpose: 'Synthesizes the unmodulated high-frequency sinusoidal carrier wave at fc.',
          signalLabel: 'c(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.carrier[i]),
          params: [
            ...formatStatsParams(sim.carrier, 'V'),
            { label: 'Carrier fc', value: `${fc} Hz` },
          ],
          frequencies: [{ label: 'Carrier fc', value: `${fc} Hz` }],
          spectrum: computeSpectrum(sim.carrier, amFs, 'hann', amFftSize),
          spectrumFocusHz: amRfFocus,
        },
        {
          id: 'am-mod',
          title: 'AM Modulator & TX',
          shortLabel: 'AM TX s(t)',
          category: 'transmitter',
          equation: `s(t) = Ac[1 + μ·m_n(t)]cos(2πfct), μ = ${mu.toFixed(2)}`,
          purpose: 'Imprints the normalized baseband envelope onto the carrier amplitude while transmitting full carrier power.',
          signalLabel: 's(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.modulated[i]),
          params: [
            ...formatStatsParams(sim.modulated, 'V'),
            { label: 'Mod Index μ', value: mu.toFixed(2) },
            { label: 'Efficiency η', value: `${sim.metrics.powerEfficiencyPct.toFixed(1)}%` },
          ],
          frequencies: [
            { label: 'RF Carrier fc', value: `${fc} Hz` },
            { label: 'RF BW (2W)', value: `${(2 * W).toFixed(0)} Hz` },
          ],
          spectrum: sim.spectrumModulated,
          spectrumFocusHz: amRfFocus,
        },
        {
          id: 'awgn-ch',
          title: 'AWGN Channel',
          shortLabel: 'Channel r(t)',
          category: 'channel',
          equation: `r(t) = ${channel.channelGain.toFixed(2)}·s(t) + n(t)`,
          purpose: 'Applies linear channel attenuation/gain and calibrated additive white Gaussian noise at the target SNR.',
          signalLabel: 'r(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.received[i]),
          params: [
            ...formatStatsParams(sim.received, 'V'),
            {
              label: 'Ch. SNR',
              value: channel.noiseEnabled && Number.isFinite(chSnr) ? `${chSnr.toFixed(1)} dB` : 'Clean',
            },
          ],
          frequencies: [{ label: 'RF Input fc', value: `${fc} Hz` }],
          spectrum: sim.spectrumReceived,
          spectrumFocusHz: amRfFocus,
        },
        useCoherent
          ? {
              id: 'am-mixer',
              title: 'Coherent Product Mixer',
              shortLabel: 'Mixer y(t)',
              category: 'receiver',
              equation: `y_mix(t) = 2·r(t)·cos(2π(fc+${loFreqOff.toFixed(1)})t + ${loPhaseErr.toFixed(0)}°)`,
              purpose: 'Multiplies the received RF signal with a synchronized local oscillator, translating sidebands back to baseband plus 2fc.',
              signalLabel: 'y_mix(t)',
              signalUnit: 'V',
              values: idxs.map((i) => mixerArr[i]),
              params: [
                ...formatStatsParams(mixerArr, 'V'),
                { label: 'LO Δφ / Δf', value: `${loPhaseErr.toFixed(0)}° / ${loFreqOff.toFixed(1)} Hz` },
              ],
              frequencies: [
                { label: 'LO Freq', value: `${(fc + loFreqOff).toFixed(1)} Hz` },
                { label: '2·fc Image', value: `${(2 * fc).toFixed(0)} Hz` },
              ],
              spectrum: amRxIntermSpec,
              spectrumFocusHz: amMixFocus,
            }
          : {
              id: 'am-diode-rc',
              title: 'Diode + RC Envelope Detector',
              shortLabel: 'RC Envelope',
              category: 'receiver',
              equation: `v_c[n] = max(0, r[n]) ≥ v_c[n-1] ? v_rect : v_c[n-1]·exp(-Δt/τ), τ = ${tauMs.toFixed(2)} ms`,
              purpose: 'Half-wave rectifies r(t) and tracks peaks via an RC discharge network; too small τ causes ripple, too large τ causes diagonal clipping.',
              signalLabel: 'v_env(t)',
              signalUnit: 'V',
              values: idxs.map((i) => sim.diodeEnvelopeRaw[i]),
              params: [
                ...formatStatsParams(sim.diodeEnvelopeRaw, 'V'),
                { label: 'RC τ', value: `${tauMs.toFixed(2)} ms` },
                { label: 'Diag Clip', value: `${diagonalClippingPct.toFixed(1)}%` },
              ],
              frequencies: [
                { label: '1/(2πτ)', value: `${(1000 / (2 * Math.PI * tauMs)).toFixed(0)} Hz` },
                { label: 'Carrier fc', value: `${fc} Hz` },
              ],
              spectrum: amRxIntermSpec,
              spectrumFocusHz: basebandFocusHz,
            },
        {
          id: 'am-lpf',
          title: 'LPF, DC Block & AGC',
          shortLabel: 'Demod LPF',
          category: 'demodulator',
          equation: `m̂(t) = (Am/(Ac·μ))·LPF{det_out(t) - DC}`,
          purpose: 'Strips the DC carrier offset and high-frequency 2fc/ripple terms, then scales by AGC to reconstruct m(t).',
          signalLabel: 'm̂_pre(t)',
          signalUnit: 'V',
          values: idxs.map((i) => recoveredScaled[i]),
          params: [
            ...formatStatsParams(recoveredScaled, 'V'),
            { label: 'LPF Cutoff', value: `${rxLpfCutoffHz.toFixed(0)} Hz` },
          ],
          frequencies: [{ label: 'LPF Cutoff', value: `${rxLpfCutoffHz.toFixed(0)} Hz` }],
          spectrum: amRecSpec,
          spectrumFocusHz: basebandFocusHz,
          playableAudio: recAudioAm,
          playableSampleRate: recAudioAm ? sharedMessage.fs : undefined,
        },
        {
          id: 'recovered-out',
          title: 'Recovered Message',
          shortLabel: 'Output m̂(t)',
          category: 'output',
          equation: `m̂(t) = LPF{y_det(t)}`,
          purpose: 'Final recovered baseband output evaluated against original m(t) for post-detection output SNR.',
          signalLabel: 'm̂(t)',
          signalUnit: 'V',
          values: idxs.map((i) => recoveredScaled[i]),
          params: [
            { label: 'Output SNR', value: `${perf.outputSnrDb.toFixed(1)} dB` },
            {
              label: 'SNR Gain',
              value:
                snrGainDb !== null
                  ? `${snrGainDb >= 0 ? '+' : ''}${snrGainDb.toFixed(1)} dB`
                  : 'Clean Ch.',
            },
            { label: 'Theory BW', value: `${(2 * W).toFixed(0)} Hz` },
          ],
          frequencies: [{ label: 'Baseband W', value: `${W.toFixed(0)} Hz` }],
          spectrum: amRecSpec,
          spectrumFocusHz: basebandFocusHz,
          playableAudio: recAudioAm,
          playableSampleRate: recAudioAm ? sharedMessage.fs : undefined,
        },
      ];

      const measBw = measureOccupiedBandwidthAroundFc(
        sim.spectrumModulated,
        fc,
        Math.max(W * 1.8, 120)
      );

      results.push({
        id: 'am',
        name: SCHEME_META.am.name,
        shortName: SCHEME_META.am.shortName,
        color: SCHEME_META.am.color,
        equation: SCHEME_META.am.equation,
        demodulatorUsed: demodLabel,
        modulationDetail: `μ = ${mu.toFixed(2)}${!useCoherent ? ` · τ = ${tauMs.toFixed(1)} ms` : ''}`,
        statusNote,
        tMs: idxs.map((i) => sim.t[i] * 1000),
        referenceMessage: idxs.map((i) => sim.message[i]),
        modulated: idxs.map((i) => sim.modulated[i]),
        received: idxs.map((i) => sim.received[i]),
        recovered: idxs.map((i) => recoveredScaled[i]),
        error: idxs.map((i) => perf.errorSignal[i]),
        recoveredAudio: recAudioAm,
        recoveredAudioRate: recAudioAm ? sharedMessage.fs : undefined,
        stages,
        diagnostics: {
          fftSize: sim.spectrumModulated.fftSize,
          fftDfHz: sim.spectrumModulated.df,
          bandwidthThresholdPct: 2.5,
          bandwidthExplanation: `Theory B = 2W = ${(2 * W).toFixed(0)} Hz; measured span uses 2.5% (−32 dB) threshold with FFT bin resolution Δf = ${sim.spectrumModulated.df.toFixed(2)} Hz and Hann window main-lobe width (~4·Δf).`,
          carrierPeakV: sim.metrics.measuredCarrierPeakV,
          usbPeakV: sim.metrics.measuredUpperSidebandV,
          lsbPeakV: sim.metrics.measuredLowerSidebandV,
          envelopeTauUsedMs: tauMs,
          envelopeTauRecommendedMs: sim.metrics.recommendedTauMs,
          envelopeTauMaxNoClipMs: tauMaxNoClipMs,
          envelopeRipplePct,
          diagonalClippingPct,
          loPhaseErrorDeg: loPhaseErr,
          loFreqOffsetHz: loFreqOff,
        },
        spectrumMod: sim.spectrumModulated,
        spectrumRx: sim.spectrumReceived,
        spectrumRec: amRecSpec,
        metrics: {
          channelSnrDb: chSnr,
          outputSnrDb: perf.outputSnrDb,
          snrGainDb,
          mse: perf.mse,
          rmse: perf.rmse,
          correlation: perf.correlation,
          theoreticalBandwidthHz: 2 * W,
          measuredBandwidthHz: measBw,
          transmittedPowerW: sim.metrics.measuredTotalPowerW,
          receivedPowerW: sim.metrics.channelReceivedPowerW,
          noisePowerW: sim.metrics.channelNoisePowerW,
          powerEfficiencyNote: `${sim.metrics.powerEfficiencyPct.toFixed(1)}% in sidebands`,
          modulationMetricLabel: `μ = ${mu.toFixed(2)}`,
        },
      });
    } else if (schemeId === 'dsb') {
      const loPhaseErr = schemeParams.dsb.loPhaseErrorDeg;
      const loFreqOff = schemeParams.dsb.loFreqOffsetHz ?? 0;
      const sim = simulateDsbSc({
        messageWaveform: 'sinusoid',
        messageAmplitude: AmEff,
        messageFrequency: fm,
        messagePhaseDeg: 0,
        comp2Amplitude: 0.5,
        comp2Frequency: fm * 2,
        comp2PhaseDeg: 0,
        durationSec: T,
        rawMessageSamples: inspectMessage.samples,
        rawMessageSampleRate: inspectMessage.fs,
        messageBandwidthHz: safeCondCutoffHz,
        carrierAmplitude: Ac,
        carrierFrequency: fc,
        carrierPhaseDeg: 0,
        channelMode: 'impaired',
        channelGain: channel.channelGain,
        noiseEnabled: channel.noiseEnabled,
        channelSnrDb: channel.snrDb,
        channelPhaseDisturbanceDeg: 0,
        noiseSeed: channel.noiseSeed,
        loAmplitude: 1.0,
        loPhaseErrorDeg: loPhaseErr,
        loFreqOffsetHz: loFreqOff,
        lpfCutoffHz: rxLpfCutoffHz,
        lpfOrder: 4,
        lpfType: 'fir-blackman',
        agcEnabled: true,
        costasInitPhaseDeg: 20,
        costasLoopGain: 1.2,
        squaringPhaseFlip180: false,
        windowType: 'hann',
      });

      const perf = computePerformanceComparison(sim.message, sim.recoveredMessage, 0.05);
      const idxs = decimateIndices(sim.t.length, 1400);
      const chSnr = sim.metrics.channelSnrDb;
      const snrGainDb =
        channel.noiseEnabled && Number.isFinite(chSnr) ? perf.outputSnrDb - chSnr : null;

      let statusNote = `100% sideband power · Carrier supp. ${sim.metrics.carrierSuppressionDb.toFixed(1)} dB`;
      if (Math.abs(loFreqOff) > 0.2) {
        statusNote = `LO Δf = ${loFreqOff.toFixed(1)} Hz causes cos(2π·Δf·t) envelope beating`;
      } else if (Math.abs(loPhaseErr) > 1) {
        statusNote = `Attenuated by cos(${loPhaseErr.toFixed(0)}°) = ${Math.cos((loPhaseErr * Math.PI) / 180).toFixed(2)}`;
      }

      const dsbFs = sim.metrics.sampleRateHz;
      const dsbFftSize = Math.min(4096, Math.max(2048, nextPowerOfTwo(sim.t.length)));
      const dsbRfFocus = {
        minHz: Math.max(0, fc - Math.max(W * 2.5, 220)),
        maxHz: fc + Math.max(W * 2.5, 220),
      };
      const dsbMixFocus = {
        minHz: 0,
        maxHz: Math.min(dsbFs * 0.48, 2 * fc + Math.max(W * 2.5, 250)),
      };
      const origAudioDsb = includeFullRecovered && !longSrc
        ? buildRecoveredAudioBuffer(inspectMessage.samples, inspectMessage.fs, sharedMessage.fs, W)
        : undefined;
      const recAudioDsb = includeFullRecovered && !longSrc
        ? buildRecoveredAudioBuffer(sim.recoveredMessage, dsbFs, sharedMessage.fs, W)
        : undefined;

      const stages: BlockStageData[] = [
        {
          id: 'msg-gen',
          title: 'Message Generator',
          shortLabel: 'Message m(t)',
          category: 'generator',
          equation: inspectMessage.equationText,
          purpose: 'Generates the zero-mean baseband message m(t) prior to balanced product modulation.',
          signalLabel: 'm(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.message[i]),
          params: [...formatStatsParams(sim.message, 'V'), { label: 'Bandwidth W', value: `${W.toFixed(0)} Hz` }],
          frequencies: [{ label: 'Baseband W', value: `${W.toFixed(0)} Hz` }],
          spectrum: inspectMessage.spectrum,
          spectrumFocusHz: basebandFocusHz,
          playableAudio: origAudioDsb,
          playableSampleRate: origAudioDsb ? sharedMessage.fs : undefined,
        },
        {
          id: 'carrier-osc',
          title: 'Carrier Oscillator',
          shortLabel: 'Carrier c(t)',
          category: 'modulator',
          equation: `c(t) = ${Ac.toFixed(2)} cos(2π·${fc}t)`,
          purpose: 'Provides the high-frequency carrier cos(2πfct) for suppressed-carrier multiplication.',
          signalLabel: 'c(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.carrier[i]),
          params: [...formatStatsParams(sim.carrier, 'V'), { label: 'Carrier fc', value: `${fc} Hz` }],
          frequencies: [{ label: 'Carrier fc', value: `${fc} Hz` }],
          spectrum: computeSpectrum(sim.carrier, dsbFs, 'hann', dsbFftSize),
          spectrumFocusHz: dsbRfFocus,
        },
        {
          id: 'dsb-mod',
          title: 'Balanced Product Modulator & TX',
          shortLabel: 'DSB-SC s(t)',
          category: 'transmitter',
          equation: `s(t) = Ac·m(t)·cos(2πfct)`,
          purpose: 'Multiplies m(t) directly by the carrier, suppressing the unmodulated carrier spike so 100% of TX power is in USB + LSB.',
          signalLabel: 's(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.transmitted[i]),
          params: [
            ...formatStatsParams(sim.transmitted, 'V'),
            { label: 'Carrier Supp.', value: `${sim.metrics.carrierSuppressionDb.toFixed(1)} dB` },
          ],
          frequencies: [
            { label: 'Suppressed fc', value: `${fc} Hz` },
            { label: 'RF BW (2W)', value: `${(2 * W).toFixed(0)} Hz` },
          ],
          spectrum: sim.spectrumTransmitted,
          spectrumFocusHz: dsbRfFocus,
        },
        {
          id: 'awgn-ch',
          title: 'AWGN Channel',
          shortLabel: 'Channel r(t)',
          category: 'channel',
          equation: `r(t) = ${channel.channelGain.toFixed(2)}·s(t) + n(t)`,
          purpose: 'Attenuates the transmitted DSB-SC waveform by g and adds calibrated AWGN.',
          signalLabel: 'r(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.received[i]),
          params: [
            ...formatStatsParams(sim.received, 'V'),
            { label: 'Ch. SNR', value: channel.noiseEnabled && Number.isFinite(chSnr) ? `${chSnr.toFixed(1)} dB` : 'Clean' },
          ],
          frequencies: [{ label: 'RF Input fc', value: `${fc} Hz` }],
          spectrum: sim.spectrumReceived,
          spectrumFocusHz: dsbRfFocus,
        },
        {
          id: 'rx-lo',
          title: 'Receiver Local Oscillator',
          shortLabel: 'LO c_LO(t)',
          category: 'receiver',
          equation: `c_LO(t) = cos(2π(${fc} + ${loFreqOff.toFixed(1)})t + ${loPhaseErr.toFixed(0)}°)`,
          purpose: 'Synthesizes the receiver local reference carrier; phase error Δφ scales output by cos(Δφ), while frequency offset Δf causes periodic beating.',
          signalLabel: 'c_LO(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.localOscillator[i]),
          params: [
            { label: 'LO Δφ', value: `${loPhaseErr.toFixed(0)}°` },
            { label: 'LO Δf', value: `${loFreqOff.toFixed(1)} Hz` },
            { label: 'cos(Δφ)', value: Math.cos((loPhaseErr * Math.PI) / 180).toFixed(3) },
          ],
          frequencies: [{ label: 'LO Freq', value: `${(fc + loFreqOff).toFixed(1)} Hz` }],
          spectrum: computeSpectrum(sim.localOscillator, dsbFs, 'hann', dsbFftSize),
          spectrumFocusHz: dsbRfFocus,
        },
        {
          id: 'rx-mixer',
          title: 'Coherent Product Mixer',
          shortLabel: 'Mixer y(t)',
          category: 'receiver',
          equation: `y_mix(t) = 2·r(t)·c_LO(t) = g·Ac·m(t)[cos(2πΔft + Δφ) + cos(4πfct + ...)]`,
          purpose: 'Down-converts the USB/LSB sidebands to baseband alongside a double-frequency component around 2fc.',
          signalLabel: 'y_mix(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.productOutput[i]),
          params: formatStatsParams(sim.productOutput, 'V'),
          frequencies: [
            { label: 'Baseband', value: `0–${W.toFixed(0)} Hz` },
            { label: '2·fc Sum', value: `${(2 * fc).toFixed(0)} Hz` },
          ],
          spectrum: computeSpectrum(sim.productOutput, dsbFs, 'hann', dsbFftSize),
          spectrumFocusHz: dsbMixFocus,
        },
        {
          id: 'rx-lpf',
          title: 'FIR Blackman LPF + AGC',
          shortLabel: 'LPF Out',
          category: 'demodulator',
          equation: `m̂(t) = LPF{y_mix(t)} / (g·Ac·A'_c)`,
          purpose: 'Rejects the 2fc mixing image and out-of-band noise while passing the baseband message.',
          signalLabel: 'LPF out',
          signalUnit: 'V',
          values: idxs.map((i) => sim.lpfOutput[i]),
          params: [...formatStatsParams(sim.lpfOutput, 'V'), { label: 'LPF Cutoff', value: `${rxLpfCutoffHz.toFixed(0)} Hz` }],
          frequencies: [{ label: 'LPF Cutoff', value: `${rxLpfCutoffHz.toFixed(0)} Hz` }],
          spectrum: computeSpectrum(sim.lpfOutput, dsbFs, 'hann', dsbFftSize),
          spectrumFocusHz: basebandFocusHz,
          playableAudio: recAudioDsb,
          playableSampleRate: recAudioDsb ? sharedMessage.fs : undefined,
        },
        {
          id: 'recovered-out',
          title: 'Recovered Message',
          shortLabel: 'Output m̂(t)',
          category: 'output',
          equation: `m̂(t) ≈ m(t)·cos(2πΔft + Δφ)`,
          purpose: 'Final AGC-normalized recovered signal compared against original m(t).',
          signalLabel: 'm̂(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.recoveredMessage[i]),
          params: [
            { label: 'Output SNR', value: `${perf.outputSnrDb.toFixed(1)} dB` },
            {
              label: 'SNR Gain',
              value:
                snrGainDb !== null
                  ? `${snrGainDb >= 0 ? '+' : ''}${snrGainDb.toFixed(1)} dB`
                  : 'Clean Ch.',
            },
            { label: 'Theory BW', value: `${(2 * W).toFixed(0)} Hz` },
          ],
          frequencies: [{ label: 'Baseband W', value: `${W.toFixed(0)} Hz` }],
          spectrum: sim.spectrumRecovered,
          spectrumFocusHz: basebandFocusHz,
          playableAudio: recAudioDsb,
          playableSampleRate: recAudioDsb ? sharedMessage.fs : undefined,
        },
      ];

      results.push({
        id: 'dsb',
        name: SCHEME_META.dsb.name,
        shortName: SCHEME_META.dsb.shortName,
        color: SCHEME_META.dsb.color,
        equation: SCHEME_META.dsb.equation,
        demodulatorUsed: 'Coherent Product Detector + LPF',
        modulationDetail: `LO Δφ=${loPhaseErr.toFixed(0)}° · Δf=${loFreqOff.toFixed(1)} Hz`,
        statusNote,
        tMs: idxs.map((i) => sim.t[i] * 1000),
        referenceMessage: idxs.map((i) => sim.message[i]),
        modulated: idxs.map((i) => sim.transmitted[i]),
        received: idxs.map((i) => sim.received[i]),
        recovered: idxs.map((i) => sim.recoveredMessage[i]),
        error: idxs.map((i) => perf.errorSignal[i]),
        recoveredAudio: recAudioDsb,
        recoveredAudioRate: recAudioDsb ? sharedMessage.fs : undefined,
        stages,
        diagnostics: {
          fftSize: sim.spectrumTransmitted.fftSize,
          fftDfHz: sim.spectrumTransmitted.df,
          bandwidthThresholdPct: 2.0,
          bandwidthExplanation: `Theory B = 2W = ${(2 * W).toFixed(0)} Hz (USB + LSB); measured span uses 2% (−34 dB) threshold with Δf = ${sim.spectrumTransmitted.df.toFixed(2)} Hz.`,
          carrierPeakV: sim.metrics.residualCarrierV,
          usbPeakV: sim.metrics.measuredUsbPeakV,
          lsbPeakV: sim.metrics.measuredLsbPeakV,
          loPhaseErrorDeg: loPhaseErr,
          loFreqOffsetHz: loFreqOff,
        },
        spectrumMod: sim.spectrumTransmitted,
        spectrumRx: sim.spectrumReceived,
        spectrumRec: sim.spectrumRecovered,
        metrics: {
          channelSnrDb: chSnr,
          outputSnrDb: perf.outputSnrDb,
          snrGainDb,
          mse: perf.mse,
          rmse: perf.rmse,
          correlation: perf.correlation,
          theoreticalBandwidthHz: 2 * W,
          measuredBandwidthHz: sim.metrics.measuredBandwidthHz,
          transmittedPowerW: sim.metrics.measuredTxPowerW,
          receivedPowerW: sim.metrics.receivedPowerW,
          noisePowerW: sim.metrics.noisePowerW,
          powerEfficiencyNote: '100% in sidebands',
          modulationMetricLabel: `LO Δφ=${loPhaseErr.toFixed(0)}°, Δf=${loFreqOff.toFixed(1)} Hz`,
        },
      });
    } else if (schemeId === 'ssb') {
      const loPhaseErr = schemeParams.ssb.loPhaseErrorDeg ?? 0;
      const loFreqOff = schemeParams.ssb.loFreqOffsetHz ?? 0;

      const sim = simulateSsbSc({
        messageWaveform: 'sinusoid',
        messageAmplitude: AmEff,
        messageFrequency: fm,
        messagePhaseDeg: 0,
        comp2Amplitude: 0.5,
        comp2Frequency: fm * 2,
        comp2PhaseDeg: 0,
        durationSec: T,
        rawMessageSamples: inspectMessage.samples,
        rawMessageSampleRate: inspectMessage.fs,
        messageBandwidthHz: safeCondCutoffHz,
        carrierAmplitude: Ac,
        carrierFrequency: fc,
        carrierPhaseDeg: 0,
        method: schemeParams.ssb.method,
        sideband: schemeParams.ssb.sideband,
        autoAlignFilter: true,
        bpfLowHz: fc + 5,
        bpfHighHz: fc + W + 25,
        bpfBandwidthHz: Math.max(40, W * 1.35),
        bpfTransitionHz: Math.max(15, W * 0.25),
        phaseShiftErrorDeg: 0,
        channelMode: 'impaired',
        channelGain: channel.channelGain,
        noiseEnabled: channel.noiseEnabled,
        channelSnrDb: channel.snrDb,
        channelPhaseDisturbanceDeg: 0,
        noiseSeed: channel.noiseSeed,
        loAmplitude: 1.0,
        loPhaseErrorDeg: loPhaseErr,
        loFreqOffsetHz: loFreqOff,
        lpfCutoffHz: rxLpfCutoffHz,
        lpfOrder: 4,
        lpfType: 'fir-blackman',
        agcEnabled: true,
        windowType: 'hann',
      });

      const perf = computePerformanceComparison(sim.message, sim.recoveredMessage, 0.05);
      const idxs = decimateIndices(sim.t.length, 1400);
      const chSnr = sim.metrics.channelSnrDb;
      const snrGainDb =
        channel.noiseEnabled && Number.isFinite(chSnr) ? perf.outputSnrDb - chSnr : null;

      const measuredSsbBw = measureOccupiedBandwidthAroundFc(
        sim.spectrumTransmitted,
        fc,
        Math.max(W * 1.5, 100)
      );

      let ssbStatus = `50% BW savings · Sideband supp. ${sim.metrics.sidebandSuppressionDb.toFixed(1)} dB`;
      if (Math.abs(loFreqOff) > 0.2) {
        ssbStatus = `LO Δf=${loFreqOff.toFixed(1)} Hz shifts spectrum by ${loFreqOff.toFixed(1)} Hz`;
      } else if (Math.abs(loPhaseErr) > 1) {
        ssbStatus = `LO Δφ=${loPhaseErr.toFixed(0)}° mixes Hilbert quadrature m̂_H(t)·sin(Δφ)`;
      }

      const isPhaseShift = schemeParams.ssb.method === 'phase-shift';
      const ssbFs = sim.metrics.sampleRateHz;
      const ssbFftSize = Math.min(4096, Math.max(2048, nextPowerOfTwo(sim.t.length)));
      const ssbRfFocus = {
        minHz: Math.max(0, fc - Math.max(W * 2.2, 200)),
        maxHz: fc + Math.max(W * 2.2, 200),
      };
      const ssbMixFocus = {
        minHz: 0,
        maxHz: Math.min(ssbFs * 0.48, 2 * fc + Math.max(W * 2.5, 250)),
      };
      const origAudioSsb = includeFullRecovered && !longSrc
        ? buildRecoveredAudioBuffer(inspectMessage.samples, inspectMessage.fs, sharedMessage.fs, W)
        : undefined;
      const recAudioSsb = includeFullRecovered && !longSrc
        ? buildRecoveredAudioBuffer(sim.recoveredMessage, ssbFs, sharedMessage.fs, W)
        : undefined;

      const stages: BlockStageData[] = [
        {
          id: 'msg-gen',
          title: 'Message Generator',
          shortLabel: 'Message m(t)',
          category: 'generator',
          equation: inspectMessage.equationText,
          purpose: 'Generates the baseband waveform m(t) entering the SSB modulator.',
          signalLabel: 'm(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.message[i]),
          params: [...formatStatsParams(sim.message, 'V'), { label: 'Bandwidth W', value: `${W.toFixed(0)} Hz` }],
          frequencies: [{ label: 'Baseband W', value: `${W.toFixed(0)} Hz` }],
          spectrum: inspectMessage.spectrum,
          spectrumFocusHz: basebandFocusHz,
          playableAudio: origAudioSsb,
          playableSampleRate: origAudioSsb ? sharedMessage.fs : undefined,
        },
        isPhaseShift
          ? {
              id: 'ssb-hilbert',
              title: 'Hilbert Transformer (−90°)',
              shortLabel: 'Hilbert m̂_H(t)',
              category: 'modulator',
              equation: 'm̂_H(t) = H{m(t)} = (1/πt) * m(t)',
              purpose: 'Shifts every positive-frequency component by −90° to form the quadrature branch that cancels the unwanted sideband.',
              signalLabel: 'm̂_H(t)',
              signalUnit: 'V',
              values: idxs.map((i) => sim.hilbertMessage[i]),
              params: formatStatsParams(sim.hilbertMessage, 'V'),
              frequencies: [{ label: 'Baseband W', value: `${W.toFixed(0)} Hz` }],
              spectrum: computeSpectrum(sim.hilbertMessage, ssbFs, 'hann', ssbFftSize),
              spectrumFocusHz: basebandFocusHz,
            }
          : {
              id: 'ssb-dsb-pre',
              title: 'DSB-SC Pre-Filter Stage',
              shortLabel: 'DSB Pre-BPF',
              category: 'modulator',
              equation: 's_DSB(t) = Ac·m(t)·cos(2πfct)',
              purpose: 'Generates both USB and LSB sidebands prior to sharp sideband-selection bandpass filtering.',
              signalLabel: 's_DSB(t)',
              signalUnit: 'V',
              values: idxs.map((i) => sim.dsbSignal[i]),
              params: formatStatsParams(sim.dsbSignal, 'V'),
              frequencies: [{ label: 'Carrier fc', value: `${fc} Hz` }],
              spectrum: computeSpectrum(sim.dsbSignal, ssbFs, 'hann', ssbFftSize),
              spectrumFocusHz: ssbRfFocus,
            },
        {
          id: 'ssb-mod',
          title: `SSB-SC Transmitter (${schemeParams.ssb.sideband})`,
          shortLabel: `SSB ${schemeParams.ssb.sideband}`,
          category: 'transmitter',
          equation:
            schemeParams.ssb.sideband === 'USB'
              ? 's_USB(t) = (Ac/2)[m(t)cos(ωct) − m̂_H(t)sin(ωct)]'
              : 's_LSB(t) = (Ac/2)[m(t)cos(ωct) + m̂_H(t)sin(ωct)]',
          purpose: `Transmits only the ${schemeParams.ssb.sideband}, cutting occupied RF bandwidth by 50% (B = W).`,
          signalLabel: 's_SSB(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.transmitted[i]),
          params: [
            ...formatStatsParams(sim.transmitted, 'V'),
            { label: 'SB Supp.', value: `${sim.metrics.sidebandSuppressionDb.toFixed(1)} dB` },
          ],
          frequencies: [
            { label: 'Sideband', value: schemeParams.ssb.sideband },
            { label: 'RF BW (W)', value: `${W.toFixed(0)} Hz` },
          ],
          spectrum: sim.spectrumTransmitted,
          spectrumFocusHz: ssbRfFocus,
        },
        {
          id: 'awgn-ch',
          title: 'AWGN Channel',
          shortLabel: 'Channel r(t)',
          category: 'channel',
          equation: `r(t) = ${channel.channelGain.toFixed(2)}·s_SSB(t) + n(t)`,
          purpose: 'Applies channel gain and additive white Gaussian noise at the shared SNR.',
          signalLabel: 'r(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.received[i]),
          params: [
            ...formatStatsParams(sim.received, 'V'),
            { label: 'Ch. SNR', value: channel.noiseEnabled && Number.isFinite(chSnr) ? `${chSnr.toFixed(1)} dB` : 'Clean' },
          ],
          frequencies: [{ label: 'RF Input fc', value: `${fc} Hz` }],
          spectrum: sim.spectrumReceived,
          spectrumFocusHz: ssbRfFocus,
        },
        {
          id: 'rx-lo',
          title: 'Receiver Local Oscillator',
          shortLabel: 'LO c_LO(t)',
          category: 'receiver',
          equation: `c_LO(t) = cos(2π(${fc} + ${loFreqOff.toFixed(1)})t + ${loPhaseErr.toFixed(0)}°)`,
          purpose: 'Generates the coherent demodulation reference; phase errors distort waveform shape via m̂_H(t)sin(Δφ), while Δf shifts audio pitch.',
          signalLabel: 'c_LO(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.localOscillator[i]),
          params: [
            { label: 'LO Δφ', value: `${loPhaseErr.toFixed(0)}°` },
            { label: 'LO Δf', value: `${loFreqOff.toFixed(1)} Hz` },
          ],
          frequencies: [{ label: 'LO Freq', value: `${(fc + loFreqOff).toFixed(1)} Hz` }],
          spectrum: computeSpectrum(sim.localOscillator, ssbFs, 'hann', ssbFftSize),
          spectrumFocusHz: ssbRfFocus,
        },
        {
          id: 'rx-mixer',
          title: 'Coherent Mixer',
          shortLabel: 'Mixer y(t)',
          category: 'receiver',
          equation: 'y_mix(t) = 2·r(t)·c_LO(t)',
          purpose: 'Translates the single sideband down to baseband plus a 2fc image.',
          signalLabel: 'y_mix(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.productOutput[i]),
          params: formatStatsParams(sim.productOutput, 'V'),
          frequencies: [
            { label: 'Baseband', value: `0–${W.toFixed(0)} Hz` },
            { label: '2·fc Sum', value: `${(2 * fc).toFixed(0)} Hz` },
          ],
          spectrum: computeSpectrum(sim.productOutput, ssbFs, 'hann', ssbFftSize),
          spectrumFocusHz: ssbMixFocus,
        },
        {
          id: 'rx-lpf',
          title: 'Baseband LPF + AGC',
          shortLabel: 'LPF Out',
          category: 'demodulator',
          equation: 'm̂(t) = [2/(g·Ac)] · LPF{y_mix(t)}',
          purpose: 'Eliminates the 2fc image and restores original baseband amplitude scale.',
          signalLabel: 'LPF out',
          signalUnit: 'V',
          values: idxs.map((i) => sim.lpfOutput[i]),
          params: formatStatsParams(sim.lpfOutput, 'V'),
          frequencies: [{ label: 'LPF Cutoff', value: `${rxLpfCutoffHz.toFixed(0)} Hz` }],
          spectrum: computeSpectrum(sim.lpfOutput, ssbFs, 'hann', ssbFftSize),
          spectrumFocusHz: basebandFocusHz,
          playableAudio: recAudioSsb,
          playableSampleRate: recAudioSsb ? sharedMessage.fs : undefined,
        },
        {
          id: 'recovered-out',
          title: 'Recovered Message',
          shortLabel: 'Output m̂(t)',
          category: 'output',
          equation: 'm̂(t) ≈ m(t)cos(Δφ) ∓ m̂_H(t)sin(Δφ)',
          purpose: 'Final reconstructed SSB baseband signal compared against original m(t).',
          signalLabel: 'm̂(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.recoveredMessage[i]),
          params: [
            { label: 'Output SNR', value: `${perf.outputSnrDb.toFixed(1)} dB` },
            {
              label: 'SNR Gain',
              value:
                snrGainDb !== null
                  ? `${snrGainDb >= 0 ? '+' : ''}${snrGainDb.toFixed(1)} dB`
                  : 'Clean Ch.',
            },
            { label: 'Theory BW', value: `${W.toFixed(0)} Hz` },
          ],
          frequencies: [{ label: 'Baseband W', value: `${W.toFixed(0)} Hz` }],
          spectrum: sim.spectrumRecovered,
          spectrumFocusHz: basebandFocusHz,
          playableAudio: recAudioSsb,
          playableSampleRate: recAudioSsb ? sharedMessage.fs : undefined,
        },
      ];

      results.push({
        id: 'ssb',
        name: `${SCHEME_META.ssb.name} (${schemeParams.ssb.sideband})`,
        shortName: `SSB-SC (${schemeParams.ssb.sideband})`,
        color: SCHEME_META.ssb.color,
        equation: SCHEME_META.ssb.equation,
        demodulatorUsed: `Coherent Product Detector + LPF (${schemeParams.ssb.sideband})`,
        modulationDetail: `${schemeParams.ssb.sideband} · ${isPhaseShift ? 'Hilbert' : 'BPF'}`,
        statusNote: ssbStatus,
        tMs: idxs.map((i) => sim.t[i] * 1000),
        referenceMessage: idxs.map((i) => sim.message[i]),
        modulated: idxs.map((i) => sim.transmitted[i]),
        received: idxs.map((i) => sim.received[i]),
        recovered: idxs.map((i) => sim.recoveredMessage[i]),
        error: idxs.map((i) => perf.errorSignal[i]),
        recoveredAudio: recAudioSsb,
        recoveredAudioRate: recAudioSsb ? sharedMessage.fs : undefined,
        stages,
        diagnostics: {
          fftSize: sim.spectrumTransmitted.fftSize,
          fftDfHz: sim.spectrumTransmitted.df,
          bandwidthThresholdPct: 2.5,
          bandwidthExplanation: `Theory B = W = ${W.toFixed(0)} Hz (single sideband only); measured span reflects 2.5% threshold, Δf = ${sim.spectrumTransmitted.df.toFixed(2)} Hz, and Hann spectral sidelobe width.`,
          carrierPeakV: sim.metrics.residualCarrierV,
          usbPeakV: schemeParams.ssb.sideband === 'USB' ? sim.metrics.desiredSidebandPeakV : sim.metrics.suppressedSidebandPeakV,
          lsbPeakV: schemeParams.ssb.sideband === 'LSB' ? sim.metrics.desiredSidebandPeakV : sim.metrics.suppressedSidebandPeakV,
          loPhaseErrorDeg: loPhaseErr,
          loFreqOffsetHz: loFreqOff,
        },
        spectrumMod: sim.spectrumTransmitted,
        spectrumRx: sim.spectrumReceived,
        spectrumRec: sim.spectrumRecovered,
        metrics: {
          channelSnrDb: chSnr,
          outputSnrDb: perf.outputSnrDb,
          snrGainDb,
          mse: perf.mse,
          rmse: perf.rmse,
          correlation: perf.correlation,
          theoreticalBandwidthHz: W,
          measuredBandwidthHz: measuredSsbBw,
          transmittedPowerW: sim.metrics.measuredSsbPowerW,
          receivedPowerW: sim.metrics.receivedPowerW,
          noisePowerW: sim.metrics.noisePowerW,
          powerEfficiencyNote: '100% in 1 sideband',
          modulationMetricLabel: `${schemeParams.ssb.sideband} (B = W)`,
        },
      });
    } else if (schemeId === 'fm') {
      const kf = Math.max(5, schemeParams.fm.kf);
      const estDeltaF = kf * AmEff;
      const autoPllBw = Math.min(fc * 0.45, Math.max(180, W * 4.0));
      const autoPllTrack = Math.max(320, estDeltaF * 2.5);
      const pllBw =
        schemeParams.fm.pllBandwidthAuto !== false
          ? autoPllBw
          : Math.max(20, Math.min(fc * 0.48, schemeParams.fm.pllBandwidthHz ?? autoPllBw));
      const pllTrack =
        schemeParams.fm.pllTrackingRangeAuto !== false
          ? autoPllTrack
          : Math.max(30, Math.min(Math.max(1200, fc * 0.6), schemeParams.fm.pllTrackingRangeHz ?? autoPllTrack));
      const limiterEnabled = schemeParams.fm.limiterEnabled !== false;

      const preEmphOn = Boolean(schemeParams.fm.preEmphasisEnabled);
      const deEmphOn = Boolean(schemeParams.fm.deEmphasisEnabled);
      const emphCutHz = Math.max(
        5,
        Math.min(Math.max(200, W * 0.9), schemeParams.fm.emphasisCutoffHz ?? Math.max(12, Math.round(W * 0.55)))
      );

      // Apply Pre-emphasis to shared message if enabled (unity DC gain textbook H_pe(f) = 1 + j f/f_pe)
      const baseSamples = inspectMessage.samples;
      const preUnnorm = applyEmphasisFilterFFT(baseSamples, inspectMessage.fs, emphCutHz, 'pre', 1.0);
      const normGain = 1.0;

      const txBasebandSamples = new Float64Array(baseSamples.length);
      for (let i = 0; i < baseSamples.length; i++) {
        txBasebandSamples[i] = preEmphOn ? preUnnorm[i] * normGain : baseSamples[i];
      }

      const sim = simulateFm({
        messageWaveform: 'cosine',
        messageAmplitude: AmEff,
        messageFrequency: fm,
        messagePhaseDeg: 0,
        comp2Amplitude: 0.5,
        comp2Frequency: fm * 2,
        comp2PhaseDeg: 0,
        durationSec: T,
        rawMessageSamples: txBasebandSamples,
        rawMessageSampleRate: inspectMessage.fs,
        messageBandwidthHz: safeCondCutoffHz,
        audioNormalize: false,
        carrierAmplitude: Ac,
        carrierFrequency: fc,
        carrierPhaseDeg: 0,
        kf,
        txMethod: 'direct-vco',
        vcoDriftHz: 0,
        armstrongMultiplier: 6,
        channelMode: 'impaired',
        channelGain: channel.channelGain,
        noiseEnabled: channel.noiseEnabled,
        channelSnrDb: channel.snrDb,
        channelFreqOffsetHz: 0,
        channelPhaseDisturbanceDeg: 0,
        noiseSeed: channel.noiseSeed,
        limiterEnabled,
        activeDetector: schemeParams.fm.detector,
        pllBandwidthHz: pllBw,
        pllLoopGain: 1.3,
        pllTrackingRangeHz: pllTrack,
        lpfCutoffHz: rxLpfCutoffHz,
        windowType: 'hann',
      });

      const fmFs = sim.metrics.sampleRateHz;
      const refOriginalOnFmGrid = resampleArrayLinear(baseSamples, sim.t.length);

      // Apply De-emphasis if enabled
      const demodBeforeDe = sim.recoveredMessage;
      const recoveredFinal = deEmphOn
        ? applyEmphasisFilterFFT(
            demodBeforeDe,
            fmFs,
            emphCutHz,
            'de',
            preEmphOn ? 1 / Math.max(1e-6, normGain) : 1.0
          )
        : demodBeforeDe;

      const perf = computePerformanceComparison(refOriginalOnFmGrid, recoveredFinal, 0.08);
      const idxs = decimateIndices(sim.t.length, 1400);
      const chSnr = sim.metrics.measuredChannelSnrDb;
      const snrGainDb =
        channel.noiseEnabled && Number.isFinite(chSnr) ? perf.outputSnrDb - chSnr : null;
      const carsonBw = 2 * (sim.metrics.peakFrequencyDeviationHz + W);
      const fmThresholdActive = channel.noiseEnabled && channel.snrDb < 10;

      // Compute A/B FM Pre-Emphasis / De-Emphasis comparison whenever FM is active
      {
        const simBase =
          !preEmphOn && !deEmphOn
            ? sim
            : simulateFm({
                messageWaveform: 'cosine',
                messageAmplitude: AmEff,
                messageFrequency: fm,
                messagePhaseDeg: 0,
                comp2Amplitude: 0.5,
                comp2Frequency: fm * 2,
                comp2PhaseDeg: 0,
                durationSec: T,
                rawMessageSamples: baseSamples,
                rawMessageSampleRate: inspectMessage.fs,
                messageBandwidthHz: safeCondCutoffHz,
                audioNormalize: false,
                carrierAmplitude: Ac,
                carrierFrequency: fc,
                carrierPhaseDeg: 0,
                kf,
                txMethod: 'direct-vco',
                vcoDriftHz: 0,
                armstrongMultiplier: 6,
                channelMode: 'impaired',
                channelGain: channel.channelGain,
                noiseEnabled: channel.noiseEnabled,
                channelSnrDb: channel.snrDb,
                channelFreqOffsetHz: 0,
                channelPhaseDisturbanceDeg: 0,
                noiseSeed: channel.noiseSeed,
                limiterEnabled,
                activeDetector: schemeParams.fm.detector,
                pllBandwidthHz: pllBw,
                pllLoopGain: 1.3,
                pllTrackingRangeHz: pllTrack,
                lpfCutoffHz: rxLpfCutoffHz,
                windowType: 'hann',
              });
        const simBoth =
          preEmphOn && deEmphOn
            ? sim
            : !preEmphOn
              ? simulateFm({
                  messageWaveform: 'cosine',
                  messageAmplitude: AmEff,
                  messageFrequency: fm,
                  messagePhaseDeg: 0,
                  comp2Amplitude: 0.5,
                  comp2Frequency: fm * 2,
                  comp2PhaseDeg: 0,
                  durationSec: T,
                  rawMessageSamples: preUnnorm.map((v) => v * normGain),
                  rawMessageSampleRate: inspectMessage.fs,
                  messageBandwidthHz: safeCondCutoffHz,
                  audioNormalize: false,
                  carrierAmplitude: Ac,
                  carrierFrequency: fc,
                  carrierPhaseDeg: 0,
                  kf,
                  txMethod: 'direct-vco',
                  vcoDriftHz: 0,
                  armstrongMultiplier: 6,
                  channelMode: 'impaired',
                  channelGain: channel.channelGain,
                  noiseEnabled: channel.noiseEnabled,
                  channelSnrDb: channel.snrDb,
                  channelFreqOffsetHz: 0,
                  channelPhaseDisturbanceDeg: 0,
                  noiseSeed: channel.noiseSeed,
                  limiterEnabled,
                  activeDetector: schemeParams.fm.detector,
                  pllBandwidthHz: pllBw,
                  pllLoopGain: 1.3,
                  pllTrackingRangeHz: pllTrack,
                  lpfCutoffHz: rxLpfCutoffHz,
                  windowType: 'hann',
                })
              : sim;

        const bothFinal =
          preEmphOn && deEmphOn
            ? recoveredFinal
            : applyEmphasisFilterFFT(
                simBoth.recoveredMessage,
                simBoth.metrics.sampleRateHz,
                emphCutHz,
                'de',
                1 / Math.max(1e-6, normGain)
              );

        const refBase = resampleArrayLinear(baseSamples, simBase.t.length);
        const refBoth = resampleArrayLinear(baseSamples, simBoth.t.length);
        const perfBase = computePerformanceComparison(refBase, simBase.recoveredMessage, 0.08);
        const perfBoth = computePerformanceComparison(refBoth, bothFinal, 0.08);

        const respMaxF = Math.max(rxLpfCutoffHz * 1.4, emphCutHz * 6, 150);
        const respN = 120;
        const respFreqsHz: number[] = [];
        const preMagDb: number[] = [];
        const deMagDb: number[] = [];
        const combinedMagDb: number[] = [];
        for (let k = 0; k < respN; k++) {
          const f = (k / (respN - 1)) * respMaxF;
          const u = f / emphCutHz;
          const hPre = Math.hypot(1, u) * normGain;
          const hDe = (1 / Math.hypot(1, u)) / Math.max(1e-6, normGain);
          const hComb = (preEmphOn ? hPre : 1) * (deEmphOn ? hDe : 1);
          respFreqsHz.push(f);
          preMagDb.push(20 * Math.log10(Math.max(1e-4, hPre)));
          deMagDb.push(20 * Math.log10(Math.max(1e-4, hDe)));
          combinedMagDb.push(20 * Math.log10(Math.max(1e-4, hComb)));
        }

        const preOnFmGrid = resampleArrayLinear(
          preUnnorm.map((v) => v * normGain),
          sim.t.length
        );
        const minFftEmph = sim.spectrumFm.fftSize;

        fmEmphasisAnalysis = {
          preEmphasisEnabled: preEmphOn,
          deEmphasisEnabled: deEmphOn,
          cutoffHz: emphCutHz,
          tauMs: 1000 / (2 * Math.PI * emphCutHz),
          normGain,
          tMs: idxs.map((i) => sim.t[i] * 1000),
          originalMsg: idxs.map((i) => refOriginalOnFmGrid[i]),
          preEmphasizedMsg: idxs.map((i) => preOnFmGrid[i]),
          demodBeforeDeEmphasis: idxs.map((i) => demodBeforeDe[i]),
          recoveredWithConfig: idxs.map((i) => recoveredFinal[i]),
          respFreqsHz,
          preMagDb,
          deMagDb,
          combinedMagDb,
          snrWithoutEmphasisDb: perfBase.outputSnrDb,
          snrWithBothDb: perfBoth.outputSnrDb,
          snrActiveDb: perf.outputSnrDb,
          snrImprovementDb: perfBoth.outputSnrDb - perfBase.outputSnrDb,
          rmseBaselineV: perfBase.rmse,
          rmseActiveV: perf.rmse,
          spectrumDemodBeforeDe: computeSpectrum(demodBeforeDe, fmFs, 'hann', minFftEmph),
          spectrumRecoveredActive: computeSpectrum(recoveredFinal, fmFs, 'hann', minFftEmph),
          spectrumRecoveredBaseline: computeSpectrum(
            simBase.recoveredMessage,
            simBase.metrics.sampleRateHz,
            'hann',
            minFftEmph
          ),
        };
      }

      const detNames: Record<FmDetectorType, string> = {
        pll: 'Limiter + PLL FM Demodulator',
        balanced: 'Limiter + Balanced Discriminator',
        quadrature: 'Limiter + Quadrature Detector',
        slope: 'Limiter + Slope Detector',
      };

      const betaDisp =
        messageConfig.type === 'sinusoid'
          ? `βf = ${(sim.metrics.peakFrequencyDeviationHz / Math.max(1, fm)).toFixed(2)}`
          : `D = ${(sim.metrics.peakFrequencyDeviationHz / Math.max(1, W)).toFixed(2)}`;

      let fmStatus = `${betaDisp} · Carson B = ${carsonBw.toFixed(0)} Hz`;
      if (schemeParams.fm.detector === 'pll') {
        fmStatus = sim.metrics.pllLocked
          ? `PLL Locked · ${betaDisp} · Carson B = ${carsonBw.toFixed(0)} Hz`
          : `PLL Loss of Lock · Δf=${sim.metrics.peakFrequencyDeviationHz.toFixed(0)} Hz / Track=${pllTrack.toFixed(0)} Hz`;
      }
      if (fmThresholdActive) {
        fmStatus = `FM Threshold (<10 dB CNR) · ${fmStatus}`;
      }

      const detStageSignal =
        schemeParams.fm.detector === 'pll'
          ? sim.pllLoopFilterOutHz
          : schemeParams.fm.detector === 'balanced'
            ? sim.balancedCombined
            : schemeParams.fm.detector === 'quadrature'
              ? sim.quadLpfOut
              : sim.slopeFmToAm;

      const detStageTitle =
        schemeParams.fm.detector === 'pll'
          ? 'PLL Loop Filter Output (Tracked Δf)'
          : schemeParams.fm.detector === 'balanced'
            ? 'Balanced Discriminator Difference'
            : schemeParams.fm.detector === 'quadrature'
              ? 'Quadrature Multiplier + LPF'
              : 'Slope Tank FM-to-AM Output';

      const fmFftSize = Math.min(4096, Math.max(2048, nextPowerOfTwo(sim.t.length)));
      const fmRecSpec = computeSpectrum(recoveredFinal, fmFs, 'hann', sim.spectrumFm.fftSize);
      const fmRfFocus = {
        minHz: Math.max(0, fc - Math.max(carsonBw * 0.85, W * 2.5, 220)),
        maxHz: fc + Math.max(carsonBw * 0.85, W * 2.5, 220),
      };
      const origAudioFm = includeFullRecovered && !longSrc
        ? buildRecoveredAudioBuffer(inspectMessage.samples, inspectMessage.fs, sharedMessage.fs, W)
        : undefined;
      const recAudioFm = includeFullRecovered && !longSrc
        ? buildRecoveredAudioBuffer(recoveredFinal, fmFs, sharedMessage.fs, W)
        : undefined;

      const stages: BlockStageData[] = [
        {
          id: 'msg-gen',
          title: 'Message Generator',
          shortLabel: 'Message m(t)',
          category: 'generator',
          equation: inspectMessage.equationText,
          purpose: 'Generates the shared baseband message m(t).',
          signalLabel: 'm(t)',
          signalUnit: 'V',
          values: idxs.map((i) => refOriginalOnFmGrid[i]),
          params: [...formatStatsParams(refOriginalOnFmGrid, 'V'), { label: 'Bandwidth W', value: `${W.toFixed(0)} Hz` }],
          frequencies: [{ label: 'Baseband W', value: `${W.toFixed(0)} Hz` }],
          spectrum: inspectMessage.spectrum,
          spectrumFocusHz: basebandFocusHz,
          playableAudio: origAudioFm,
          playableSampleRate: origAudioFm ? sharedMessage.fs : undefined,
        },
        ...(preEmphOn
          ? [
              {
                id: 'fm-preemph',
                title: 'Pre-Emphasis Filter H_pe(f)',
                shortLabel: 'Pre-Emph m_p(t)',
                category: 'modulator' as const,
                equation: `H_pe(f) = g_n·(1 + j·f/${emphCutHz.toFixed(0)} Hz)`,
                purpose: 'Boosts high-frequency message energy prior to FM modulation so receiver de-emphasis can suppress parabolic f² FM noise.',
                signalLabel: 'm_pre(t)',
                signalUnit: 'V',
                values: idxs.map((i) => sim.message[i]),
                params: [
                  ...formatStatsParams(sim.message, 'V'),
                  { label: 'Corner f_pe', value: `${emphCutHz.toFixed(0)} Hz` },
                ],
                frequencies: [{ label: 'Corner f_pe', value: `${emphCutHz.toFixed(0)} Hz` }],
                spectrum: computeSpectrum(sim.message, fmFs, 'hann', fmFftSize),
                spectrumFocusHz: basebandFocusHz,
              },
            ]
          : []),
        {
          id: 'fm-int',
          title: 'Baseband Integrator & Phase Acc.',
          shortLabel: 'Phase φ_dev(t)',
          category: 'modulator',
          equation: `φ_dev(t) = 2π·kf·∫m(τ)dτ, kf = ${kf.toFixed(0)} Hz/V`,
          purpose: 'Integrates the modulating signal to form the instantaneous phase deviation driving the VCO.',
          signalLabel: 'φ_dev(t)',
          signalUnit: 'rad',
          values: idxs.map((i) => sim.phaseDeviationRad[i]),
          params: [
            ...formatStatsParams(sim.phaseDeviationRad, 'rad'),
            { label: 'Peak Δf', value: `${sim.metrics.peakFrequencyDeviationHz.toFixed(1)} Hz` },
          ],
          frequencies: [{ label: 'Peak Δf', value: `${sim.metrics.peakFrequencyDeviationHz.toFixed(0)} Hz` }],
          spectrum: computeSpectrum(sim.phaseDeviationRad, fmFs, 'hann', fmFftSize),
          spectrumFocusHz: basebandFocusHz,
        },
        {
          id: 'fm-vco',
          title: 'VCO / FM Transmitter',
          shortLabel: 'FM TX s(t)',
          category: 'transmitter',
          equation: `s(t) = Ac·cos(2πfct + 2πkf∫m(τ)dτ)`,
          purpose: 'Generates a constant-envelope FM carrier whose instantaneous frequency varies linearly with m(t).',
          signalLabel: 's_FM(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.fmSignal[i]),
          params: [
            ...formatStatsParams(sim.fmSignal, 'V'),
            { label: 'Index βf', value: sim.metrics.fmModulationIndex.toFixed(2) },
            { label: 'Carson BW', value: `${carsonBw.toFixed(0)} Hz` },
          ],
          frequencies: [
            { label: 'Carrier fc', value: `${fc} Hz` },
            { label: 'Carson BW', value: `${carsonBw.toFixed(0)} Hz` },
          ],
          spectrum: sim.spectrumFm,
          spectrumFocusHz: fmRfFocus,
        },
        {
          id: 'awgn-ch',
          title: 'AWGN Channel',
          shortLabel: 'Channel r(t)',
          category: 'channel',
          equation: `r(t) = ${channel.channelGain.toFixed(2)}·s_FM(t) + n(t)`,
          purpose: 'Adds amplitude and phase noise to the constant-envelope FM signal; below ~10 dB CNR, noise spikes cause FM threshold clicks.',
          signalLabel: 'r(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.received[i]),
          params: [
            ...formatStatsParams(sim.received, 'V'),
            { label: 'Ch. SNR', value: channel.noiseEnabled && Number.isFinite(chSnr) ? `${chSnr.toFixed(1)} dB` : 'Clean' },
          ],
          frequencies: [{ label: 'RF Input fc', value: `${fc} Hz` }],
          spectrum: sim.spectrumReceived,
          spectrumFocusHz: fmRfFocus,
        },
        {
          id: 'fm-limiter',
          title: limiterEnabled ? 'Bandpass Amplitude Limiter' : 'AGC Gain (Limiter Bypassed)',
          shortLabel: limiterEnabled ? 'Limiter' : 'AGC Norm',
          category: 'receiver',
          equation: limiterEnabled ? 's_lim(t) = BPF{tanh(r(t) / V_clip)}' : 's_lim(t) = r(t) / RMS(r)',
          purpose: limiterEnabled
            ? 'Hard-clips AWGN amplitude fluctuations and removes harmonics via zonal bandpass filter while preserving zero-crossing phase.'
            : 'Normalizes signal RMS without amplitude limiting, leaving AM noise envelope perturbations intact.',
          signalLabel: 's_lim(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.limitedSignal[i]),
          params: [
            ...formatStatsParams(sim.limitedSignal, 'V'),
            { label: 'Env Var', value: `${sim.metrics.envelopeAfterLimiterVarPct.toFixed(1)}%` },
          ],
          frequencies: [{ label: 'Zonal Center fc', value: `${fc} Hz` }],
          spectrum: computeSpectrum(sim.limitedSignal, fmFs, 'hann', fmFftSize),
          spectrumFocusHz: fmRfFocus,
        },
        {
          id: 'fm-det',
          title: detStageTitle,
          shortLabel: schemeParams.fm.detector === 'pll' ? 'PLL VCO Track' : 'FM Detector',
          category: 'demodulator',
          equation:
            schemeParams.fm.detector === 'pll'
              ? `Δf_vco(t) = (kp_loop·e_pd + ki_loop∫e_pd dt)/(2π) ≈ kf·m(t)`
              : `v_det(t) ∝ f_i(t) − fc = kf·m(t)`,
          purpose:
            schemeParams.fm.detector === 'pll'
              ? 'Closed-loop Phase-Locked Loop tracks instantaneous carrier frequency; loop filter voltage is proportional to m(t).'
              : 'Converts instantaneous frequency deviation into baseband voltage via resonant slope/quadrature networks.',
          signalLabel: schemeParams.fm.detector === 'pll' ? 'Δf_vco(t)' : 'v_det(t)',
          signalUnit: schemeParams.fm.detector === 'pll' ? 'Hz' : 'V',
          values: idxs.map((i) => detStageSignal[i]),
          params:
            schemeParams.fm.detector === 'pll'
              ? [
                  { label: 'PLL Lock', value: sim.metrics.pllLocked ? 'Locked' : 'Unlocked' },
                  { label: 'Track Err', value: `${sim.metrics.pllTrackingErrorRadRms.toFixed(3)} rad` },
                  { label: 'Loop BW', value: `${pllBw.toFixed(0)} Hz` },
                ]
              : formatStatsParams(detStageSignal, 'V'),
          frequencies: [{ label: 'Baseband W', value: `${W.toFixed(0)} Hz` }],
          spectrum: computeSpectrum(detStageSignal, fmFs, 'hann', fmFftSize),
          spectrumFocusHz: basebandFocusHz,
        },
        {
          id: 'recovered-out',
          title: deEmphOn ? 'De-Emphasis H_de(f) & Recovered Output' : 'Post-Detection LPF & Output',
          shortLabel: 'Output m̂(t)',
          category: 'output',
          equation: deEmphOn
            ? `m̂(t) = H_de{LPF{m_demod(t)}}, H_de(f)=1/(1+jf/${emphCutHz.toFixed(0)})`
            : `m̂(t) = LPF{Δf_vco(t)/kf}`,
          purpose: deEmphOn
            ? 'Applies 1/(1 + j·f/f_pe) de-emphasis to restore original message tilt while attenuating high-frequency f² noise.'
            : 'Low-pass filters out high-frequency demodulator noise above message bandwidth W.',
          signalLabel: 'm̂(t)',
          signalUnit: 'V',
          values: idxs.map((i) => recoveredFinal[i]),
          params: [
            { label: 'Output SNR', value: `${perf.outputSnrDb.toFixed(1)} dB` },
            {
              label: 'SNR Gain',
              value:
                snrGainDb !== null
                  ? `${snrGainDb >= 0 ? '+' : ''}${snrGainDb.toFixed(1)} dB`
                  : 'Clean Ch.',
            },
            { label: 'Carson BW', value: `${carsonBw.toFixed(0)} Hz` },
          ],
          frequencies: [{ label: 'LPF Cutoff', value: `${rxLpfCutoffHz.toFixed(0)} Hz` }],
          spectrum: fmRecSpec,
          spectrumFocusHz: basebandFocusHz,
          playableAudio: recAudioFm,
          playableSampleRate: recAudioFm ? sharedMessage.fs : undefined,
        },
      ];

      results.push({
        id: 'fm',
        name: SCHEME_META.fm.name,
        shortName: SCHEME_META.fm.shortName,
        color: SCHEME_META.fm.color,
        equation: SCHEME_META.fm.equation,
        demodulatorUsed: `${detNames[schemeParams.fm.detector]}${deEmphOn ? ' + De-Emphasis' : ''}`,
        modulationDetail: `kf = ${kf.toFixed(0)} Hz/V · Δf = ${sim.metrics.peakFrequencyDeviationHz.toFixed(1)} Hz`,
        statusNote: fmStatus,
        tMs: idxs.map((i) => sim.t[i] * 1000),
        referenceMessage: idxs.map((i) => refOriginalOnFmGrid[i]),
        modulated: idxs.map((i) => sim.fmSignal[i]),
        received: idxs.map((i) => sim.received[i]),
        recovered: idxs.map((i) => recoveredFinal[i]),
        error: idxs.map((i) => perf.errorSignal[i]),
        recoveredAudio: recAudioFm,
        recoveredAudioRate: recAudioFm ? sharedMessage.fs : undefined,
        stages,
        diagnostics: {
          fftSize: sim.spectrumFm.fftSize,
          fftDfHz: sim.spectrumFm.df,
          bandwidthThresholdPct: 2.5,
          bandwidthExplanation: `Carson's rule B = 2(Δf + W) = ${carsonBw.toFixed(0)} Hz (~98% power); measured 2.5% FFT span = ${sim.metrics.measuredBandwidthHz.toFixed(0)} Hz (Δf_bin = ${sim.spectrumFm.df.toFixed(2)} Hz) can be slightly narrower or wider due to Bessel sideband nulls Jn(β) and Hann window leakage.`,
          carrierPeakV: Ac * Math.abs(besselJ(0, sim.metrics.fmModulationIndex)),
          usbPeakV: Ac * Math.abs(besselJ(1, sim.metrics.fmModulationIndex)),
          lsbPeakV: Ac * Math.abs(besselJ(1, sim.metrics.fmModulationIndex)),
          beta: sim.metrics.fmModulationIndex,
          peakFreqDevHz: sim.metrics.peakFrequencyDeviationHz,
          peakPhaseDevRad: sim.metrics.peakPhaseDeviationRad,
          pllLocked: sim.metrics.pllLocked,
          pllBandwidthHz: pllBw,
          pllTrackingRangeHz: pllTrack,
          pllTrackingErrorRadRms: sim.metrics.pllTrackingErrorRadRms,
          fmThresholdActive,
          besselRows: sim.besselRows,
        },
        spectrumMod: sim.spectrumFm,
        spectrumRx: sim.spectrumReceived,
        spectrumRec: fmRecSpec,
        metrics: {
          channelSnrDb: chSnr,
          outputSnrDb: perf.outputSnrDb,
          snrGainDb,
          mse: perf.mse,
          rmse: perf.rmse,
          correlation: perf.correlation,
          theoreticalBandwidthHz: carsonBw,
          measuredBandwidthHz: sim.metrics.measuredBandwidthHz,
          transmittedPowerW: sim.metrics.transmittedPowerW,
          receivedPowerW: sim.metrics.receivedPowerW,
          noisePowerW: sim.metrics.noisePowerW,
          powerEfficiencyNote: 'Constant envelope (Ac²/2)',
          modulationMetricLabel: `${betaDisp} (Δf=${sim.metrics.peakFrequencyDeviationHz.toFixed(0)} Hz)`,
        },
      });
    } else if (schemeId === 'pm') {
      const kp = Math.max(0.1, schemeParams.pm.kp);
      const autoPllBw = Math.min(fc * 0.45, Math.max(180, W * 4.2));
      const autoPllTrack = Math.max(300, kp * AmEff * W * 2.5);
      const pllBw =
        schemeParams.pm.pllBandwidthAuto !== false
          ? autoPllBw
          : Math.max(20, Math.min(fc * 0.48, schemeParams.pm.pllBandwidthHz ?? autoPllBw));
      const pllTrack =
        schemeParams.pm.pllTrackingRangeAuto !== false
          ? autoPllTrack
          : Math.max(30, Math.min(Math.max(1200, fc * 0.6), schemeParams.pm.pllTrackingRangeHz ?? autoPllTrack));
      const limiterEnabled = schemeParams.pm.limiterEnabled !== false;
      const phaseEstErrDeg = schemeParams.pm.phaseEstimationErrorDeg ?? 0;
      const freqOffsetHz = schemeParams.pm.freqOffsetHz ?? 0;

      const sim = simulatePm({
        messageWaveform: 'cosine',
        messageAmplitude: AmEff,
        messageFrequency: fm,
        messagePhaseDeg: 0,
        comp2Amplitude: 0.5,
        comp2Frequency: fm * 2,
        comp2PhaseDeg: 0,
        durationSec: T,
        smoothSquare: true,
        rawMessageSamples: inspectMessage.samples,
        rawMessageSampleRate: inspectMessage.fs,
        messageBandwidthHz: safeCondCutoffHz,
        audioNormalize: true,
        carrierAmplitude: Ac,
        carrierFrequency: fc,
        carrierPhaseDeg: 0,
        kp,
        channelMode: 'impaired',
        channelGain: channel.channelGain,
        noiseEnabled: channel.noiseEnabled,
        channelSnrDb: channel.snrDb,
        channelPhaseDisturbanceDeg: 0,
        channelFreqOffsetHz: freqOffsetHz,
        noiseSeed: channel.noiseSeed,
        limiterEnabled,
        pllBandwidthHz: pllBw,
        pllLoopGain: 1.3,
        pllTrackingRangeHz: pllTrack,
        lpfCutoffHz: rxLpfCutoffHz,
        windowType: 'hann',
      });

      const useFreqInt = schemeParams.pm.demodulator === 'freq-int';
      const baseRec = useFreqInt ? sim.recoveredMessageFreqInt : sim.recoveredMessagePll;

      // Apply realistic receiver phase estimation error (uncalibrated reference phase offset + wrap at +-pi)
      const phaseEstErrRad = (phaseEstErrDeg * Math.PI) / 180;
      const recArr = new Float64Array(baseRec.length);
      if (Math.abs(phaseEstErrRad) > 1e-6) {
        const invKp = 1 / Math.max(1e-6, kp);
        for (let i = 0; i < baseRec.length; i++) {
          recArr[i] = wrapToPi(kp * baseRec[i] + phaseEstErrRad) * invKp;
        }
      } else {
        recArr.set(baseRec);
      }

      const perf = computePerformanceComparison(sim.message, recArr, 0.08);
      const idxs = decimateIndices(sim.t.length, 1400);
      const chSnr = sim.metrics.measuredChannelSnrDb;
      const snrGainDb =
        channel.noiseEnabled && Number.isFinite(chSnr) ? perf.outputSnrDb - chSnr : null;
      const carsonBw = 2 * (sim.metrics.peakFrequencyDeviationHz + W);

      let pmStatus = useFreqInt
        ? `βp = ${sim.metrics.pmModulationIndex.toFixed(2)} rad · Carson B = ${carsonBw.toFixed(0)} Hz`
        : sim.metrics.pllLocked
          ? `PLL Locked · βp = ${sim.metrics.pmModulationIndex.toFixed(2)} rad · Carson B = ${carsonBw.toFixed(0)} Hz`
          : `PLL Loss of Lock / High Error · Lower kp or widen PLL`;
      if (Math.abs(phaseEstErrDeg) > 0.5) {
        pmStatus = `Phase Est. Error ${phaseEstErrDeg.toFixed(0)}° (${(phaseEstErrRad / kp).toFixed(2)} V bias) · ${pmStatus}`;
      }

      const pmFs = sim.metrics.sampleRateHz;
      const pmFftSize = Math.min(4096, Math.max(2048, nextPowerOfTwo(sim.t.length)));
      const pmRfFocus = {
        minHz: Math.max(0, fc - Math.max(carsonBw * 0.85, W * 2.5, 220)),
        maxHz: fc + Math.max(carsonBw * 0.85, W * 2.5, 220),
      };
      const origAudioPm = includeFullRecovered && !longSrc
        ? buildRecoveredAudioBuffer(inspectMessage.samples, inspectMessage.fs, sharedMessage.fs, W)
        : undefined;
      const recAudioPm = includeFullRecovered && !longSrc
        ? buildRecoveredAudioBuffer(recArr, pmFs, sharedMessage.fs, W)
        : undefined;
      const recSpec =
        useFreqInt || Math.abs(phaseEstErrRad) > 1e-6
          ? computeSpectrum(recArr, pmFs, 'hann', sim.spectrumPm.fftSize)
          : sim.spectrumRecovered;

      const stages: BlockStageData[] = [
        {
          id: 'msg-gen',
          title: 'Message Generator',
          shortLabel: 'Message m(t)',
          category: 'generator',
          equation: inspectMessage.equationText,
          purpose: 'Generates the baseband waveform m(t) whose instantaneous amplitude directly modulates carrier phase.',
          signalLabel: 'm(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.message[i]),
          params: [...formatStatsParams(sim.message, 'V'), { label: 'Bandwidth W', value: `${W.toFixed(0)} Hz` }],
          frequencies: [{ label: 'Baseband W', value: `${W.toFixed(0)} Hz` }],
          spectrum: inspectMessage.spectrum,
          spectrumFocusHz: basebandFocusHz,
          playableAudio: origAudioPm,
          playableSampleRate: origAudioPm ? sharedMessage.fs : undefined,
        },
        {
          id: 'pm-phase',
          title: 'Phase Scaling kp·m(t)',
          shortLabel: 'Phase φ_dev(t)',
          category: 'modulator',
          equation: `φ_dev(t) = kp·m(t), kp = ${kp.toFixed(2)} rad/V`,
          purpose: 'Directly converts message voltage into instantaneous phase deviation; unlike FM, peak Δφ does not depend on fm.',
          signalLabel: 'φ_dev(t)',
          signalUnit: 'rad',
          values: idxs.map((i) => sim.phaseDeviationRad[i]),
          params: [
            ...formatStatsParams(sim.phaseDeviationRad, 'rad'),
            { label: 'Peak Δφ', value: `${sim.metrics.peakPhaseDeviationRad.toFixed(2)} rad` },
            { label: 'Peak Δf', value: `${sim.metrics.peakFrequencyDeviationHz.toFixed(1)} Hz` },
          ],
          frequencies: [{ label: 'Baseband W', value: `${W.toFixed(0)} Hz` }],
          spectrum: computeSpectrum(sim.phaseDeviationRad, pmFs, 'hann', pmFftSize),
          spectrumFocusHz: basebandFocusHz,
        },
        {
          id: 'pm-tx',
          title: 'Phase Modulator & TX',
          shortLabel: 'PM TX s(t)',
          category: 'transmitter',
          equation: `s(t) = Ac·cos(2πfct + kp·m(t))`,
          purpose: 'Produces a constant-envelope phase-modulated RF signal with sidebands governed by Bessel coefficients Jn(βp).',
          signalLabel: 's_PM(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.pmSignal[i]),
          params: [
            ...formatStatsParams(sim.pmSignal, 'V'),
            { label: 'Index βp', value: `${sim.metrics.pmModulationIndex.toFixed(2)} rad` },
          ],
          frequencies: [
            { label: 'Carrier fc', value: `${fc} Hz` },
            { label: 'Carson BW', value: `${carsonBw.toFixed(0)} Hz` },
          ],
          spectrum: sim.spectrumPm,
          spectrumFocusHz: pmRfFocus,
        },
        {
          id: 'awgn-ch',
          title: 'AWGN Channel',
          shortLabel: 'Channel r(t)',
          category: 'channel',
          equation: `r(t) = ${channel.channelGain.toFixed(2)}·s_PM(t) + n(t)`,
          purpose: 'Applies channel gain and AWGN (plus optional carrier frequency drift Δf).',
          signalLabel: 'r(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.received[i]),
          params: [
            ...formatStatsParams(sim.received, 'V'),
            { label: 'Ch. SNR', value: channel.noiseEnabled && Number.isFinite(chSnr) ? `${chSnr.toFixed(1)} dB` : 'Clean' },
          ],
          frequencies: [{ label: 'RF Input fc', value: `${fc} Hz` }],
          spectrum: sim.spectrumReceived,
          spectrumFocusHz: pmRfFocus,
        },
        {
          id: 'pm-limiter',
          title: limiterEnabled ? 'Bandpass Amplitude Limiter' : 'AGC Norm (Limiter Off)',
          shortLabel: limiterEnabled ? 'Limiter' : 'AGC Norm',
          category: 'receiver',
          equation: limiterEnabled ? 's_lim(t) = BPF{tanh(r(t) / V_clip)}' : 's_lim(t) = r(t) / RMS(r)',
          purpose: 'Compresses amplitude noise perturbations while keeping zero-crossing phase transitions intact.',
          signalLabel: 's_lim(t)',
          signalUnit: 'V',
          values: idxs.map((i) => sim.limitedSignal[i]),
          params: [
            ...formatStatsParams(sim.limitedSignal, 'V'),
            { label: 'Env Var', value: `${sim.metrics.envelopeAfterLimiterVarPct.toFixed(1)}%` },
          ],
          frequencies: [{ label: 'Zonal Center fc', value: `${fc} Hz` }],
          spectrum: computeSpectrum(sim.limitedSignal, pmFs, 'hann', pmFftSize),
          spectrumFocusHz: pmRfFocus,
        },
        useFreqInt
          ? {
              id: 'pm-fdisc',
              title: 'Frequency Discriminator',
              shortLabel: 'Freq Disc Δf(t)',
              category: 'demodulator',
              equation: 'f_dev(t) = (1/2π) dψ/dt − fc',
              purpose: 'Extracts instantaneous frequency deviation proportional to dm/dt before baseband integration.',
              signalLabel: 'f_dev(t)',
              signalUnit: 'Hz',
              values: idxs.map((i) => sim.freqDetectorHz[i]),
              params: formatStatsParams(sim.freqDetectorHz, 'Hz'),
              frequencies: [{ label: 'Baseband W', value: `${W.toFixed(0)} Hz` }],
              spectrum: computeSpectrum(sim.freqDetectorHz, pmFs, 'hann', pmFftSize),
              spectrumFocusHz: basebandFocusHz,
            }
          : {
              id: 'pm-pd',
              title: 'PLL Phase Detector',
              shortLabel: 'Phase Det e_pd',
              category: 'demodulator',
              equation: 'e_pd(t) = Q_lim(t)cos(θ_vco) − I_lim(t)sin(θ_vco)',
              purpose: 'Measures instantaneous phase error between incoming PM carrier and VCO reference.',
              signalLabel: 'e_pd(t)',
              signalUnit: 'V',
              values: idxs.map((i) => sim.pllPhaseDetectorOut[i]),
              params: [
                { label: 'PLL Lock', value: sim.metrics.pllLocked ? 'Locked' : 'Unlocked' },
                { label: 'RMS Err', value: `${sim.metrics.phaseEstimationErrorRadRms.toFixed(3)} rad` },
              ],
              frequencies: [{ label: 'Loop BW', value: `${pllBw.toFixed(0)} Hz` }],
              spectrum: computeSpectrum(sim.pllPhaseDetectorOut, pmFs, 'hann', pmFftSize),
              spectrumFocusHz: basebandFocusHz,
            },
        useFreqInt
          ? {
              id: 'pm-int',
              title: 'Baseband Phase Integrator',
              shortLabel: 'Integrator',
              category: 'demodulator',
              equation: 'φ̂(t) = 2π ∫ f_dev(τ) dτ',
              purpose: 'Integrates the frequency discriminator output back into instantaneous phase deviation kp·m(t).',
              signalLabel: 'm̂_int(t)',
              signalUnit: 'V',
              values: idxs.map((i) => sim.recoveredMessageFreqIntRaw[i]),
              params: formatStatsParams(sim.recoveredMessageFreqIntRaw, 'V'),
              frequencies: [{ label: 'Baseband W', value: `${W.toFixed(0)} Hz` }],
              spectrum: computeSpectrum(sim.recoveredMessageFreqIntRaw, pmFs, 'hann', pmFftSize),
              spectrumFocusHz: basebandFocusHz,
            }
          : {
              id: 'pm-vco',
              title: 'Type-2 PLL Tracked Phase',
              shortLabel: 'Tracked φ̂(t)',
              category: 'demodulator',
              equation: 'φ̂_tracked(t) = θ_vco(t) − 2πfct',
              purpose: 'Tracks carrier phase trajectory with a Type-2 PI loop filter; uncalibrated phase estimation offset shifts baseline.',
              signalLabel: 'φ̂(t)',
              signalUnit: 'rad',
              values: idxs.map((i) => sim.pllTrackedPhaseDevRad[i]),
              params: [
                { label: 'Loop BW', value: `${pllBw.toFixed(0)} Hz` },
                { label: 'Est Err', value: `${phaseEstErrDeg.toFixed(0)}°` },
              ],
              frequencies: [{ label: 'Loop BW', value: `${pllBw.toFixed(0)} Hz` }],
              spectrum: computeSpectrum(sim.pllTrackedPhaseDevRad, pmFs, 'hann', pmFftSize),
              spectrumFocusHz: basebandFocusHz,
            },
        {
          id: 'recovered-out',
          title: 'LPF & Recovered Output',
          shortLabel: 'Output m̂(t)',
          category: 'output',
          equation: 'm̂(t) = wrap(LPF{φ̂(t)} + Δθ_est) / kp',
          purpose: 'Divides tracked phase deviation by kp and applies post-detection LPF to recover m(t).',
          signalLabel: 'm̂(t)',
          signalUnit: 'V',
          values: idxs.map((i) => recArr[i]),
          params: [
            { label: 'Output SNR', value: `${perf.outputSnrDb.toFixed(1)} dB` },
            {
              label: 'SNR Gain',
              value:
                snrGainDb !== null
                  ? `${snrGainDb >= 0 ? '+' : ''}${snrGainDb.toFixed(1)} dB`
                  : 'Clean Ch.',
            },
            { label: 'Carson BW', value: `${carsonBw.toFixed(0)} Hz` },
          ],
          frequencies: [{ label: 'LPF Cutoff', value: `${rxLpfCutoffHz.toFixed(0)} Hz` }],
          spectrum: recSpec,
          spectrumFocusHz: basebandFocusHz,
          playableAudio: recAudioPm,
          playableSampleRate: recAudioPm ? sharedMessage.fs : undefined,
        },
      ];

      results.push({
        id: 'pm',
        name: SCHEME_META.pm.name,
        shortName: SCHEME_META.pm.shortName,
        color: SCHEME_META.pm.color,
        equation: SCHEME_META.pm.equation,
        demodulatorUsed: useFreqInt
          ? 'Limiter + Freq Discriminator + Integrator'
          : 'Limiter + Type-2 PLL Phase Demodulator',
        modulationDetail: `kp = ${kp.toFixed(2)} rad/V · Δφ = ${sim.metrics.peakPhaseDeviationRad.toFixed(2)} rad`,
        statusNote: pmStatus,
        tMs: idxs.map((i) => sim.t[i] * 1000),
        referenceMessage: idxs.map((i) => sim.message[i]),
        modulated: idxs.map((i) => sim.pmSignal[i]),
        received: idxs.map((i) => sim.received[i]),
        recovered: idxs.map((i) => recArr[i]),
        error: idxs.map((i) => perf.errorSignal[i]),
        recoveredAudio: recAudioPm,
        recoveredAudioRate: recAudioPm ? sharedMessage.fs : undefined,
        stages,
        diagnostics: {
          fftSize: sim.spectrumPm.fftSize,
          fftDfHz: sim.spectrumPm.df,
          bandwidthThresholdPct: 2.5,
          bandwidthExplanation: `Carson's rule B = 2(Δf_p + W) = ${carsonBw.toFixed(0)} Hz where Δf_p = (kp/2π)max|dm/dt| = ${sim.metrics.peakFrequencyDeviationHz.toFixed(1)} Hz; measured 2.5% FFT span = ${sim.metrics.measuredBandwidthHz.toFixed(0)} Hz (Δf_bin = ${sim.spectrumPm.df.toFixed(2)} Hz).`,
          carrierPeakV: Ac * Math.abs(besselJ(0, sim.metrics.pmModulationIndex)),
          usbPeakV: Ac * Math.abs(besselJ(1, sim.metrics.pmModulationIndex)),
          lsbPeakV: Ac * Math.abs(besselJ(1, sim.metrics.pmModulationIndex)),
          beta: sim.metrics.pmModulationIndex,
          peakFreqDevHz: sim.metrics.peakFrequencyDeviationHz,
          peakPhaseDevRad: sim.metrics.peakPhaseDeviationRad,
          pllLocked: sim.metrics.pllLocked,
          pllBandwidthHz: pllBw,
          pllTrackingRangeHz: pllTrack,
          pllTrackingErrorRadRms: sim.metrics.phaseEstimationErrorRadRms,
          phaseEstimationErrorDeg: phaseEstErrDeg,
          besselRows: sim.besselRows,
        },
        spectrumMod: sim.spectrumPm,
        spectrumRx: sim.spectrumReceived,
        spectrumRec: recSpec,
        metrics: {
          channelSnrDb: chSnr,
          outputSnrDb: perf.outputSnrDb,
          snrGainDb,
          mse: perf.mse,
          rmse: perf.rmse,
          correlation: perf.correlation,
          theoreticalBandwidthHz: carsonBw,
          measuredBandwidthHz: sim.metrics.measuredBandwidthHz,
          transmittedPowerW: sim.metrics.transmittedPowerW,
          receivedPowerW: sim.metrics.receivedPowerW,
          noisePowerW: sim.metrics.noisePowerW,
          powerEfficiencyNote: 'Constant envelope (Ac²/2)',
          modulationMetricLabel: `βp = ${sim.metrics.pmModulationIndex.toFixed(2)} rad`,
        },
      });
    }
  }

  // If a full long-duration audio segment (>0.36s) is active, compute lossless full-clip demodulated audio & full-segment metrics
  const directDummySuperhet: CompareSuperhetConfig = {
    tuningMode: 'high-side',
    ifTargetFreqHz: fc,
    loFreqHz: 0,
    rfBandwidthHz: fc * 1.5,
    ifBandwidthHz: fc * 1.5,
    rfGainDb: 0,
    ifGainDb: 0,
  };

  if (longSrc && includeFullRecovered) {
    const fullOrigAudio = buildRecoveredAudioBuffer(sharedMessage.samples, sharedMessage.fs, sharedMessage.fs, W);
    const hasDistinctStereo =
      longSrc.channelMode === 'stereo' &&
      longSrc.stereoLeftSamples !== undefined &&
      longSrc.stereoRightSamples !== undefined &&
      stereoChannelsDiffer(longSrc.stereoLeftSamples, longSrc.stereoRightSamples);

    for (const res of results) {
      const longProcessed = processLongAudioSegmentCompare({
        fullSamples: sharedMessage.samples,
        sampleRate: sharedMessage.fs,
        W,
        schemeId: res.id,
        carrier,
        schemeParams,
        channel,
        receiverArchitecture: 'direct',
        superhet: directDummySuperhet,
      });
      res.fullTMs = longProcessed.tMsFull;
      res.fullReference = longProcessed.refFull;
      res.fullRecovered = longProcessed.recFull;
      res.fullError = longProcessed.errFull;
      res.recoveredAudio = longProcessed.recoveredAudio;
      res.recoveredAudioRate = sharedMessage.fs;

      if (hasDistinctStereo && longSrc.stereoLeftSamples && longSrc.stereoRightSamples) {
        const leftProc = processLongAudioSegmentCompare({
          fullSamples: longSrc.stereoLeftSamples,
          sampleRate: sharedMessage.fs,
          W,
          schemeId: res.id,
          carrier,
          schemeParams,
          channel,
          receiverArchitecture: 'direct',
          superhet: directDummySuperhet,
        });
        const rightProc = processLongAudioSegmentCompare({
          fullSamples: longSrc.stereoRightSamples,
          sampleRate: sharedMessage.fs,
          W,
          schemeId: res.id,
          carrier,
          schemeParams,
          channel,
          receiverArchitecture: 'direct',
          superhet: directDummySuperhet,
        });
        res.recoveredAudio = leftProc.recoveredAudio;
        res.recoveredAudioRight = rightProc.recoveredAudio;
      } else if (longSrc.channelMode === 'stereo') {
        res.recoveredAudioRight = longProcessed.recoveredAudio;
      }

      res.metrics = {
        ...res.metrics,
        outputSnrDb: longProcessed.outputSnrDb,
        mse: longProcessed.mse,
        rmse: longProcessed.rmse,
        correlation: longProcessed.correlation,
        channelSnrDb: longProcessed.channelSnrDb,
        snrGainDb:
          channel.noiseEnabled && Number.isFinite(longProcessed.channelSnrDb)
            ? longProcessed.outputSnrDb - longProcessed.channelSnrDb
            : null,
        transmittedPowerW: longProcessed.txPowerW,
        receivedPowerW: longProcessed.rxPowerW,
        noisePowerW: longProcessed.noisePowerW,
      };
      const outStage = res.stages[res.stages.length - 1];
      if (outStage) {
        outStage.playableAudio = longProcessed.recoveredAudio;
        outStage.playableSampleRate = sharedMessage.fs;
        const longSnrGain =
          channel.noiseEnabled && Number.isFinite(longProcessed.channelSnrDb)
            ? `${longProcessed.outputSnrDb - longProcessed.channelSnrDb >= 0 ? '+' : ''}${(
                longProcessed.outputSnrDb - longProcessed.channelSnrDb
              ).toFixed(1)} dB`
            : 'Clean Ch.';
        outStage.params = [
          { label: 'Output SNR', value: `${longProcessed.outputSnrDb.toFixed(1)} dB` },
          { label: 'SNR Gain', value: longSnrGain },
          { label: 'TX Power', value: `${longProcessed.txPowerW.toFixed(3)} W` },
        ];
      }
      const msgStage = res.stages[0];
      if (msgStage) {
        msgStage.playableAudio = fullOrigAudio;
        msgStage.playableSampleRate = sharedMessage.fs;
      }
    }
  } else if (
    includeFullRecovered &&
    externalMessage?.channelMode === 'stereo' &&
    externalMessage.stereoLeftSamples &&
    externalMessage.stereoRightSamples &&
    stereoChannelsDiffer(externalMessage.stereoLeftSamples, externalMessage.stereoRightSamples)
  ) {
    for (const res of results) {
      const leftProc = processLongAudioSegmentCompare({
        fullSamples: externalMessage.stereoLeftSamples,
        sampleRate: sharedMessage.fs,
        W,
        schemeId: res.id,
        carrier,
        schemeParams,
        channel,
        receiverArchitecture: 'direct',
        superhet: directDummySuperhet,
      });
      const rightProc = processLongAudioSegmentCompare({
        fullSamples: externalMessage.stereoRightSamples,
        sampleRate: sharedMessage.fs,
        W,
        schemeId: res.id,
        carrier,
        schemeParams,
        channel,
        receiverArchitecture: 'direct',
        superhet: directDummySuperhet,
      });
      res.recoveredAudio = leftProc.recoveredAudio;
      res.recoveredAudioRight = rightProc.recoveredAudio;
      res.recoveredAudioRate = sharedMessage.fs;
    }
  }

  return {
    sharedMessage,
    results,
    fmEmphasisAnalysis,
    nyquistWarning,
    receiverArchitecture: 'direct',
    superhetPlanSummary: null,
  };
}

export interface SnrSweepPoint {
  channelSnrDb: number;
  outputs: Partial<Record<ModulationSchemeId, number>>;
}

/**
 * Runs a real multi-SNR DSP sweep across the selected modulation techniques
 * using identical message and deterministic AWGN seeds at each SNR step.
 */
export function runSnrSweepComparison(
  input: {
    messageConfig: SharedMessageConfig;
    selectedSchemes: ModulationSchemeId[];
    carrier: ComparisonCarrierConfig;
    schemeParams: ComparisonSchemeParams;
    channel: ComparisonChannelConfig;
    externalMessage?: ExternalSharedMessageInput | null;
  },
  snrPointsDb: number[] = [-2, 2, 6, 9, 12, 16, 20, 26, 32]
): SnrSweepPoint[] {
  const sweepMsgCfg: SharedMessageConfig = {
    ...input.messageConfig,
    durationSec: Math.min(0.12, input.messageConfig.durationSec),
  };
  return snrPointsDb.map((snrDb) => {
    const exp = runModulationComparison({
      ...input,
      messageConfig: sweepMsgCfg,
      channel: {
        ...input.channel,
        noiseEnabled: true,
        snrDb,
      },
      includeFullRecovered: false,
    });
    const outputs: Partial<Record<ModulationSchemeId, number>> = {};
    for (const r of exp.results) {
      outputs[r.id] = r.metrics.outputSnrDb;
    }
    return { channelSnrDb: snrDb, outputs };
  });
}
