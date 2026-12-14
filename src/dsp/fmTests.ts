import {
  besselJ,
  evaluateArmstrongDesign,
  KNOWN_J0_NULL_BETAS,
  simulatePmFmEquivalence,
} from './angleMod';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtMessageSamples,
} from './ctMessageAdapter';
import type { LabTestReportRow } from './dsbScTests';
import {
  simulateFm,
  simulateFmAudioPlayback,
  solveFmParameters,
  type FmParams,
} from './fm';
import {
  createDefaultFmEndToEndConfig,
  runFmAnalysisStage,
  runFmChannelStage,
  runFmDiscReceiverStage,
  runFmEndToEndPipeline,
  runFmPllReceiverStage,
  runFmTransmitterStage,
} from './fmEndToEnd';
import {
  buildFmVideoFrameResult,
  processVideoPlaneFmSynchronously,
} from './fmMedia';
import {
  extractAudioInterval,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
} from './mediaInputs';
import { computePerformanceComparison } from './performance';

const BASE_FM_PARAMS: FmParams = {
  messageWaveform: 'cosine',
  messageAmplitude: 1.5,
  messageFrequency: 25,
  messagePhaseDeg: 0,
  comp2Amplitude: 0.75,
  comp2Frequency: 60,
  comp2PhaseDeg: 0,
  durationSec: 0.16,
  rawMessageSamples: null,
  carrierAmplitude: 2.0,
  carrierFrequency: 800,
  carrierPhaseDeg: 0,
  kf: 60,
  txMethod: 'direct-vco',
  vcoDriftHz: 0,
  armstrongMultiplier: 6,
  channelGain: 1.0,
  noiseEnabled: false,
  channelSnrDb: 30,
  channelFreqOffsetHz: 0,
  channelPhaseDisturbanceDeg: 0,
  noiseSeed: 42,
  limiterEnabled: true,
  activeDetector: 'pll',
  pllBandwidthHz: 220,
  pllLoopGain: 1.3,
  pllTrackingRangeHz: 350,
  lpfCutoffHz: 140,
  windowType: 'hann',
};

