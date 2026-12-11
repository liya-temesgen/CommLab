import { simulateAM } from './am';
import { zeroPhaseLowPass4th } from './audioTx';
import { simulateDsbSc } from './dsbSc';
import { computeSpectrum } from './fft';
import { simulateFm, type FmDetectorType } from './fm';
import { computePerformanceComparison } from './performance';
import { simulatePm } from './pm';
import { simulateSsbSc, type SsbGenerationMethod, type SsbSideband } from './ssbSc';
import type { SpectrumResult } from './types';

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
  };
  dsb: {
    loPhaseErrorDeg: number;
  };
  ssb: {
    sideband: SsbSideband;
    method: SsbGenerationMethod;
  };
  fm: {
    kf: number; // Hz/V
    detector: FmDetectorType;
  };
  pm: {
    kp: number; // rad/V
    demodulator: 'pll' | 'freq-int';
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

export interface ComparisonExperimentResult {
  sharedMessage: SharedMessageOutput;
  results: TechniqueComparisonResult[];
  nyquistWarning: string | null;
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

// ---------------------------------------------------------------------------
// Unified Multi-Technique Experiment Runner
// ---------------------------------------------------------------------------

export function runModulationComparison(input: {
  messageConfig: SharedMessageConfig;
  selectedSchemes: ModulationSchemeId[];
  carrier: ComparisonCarrierConfig;
  schemeParams: ComparisonSchemeParams;
  channel: ComparisonChannelConfig;
}): ComparisonExperimentResult {
  const { messageConfig, selectedSchemes, carrier, schemeParams, channel } = input;
  const Ac = Math.max(0.2, carrier.carrierAmplitude);
  const fc = Math.max(250, carrier.carrierFrequencyHz);
  const sharedMessage = generateSharedMessageSignal(messageConfig, fc);

  const W = sharedMessage.bandwidthHz;
  const AmEff = sharedMessage.peakAmplitudeV;
  const fm = Math.max(2, messageConfig.frequencyHz);
  const T = Math.max(0.04, Math.min(0.3, messageConfig.durationSec));
  // Keep conditioning & post-detection LPF cutoffs comfortably above W so 4th-order Butterworth does not droop passband tones
  const safeCondCutoffHz = Math.min(fc * 0.44, Math.max(W * 2.5, fm * 3.5, 110));
  const rxLpfCutoffHz = Math.min(fc * 0.65, Math.max(W * 2.4, fm * 3.0, 100));

  const nyquistWarning =
    fc < 2.2 * W
      ? `Carrier frequency fc (${fc} Hz) is close to message bandwidth W (${W.toFixed(0)} Hz). Increase fc or lower fm for cleaner sideband separation.`
      : null;

  const results: TechniqueComparisonResult[] = [];

  for (const schemeId of selectedSchemes) {
    if (schemeId === 'am') {
      const mu = Math.max(0.1, Math.min(1.5, schemeParams.am.modulationIndex));
      const amFs = Math.max(16000, Math.ceil((12 * (fc + W)) / 1000) * 1000);
      const tauMs = Math.max(
        3.5 * (1000 / fc),
        Math.min(7.5, 900 / Math.sqrt(fc * Math.max(5, W)))
      );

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
        loPhaseErrorDeg: 0,
        loFreqOffsetHz: 0,
        windowType: 'hann',
        channelMode: 'impaired',
        channelGain: channel.channelGain,
        noiseEnabled: channel.noiseEnabled,
        channelSnrDb: channel.snrDb,
        noiseSeed: channel.noiseSeed,
        agcEnabled: true,
        lpfCutoffHz: rxLpfCutoffHz,
        messageBandwidthHz: safeCondCutoffHz,
        rawMessageSamples: sharedMessage.samples,
        rawMessageSampleRate: sharedMessage.fs,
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

      const perf = computePerformanceComparison(sim.message, recoveredScaled, 0.05);
      const idxs = decimateIndices(sim.t.length, 1400);
      const chSnr = sim.metrics.channelMeasuredSnrDb;
      const snrGainDb =
        channel.noiseEnabled && Number.isFinite(chSnr) ? perf.outputSnrDb - chSnr : null;

      const demodLabel = useCoherent
        ? 'Coherent Product Detector + LPF'
        : 'Diode + RC Envelope Detector + LPF';
      const statusNote =
        mu > 1.02 && !useCoherent
          ? 'Over-modulated (μ > 1): envelope clipping distortion'
          : mu > 1.02 && useCoherent
            ? 'Over-modulated (μ > 1): recovered cleanly via coherent RX'
            : `${sim.metrics.modulationRegime} · η = ${sim.metrics.powerEfficiencyPct.toFixed(1)}%`;

      results.push({
        id: 'am',
        name: SCHEME_META.am.name,
        shortName: SCHEME_META.am.shortName,
        color: SCHEME_META.am.color,
        equation: SCHEME_META.am.equation,
        demodulatorUsed: demodLabel,
        modulationDetail: `μ = ${mu.toFixed(2)}`,
        statusNote,
        tMs: idxs.map((i) => sim.t[i] * 1000),
        referenceMessage: idxs.map((i) => sim.message[i]),
        modulated: idxs.map((i) => sim.modulated[i]),
        received: idxs.map((i) => sim.received[i]),
        recovered: idxs.map((i) => recoveredScaled[i]),
        error: idxs.map((i) => perf.errorSignal[i]),
        spectrumMod: sim.spectrumModulated,
        spectrumRx: sim.spectrumReceived,
        spectrumRec: computeSpectrum(
          recoveredScaled,
          amFs,
          'hann',
          sim.spectrumModulated.fftSize
        ),
        metrics: {
          channelSnrDb: chSnr,
          outputSnrDb: perf.outputSnrDb,
          snrGainDb,
          mse: perf.mse,
          rmse: perf.rmse,
          correlation: perf.correlation,
          theoreticalBandwidthHz: 2 * W,
          measuredBandwidthHz: measureOccupiedBandwidthAroundFc(
            sim.spectrumModulated,
            fc,
            Math.max(W * 1.8, 120)
          ),
          transmittedPowerW: sim.metrics.measuredTotalPowerW,
          receivedPowerW: sim.metrics.channelReceivedPowerW,
          noisePowerW: sim.metrics.channelNoisePowerW,
          powerEfficiencyNote: `${sim.metrics.powerEfficiencyPct.toFixed(1)}% in sidebands`,
          modulationMetricLabel: `μ = ${mu.toFixed(2)}`,
        },
      });
    } else if (schemeId === 'dsb') {
      const sim = simulateDsbSc({
        messageWaveform: 'sinusoid',
        messageAmplitude: AmEff,
        messageFrequency: fm,
        messagePhaseDeg: 0,
        comp2Amplitude: 0.5,
        comp2Frequency: fm * 2,
        comp2PhaseDeg: 0,
        durationSec: T,
        rawMessageSamples: sharedMessage.samples,
        rawMessageSampleRate: sharedMessage.fs,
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
        loPhaseErrorDeg: schemeParams.dsb.loPhaseErrorDeg,
        loFreqOffsetHz: 0,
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

      results.push({
        id: 'dsb',
        name: SCHEME_META.dsb.name,
        shortName: SCHEME_META.dsb.shortName,
        color: SCHEME_META.dsb.color,
        equation: SCHEME_META.dsb.equation,
        demodulatorUsed: 'Coherent Product Detector + LPF',
        modulationDetail: `LO φ_err = ${schemeParams.dsb.loPhaseErrorDeg.toFixed(0)}°`,
        statusNote:
          Math.abs(schemeParams.dsb.loPhaseErrorDeg) > 1
            ? `Attenuated by cos(${schemeParams.dsb.loPhaseErrorDeg.toFixed(0)}°) = ${Math.cos((schemeParams.dsb.loPhaseErrorDeg * Math.PI) / 180).toFixed(2)}`
            : `100% sideband power · Carrier supp. ${sim.metrics.carrierSuppressionDb.toFixed(1)} dB`,
        tMs: idxs.map((i) => sim.t[i] * 1000),
        referenceMessage: idxs.map((i) => sim.message[i]),
        modulated: idxs.map((i) => sim.transmitted[i]),
        received: idxs.map((i) => sim.received[i]),
        recovered: idxs.map((i) => sim.recoveredMessage[i]),
        error: idxs.map((i) => perf.errorSignal[i]),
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
          modulationMetricLabel: `LO Δφ = ${schemeParams.dsb.loPhaseErrorDeg.toFixed(0)}°`,
        },
      });
    } else if (schemeId === 'ssb') {
      const sim = simulateSsbSc({
        messageWaveform: 'sinusoid',
        messageAmplitude: AmEff,
        messageFrequency: fm,
        messagePhaseDeg: 0,
        comp2Amplitude: 0.5,
        comp2Frequency: fm * 2,
        comp2PhaseDeg: 0,
        durationSec: T,
        rawMessageSamples: sharedMessage.samples,
        rawMessageSampleRate: sharedMessage.fs,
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
        loPhaseErrorDeg: 0,
        loFreqOffsetHz: 0,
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

      results.push({
        id: 'ssb',
        name: `${SCHEME_META.ssb.name} (${schemeParams.ssb.sideband})`,
        shortName: `SSB-SC (${schemeParams.ssb.sideband})`,
        color: SCHEME_META.ssb.color,
        equation: SCHEME_META.ssb.equation,
        demodulatorUsed: `Coherent Product Detector + LPF (${schemeParams.ssb.sideband})`,
        modulationDetail: `${schemeParams.ssb.sideband} · ${schemeParams.ssb.method === 'phase-shift' ? 'Hilbert' : 'BPF'}`,
        statusNote: `50% BW savings · Sideband supp. ${sim.metrics.sidebandSuppressionDb.toFixed(1)} dB`,
        tMs: idxs.map((i) => sim.t[i] * 1000),
        referenceMessage: idxs.map((i) => sim.message[i]),
        modulated: idxs.map((i) => sim.transmitted[i]),
        received: idxs.map((i) => sim.received[i]),
        recovered: idxs.map((i) => sim.recoveredMessage[i]),
        error: idxs.map((i) => perf.errorSignal[i]),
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
      const pllBw = Math.min(fc * 0.45, Math.max(180, W * 4.0));

      const sim = simulateFm({
        messageWaveform: 'cosine',
        messageAmplitude: AmEff,
        messageFrequency: fm,
        messagePhaseDeg: 0,
        comp2Amplitude: 0.5,
        comp2Frequency: fm * 2,
        comp2PhaseDeg: 0,
        durationSec: T,
        rawMessageSamples: sharedMessage.samples,
        rawMessageSampleRate: sharedMessage.fs,
        messageBandwidthHz: safeCondCutoffHz,
        audioNormalize: true,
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
        limiterEnabled: true,
        activeDetector: schemeParams.fm.detector,
        pllBandwidthHz: pllBw,
        pllLoopGain: 1.3,
        pllTrackingRangeHz: Math.max(320, estDeltaF * 2.5),
        lpfCutoffHz: rxLpfCutoffHz,
        windowType: 'hann',
      });

      const perf = computePerformanceComparison(sim.message, sim.recoveredMessage, 0.08);
      const idxs = decimateIndices(sim.t.length, 1400);
      const chSnr = sim.metrics.measuredChannelSnrDb;
      const snrGainDb =
        channel.noiseEnabled && Number.isFinite(chSnr) ? perf.outputSnrDb - chSnr : null;
      const carsonBw = 2 * (sim.metrics.peakFrequencyDeviationHz + W);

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

      results.push({
        id: 'fm',
        name: SCHEME_META.fm.name,
        shortName: SCHEME_META.fm.shortName,
        color: SCHEME_META.fm.color,
        equation: SCHEME_META.fm.equation,
        demodulatorUsed: detNames[schemeParams.fm.detector],
        modulationDetail: `kf = ${kf.toFixed(0)} Hz/V · Δf = ${sim.metrics.peakFrequencyDeviationHz.toFixed(1)} Hz`,
        statusNote:
          schemeParams.fm.detector === 'pll'
            ? sim.metrics.pllLocked
              ? `PLL Locked · ${betaDisp} · Carson B = ${carsonBw.toFixed(0)} Hz`
              : `PLL Unlocked · ${betaDisp} · Increase tracking or lower kf`
            : `${betaDisp} · Carson B = ${carsonBw.toFixed(0)} Hz`,
        tMs: idxs.map((i) => sim.t[i] * 1000),
        referenceMessage: idxs.map((i) => sim.message[i]),
        modulated: idxs.map((i) => sim.fmSignal[i]),
        received: idxs.map((i) => sim.received[i]),
        recovered: idxs.map((i) => sim.recoveredMessage[i]),
        error: idxs.map((i) => perf.errorSignal[i]),
        spectrumMod: sim.spectrumFm,
        spectrumRx: sim.spectrumReceived,
        spectrumRec: sim.spectrumRecovered,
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
      const pllBw = Math.min(fc * 0.45, Math.max(180, W * 4.2));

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
        rawMessageSamples: sharedMessage.samples,
        rawMessageSampleRate: sharedMessage.fs,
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
        channelFreqOffsetHz: 0,
        noiseSeed: channel.noiseSeed,
        limiterEnabled: true,
        pllBandwidthHz: pllBw,
        pllLoopGain: 1.3,
        pllTrackingRangeHz: Math.max(300, kp * AmEff * W * 2.5),
        lpfCutoffHz: rxLpfCutoffHz,
        windowType: 'hann',
      });

      const useFreqInt = schemeParams.pm.demodulator === 'freq-int';
      const recArr = useFreqInt ? sim.recoveredMessageFreqInt : sim.recoveredMessagePll;
      const perf = computePerformanceComparison(sim.message, recArr, 0.08);
      const idxs = decimateIndices(sim.t.length, 1400);
      const chSnr = sim.metrics.measuredChannelSnrDb;
      const snrGainDb =
        channel.noiseEnabled && Number.isFinite(chSnr) ? perf.outputSnrDb - chSnr : null;
      const carsonBw = 2 * (sim.metrics.peakFrequencyDeviationHz + W);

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
        statusNote: useFreqInt
          ? `βp = ${sim.metrics.pmModulationIndex.toFixed(2)} rad · Carson B = ${carsonBw.toFixed(0)} Hz`
          : sim.metrics.pllLocked
            ? `PLL Locked · βp = ${sim.metrics.pmModulationIndex.toFixed(2)} rad · Carson B = ${carsonBw.toFixed(0)} Hz`
            : `PLL Phase Error High · Lower kp or increase fc`,
        tMs: idxs.map((i) => sim.t[i] * 1000),
        referenceMessage: idxs.map((i) => sim.message[i]),
        modulated: idxs.map((i) => sim.pmSignal[i]),
        received: idxs.map((i) => sim.received[i]),
        recovered: idxs.map((i) => recArr[i]),
        error: idxs.map((i) => perf.errorSignal[i]),
        spectrumMod: sim.spectrumPm,
        spectrumRx: sim.spectrumReceived,
        spectrumRec: useFreqInt
          ? computeSpectrum(recArr, sim.metrics.sampleRateHz, 'hann', sim.spectrumPm.fftSize)
          : sim.spectrumRecovered,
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

  return {
    sharedMessage,
    results,
    nyquistWarning,
  };
}