const FM_TEST_DEFINITIONS: Array<{
  id: string;
  name: string;
  category: string;
  inputParams: string;
  acceptanceCriteria: string;
}> = [
  {
    id: 'FM-01',
    name: 'Sinusoidal message generation',
    category: 'Transmitter · Message',
    inputParams: 'cosine, Am = 1.5 V, fm = 25 Hz, T = 0.16 s',
    acceptanceCriteria: 'max|m(t) − 1.5cos(2π·25t)| < 1e-6 V',
  },
  {
    id: 'FM-02',
    name: 'FM transmitter waveform generation',
    category: 'Transmitter · Modulator',
    inputParams: 'Ac = 2.0 V, fc = 800 Hz, kf = 60 Hz/V, Am = 1.5 V',
    acceptanceCriteria: 'max|s_FM(t) − Ac cos(2πfct + (kfAm/fm)sin(2πfmt))| < 0.02 V',
  },
  {
    id: 'FM-03',
    name: 'Constant carrier amplitude verification',
    category: 'Transmitter · Envelope',
    inputParams: 'Wideband FM: kf = 100 Hz/V, Am = 1.5 V (Δf = 150 Hz)',
    acceptanceCriteria: 'Envelope variation < 1.5%, max|s_FM| = Ac within 0.01 V',
  },
  {
    id: 'FM-04',
    name: 'Instantaneous frequency calculation',
    category: 'Transmitter · Frequency',
    inputParams: 'fc = 800 Hz, kf = 60 Hz/V, m(t) = 1.5cos(2π·25t)',
    acceptanceCriteria: 'max|fi(t) − (800 + 90·cos(2π·25t))| < 1e-6 Hz',
  },
  {
    id: 'FM-05',
    name: 'Peak frequency deviation verification',
    category: 'Transmitter · Metrics',
    inputParams: 'kf = 75 Hz/V, Am = 1.6 V',
    acceptanceCriteria: '|Δf_meas − kf·Am| = |Δf − 120.0 Hz| < 0.01 Hz',
  },
  {
    id: 'FM-06',
    name: 'FM modulation index verification',
    category: 'Transmitter · Metrics',
    inputParams: 'Single tone Am = 1.5 V, fm = 30 Hz, kf = 80 Hz/V',
    acceptanceCriteria: '|βf − (kf·Am/fm)| = |βf − 4.000| < 0.005',
  },
  {
    id: 'FM-07',
    name: 'Effect of changing message amplitude',
    category: 'Experiments · Scaling',
    inputParams: 'Am = 1.0 V → Am = 2.5 V (kf = 60 Hz/V, fm = 25 Hz)',
    acceptanceCriteria: 'Both Δf and βf scale by 2.50× within 1%',
  },
  {
    id: 'FM-08',
    name: 'Effect of changing message frequency',
    category: 'Experiments · Scaling',
    inputParams: 'fm = 25 Hz → fm = 75 Hz (Am = 1.5 V, kf = 60 Hz/V)',
    acceptanceCriteria: 'Δf unchanged (< 0.1%), βf scales by 1/3 within 0.5%',
  },
  {
    id: 'FM-09',
    name: 'Narrowband FM approximation',
    category: 'Spectrum · Narrowband',
    inputParams: 'kf = 4 Hz/V, Am = 1.0 V, fm = 25 Hz (βf = 0.16 << 1)',
    acceptanceCriteria: 'max|s_FM − s_NBFM| < 0.04 V & J1 sideband ≈ Ac·βf/2',
  },
  {
    id: 'FM-10',
    name: 'Wideband FM spectrum',
    category: 'Spectrum · Wideband',
    inputParams: 'βf = 4.5 (kf = 75 Hz/V, Am = 1.5 V, fm = 25 Hz) vs NBFM',
    acceptanceCriteria: 'Wideband has >= 5 significant sideband pairs & wider BW',
  },
  {
    id: 'FM-11',
    name: 'Bessel-function spectrum verification',
    category: 'Spectrum · Bessel',
    inputParams: 'βf = 2.4048 (J0 null), fm = 50 Hz, fc = 900 Hz, Ac = 2.0 V',
    acceptanceCriteria: 'Carrier J0 line < 0.03 V; USB1 & USB2 match Ac|Jn(βf)|',
  },
  {
    id: 'FM-12',
    name: 'Carrier null verification',
    category: 'Spectrum · Carrier Null',
    inputParams: 'Sweep βf across 2.4048 and 5.5201 (J0 zeros)',
    acceptanceCriteria: 'Carrier collapses < 0.03 V at both roots & rises between them',
  },
  {
    id: 'FM-13',
    name: "Carson's rule bandwidth verification",
    category: 'Spectrum · Bandwidth',
    inputParams: 'Δf = 150 Hz, fm = 30 Hz (βf = 5.0)',
    acceptanceCriteria: 'B_FM = 2(Δf + fm) = 360.0 Hz within 0.5 Hz',
  },
  {
    id: 'FM-14',
    name: 'Deviation ratio verification (arbitrary signal)',
    category: 'Spectrum · Non-Sinusoidal',
    inputParams: 'Composite m(t): 25 Hz + 75 Hz (W = 75 Hz), Δf = 150 Hz',
    acceptanceCriteria: 'D = Δf / W = 2.000, B_FM = 2(Δf + W) = 450.0 Hz',
  },
  {
    id: 'FM-15',
    name: 'Direct FM modulation (VCO)',
    category: 'Architecture · Direct',
    inputParams: 'Direct VCO method with drift = 0 Hz vs drift = 12 Hz',
    acceptanceCriteria: 'fi(t) tracks fc + kf·m(t) + drift accurately',
  },
  {
    id: 'FM-16',
    name: 'Indirect FM modulation (Armstrong method)',
    category: 'Architecture · Armstrong',
    inputParams: 'Ch. 3 96 MHz / 75 kHz / 15 kHz / fc1 = 200 kHz / β1 = 0.02 chain',
    acceptanceCriteria: 'n1 = 25, f_LO = 14.6 MHz (diff), n2 = 10 yields 96.000 MHz & 75.00 kHz',
  },
  {
    id: 'FM-17',
    name: 'Frequency multiplier deviation scaling',
    category: 'Architecture · Multiplier',
    inputParams: 'Armstrong n1·n2 scaling with M = 6 on NBPM stage',
    acceptanceCriteria: 'β_final / β_initial = M = 6.000 & Δf scales by M',
  },
  {
    id: 'FM-18',
    name: 'FM demodulation using Slope Detector',
    category: 'Receiver · Detectors',
    inputParams: 'Noise off, activeDetector = slope, Δf = 75 Hz, fm = 25 Hz',
    acceptanceCriteria: 'Correlation ρ > 0.96, RMSE < 0.30 V',
  },
  {
    id: 'FM-19',
    name: 'FM demodulation using Balanced Discriminator',
    category: 'Receiver · Detectors',
    inputParams: 'Noise off, activeDetector = balanced, Δf = 75 Hz, fm = 25 Hz',
    acceptanceCriteria: 'Correlation ρ > 0.985, improved linearity over single slope',
  },
  {
    id: 'FM-20',
    name: 'FM demodulation using Quadrature Detector',
    category: 'Receiver · Detectors',
    inputParams: 'Noise off, activeDetector = quadrature, Δf = 75 Hz, fm = 25 Hz',
    acceptanceCriteria: 'Correlation ρ > 0.985, RMSE < 0.20 V',
  },
  {
    id: 'FM-21',
    name: 'FM demodulation using PLL Detector',
    category: 'Receiver · Detectors',
    inputParams: 'Noise off, activeDetector = pll, Δf = 90 Hz, fm = 25 Hz',
    acceptanceCriteria: 'PLL locked = true, ρ > 0.994, RMSE < 0.12 V',
  },
  {
    id: 'FM-22',
    name: 'FM threshold effect verification',
    category: 'Channel · Threshold',
    inputParams: 'Sweep AWGN SNR from 28 dB down to 4 dB (PLL detector)',
    acceptanceCriteria: 'Output SNR drops sharply (> 10 dB loss) below threshold SNR',
  },
  {
    id: 'FM-23',
    name: 'FM demodulation under noisy conditions',
    category: 'Channel · AWGN',
    inputParams: 'SNR = 26 dB vs SNR = 10 dB with Amplitude Limiter active',
    acceptanceCriteria: 'Limiter reduces envelope var < 3%; 26 dB SNR_out > 10 dB SNR_out',
  },
  {
    id: 'FM-24',
    name: 'Audio input and FM modulation',
    category: 'Media Input · Audio',
    inputParams: 'Stereo audio Left channel (44.1 kHz, 0.05 s), kf = 1200 Hz/V',
    acceptanceCriteria: 'Envelope var < 2.0%, measured Δf > 400 Hz from real samples',
  },
  {
    id: 'FM-25',
    name: 'Audio reconstruction after FM demodulation',
    category: 'Media Input · Audio',
    inputParams: '1.0 s audio clip → FM Tx → AWGN (30 dB) → PLL FM Rx',
    acceptanceCriteria: 'Audio correlation ρ > 0.95, output SNR > 14 dB',
  },
  {
    id: 'FM-26',
    name: 'Extended Continuous-Time Signals via FM (Triangle & Rect Pulse)',
    category: 'Media Input · CT Signals',
    inputParams: 'Triangle (25 Hz) & Rect Pulse (0.04 s) via FM kf=60 Hz/V',
    acceptanceCriteria: 'Constant envelope (<2% var) & PLL recovery ρ > 0.95 for CT waveforms',
  },
  {
    id: 'FM-27',
    name: 'FM Channel Modes (Ideal vs Impaired BW/Notch) & Error Waveform',
    category: 'Channel & Performance',
    inputParams: 'Ideal bypass vs 220 Hz BW + 16 dB multipath notch → computePerformanceComparison',
    acceptanceCriteria: 'Ideal noise=0 & ρ>0.994; BW/notch degrades Rx power & produces valid errorSignal',
  },
  {
    id: 'FM-28',
    name: 'FM phase integration relationship (Δφ(t) = 2πkf ∫m(τ)dτ)',
    category: 'Transmitter · Phase Law',
    inputParams: 'm(t) = 1.5cos(2π·25t), kf = 60 Hz/V vs analytical (kfAm/fm)sin(2πfmt)',
    acceptanceCriteria: 'max|Δφ_num − Δφ_exact| < 0.015 rad & phase-integral ρ > 0.999999',
  },
  {
    id: 'FM-29',
    name: 'FM instantaneous frequency law & numerical phase differentiation',
    category: 'Transmitter · Frequency Law',
    inputParams: 'fc = 800 Hz, kf = 60 Hz/V; verify Δfi(t)=kf·m(t) vs (1/2π)dψ/dt − fc',
    acceptanceCriteria: 'freq-message ρ > 0.999999 & numerical differentiation RMSE < 0.05 Hz',
  },
  {
    id: 'FM-30',
    name: 'FM direct (kf) & target-based (βf, Δf) parameter solver',
    category: 'Controls · Parameter Solver',
    inputParams: 'Am = 1.5 V, fm = 30 Hz across direct / target-beta (4.0) / target-deltaf (120 Hz)',
    acceptanceCriteria: 'Solved kf drives simulateFm() to hit targets within < 0.5%',
  },
  {
    id: 'FM-31',
    name: 'FM vs. PM simultaneous comparison & integral equivalence',
    category: 'Comparison · FM vs PM',
    inputParams: 'Cosine Am = 1.5 V, fm = 25 Hz, kf = 60 Hz/V, kp = 1.5 rad/V',
    acceptanceCriteria: 'Δf_FM = 90.0 Hz, βf = 3.600, βp = 2.250, fmMaxDiffV < 0.01 V',
  },
  {
    id: 'FM-32',
    name: 'Stage 1 integral phase, instantaneous frequency & multi-tone D',
    category: 'Stage 1 · Analysis',
    inputParams: 'Cosine (Am=1.5 V, fm=25 Hz, kf=60) + Composite (25+75 Hz)',
    acceptanceCriteria: 'max|Δθ_err| < 0.02 rad, Δf_max = 90.0 Hz, multi-tone D = Δf/W',
  },
  {
    id: 'FM-33',
    name: 'Stage 2 Direct VCO vs. Indirect Armstrong FM equivalence',
    category: 'Stage 2 · Transmitter',
    inputParams: 'method=armstrong (2 stages: ×4 ×5 = 20×), fc=800 Hz, kf=60 Hz/V',
    acceptanceCriteria: 'Direct vs Armstrong ρ > 0.97, identical Δf & constant envelope',
  },
  {
    id: 'FM-34',
    name: 'Stage 2 Armstrong 3-stage multiplier scaling & mixer translation',
    category: 'Stage 2 · Armstrong Chain',
    inputParams: 'fc0=300 Hz, stages ×2 → ×3 → ×5 (M=30×), mixer target fc=800 Hz',
    acceptanceCriteria: 'Stage fc=[600, 1800, 9000] Hz, β scales 30×, final fc=800 Hz',
  },
  {
    id: 'FM-35',
    name: 'Stage 2 NBFM/WBFM classifier, Bessel J0 null & Carson BW',
    category: 'Stage 2 · Spectrum & Bessel',
    inputParams: 'β=0.2 (NBFM) vs β=2.4048 (WBFM J0 null at fm=50 Hz)',
    acceptanceCriteria: 'Regimes NBFM/WBFM, J0 carrier < 0.05 V, Carson BW exact',
  },
  {
    id: 'FM-36',
    name: 'Stage 3 Multi-impairment channel stage verification',
    category: 'Stage 3 · Channel',
    inputParams: 'Ideal vs impaired (AWGN 16 dB + kTB + impulse + NB + 1200 Hz BW)',
    acceptanceCriteria: 'Ideal ΔP ≈ 0 W; impaired injects all noise stages & SNR < 20 dB',
  },
  {
    id: 'FM-37',
    name: 'Stage 4A Type-2 PLL autonomous carrier drift & phase tracking',
    category: 'Stage 4A · PLL Receiver',
    inputParams: 'Channel drift +20 Hz, +35° phase shift, T=0.24 s, fn=220 Hz',
    acceptanceCriteria: 'Locked=true, estFc = 820 ± 3 Hz, steady ρ > 0.995',
  },
  {
    id: 'FM-38',
    name: 'Stage 4B All 3 FM Discriminator architectures on clean signal',
    category: 'Stage 4B · Discriminator',
    inputParams: 'phase-diff vs diff-envelope vs quadrature on shared ideal r(t)',
    acceptanceCriteria: 'All 3 discriminators achieve ρ > 0.99 & MSE < 0.02 V²',
  },
  {
    id: 'FM-39',
    name: 'Stage 4C Parallel PLL & Discriminator on identical shared r(t)',
    category: 'Stage 4C · Comparison',
    inputParams: 'Default WBFM pipeline (β=3.6) comparing PLL vs Discriminator',
    acceptanceCriteria: 'Shared r(t) Δ=0, PLL & Disc steady ρ > 0.99, SNR > 18 dB',
  },
  {
    id: 'FM-40',
    name: 'Audio-mode FM end-to-end transmission & parallel recovery',
    category: 'Stage 4 · Audio Media',
    inputParams: 'Stereo audio Left clip (44.1 kHz, 0.08 s) → fc=12 kHz, kf=1200 Hz/V',
    acceptanceCriteria: 'Sample count preserved, PLL ρ > 0.97, Disc ρ > 0.97',
  },
  {
    id: 'FM-41',
    name: 'Video-frame FM synchronous reconstruction (PLL & Discriminator)',
    category: 'Stage 4 · Video Media',
    inputParams: '80×60 synthetic frame luminance plane via processVideoPlaneFmSynchronously',
    acceptanceCriteria: 'PLL PSNR ≥ 28 dB (SSIM ≥ 0.92), Disc PSNR ≥ 22 dB (ρ ≥ 0.94)',
  },
];

export function createNotTestedFmReport(): LabTestReportRow[] {
  return FM_TEST_DEFINITIONS.map((d) => ({
    ...d,
    theoretical: 'Pending test execution',
    measured: '—',
    errorDesc: '—',
    status: 'NOT TESTED',
    passed: false,
  }));
}

export function runFmTestSuite(): LabTestReportRow[] {
  const results: LabTestReportRow[] = [];

  // FM-01, FM-02, FM-04
  {
    const sim = simulateFm({
      ...BASE_FM_PARAMS,
      messageWaveform: 'cosine',
      messageAmplitude: 1.5,
      messageFrequency: 25,
      carrierAmplitude: 2.0,
      carrierFrequency: 800,
      kf: 60,
    });
    let maxMsgErr = 0;
    let maxFmErr = 0;
    let maxFiErr = 0;
    const beta = (60 * 1.5) / 25;
    for (let n = 0; n < sim.t.length; n++) {
      const tn = sim.t[n];
      const mExp = 1.5 * Math.cos(2 * Math.PI * 25 * tn);
      const fmExp =
        2.0 * Math.cos(2 * Math.PI * 800 * tn + beta * Math.sin(2 * Math.PI * 25 * tn));
      const fiExp = 800 + 60 * mExp;

      maxMsgErr = Math.max(maxMsgErr, Math.abs(sim.message[n] - mExp));
      maxFmErr = Math.max(maxFmErr, Math.abs(sim.fmSignal[n] - fmExp));
      maxFiErr = Math.max(maxFiErr, Math.abs(sim.instFreqHz[n] - fiExp));
    }

    results.push({
      ...FM_TEST_DEFINITIONS[0],
      theoretical: 'm(t) = 1.500·cos(2π·25t)',
      measured: `max|Δm| = ${maxMsgErr.toExponential(2)} V`,
      errorDesc: `${maxMsgErr.toExponential(2)} V`,
      status: maxMsgErr < 1e-6 ? 'PASS' : 'FAIL',
      passed: maxMsgErr < 1e-6,
    });

    results.push({
      ...FM_TEST_DEFINITIONS[1],
      theoretical: 's_FM(t) = 2.0cos(2π·800t + 3.6·sin(2π·25t))',
      measured: `max|Δs_FM| = ${maxFmErr.toExponential(2)} V`,
      errorDesc: `${maxFmErr.toExponential(2)} V`,
      status: maxFmErr < 0.02 ? 'PASS' : 'FAIL',
      passed: maxFmErr < 0.02,
    });

    // FM-03: Constant carrier amplitude on wideband FM
    const simWb = simulateFm({ ...BASE_FM_PARAMS, kf: 100, messageAmplitude: 1.5 });
    let peakS = 0;
    for (let n = 0; n < simWb.fmSignal.length; n++) {
      peakS = Math.max(peakS, Math.abs(simWb.fmSignal[n]));
    }
    const peakErr = Math.abs(peakS - 2.0);
    const p3 = simWb.metrics.constantEnvelopeVariationPct < 1.5 && peakErr < 0.01;
    results.push({
      ...FM_TEST_DEFINITIONS[2],
      theoretical: 'Envelope = 2.000 V (0% variation)',
      measured: `Peak=${peakS.toFixed(4)} V, env var=${simWb.metrics.constantEnvelopeVariationPct.toFixed(3)}%`,
      errorDesc: `ΔPeak=${peakErr.toExponential(2)} V`,
      status: p3 ? 'PASS' : 'FAIL',
      passed: p3,
    });

    results.push({
      ...FM_TEST_DEFINITIONS[3],
      theoretical: 'fi(t) = 800 + 90·cos(2π·25t) Hz',
      measured: `max|Δfi| = ${maxFiErr.toExponential(2)} Hz`,
      errorDesc: `${maxFiErr.toExponential(2)} Hz`,
      status: maxFiErr < 1e-6 ? 'PASS' : 'FAIL',
      passed: maxFiErr < 1e-6,
    });
  }

  // FM-05: Peak frequency deviation
  {
    const sim = simulateFm({ ...BASE_FM_PARAMS, kf: 75, messageAmplitude: 1.6 });
    const err = Math.abs(sim.metrics.peakFrequencyDeviationHz - 120);
    const passed = err < 0.01;
    results.push({
      ...FM_TEST_DEFINITIONS[4],
      theoretical: 'Δf = kf·Am = 75 × 1.6 = 120.00 Hz',
      measured: `Δf = ${sim.metrics.peakFrequencyDeviationHz.toFixed(4)} Hz`,
      errorDesc: `Δ = ${err.toExponential(2)} Hz`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-06: FM modulation index
  {
    const sim = simulateFm({
      ...BASE_FM_PARAMS,
      messageAmplitude: 1.5,
      messageFrequency: 30,
      kf: 80,
    });
    const err = Math.abs(sim.metrics.fmModulationIndex - 4.0);
    const passed = err < 0.005;
    results.push({
      ...FM_TEST_DEFINITIONS[5],
      theoretical: 'βf = Δf / fm = 120 / 30 = 4.000',
      measured: `βf = ${sim.metrics.fmModulationIndex.toFixed(4)}`,
      errorDesc: `Δ = ${err.toExponential(2)}`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-07: Effect of changing Am
  {
    const s1 = simulateFm({ ...BASE_FM_PARAMS, messageAmplitude: 1.0, kf: 60, messageFrequency: 25 });
    const s2 = simulateFm({ ...BASE_FM_PARAMS, messageAmplitude: 2.5, kf: 60, messageFrequency: 25 });
    const dfRatio = s2.metrics.peakFrequencyDeviationHz / s1.metrics.peakFrequencyDeviationHz;
    const bRatio = s2.metrics.fmModulationIndex / s1.metrics.fmModulationIndex;
    const passed = Math.abs(dfRatio - 2.5) < 0.01 && Math.abs(bRatio - 2.5) < 0.01;
    results.push({
      ...FM_TEST_DEFINITIONS[6],
      theoretical: 'Δf ratio = 2.500×, βf ratio = 2.500×',
      measured: `Δf ratio=${dfRatio.toFixed(4)}×, βf ratio=${bRatio.toFixed(4)}×`,
      errorDesc: `Δ = ${Math.max(Math.abs(dfRatio - 2.5), Math.abs(bRatio - 2.5)).toExponential(2)}`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-08: Effect of changing fm
  {
    const s1 = simulateFm({ ...BASE_FM_PARAMS, messageAmplitude: 1.5, kf: 60, messageFrequency: 25 });
    const s2 = simulateFm({ ...BASE_FM_PARAMS, messageAmplitude: 1.5, kf: 60, messageFrequency: 75 });
    const dfRatio = s2.metrics.peakFrequencyDeviationHz / s1.metrics.peakFrequencyDeviationHz;
    const bRatio = s2.metrics.fmModulationIndex / s1.metrics.fmModulationIndex;
    const passed = Math.abs(dfRatio - 1.0) < 0.002 && Math.abs(bRatio - 1 / 3) < 0.005;
    results.push({
      ...FM_TEST_DEFINITIONS[7],
      theoretical: 'Δf ratio = 1.000× (constant), βf ratio = 0.3333×',
      measured: `Δf ratio=${dfRatio.toFixed(4)}×, βf ratio=${bRatio.toFixed(4)}×`,
      errorDesc: `Δβ=${Math.abs(bRatio - 1 / 3).toExponential(2)}`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-09: Narrowband FM approximation
  {
    const sim = simulateFm({
      ...BASE_FM_PARAMS,
      messageAmplitude: 1.0,
      messageFrequency: 25,
      kf: 4, // beta_f = 0.16
      carrierAmplitude: 2.0,
      carrierFrequency: 800,
    });
    let maxErr = 0;
    for (let n = 0; n < sim.fmSignal.length; n++) {
      maxErr = Math.max(maxErr, Math.abs(sim.fmSignal[n] - sim.narrowbandApprox[n]));
    }
    const j1Sb = 2.0 * Math.abs(besselJ(1, 0.16));
    const passed = maxErr < 0.04 && sim.metrics.isNarrowband && Math.abs(j1Sb - 0.16) < 0.005;
    results.push({
      ...FM_TEST_DEFINITIONS[8],
      theoretical: 'max|s_FM − s_NBFM| < 0.04 V, SB1 ≈ Ac·βf/2 = 0.160 V',
      measured: `maxDiff=${maxErr.toFixed(4)} V, SB1=${j1Sb.toFixed(4)} V`,
      errorDesc: `${maxErr.toFixed(4)} V`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-10: Wideband FM spectrum
  {
    const nb = simulateFm({ ...BASE_FM_PARAMS, messageAmplitude: 1.0, kf: 5, messageFrequency: 25 });
    const wb = simulateFm({ ...BASE_FM_PARAMS, messageAmplitude: 1.5, kf: 75, messageFrequency: 25 });
    const passed =
      wb.metrics.significantSidebandPairs >= 5 &&
      wb.metrics.carsonBandwidthHz > nb.metrics.carsonBandwidthHz * 3 &&
      wb.metrics.measuredBandwidthHz > nb.metrics.measuredBandwidthHz;
    results.push({
      ...FM_TEST_DEFINITIONS[9],
      theoretical: 'WB pairs >= 5 & BW_WB > 3× BW_NB',
      measured: `WB pairs=${wb.metrics.significantSidebandPairs}, BW=${wb.metrics.carsonBandwidthHz.toFixed(0)} Hz (NB=${nb.metrics.carsonBandwidthHz.toFixed(0)} Hz)`,
      errorDesc: `${wb.metrics.significantSidebandPairs} pairs`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-11 & FM-12: Bessel spectrum & Carrier Nulls
  {
    const beta1 = KNOWN_J0_NULL_BETAS[0];
    const beta2 = KNOWN_J0_NULL_BETAS[1];
    const sim1 = simulateFm({
      ...BASE_FM_PARAMS,
      messageWaveform: 'cosine',
      messageAmplitude: 1.0,
      messageFrequency: 50,
      kf: beta1 * 50,
      carrierAmplitude: 2.0,
      carrierFrequency: 900,
      durationSec: 0.2,
      windowType: 'hann',
    });
    const simMid = simulateFm({
      ...BASE_FM_PARAMS,
      messageWaveform: 'cosine',
      messageAmplitude: 1.0,
      messageFrequency: 50,
      kf: 3.8 * 50,
      carrierAmplitude: 2.0,
      carrierFrequency: 900,
      durationSec: 0.2,
      windowType: 'hann',
    });
    const sim2 = simulateFm({
      ...BASE_FM_PARAMS,
      messageWaveform: 'cosine',
      messageAmplitude: 1.0,
      messageFrequency: 50,
      kf: beta2 * 50,
      carrierAmplitude: 2.0,
      carrierFrequency: 900,
      durationSec: 0.2,
      windowType: 'hann',
    });

    const idxFc = Math.round(900 / sim1.spectrumFm.df);
    const idxUsb1 = Math.round(950 / sim1.spectrumFm.df);
    const idxUsb2 = Math.round(1000 / sim1.spectrumFm.df);
    const c1 = sim1.spectrumFm.ampSingle[idxFc];
    const usb1 = sim1.spectrumFm.ampSingle[idxUsb1];
    const usb2 = sim1.spectrumFm.ampSingle[idxUsb2];
    const th1 = 2.0 * Math.abs(besselJ(1, beta1));
    const th2 = 2.0 * Math.abs(besselJ(2, beta1));

    const p11 = c1 < 0.03 && Math.abs(usb1 - th1) < 0.05 && Math.abs(usb2 - th2) < 0.05;
    results.push({
      ...FM_TEST_DEFINITIONS[10],
      theoretical: `J0=0, Ac|J1|=${th1.toFixed(3)} V, Ac|J2|=${th2.toFixed(3)} V`,
      measured: `Carrier=${c1.toFixed(4)} V, USB1=${usb1.toFixed(3)} V, USB2=${usb2.toFixed(3)} V`,
      errorDesc: `ΔUSB1=${Math.abs(usb1 - th1).toFixed(4)} V`,
      status: p11 ? 'PASS' : 'FAIL',
      passed: p11,
    });

    const cMid = simMid.spectrumFm.ampSingle[Math.round(900 / simMid.spectrumFm.df)];
    const c2 = sim2.spectrumFm.ampSingle[Math.round(900 / sim2.spectrumFm.df)];
    const p12 = c1 < 0.03 && c2 < 0.04 && cMid > 0.5;
    results.push({
      ...FM_TEST_DEFINITIONS[11],
      theoretical: 'Carrier < 0.03 V at β=2.405 & 5.520; > 0.5 V at β=3.8',
      measured: `c(2.405)=${c1.toFixed(4)} V, c(3.8)=${cMid.toFixed(3)} V, c(5.52)=${c2.toFixed(4)} V`,
      errorDesc: `maxNull=${Math.max(c1, c2).toFixed(4)} V`,
      status: p12 ? 'PASS' : 'FAIL',
      passed: p12,
    });
  }

  // FM-13: Carson's rule
  {
    const sim = simulateFm({
      ...BASE_FM_PARAMS,
      messageAmplitude: 1.5,
      kf: 100, // Delta f = 150 Hz
      messageFrequency: 30, // B_FM = 2*(150+30) = 360 Hz
    });
    const err = Math.abs(sim.metrics.carsonBandwidthHz - 360);
    const passed = err < 0.5;
    results.push({
      ...FM_TEST_DEFINITIONS[12],
      theoretical: 'B_FM = 2(150 + 30) = 360.0 Hz',
      measured: `B_FM = ${sim.metrics.carsonBandwidthHz.toFixed(2)} Hz`,
      errorDesc: `Δ = ${err.toExponential(2)} Hz`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-14: Deviation ratio D for composite/non-sinusoidal signal
  {
    const sim = simulateFm({
      ...BASE_FM_PARAMS,
      messageWaveform: 'composite',
      messageAmplitude: 1.0,
      messageFrequency: 25,
      comp2Amplitude: 0.5,
      comp2Frequency: 75, // W = 75 Hz
      kf: 100, // max|m| = 1.5 -> Delta f = 150 Hz -> D = 150/75 = 2.0
    });
    const errD = Math.abs(sim.metrics.deviationRatioD - 2.0);
    const errBw = Math.abs(sim.metrics.carsonBandwidthHz - 450);
    const passed = errD < 0.02 && errBw < 2.0;
    results.push({
      ...FM_TEST_DEFINITIONS[13],
      theoretical: 'D = Δf/W = 2.000, B_FM = 2(150 + 75) = 450.0 Hz',
      measured: `D = ${sim.metrics.deviationRatioD.toFixed(3)}, B_FM = ${sim.metrics.carsonBandwidthHz.toFixed(1)} Hz`,
      errorDesc: `ΔD = ${errD.toExponential(2)}`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-15: Direct VCO FM with drift
  {
    const noDrift = simulateFm({ ...BASE_FM_PARAMS, txMethod: 'direct-vco', vcoDriftHz: 0 });
    const withDrift = simulateFm({ ...BASE_FM_PARAMS, txMethod: 'direct-vco', vcoDriftHz: 12 });
    let meanDiff = 0;
    for (let n = 0; n < noDrift.instFreqHz.length; n++) {
      meanDiff += withDrift.instFreqHz[n] - noDrift.instFreqHz[n];
    }
    meanDiff /= noDrift.instFreqHz.length;
    const passed = Math.abs(meanDiff - 12) < 1e-6;
    results.push({
      ...FM_TEST_DEFINITIONS[14],
      theoretical: 'Mean fi shift = +12.000 Hz under VCO drift',
      measured: `Mean fi shift = +${meanDiff.toFixed(4)} Hz`,
      errorDesc: `Δ = ${Math.abs(meanDiff - 12).toExponential(2)} Hz`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-16: Chapter 3 Armstrong Indirect FM 96 MHz design calculator validation
  {
    const design = evaluateArmstrongDesign({
      targetCarrierHz: 96e6,
      targetMaxDeviationHz: 75e3,
      maxAudioBandwidthHz: 15e3,
      initialCarrierHz: 200e3,
      initialBeta: 0.02,
      n1: 25,
      mixerLoHz: 14.6e6,
      mixerMode: 'difference',
      n2: 10,
    });
    const invalidDesign = evaluateArmstrongDesign({
      targetCarrierHz: 96e6,
      targetMaxDeviationHz: 75e3,
      maxAudioBandwidthHz: 15e3,
      initialCarrierHz: 200e3,
      initialBeta: 0.02,
      n1: 64,
      mixerLoHz: 10.8e6,
      mixerMode: 'difference',
      n2: 48,
    });
    const passed =
      design.isFullyValid &&
      Math.abs(design.finalCarrierHz - 96e6) < 1 &&
      Math.abs(design.finalDeviationHz - 75e3) < 1e3 &&
      !invalidDesign.isFullyValid;
    results.push({
      ...FM_TEST_DEFINITIONS[15],
      theoretical: 'fc = 96.000 MHz, Δf ≈ 75.0 kHz (Ch.3 chain); rejects wrong n1/n2',
      measured: `fc=${(design.finalCarrierHz / 1e6).toFixed(3)} MHz, Δf=${(design.finalDeviationHz / 1e3).toFixed(2)} kHz`,
      errorDesc: `M=${design.totalMultiplier}× (req ${design.requiredMultiplierForDev.toFixed(0)}×)`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-17: Frequency multiplier scaling in Armstrong simulation
  {
    const sim = simulateFm({
      ...BASE_FM_PARAMS,
      txMethod: 'armstrong',
      armstrongMultiplier: 6,
    });
    const ratio = sim.metrics.fmModulationIndex / sim.metrics.armstrongInitialBeta;
    const passed = Math.abs(ratio - 6.0) < 1e-6;
    results.push({
      ...FM_TEST_DEFINITIONS[16],
      theoretical: 'β_final / β_initial = M = 6.000×',
      measured: `Ratio = ${ratio.toFixed(4)}×`,
      errorDesc: `Δ = ${Math.abs(ratio - 6).toExponential(2)}`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-18 .. FM-21: All 4 FM Detectors on ideal clean signal
  {
    const common = {
      ...BASE_FM_PARAMS,
      carrierFrequency: 800,
      kf: 50, // Delta f = 75 Hz
      messageAmplitude: 1.5,
      messageFrequency: 25,
      noiseEnabled: false,
      lpfCutoffHz: 140,
      pllBandwidthHz: 220,
      pllLoopGain: 1.3,
      pllTrackingRangeHz: 350,
    };
    const sim = simulateFm(common);
    const byDet = Object.fromEntries(sim.detectorComparison.map((d) => [d.detector, d]));

    const slope = byDet.slope;
    const p18 = slope.correlation > 0.96 && slope.rmseV < 0.3;
    results.push({
      ...FM_TEST_DEFINITIONS[17],
      theoretical: 'ρ > 0.96, RMSE < 0.30 V',
      measured: `ρ=${slope.correlation.toFixed(4)}, RMSE=${slope.rmseV.toFixed(4)} V, THD=${slope.thdPct.toFixed(2)}%`,
      errorDesc: `SNR=${slope.outputSnrDb.toFixed(1)} dB`,
      status: p18 ? 'PASS' : 'FAIL',
      passed: p18,
    });

    const bal = byDet.balanced;
    const p19 = bal.correlation > 0.985 && bal.thdPct <= slope.thdPct + 0.5;
    results.push({
      ...FM_TEST_DEFINITIONS[18],
      theoretical: 'ρ > 0.985, THD ≤ Slope THD',
      measured: `ρ=${bal.correlation.toFixed(4)}, RMSE=${bal.rmseV.toFixed(4)} V, THD=${bal.thdPct.toFixed(2)}%`,
      errorDesc: `SNR=${bal.outputSnrDb.toFixed(1)} dB`,
      status: p19 ? 'PASS' : 'FAIL',
      passed: p19,
    });

    const quad = byDet.quadrature;
    const p20 = quad.correlation > 0.985 && quad.rmseV < 0.2;
    results.push({
      ...FM_TEST_DEFINITIONS[19],
      theoretical: 'ρ > 0.985, RMSE < 0.20 V',
      measured: `ρ=${quad.correlation.toFixed(4)}, RMSE=${quad.rmseV.toFixed(4)} V, THD=${quad.thdPct.toFixed(2)}%`,
      errorDesc: `SNR=${quad.outputSnrDb.toFixed(1)} dB`,
      status: p20 ? 'PASS' : 'FAIL',
      passed: p20,
    });

    const pll = byDet.pll;
    const p21 = sim.metrics.pllLocked && pll.correlation > 0.994 && pll.rmseV < 0.12;
    results.push({
      ...FM_TEST_DEFINITIONS[20],
      theoretical: 'Locked=true, ρ > 0.994, RMSE < 0.12 V',
      measured: `Locked=${sim.metrics.pllLocked}, ρ=${pll.correlation.toFixed(4)}, RMSE=${pll.rmseV.toFixed(4)} V`,
      errorDesc: `SNR=${pll.outputSnrDb.toFixed(1)} dB`,
      status: p21 ? 'PASS' : 'FAIL',
      passed: p21,
    });
  }

  // FM-22: FM threshold effect verification
  {
    const highSnr = simulateFm({
      ...BASE_FM_PARAMS,
      noiseEnabled: true,
      channelSnrDb: 28,
      activeDetector: 'pll',
      kf: 80,
      pllBandwidthHz: 240,
      pllTrackingRangeHz: 400,
    });
    const belowThresh = simulateFm({
      ...BASE_FM_PARAMS,
      noiseEnabled: true,
      channelSnrDb: 4,
      activeDetector: 'pll',
      kf: 80,
      pllBandwidthHz: 240,
      pllTrackingRangeHz: 400,
    });
    const dropDb = highSnr.metrics.recoveredSnrDb - belowThresh.metrics.recoveredSnrDb;
    const passed = dropDb > 10 && highSnr.metrics.recoveredSnrDb > 20;
    results.push({
      ...FM_TEST_DEFINITIONS[21],
      theoretical: 'Drop > 10 dB when SNR falls from 28 dB to 4 dB (below threshold)',
      measured: `28 dB → ${highSnr.metrics.recoveredSnrDb.toFixed(1)} dB; 4 dB → ${belowThresh.metrics.recoveredSnrDb.toFixed(1)} dB`,
      errorDesc: `Drop = ${dropDb.toFixed(1)} dB`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-23: FM demodulation under noisy conditions + limiter check
  {
    const good = simulateFm({
      ...BASE_FM_PARAMS,
      noiseEnabled: true,
      channelSnrDb: 26,
      limiterEnabled: true,
      activeDetector: 'pll',
    });
    const poor = simulateFm({
      ...BASE_FM_PARAMS,
      noiseEnabled: true,
      channelSnrDb: 10,
      limiterEnabled: true,
      activeDetector: 'pll',
    });
    const passed =
      good.metrics.envelopeAfterLimiterVarPct < 3.0 &&
      good.metrics.recoveredSnrDb > poor.metrics.recoveredSnrDb + 6 &&
      poor.metrics.mseV2 > good.metrics.mseV2;
    results.push({
      ...FM_TEST_DEFINITIONS[22],
      theoretical: 'Limiter var < 3%; 26 dB SNR_out > 10 dB SNR_out + 6 dB',
      measured: `LimVar=${good.metrics.envelopeAfterLimiterVarPct.toFixed(2)}%, 26dB=${good.metrics.recoveredSnrDb.toFixed(1)} dB, 10dB=${poor.metrics.recoveredSnrDb.toFixed(1)} dB`,
      errorDesc: `ΔSNR = ${(good.metrics.recoveredSnrDb - poor.metrics.recoveredSnrDb).toFixed(1)} dB`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-24: Audio input and FM modulation
  {
    const stereo = generateSyntheticStereoTestAudio(44100, 1.2);
    const interval = extractAudioInterval(stereo, 'left', 0.1, 0.05, 4096);
    const sim = simulateFm({
      ...BASE_FM_PARAMS,
      rawMessageSamples: interval.rawSamples,
      rawMessageSampleRate: stereo.sampleRate,
      messageBandwidthHz: 1800,
      carrierFrequency: 12000,
      kf: 1200,
      messageAmplitude: 1.0,
      durationSec: 0.05,
      lpfCutoffHz: 2200,
      pllBandwidthHz: 3200,
      pllTrackingRangeHz: 4500,
    });
    const passed =
      sim.metrics.constantEnvelopeVariationPct < 2.0 &&
      sim.metrics.peakFrequencyDeviationHz > 400;
    results.push({
      ...FM_TEST_DEFINITIONS[23],
      theoretical: 'Envelope var < 2.0%, Δf > 400 Hz',
      measured: `Env var=${sim.metrics.constantEnvelopeVariationPct.toFixed(3)}%, Δf=${sim.metrics.peakFrequencyDeviationHz.toFixed(1)} Hz`,
      errorDesc: `D = ${sim.metrics.deviationRatioD.toFixed(2)}`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-25: Audio reconstruction after FM demodulation
  {
    const stereo = generateSyntheticStereoTestAudio(44100, 1.2);
    const playRes = simulateFmAudioPlayback(stereo.left, stereo.sampleRate, {
      kf: 1200,
      carrierAmplitude: 2.0,
      carrierFrequency: 12000,
      messageBandwidthHz: 1800,
      channelGain: 0.85,
      noiseEnabled: true,
      channelSnrDb: 30,
      channelFreqOffsetHz: 0,
      channelPhaseDisturbanceDeg: 0,
      limiterEnabled: true,
      detector: 'pll',
      pllBandwidthHz: 3200,
      pllLoopGain: 1.3,
      pllTrackingRangeHz: 4500,
      lpfCutoffHz: 2200,
      maxDurationSec: 1.0,
      noiseSeed: 808,
    });
    const passed = playRes.correlation > 0.95 && playRes.outputSnrDb > 14;
    results.push({
      ...FM_TEST_DEFINITIONS[24],
      theoretical: 'Audio correlation ρ > 0.95, output SNR > 14 dB',
      measured: `ρ = ${playRes.correlation.toFixed(4)}, SNR_out = ${playRes.outputSnrDb.toFixed(1)} dB`,
      errorDesc: `RMSE = ${playRes.rmse.toFixed(4)}`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-26: Extended Continuous-Time Signals via FM (Triangle & Rect Pulse)
  {
    const tri = generateCtMessageSamples(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'triangle', frequencyHz: 25, amplitude: 1.4 },
      8000,
      0.16
    );
    const rect = generateCtMessageSamples(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'rect', pulseWidthSec: 0.04, amplitude: 1.4 },
      8000,
      0.16
    );
    const simTri = simulateFm({
      ...BASE_FM_PARAMS,
      rawMessageSamples: tri.samples,
      rawMessageSampleRate: 8000,
      messageBandwidthHz: tri.bandwidthHz,
      audioNormalize: false,
      audioGain: 1.0,
      kf: 60,
      lpfCutoffHz: 220,
      pllBandwidthHz: 340,
      pllTrackingRangeHz: 400,
    });
    const simRect = simulateFm({
      ...BASE_FM_PARAMS,
      rawMessageSamples: rect.samples,
      rawMessageSampleRate: 8000,
      messageBandwidthHz: rect.bandwidthHz,
      audioNormalize: false,
      audioGain: 1.0,
      kf: 60,
      lpfCutoffHz: 220,
      pllBandwidthHz: 340,
      pllTrackingRangeHz: 400,
    });
    const passed =
      simTri.metrics.constantEnvelopeVariationPct < 2.0 &&
      simTri.metrics.correlation > 0.95 &&
      simRect.metrics.correlation > 0.95;
    results.push({
      ...FM_TEST_DEFINITIONS[25],
      theoretical: 'Constant envelope (<2% var), ρ > 0.95 for triangle & rect pulse',
      measured: `ρ_tri=${simTri.metrics.correlation.toFixed(4)}, ρ_rect=${simRect.metrics.correlation.toFixed(4)}, EnvVar=${simTri.metrics.constantEnvelopeVariationPct.toFixed(2)}%`,
      errorDesc: `Δf_tri=${simTri.metrics.peakFrequencyDeviationHz.toFixed(1)} Hz`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-27: FM Channel Modes (Ideal vs Impaired BW/Notch) & Error Waveform
  {
    const idealSim = simulateFm({
      ...BASE_FM_PARAMS,
      channelMode: 'ideal',
      channelGain: 0.4,
      noiseEnabled: true,
      channelSnrDb: 4,
    });
    const impairedSim = simulateFm({
      ...BASE_FM_PARAMS,
      channelMode: 'impaired',
      channelGain: 1.0,
      noiseEnabled: false,
      channelBandwidthEnabled: true,
      channelBandwidthHz: 220,
      channelFreqSelectiveEnabled: true,
      channelFreqSelectiveTiltDb: -6,
      channelFreqSelectiveNotchDepthDb: 16,
      kf: 90,
    });
    const perfIdeal = computePerformanceComparison(idealSim.message, idealSim.recoveredMessage);
    const perfImp = computePerformanceComparison(impairedSim.message, impairedSim.recoveredMessage);
    const passed =
      idealSim.metrics.noisePowerW === 0 &&
      idealSim.metrics.measuredChannelSnrDb === Infinity &&
      perfIdeal.correlation > 0.994 &&
      impairedSim.metrics.channelEffectiveBandwidthHz === 220 &&
      impairedSim.metrics.receivedPowerW < idealSim.metrics.transmittedPowerW &&
      perfImp.errorSignal.length === impairedSim.message.length;

    results.push({
      ...FM_TEST_DEFINITIONS[26],
      theoretical: 'Ideal lossless (SNR=∞, ρ>0.994); Impaired BW=220 Hz + 16 dB notch reduces Rx power',
      measured: `Ideal ρ=${perfIdeal.correlation.toFixed(4)}, TxP=${idealSim.metrics.transmittedPowerW.toFixed(3)} W → Impaired RxP=${impairedSim.metrics.receivedPowerW.toFixed(3)} W`,
      errorDesc: `Imp RMSE=${perfImp.rmse.toFixed(4)} V`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-28: FM phase integration relationship (Δφ(t) = 2πkf ∫m(τ)dτ)
  {
    const sim = simulateFm({
      ...BASE_FM_PARAMS,
      messageWaveform: 'cosine',
      messageAmplitude: 1.5,
      messageFrequency: 25,
      kf: 60,
    });
    const betaExact = (60 * 1.5) / 25;
    let maxPhaseErr = 0;
    for (let i = 0; i < sim.t.length; i++) {
      const phiExact = betaExact * Math.sin(2 * Math.PI * 25 * sim.t[i]);
      maxPhaseErr = Math.max(maxPhaseErr, Math.abs(sim.phaseDeviationRad[i] - phiExact));
    }
    const passed = maxPhaseErr < 0.015 && sim.metrics.phaseIntCorrelation > 0.999999;
    results.push({
      ...FM_TEST_DEFINITIONS[27],
      theoretical: 'Δφ(t) = 3.600·sin(2π·25t), ρ = 1.000000',
      measured: `max|Δφ_err| = ${maxPhaseErr.toFixed(5)} rad, ρ = ${sim.metrics.phaseIntCorrelation.toFixed(7)}`,
      errorDesc: `${maxPhaseErr.toFixed(5)} rad`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-29: FM instantaneous frequency law & numerical phase differentiation
  {
    const sim = simulateFm({
      ...BASE_FM_PARAMS,
      messageWaveform: 'cosine',
      messageAmplitude: 1.5,
      messageFrequency: 25,
      kf: 60,
    });
    const numRmse = sim.metrics.freqDevNumericalRmseHz;
    const passed = sim.metrics.freqMsgCorrelation > 0.999999 && numRmse < 0.05;
    results.push({
      ...FM_TEST_DEFINITIONS[28],
      theoretical: 'ρ(Δfi, m) = 1.000000, numRMSE < 0.05 Hz',
      measured: `ρ = ${sim.metrics.freqMsgCorrelation.toFixed(7)}, numRMSE = ${numRmse.toFixed(4)} Hz`,
      errorDesc: `${numRmse.toFixed(4)} Hz`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-30: FM direct (kf) & target-based (βf, Δf) parameter solver
  {
    const sDir = solveFmParameters({
      mode: 'direct',
      messageAmplitude: 1.5,
      messageFrequency: 30,
      kf: 80,
      targetBetaF: 4.0,
      targetDeltaFHz: 120,
    });
    const sBeta = solveFmParameters({
      mode: 'target-beta',
      messageAmplitude: 1.5,
      messageFrequency: 30,
      kf: 20,
      targetBetaF: 4.0,
      targetDeltaFHz: 60,
    });
    const sDf = solveFmParameters({
      mode: 'target-deltaf',
      messageAmplitude: 1.5,
      messageFrequency: 30,
      kf: 20,
      targetBetaF: 1.0,
      targetDeltaFHz: 120,
    });
    const simBeta = simulateFm({
      ...BASE_FM_PARAMS,
      messageAmplitude: 1.5,
      messageFrequency: 30,
      kf: sBeta.kf,
    });
    const simDf = simulateFm({
      ...BASE_FM_PARAMS,
      messageAmplitude: 1.5,
      messageFrequency: 30,
      kf: sDf.kf,
    });
    const betaErrPct = (Math.abs(simBeta.metrics.fmModulationIndex - 4.0) / 4.0) * 100;
    const dfErrPct = (Math.abs(simDf.metrics.peakFrequencyDeviationHz - 120) / 120) * 100;
    const passed =
      Math.abs(sDir.betaF - 4.0) < 1e-6 &&
      Math.abs(sBeta.kf - 80) < 1e-6 &&
      Math.abs(sDf.kf - 80) < 1e-6 &&
      betaErrPct < 0.5 &&
      dfErrPct < 0.5;
    results.push({
      ...FM_TEST_DEFINITIONS[29],
      theoretical: 'Target βf=4.000 & Δf=120.0 Hz both yield kf=80.0 Hz/V',
      measured: `βf_meas=${simBeta.metrics.fmModulationIndex.toFixed(4)} (${betaErrPct.toFixed(3)}%), Δf_meas=${simDf.metrics.peakFrequencyDeviationHz.toFixed(3)} Hz (${dfErrPct.toFixed(3)}%)`,
      errorDesc: `maxErr=${Math.max(betaErrPct, dfErrPct).toFixed(3)}%`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-31: FM vs. PM simultaneous comparison & integral equivalence
  {
    const eq = simulatePmFmEquivalence(
      {
        waveform: 'cosine',
        amplitude: 1.5,
        frequencyHz: 25,
        phaseDeg: 0,
        comp2Amplitude: 0.5,
        comp2FrequencyHz: 60,
        comp2PhaseDeg: 0,
        smoothSquare: true,
      },
      1.5,
      60,
      2.0,
      300,
      0.24
    );
    const passed =
      Math.abs(eq.fmPeakFreqDevHz - 90) < 0.05 &&
      Math.abs(eq.fmBeta - 3.6) < 1e-6 &&
      Math.abs(eq.pmBeta - 2.25) < 1e-6 &&
      eq.fmMaxDiffV < 0.01;
    results.push({
      ...FM_TEST_DEFINITIONS[30],
      theoretical: 'Δf_FM=90.0 Hz, βf=3.600, βp=2.250, fmMaxDiff < 0.01 V',
      measured: `Δf=${eq.fmPeakFreqDevHz.toFixed(2)} Hz, βf=${eq.fmBeta.toFixed(3)}, βp=${eq.pmBeta.toFixed(3)}, diff=${eq.fmMaxDiffV.toExponential(2)} V`,
      errorDesc: `fmMaxDiff=${eq.fmMaxDiffV.toExponential(2)} V`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-32: Stage 1 integral phase, instantaneous frequency & multi-tone D
  {
    const cfg1 = createDefaultFmEndToEndConfig();
    const a1 = runFmAnalysisStage(cfg1);
    let maxThetaErr = 0;
    let maxFiErr = 0;
    for (let i = 0; i < a1.t.length; i++) {
      const expDeltaTheta = 3.6 * Math.sin(2 * Math.PI * 25 * a1.t[i]);
      const expFi = 800 + 90 * Math.cos(2 * Math.PI * 25 * a1.t[i]);
      maxThetaErr = Math.max(maxThetaErr, Math.abs(a1.phaseDeviationRad[i] - expDeltaTheta));
      maxFiErr = Math.max(maxFiErr, Math.abs(a1.instantaneousFreqHz[i] - expFi));
    }
    const cfgComp = createDefaultFmEndToEndConfig();
    cfgComp.message.waveform = 'composite';
    cfgComp.message.amplitudeV = 1.0;
    cfgComp.message.frequencyHz = 25;
    cfgComp.message.comp2AmplitudeV = 0.5;
    cfgComp.message.comp2FrequencyHz = 75;
    cfgComp.tx.kfHzPerV = 100;
    const aComp = runFmAnalysisStage(cfgComp);
    const expectedD = aComp.maxFreqDeviationHz / 75;
    const passed =
      maxThetaErr < 0.02 &&
      maxFiErr < 1e-6 &&
      !aComp.isSingleTone &&
      Math.abs(aComp.deviationRatioD - expectedD) < 1e-6;
    results.push({
      ...FM_TEST_DEFINITIONS[31],
      theoretical: `max|Δθ| < 0.02 rad, max|Δfi| < 1e-6, composite D=${expectedD.toFixed(3)}`,
      measured: `max|Δθ|=${maxThetaErr.toExponential(2)} rad, Δf=${a1.maxFreqDeviationHz.toFixed(2)} Hz, D=${aComp.deviationRatioD.toFixed(3)}`,
      errorDesc: `ΔD=${Math.abs(aComp.deviationRatioD - expectedD).toExponential(1)}`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-33: Stage 2 Direct VCO vs Indirect Armstrong FM equivalence
  {
    const cfg = createDefaultFmEndToEndConfig();
    cfg.tx.method = 'armstrong';
    cfg.tx.armstrongNumStages = 2;
    cfg.tx.armstrongStage1Factor = 4;
    cfg.tx.armstrongStage2Factor = 5;
    const a = runFmAnalysisStage(cfg);
    const tx = runFmTransmitterStage(cfg, a);
    const passed =
      tx.directVsIndirectCorrelation > 0.97 &&
      tx.envelopeVariationPct < 2.0 &&
      Math.abs(tx.peakFreqDevHz - 90) < 0.5;
    results.push({
      ...FM_TEST_DEFINITIONS[32],
      theoretical: 'Direct vs Armstrong ρ > 0.97, envVar < 2.0%, Δf ≈ 90.0 Hz',
      measured: `ρ=${tx.directVsIndirectCorrelation.toFixed(5)}, envVar=${tx.envelopeVariationPct.toFixed(3)}%, Δf=${tx.peakFreqDevHz.toFixed(2)} Hz`,
      errorDesc: `maxDiff=${tx.directVsIndirectMaxDiffV.toFixed(4)} V`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-34: Stage 2 Armstrong 3-stage multiplier scaling & mixer translation
  {
    const cfg = createDefaultFmEndToEndConfig();
    cfg.tx.method = 'armstrong';
    cfg.tx.armstrongInitialCarrierHz = 300;
    cfg.tx.armstrongNumStages = 3;
    cfg.tx.armstrongStage1Factor = 2;
    cfg.tx.armstrongStage2Factor = 3;
    cfg.tx.armstrongStage3Factor = 5;
    cfg.tx.armstrongLinkFinalToFc = true;
    cfg.tx.carrierFrequencyHz = 800;
    const a = runFmAnalysisStage(cfg);
    const tx = runFmTransmitterStage(cfg, a);
    const stages = tx.armstrongMultiplierStages;
    const fcMatches =
      stages.length === 3 &&
      Math.abs(stages[0].carrierFreqHz - 600) < 1 &&
      Math.abs(stages[1].carrierFreqHz - 1800) < 1 &&
      Math.abs(stages[2].carrierFreqHz - 9000) < 1;
    const betaRatio = tx.armstrongMultipliedBeta / tx.armstrongInitialBeta;
    const passed =
      fcMatches &&
      tx.armstrongTotalMultiplier === 30 &&
      Math.abs(betaRatio - 30) < 1e-4 &&
      Math.abs(tx.armstrongFinalCarrierHz - 800) < 1e-6;
    results.push({
      ...FM_TEST_DEFINITIONS[33],
      theoretical: 'Stage fc=[600, 1800, 9000] Hz, M=30×, final fc=800 Hz',
      measured: `Stage fc=[${stages.map((s) => s.carrierFreqHz.toFixed(0)).join(', ')}] Hz, β ratio=${betaRatio.toFixed(2)}×, final fc=${tx.armstrongFinalCarrierHz.toFixed(0)} Hz`,
      errorDesc: `ΔM=${Math.abs(betaRatio - 30).toExponential(2)}`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-35: Stage 2 NBFM/WBFM classifier, Bessel J0 null & Carson BW
  {
    const cfgNb = createDefaultFmEndToEndConfig();
    cfgNb.message.waveform = 'sine';
    cfgNb.message.amplitudeV = 1.0;
    cfgNb.message.frequencyHz = 25;
    cfgNb.tx.kfHzPerV = 5; // beta = 0.2
    const txNb = runFmTransmitterStage(cfgNb, runFmAnalysisStage(cfgNb));

    const cfgWb = createDefaultFmEndToEndConfig();
    cfgWb.message.waveform = 'cosine';
    cfgWb.message.amplitudeV = 1.0;
    cfgWb.message.frequencyHz = 50;
    cfgWb.message.durationSec = 0.2;
    cfgWb.tx.kfHzPerV = KNOWN_J0_NULL_BETAS[0] * 50;
    const txWb = runFmTransmitterStage(cfgWb, runFmAnalysisStage(cfgWb));
    const j0Row = txWb.besselRows.find((r) => r.order === 0);
    const j0Amp = j0Row ? j0Row.carrierOrSidebandVoltageV : 99;
    const carsonExp = 2 * (KNOWN_J0_NULL_BETAS[0] * 50 + 50);
    const passed =
      txNb.regime === 'NBFM' &&
      txWb.regime === 'WBFM' &&
      j0Amp < 0.05 &&
      Math.abs(txWb.carsonBandwidthHz - carsonExp) < 0.5;
    results.push({
      ...FM_TEST_DEFINITIONS[34],
      theoretical: `NBFM/WBFM, J0(2.4048) < 0.05 V, B_FM=${carsonExp.toFixed(1)} Hz`,
      measured: `${txNb.regime}/${txWb.regime}, J0_amp=${j0Amp.toFixed(4)} V, B_FM=${txWb.carsonBandwidthHz.toFixed(1)} Hz`,
      errorDesc: `ΔBW=${Math.abs(txWb.carsonBandwidthHz - carsonExp).toExponential(2)} Hz`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-36: Stage 3 Multi-impairment channel stage verification
  {
    const cfgId = createDefaultFmEndToEndConfig();
    cfgId.channel.mode = 'ideal';
    const aId = runFmAnalysisStage(cfgId);
    const txId = runFmTransmitterStage(cfgId, aId);
    const chId = runFmChannelStage(cfgId, txId);

    const cfgImp = createDefaultFmEndToEndConfig();
    cfgImp.channel.mode = 'impaired';
    cfgImp.channel.gain = 0.65;
    cfgImp.channel.noiseEnabled = true;
    cfgImp.channel.snrDb = 16;
    cfgImp.channel.thermalNoiseEnabled = true;
    cfgImp.channel.impulseNoiseEnabled = true;
    cfgImp.channel.narrowbandInterfererEnabled = true;
    cfgImp.channel.narrowbandFreqHz = 860;
    cfgImp.channel.bandwidthLimitEnabled = true;
    cfgImp.channel.bandwidthHz = 1200;
    const chImp = runFmChannelStage(cfgImp, txId);

    const passed =
      Math.abs(chId.stats.finalOutput.meanPowerW - chId.stats.input.meanPowerW) < 1e-6 &&
      chImp.rawChannel.awgnNoise.some((v) => Math.abs(v) > 0) &&
      chImp.rawChannel.thermalNoise.some((v) => Math.abs(v) > 0) &&
      chImp.rawChannel.narrowbandInterference.some((v) => Math.abs(v) > 0) &&
      chImp.rawChannel.measuredSnrDb < 20;
    results.push({
      ...FM_TEST_DEFINITIONS[35],
      theoretical: 'Ideal ΔP ≈ 0 W; Impaired injects AWGN/kTB/impulse/NB & SNR < 20 dB',
      measured: `Ideal ΔP=${Math.abs(chId.stats.finalOutput.meanPowerW - chId.stats.input.meanPowerW).toExponential(1)} W, Imp SNR=${chImp.rawChannel.measuredSnrDb.toFixed(1)} dB`,
      errorDesc: `NoiseP=${chImp.rawChannel.noisePowerW.toFixed(3)} W`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-37: Stage 4A Type-2 PLL autonomous carrier drift & phase tracking
  {
    const cfg = createDefaultFmEndToEndConfig();
    cfg.message.durationSec = 0.24;
    cfg.channel.mode = 'impaired';
    cfg.channel.freqOffsetHz = 20;
    cfg.channel.phaseDistortionDeg = 35;
    cfg.pll.loopBandwidthHz = 220;
    const a = runFmAnalysisStage(cfg);
    const tx = runFmTransmitterStage(cfg, a);
    const ch = runFmChannelStage(cfg, tx);
    const pll = runFmPllReceiverStage(cfg, a, ch);
    const fcErr = Math.abs(pll.telemetry.estimatedCarrierFreqHz - 820);
    const passed =
      pll.telemetry.locked && fcErr < 3.0 && pll.metrics.steadyCorrelation > 0.995;
    results.push({
      ...FM_TEST_DEFINITIONS[36],
      theoretical: 'Locked=true, estFc = 820.0 ± 3.0 Hz, steady ρ > 0.995',
      measured: `Locked=${pll.telemetry.locked}, estFc=${pll.telemetry.estimatedCarrierFreqHz.toFixed(2)} Hz, steadyρ=${pll.metrics.steadyCorrelation.toFixed(5)}`,
      errorDesc: `Δfc=${fcErr.toFixed(2)} Hz`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-38: Stage 4B All 3 FM Discriminator architectures on clean signal
  {
    const cfg = createDefaultFmEndToEndConfig();
    cfg.channel.mode = 'ideal';
    const a = runFmAnalysisStage(cfg);
    const tx = runFmTransmitterStage(cfg, a);
    const ch = runFmChannelStage(cfg, tx);

    const dPhase = runFmDiscReceiverStage({ ...cfg, discriminator: { ...cfg.discriminator, type: 'phase-diff' } }, a, ch);
    const dEnv = runFmDiscReceiverStage({ ...cfg, discriminator: { ...cfg.discriminator, type: 'diff-envelope' } }, a, ch);
    const dQuad = runFmDiscReceiverStage({ ...cfg, discriminator: { ...cfg.discriminator, type: 'quadrature' } }, a, ch);

    const passed =
      dPhase.metrics.correlation > 0.99 &&
      dEnv.metrics.correlation > 0.99 &&
      dQuad.metrics.correlation > 0.99 &&
      Math.max(dPhase.metrics.mse, dEnv.metrics.mse, dQuad.metrics.mse) < 0.02;
    results.push({
      ...FM_TEST_DEFINITIONS[37],
      theoretical: 'phase-diff, diff-envelope, quadrature all ρ > 0.99 & MSE < 0.02 V²',
      measured: `ρ=[${dPhase.metrics.correlation.toFixed(4)}, ${dEnv.metrics.correlation.toFixed(4)}, ${dQuad.metrics.correlation.toFixed(4)}]`,
      errorDesc: `maxMSE=${Math.max(dPhase.metrics.mse, dEnv.metrics.mse, dQuad.metrics.mse).toFixed(4)} V²`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-39: Stage 4C Parallel PLL & Discriminator on identical shared r(t)
  {
    const cfg = createDefaultFmEndToEndConfig();
    cfg.channel.mode = 'ideal';
    const pipe = runFmEndToEndPipeline(cfg);
    let maxSharedDiff = 0;
    for (let i = 0; i < pipe.channel.finalOutput.length; i++) {
      maxSharedDiff = Math.max(
        maxSharedDiff,
        Math.abs(pipe.pll.receivedInput[i] - pipe.disc.receivedInput[i])
      );
    }
    const passed =
      maxSharedDiff === 0 &&
      pipe.pll.metrics.steadyCorrelation > 0.99 &&
      pipe.disc.metrics.correlation > 0.99 &&
      pipe.pll.metrics.steadyOutputSnrDb > 18 &&
      pipe.disc.metrics.outputSnrDb > 18;
    results.push({
      ...FM_TEST_DEFINITIONS[38],
      theoretical: 'Shared r(t) Δ=0, PLL steady & Disc ρ > 0.99, SNR > 18 dB',
      measured: `Δr=${maxSharedDiff.toExponential(1)}, ρ_PLL=${pipe.pll.metrics.steadyCorrelation.toFixed(5)}, ρ_Disc=${pipe.disc.metrics.correlation.toFixed(5)}`,
      errorDesc: `SNR=${pipe.pll.metrics.steadyOutputSnrDb.toFixed(1)} / ${pipe.disc.metrics.outputSnrDb.toFixed(1)} dB`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-40: Audio-mode FM end-to-end transmission & parallel recovery
  {
    const audio = generateSyntheticStereoTestAudio(44100, 0.25);
    const clip = extractAudioInterval(audio, 'left', 0.02, 0.08, 4096);
    const cfg = createDefaultFmEndToEndConfig();
    cfg.message.rawSamples = clip.rawSamples;
    cfg.message.rawSampleRateHz = audio.sampleRate;
    cfg.message.durationSec = clip.actualEndSec - clip.actualStartSec;
    cfg.message.messageBandwidthHz = 2400;
    cfg.tx.carrierFrequencyHz = 8000;
    cfg.tx.kfHzPerV = 1200;
    cfg.channel.mode = 'ideal';
    cfg.pll.loopBandwidthHz = 3200;
    cfg.pll.ncoRangeHz = 4500;
    cfg.pll.pdLpfCutoffHz = 5000;
    cfg.pll.outputLpfCutoffHz = 2600;
    cfg.discriminator.bandpassBandwidthHz = 12000;
    cfg.discriminator.outputLpfCutoffHz = 2600;
    const pipe = runFmEndToEndPipeline(cfg);
    const lenMatch = pipe.pll.recoveredMessage.length === clip.rawSamples.length;
    const passed =
      lenMatch &&
      pipe.pll.metrics.correlation > 0.97 &&
      pipe.disc.metrics.correlation > 0.97;
    results.push({
      ...FM_TEST_DEFINITIONS[39],
      theoretical: `N=${clip.rawSamples.length} preserved, PLL ρ > 0.97, Disc ρ > 0.97`,
      measured: `N=${pipe.pll.recoveredMessage.length}, ρ_PLL=${pipe.pll.metrics.correlation.toFixed(4)}, ρ_Disc=${pipe.disc.metrics.correlation.toFixed(4)}`,
      errorDesc: `ΔN=${Math.abs(pipe.pll.recoveredMessage.length - clip.rawSamples.length)}`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // FM-41: Video-frame FM synchronous reconstruction (PLL & Discriminator)
  {
    const vid = generateSyntheticVideoFrames(80, 60, 4, 0.5);
    const frame = vid.frames[0];
    const pixCount = frame.width * frame.height;
    const plane = new Float64Array(pixCount);
    for (let p = 0; p < pixCount; p++) {
      const idx = p * 4;
      plane[p] =
        (0.299 * frame.rgba[idx] +
          0.587 * frame.rgba[idx + 1] +
          0.114 * frame.rgba[idx + 2]) /
        255;
    }
    const cfg = createDefaultFmEndToEndConfig();
    cfg.channel.mode = 'ideal';
    const res = processVideoPlaneFmSynchronously(plane, cfg, 101);
    const pllFrame = buildFmVideoFrameResult(
      frame,
      [res.pll01],
      res.txEnv,
      res.chEnv,
      'luminance',
      'horizontal'
    );
    const discFrame = buildFmVideoFrameResult(
      frame,
      [res.disc01],
      res.txEnv,
      res.chEnv,
      'luminance',
      'horizontal'
    );
    const passed =
      pllFrame.psnrDb >= 28 &&
      pllFrame.ssim >= 0.92 &&
      discFrame.psnrDb >= 22 &&
      discFrame.correlation >= 0.94;
    results.push({
      ...FM_TEST_DEFINITIONS[40],
      theoretical: 'PLL PSNR ≥ 28 dB (SSIM ≥ 0.92), Disc PSNR ≥ 22 dB (ρ ≥ 0.94)',
      measured: `PLL PSNR=${pllFrame.psnrDb.toFixed(2)} dB (SSIM=${pllFrame.ssim.toFixed(3)}), Disc PSNR=${discFrame.psnrDb.toFixed(2)} dB (ρ=${discFrame.correlation.toFixed(3)})`,
      errorDesc: `RMSE_PLL=${pllFrame.rmse.toFixed(2)} / Disc=${discFrame.rmse.toFixed(2)}`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  return results;
}
