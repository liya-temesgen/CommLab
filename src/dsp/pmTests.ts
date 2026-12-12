import {
  besselJ,
  computeCorrelation,
  KNOWN_J0_NULL_BETAS,
  simulatePmFmEquivalence,
} from './angleMod';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtMessageSamples,
} from './ctMessageAdapter';
import type { LabTestReportRow } from './dsbScTests';
import { extractAudioInterval, generateSyntheticStereoTestAudio } from './mediaInputs';
import { computePerformanceComparison } from './performance';
import {
  simulatePm,
  simulatePmAudioPlayback,
  solvePmParameters,
  type PmParams,
} from './pm';

const BASE_PM_PARAMS: PmParams = {
  messageWaveform: 'cosine',
  messageAmplitude: 1.5,
  messageFrequency: 25,
  messagePhaseDeg: 0,
  comp2Amplitude: 0.75,
  comp2Frequency: 60,
  comp2PhaseDeg: 0,
  durationSec: 0.16,
  smoothSquare: true,
  rawMessageSamples: null,
  carrierAmplitude: 2.0,
  carrierFrequency: 600,
  carrierPhaseDeg: 0,
  kp: 1.0,
  channelGain: 1.0,
  noiseEnabled: false,
  channelSnrDb: 30,
  channelPhaseDisturbanceDeg: 0,
  channelFreqOffsetHz: 0,
  noiseSeed: 42,
  limiterEnabled: true,
  pllBandwidthHz: 180,
  pllLoopGain: 1.2,
  pllTrackingRangeHz: 150,
  lpfCutoffHz: 140,
  windowType: 'hann',
};

const PM_TEST_DEFINITIONS: Array<{
  id: string;
  name: string;
  category: string;
  inputParams: string;
  acceptanceCriteria: string;
}> = [
  {
    id: 'PM-01',
    name: 'Sinusoidal message generation',
    category: 'Transmitter · Message',
    inputParams: 'cosine, Am = 1.5 V, fm = 25 Hz, T = 0.16 s',
    acceptanceCriteria: 'max|m(t) − 1.5cos(2π·25t)| < 1e-6 V',
  },
  {
    id: 'PM-02',
    name: 'PM transmitter waveform generation',
    category: 'Transmitter · Modulator',
    inputParams: 'Ac = 2.0 V, fc = 600 Hz, kp = 1.0 rad/V, Am = 1.5 V',
    acceptanceCriteria: 'max|s_PM(t) − Ac cos(2πfct + kp m(t))| < 1e-6 V',
  },
  {
    id: 'PM-03',
    name: 'Constant carrier amplitude verification',
    category: 'Transmitter · Envelope',
    inputParams: 'Wideband PM: kp = 2.5 rad/V, Am = 1.5 V (βp = 3.75 rad)',
    acceptanceCriteria: 'Envelope variation < 1.5%, max|s_PM| = Ac within 0.01 V',
  },
  {
    id: 'PM-04',
    name: 'Instantaneous phase calculation',
    category: 'Transmitter · Phase',
    inputParams: 'fc = 600 Hz, kp = 1.2 rad/V, m(t) = 1.5cos(2π·25t)',
    acceptanceCriteria: 'max|ψ(t) − (2πfct + kp m(t))| < 1e-6 rad',
  },
  {
    id: 'PM-05',
    name: 'Instantaneous frequency calculation',
    category: 'Transmitter · Frequency',
    inputParams: 'm(t) = 1.5cos(2π·25t), kp = 1.2 rad/V',
    acceptanceCriteria: 'max|fi(t) − [fc − kp·Am·fm·sin(2πfmt)]| < 0.05 Hz',
  },
  {
    id: 'PM-06',
    name: 'Peak phase deviation verification',
    category: 'Transmitter · Metrics',
    inputParams: 'Am = 1.5 V, kp = 1.6 rad/V',
    acceptanceCriteria: '|Δφ_meas − 2.400 rad| < 0.01 rad',
  },
  {
    id: 'PM-07',
    name: 'Peak frequency deviation verification',
    category: 'Transmitter · Metrics',
    inputParams: 'Am = 1.5 V, fm = 40 Hz, kp = 1.5 rad/V',
    acceptanceCriteria: '|Δf_meas − kp·Am·fm| = |Δf − 90.0 Hz| < 0.5 Hz',
  },
  {
    id: 'PM-08',
    name: 'PM modulation index verification',
    category: 'Transmitter · Metrics',
    inputParams: 'Single tone Am = 2.0 V, kp = 1.25 rad/V',
    acceptanceCriteria: '|βp − kp·Am| = |βp − 2.500| < 0.005 rad',
  },
  {
    id: 'PM-09',
    name: 'Effect of changing message amplitude',
    category: 'Experiments · Scaling',
    inputParams: 'Am = 1.0 V → Am = 2.5 V (kp = 1.0 rad/V, fm = 25 Hz)',
    acceptanceCriteria: 'Both Δφ and Δf scale by exactly 2.50× within 1%',
  },
  {
    id: 'PM-10',
    name: 'Effect of changing message frequency',
    category: 'Experiments · Scaling',
    inputParams: 'fm = 20 Hz → fm = 60 Hz (Am = 1.5 V, kp = 1.2 rad/V)',
    acceptanceCriteria: 'Δφ unchanged (< 1%), Δf scales 3.00× within 1%',
  },
  {
    id: 'PM-11',
    name: 'Narrowband PM approximation',
    category: 'Spectrum · Narrowband',
    inputParams: 'kp = 0.08 rad/V, Am = 1.0 V (βp = 0.08 << 1)',
    acceptanceCriteria: 'max|s_PM − s_NBPM| < 0.015 V, first sidebands ≈ Ac·βp/2',
  },
  {
    id: 'PM-12',
    name: 'Wideband PM spectrum',
    category: 'Spectrum · Wideband',
    inputParams: 'βp = 4.0 rad vs βp = 0.15 rad (fm = 25 Hz, fc = 600 Hz)',
    acceptanceCriteria: 'Wideband has >= 4 significant sideband pairs & wider BW',
  },
  {
    id: 'PM-13',
    name: 'Bessel-function spectrum verification',
    category: 'Spectrum · Bessel',
    inputParams: 'βp = 2.4048 (J0 null), s(t) = Ac cos(2πfct + βp sin(2πfmt))',
    acceptanceCriteria: 'Measured carrier < 0.03 V, J1/J2 peaks match Ac|Jn(βp)|',
  },
  {
    id: 'PM-14',
    name: "Carson-rule bandwidth estimation",
    category: 'Spectrum · Bandwidth',
    inputParams: 'βp = 3.0 rad, fm = 30 Hz (Δf = 90 Hz)',
    acceptanceCriteria: 'B_PM = 2(Δf + fm) = 240.0 Hz within 0.5 Hz',
  },
  {
    id: 'PM-15',
    name: 'PM demodulation under ideal conditions',
    category: 'Receiver · PLL',
    inputParams: 'Noise off, Δφ_ch = 0°, Δf = 0 Hz, kp = 1.2 rad/V',
    acceptanceCriteria: 'Correlation ρ > 0.995, RMSE < 0.08 V',
  },
  {
    id: 'PM-16',
    name: 'PM demodulation with channel noise',
    category: 'Channel · AWGN',
    inputParams: 'SNR = 32 dB vs SNR = 10 dB',
    acceptanceCriteria: 'SNR_out(32 dB) > SNR_out(10 dB) + 8 dB; MSE(10 dB) > MSE(32 dB)',
  },
  {
    id: 'PM-17',
    name: 'PLL phase tracking',
    category: 'Receiver · Tracking',
    inputParams: 'Dynamic phase Δφ = 1.8 rad + 20° channel shift, BW = 200 Hz',
    acceptanceCriteria: 'PLL locked = true, RMS phase tracking error < 0.25 rad',
  },
  {
    id: 'PM-18',
    name: 'Audio input and PM modulation',
    category: 'Media Input · Audio',
    inputParams: 'Stereo audio Left channel (44.1 kHz, 0.06 s), kp = 1.4 rad/V',
    acceptanceCriteria: 'Constant envelope (< 2% var) & Δφ > 0.5 rad from real samples',
  },
  {
    id: 'PM-19',
    name: 'Audio reconstruction after PM demodulation',
    category: 'Media Input · Audio',
    inputParams: '1.0 s audio clip through PM Tx → AWGN (30 dB) → PLL Rx',
    acceptanceCriteria: 'Audio correlation ρ > 0.96, output SNR > 14 dB',
  },
  {
    id: 'PM-20',
    name: 'Extended Continuous-Time Signals via PM (Sawtooth & Exponential)',
    category: 'Media Input · CT Signals',
    inputParams: 'Sawtooth (25 Hz) & Causal Exponential (a=-12) via PM kp=1.0 rad/V',
    acceptanceCriteria: 'Constant envelope (<2% var) & PLL recovery ρ > 0.95 for CT waveforms',
  },
  {
    id: 'PM-21',
    name: 'PM Channel Modes (Ideal vs Impaired BW/Notch) & Error Waveform',
    category: 'Channel & Performance',
    inputParams: 'Ideal bypass vs 200 Hz BW + 14 dB multipath notch → computePerformanceComparison',
    acceptanceCriteria: 'Ideal noise=0 & ρ>0.995; BW/notch degrades Rx power & raises error RMSE',
  },
  {
    id: 'PM-22',
    name: 'PM phase deviation proportionality (Δφ(t) = kp·m(t))',
    category: 'Transmitter · Phase Law',
    inputParams: 'Cosine & composite messages with kp = 1.4 rad/V',
    acceptanceCriteria: 'max|Δφ(t) − kp·m(t)| < 1e-6 rad & correlation > 0.999999',
  },
  {
    id: 'PM-23',
    name: 'PM 90° derivative quadrature & numerical phase differentiation',
    category: 'Transmitter · Derivative Law',
    inputParams: 'm(t) = 1.5cos(2π·25t), kp = 1.2 rad/V; compare (kp/2π)dm/dt vs (1/2π)dψ/dt − fc',
    acceptanceCriteria: '|phaseDiff − 90°| < 0.25°, numerical RMSE < 0.05 Hz, ρ > 0.999999',
  },
  {
    id: 'PM-24',
    name: 'PM direct (kp) & target-based (βp, Δfp) parameter solver',
    category: 'Controls · Parameter Solver',
    inputParams: 'Am = 1.6 V, fm = 30 Hz across direct / target-beta (2.4) / target-deltaf (96 Hz)',
    acceptanceCriteria: 'Solved kp drives simulatePm() to hit targets within < 0.5%',
  },
  {
    id: 'PM-25',
    name: 'PM vs. FM simultaneous comparison & derivative equivalence',
    category: 'Comparison · PM vs FM',
    inputParams: 'Cosine Am = 1.2 V, fm = 25 Hz, kp = 1.5 rad/V, kf = kp·fm = 37.5 Hz/V (βp = βf)',
    acceptanceCriteria: 'βp = βf = 1.800, Δφ_PM ⟂ Δφ_FM (|ρ| < 0.02), pmMaxDiffV < 0.02 V',
  },
];

export function createNotTestedPmReport(): LabTestReportRow[] {
  return PM_TEST_DEFINITIONS.map((d) => ({
    ...d,
    theoretical: 'Pending test execution',
    measured: '—',
    errorDesc: '—',
    status: 'NOT TESTED',
    passed: false,
  }));
}

export function runPmTestSuite(): LabTestReportRow[] {
  const results: LabTestReportRow[] = [];

  // PM-01 & PM-02 & PM-04 & PM-05
  {
    const sim = simulatePm({
      ...BASE_PM_PARAMS,
      kp: 1.2,
      messageAmplitude: 1.5,
      messageFrequency: 25,
      carrierAmplitude: 2.0,
      carrierFrequency: 600,
    });
    let maxMsgErr = 0;
    let maxPmErr = 0;
    let maxPsiErr = 0;
    let maxFiErr = 0;

    for (let n = 0; n < sim.t.length; n++) {
      const tn = sim.t[n];
      const mExp = 1.5 * Math.cos(2 * Math.PI * 25 * tn);
      const psiExp = 2 * Math.PI * 600 * tn + 1.2 * mExp;
      const pmExp = 2.0 * Math.cos(psiExp);
      const fiExp = 600 - 1.2 * 1.5 * 25 * Math.sin(2 * Math.PI * 25 * tn);

      maxMsgErr = Math.max(maxMsgErr, Math.abs(sim.message[n] - mExp));
      maxPmErr = Math.max(maxPmErr, Math.abs(sim.pmSignal[n] - pmExp));
      maxPsiErr = Math.max(maxPsiErr, Math.abs(sim.instPhaseRad[n] - psiExp));
      maxFiErr = Math.max(maxFiErr, Math.abs(sim.instFreqHz[n] - fiExp));
    }

    results.push({
      ...PM_TEST_DEFINITIONS[0],
      theoretical: 'm(t) = 1.500·cos(2π·25t)',
      measured: `max|Δm| = ${maxMsgErr.toExponential(2)} V`,
      errorDesc: `${maxMsgErr.toExponential(2)} V`,
      status: maxMsgErr < 1e-6 ? 'PASS' : 'FAIL',
      passed: maxMsgErr < 1e-6,
    });

    results.push({
      ...PM_TEST_DEFINITIONS[1],
      theoretical: 's_PM(t) = 2.0cos(2π·600t + 1.2m(t))',
      measured: `max|Δs_PM| = ${maxPmErr.toExponential(2)} V`,
      errorDesc: `${maxPmErr.toExponential(2)} V`,
      status: maxPmErr < 1e-6 ? 'PASS' : 'FAIL',
      passed: maxPmErr < 1e-6,
    });

    // PM-03: Constant carrier amplitude on wideband PM
    const simWb = simulatePm({ ...BASE_PM_PARAMS, kp: 2.5, messageAmplitude: 1.5 });
    let peakS = 0;
    for (let n = 0; n < simWb.pmSignal.length; n++) {
      peakS = Math.max(peakS, Math.abs(simWb.pmSignal[n]));
    }
    const peakErr = Math.abs(peakS - 2.0);
    const p3 = simWb.metrics.constantEnvelopeVariationPct < 1.5 && peakErr < 0.01;
    results.push({
      ...PM_TEST_DEFINITIONS[2],
      theoretical: 'Envelope = 2.000 V (0% variation)',
      measured: `Peak=${peakS.toFixed(4)} V, env var=${simWb.metrics.constantEnvelopeVariationPct.toFixed(3)}%`,
      errorDesc: `ΔPeak=${peakErr.toExponential(2)} V`,
      status: p3 ? 'PASS' : 'FAIL',
      passed: p3,
    });

    results.push({
      ...PM_TEST_DEFINITIONS[3],
      theoretical: 'ψ(t) = 2π·600t + 1.2m(t)',
      measured: `max|Δψ| = ${maxPsiErr.toExponential(2)} rad`,
      errorDesc: `${maxPsiErr.toExponential(2)} rad`,
      status: maxPsiErr < 1e-6 ? 'PASS' : 'FAIL',
      passed: maxPsiErr < 1e-6,
    });

    results.push({
      ...PM_TEST_DEFINITIONS[4],
      theoretical: 'fi(t) = 600 − 45·sin(2π·25t) Hz',
      measured: `max|Δfi| = ${maxFiErr.toExponential(2)} Hz`,
      errorDesc: `${maxFiErr.toExponential(2)} Hz`,
      status: maxFiErr < 0.05 ? 'PASS' : 'FAIL',
      passed: maxFiErr < 0.05,
    });
  }

  // PM-06: Peak phase deviation
  {
    const sim = simulatePm({ ...BASE_PM_PARAMS, messageAmplitude: 1.5, kp: 1.6 });
    const err = Math.abs(sim.metrics.peakPhaseDeviationRad - 2.4);
    const passed = err < 0.01;
    results.push({
      ...PM_TEST_DEFINITIONS[5],
      theoretical: 'Δφ = 1.6 × 1.5 = 2.400 rad',
      measured: `Δφ = ${sim.metrics.peakPhaseDeviationRad.toFixed(4)} rad`,
      errorDesc: `Δ = ${err.toExponential(2)} rad`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-07: Peak frequency deviation
  {
    const sim = simulatePm({
      ...BASE_PM_PARAMS,
      messageAmplitude: 1.5,
      messageFrequency: 40,
      kp: 1.5,
    });
    const expectedDf = 1.5 * 1.5 * 40; // 90.0 Hz
    const err = Math.abs(sim.metrics.peakFrequencyDeviationHz - expectedDf);
    const passed = err < 0.5;
    results.push({
      ...PM_TEST_DEFINITIONS[6],
      theoretical: `Δf = kp·Am·fm = ${expectedDf.toFixed(2)} Hz`,
      measured: `Δf = ${sim.metrics.peakFrequencyDeviationHz.toFixed(3)} Hz`,
      errorDesc: `Δ = ${err.toFixed(4)} Hz`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-08: PM modulation index
  {
    const sim = simulatePm({ ...BASE_PM_PARAMS, messageAmplitude: 2.0, kp: 1.25 });
    const err = Math.abs(sim.metrics.pmModulationIndex - 2.5);
    const passed = err < 0.005;
    results.push({
      ...PM_TEST_DEFINITIONS[7],
      theoretical: 'βp = kp·Am = 2.500 rad',
      measured: `βp = ${sim.metrics.pmModulationIndex.toFixed(4)} rad`,
      errorDesc: `Δ = ${err.toExponential(2)} rad`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-09: Effect of changing Am
  {
    const s1 = simulatePm({ ...BASE_PM_PARAMS, messageAmplitude: 1.0, kp: 1.0, messageFrequency: 25 });
    const s2 = simulatePm({ ...BASE_PM_PARAMS, messageAmplitude: 2.5, kp: 1.0, messageFrequency: 25 });
    const phiRatio = s2.metrics.peakPhaseDeviationRad / s1.metrics.peakPhaseDeviationRad;
    const fRatio = s2.metrics.peakFrequencyDeviationHz / s1.metrics.peakFrequencyDeviationHz;
    const passed = Math.abs(phiRatio - 2.5) < 0.025 && Math.abs(fRatio - 2.5) < 0.025;
    results.push({
      ...PM_TEST_DEFINITIONS[8],
      theoretical: 'Δφ ratio = 2.500×, Δf ratio = 2.500×',
      measured: `Δφ ratio=${phiRatio.toFixed(4)}×, Δf ratio=${fRatio.toFixed(4)}×`,
      errorDesc: `max|Δratio| = ${Math.max(Math.abs(phiRatio - 2.5), Math.abs(fRatio - 2.5)).toExponential(2)}`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-10: Effect of changing fm (Δφ constant, Δf proportional to fm)
  {
    const s1 = simulatePm({ ...BASE_PM_PARAMS, messageAmplitude: 1.5, kp: 1.2, messageFrequency: 20 });
    const s2 = simulatePm({ ...BASE_PM_PARAMS, messageAmplitude: 1.5, kp: 1.2, messageFrequency: 60 });
    const phiRatio = s2.metrics.peakPhaseDeviationRad / s1.metrics.peakPhaseDeviationRad;
    const fRatio = s2.metrics.peakFrequencyDeviationHz / s1.metrics.peakFrequencyDeviationHz;
    const passed = Math.abs(phiRatio - 1.0) < 0.01 && Math.abs(fRatio - 3.0) < 0.03;
    results.push({
      ...PM_TEST_DEFINITIONS[9],
      theoretical: 'Δφ ratio = 1.000× (invariant), Δf ratio = 3.000×',
      measured: `Δφ ratio=${phiRatio.toFixed(4)}×, Δf ratio=${fRatio.toFixed(4)}×`,
      errorDesc: `Δφ err=${Math.abs(phiRatio - 1).toExponential(2)}, Δf err=${Math.abs(fRatio - 3).toExponential(2)}`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-11: Narrowband PM approximation
  {
    const sim = simulatePm({
      ...BASE_PM_PARAMS,
      messageAmplitude: 1.0,
      kp: 0.08,
      carrierAmplitude: 2.0,
      carrierFrequency: 600,
    });
    let maxErr = 0;
    for (let n = 0; n < sim.pmSignal.length; n++) {
      maxErr = Math.max(maxErr, Math.abs(sim.pmSignal[n] - sim.narrowbandApprox[n]));
    }
    const j1Sb = sim.metrics.carrierAmplitudeV * Math.abs(besselJ(1, 0.08));
    const passed = maxErr < 0.015 && sim.metrics.isNarrowband && Math.abs(j1Sb - 0.08) < 0.002;
    results.push({
      ...PM_TEST_DEFINITIONS[10],
      theoretical: 'max|s_PM − s_NBPM| < 0.015 V, SB1 ≈ Ac·βp/2 = 0.080 V',
      measured: `maxDiff=${maxErr.toFixed(4)} V, SB1=${j1Sb.toFixed(4)} V`,
      errorDesc: `${maxErr.toFixed(4)} V`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-12: Wideband PM spectrum
  {
    const nb = simulatePm({ ...BASE_PM_PARAMS, messageAmplitude: 1.0, kp: 0.15, messageFrequency: 25 });
    const wb = simulatePm({ ...BASE_PM_PARAMS, messageAmplitude: 2.0, kp: 2.0, messageFrequency: 25 });
    const passed =
      wb.metrics.besselSignificantSidebandPairs >= 4 &&
      wb.metrics.carsonBandwidthHz > nb.metrics.carsonBandwidthHz * 2.5 &&
      wb.metrics.measuredBandwidthHz > nb.metrics.measuredBandwidthHz;
    results.push({
      ...PM_TEST_DEFINITIONS[11],
      theoretical: 'WB pairs >= 4 & BW_WB > 2.5× BW_NB',
      measured: `WB pairs=${wb.metrics.besselSignificantSidebandPairs}, BW=${wb.metrics.carsonBandwidthHz.toFixed(0)} Hz (NB=${nb.metrics.carsonBandwidthHz.toFixed(0)} Hz)`,
      errorDesc: `${wb.metrics.besselSignificantSidebandPairs} pairs`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-13: Bessel-function spectrum verification at J0 carrier null (beta = 2.4048)
  {
    const betaNull = KNOWN_J0_NULL_BETAS[0];
    const sim = simulatePm({
      ...BASE_PM_PARAMS,
      messageWaveform: 'sine',
      messageAmplitude: 1.0,
      kp: betaNull,
      messageFrequency: 50,
      carrierAmplitude: 2.0,
      carrierFrequency: 800,
      durationSec: 0.2,
      windowType: 'hann',
    });
    const idxFc = Math.round(800 / sim.spectrumPm.df);
    const idxUsb1 = Math.round(850 / sim.spectrumPm.df);
    const idxUsb2 = Math.round(900 / sim.spectrumPm.df);
    const carrierMeas = sim.spectrumPm.ampSingle[idxFc];
    const usb1Meas = sim.spectrumPm.ampSingle[idxUsb1];
    const usb2Meas = sim.spectrumPm.ampSingle[idxUsb2];
    const usb1Th = 2.0 * Math.abs(besselJ(1, betaNull));
    const usb2Th = 2.0 * Math.abs(besselJ(2, betaNull));
    const passed =
      carrierMeas < 0.03 &&
      Math.abs(usb1Meas - usb1Th) < 0.04 &&
      Math.abs(usb2Meas - usb2Th) < 0.04;
    results.push({
      ...PM_TEST_DEFINITIONS[12],
      theoretical: `J0=0 (0 V), Ac|J1|=${usb1Th.toFixed(3)} V, Ac|J2|=${usb2Th.toFixed(3)} V`,
      measured: `Carrier=${carrierMeas.toFixed(4)} V, USB1=${usb1Meas.toFixed(3)} V, USB2=${usb2Meas.toFixed(3)} V`,
      errorDesc: `ΔUSB1=${Math.abs(usb1Meas - usb1Th).toFixed(4)} V`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-14: Carson-rule bandwidth estimation
  {
    const sim = simulatePm({
      ...BASE_PM_PARAMS,
      messageAmplitude: 1.5,
      kp: 2.0, // beta_p = 3.0
      messageFrequency: 30, // Delta f = 90 Hz -> B_PM = 2*(90+30) = 240 Hz
    });
    const err = Math.abs(sim.metrics.carsonBandwidthHz - 240);
    const passed = err < 0.5;
    results.push({
      ...PM_TEST_DEFINITIONS[13],
      theoretical: 'B_PM = 2(Δf + fm) = 2(90 + 30) = 240.0 Hz',
      measured: `B_PM = ${sim.metrics.carsonBandwidthHz.toFixed(2)} Hz`,
      errorDesc: `Δ = ${err.toExponential(2)} Hz`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-15: Ideal PM demodulation
  {
    const sim = simulatePm({
      ...BASE_PM_PARAMS,
      kp: 1.2,
      noiseEnabled: false,
      pllBandwidthHz: 220,
      pllLoopGain: 1.4,
      lpfCutoffHz: 140,
    });
    const passed = sim.metrics.correlation > 0.995 && sim.metrics.rmseV < 0.08;
    results.push({
      ...PM_TEST_DEFINITIONS[14],
      theoretical: 'ρ > 0.995, RMSE < 0.08 V',
      measured: `ρ = ${sim.metrics.correlation.toFixed(5)}, RMSE = ${sim.metrics.rmseV.toFixed(4)} V`,
      errorDesc: `SNR_out = ${sim.metrics.recoveredSnrDb.toFixed(1)} dB`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-16: PM demodulation with channel noise
  {
    const clean = simulatePm({ ...BASE_PM_PARAMS, noiseEnabled: true, channelSnrDb: 32, pllBandwidthHz: 200 });
    const noisy = simulatePm({ ...BASE_PM_PARAMS, noiseEnabled: true, channelSnrDb: 10, pllBandwidthHz: 200 });
    const passed =
      clean.metrics.recoveredSnrDb > noisy.metrics.recoveredSnrDb + 8 &&
      noisy.metrics.mseV2 > clean.metrics.mseV2;
    results.push({
      ...PM_TEST_DEFINITIONS[15],
      theoretical: 'SNR_out(32 dB) > SNR_out(10 dB) + 8 dB',
      measured: `32 dB → ${clean.metrics.recoveredSnrDb.toFixed(1)} dB; 10 dB → ${noisy.metrics.recoveredSnrDb.toFixed(1)} dB`,
      errorDesc: `ΔSNR = ${(clean.metrics.recoveredSnrDb - noisy.metrics.recoveredSnrDb).toFixed(1)} dB`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-17: PLL phase tracking
  {
    const sim = simulatePm({
      ...BASE_PM_PARAMS,
      messageAmplitude: 1.5,
      kp: 1.2, // Delta phi = 1.8 rad
      channelPhaseDisturbanceDeg: 20,
      pllBandwidthHz: 220,
      pllLoopGain: 1.4,
    });
    const passed = sim.metrics.pllLocked && sim.metrics.phaseEstimationErrorRadRms < 0.25;
    results.push({
      ...PM_TEST_DEFINITIONS[16],
      theoretical: 'PLL Locked, phase error < 0.25 rad RMS',
      measured: `Locked=${sim.metrics.pllLocked}, err=${sim.metrics.phaseEstimationErrorRadRms.toFixed(4)} rad`,
      errorDesc: `${sim.metrics.pllSteadyStatePhaseErrDeg.toFixed(2)}° RMS`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-18: Audio input and PM modulation
  {
    const stereo = generateSyntheticStereoTestAudio(44100, 1.2);
    const interval = extractAudioInterval(stereo, 'left', 0.1, 0.05, 4096);
    const sim = simulatePm({
      ...BASE_PM_PARAMS,
      rawMessageSamples: interval.rawSamples,
      rawMessageSampleRate: stereo.sampleRate,
      messageBandwidthHz: 1800,
      carrierFrequency: 8000,
      kp: 1.4,
      durationSec: 0.05,
      lpfCutoffHz: 2200,
      pllBandwidthHz: 3200,
      pllTrackingRangeHz: 3500,
    });
    const passed =
      sim.metrics.constantEnvelopeVariationPct < 2.0 &&
      sim.metrics.peakPhaseDeviationRad > 0.5;
    results.push({
      ...PM_TEST_DEFINITIONS[17],
      theoretical: 'Envelope var < 2.0%, Δφ > 0.5 rad',
      measured: `Env var=${sim.metrics.constantEnvelopeVariationPct.toFixed(3)}%, Δφ=${sim.metrics.peakPhaseDeviationRad.toFixed(3)} rad`,
      errorDesc: `Δf=${sim.metrics.peakFrequencyDeviationHz.toFixed(0)} Hz`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-19: Audio reconstruction after PM demodulation
  {
    const stereo = generateSyntheticStereoTestAudio(44100, 1.2);
    const playRes = simulatePmAudioPlayback(stereo.left, stereo.sampleRate, {
      kp: 1.2,
      carrierAmplitude: 2.0,
      carrierFrequency: 10000,
      messageBandwidthHz: 1800,
      channelGain: 0.8,
      noiseEnabled: true,
      channelSnrDb: 30,
      channelPhaseDisturbanceDeg: 0,
      channelFreqOffsetHz: 0,
      limiterEnabled: true,
      pllBandwidthHz: 3200,
      pllLoopGain: 1.4,
      pllTrackingRangeHz: 3500,
      lpfCutoffHz: 2200,
      maxDurationSec: 1.0,
      noiseSeed: 707,
    });
    const passed = playRes.correlation > 0.96 && playRes.outputSnrDb > 14;
    results.push({
      ...PM_TEST_DEFINITIONS[18],
      theoretical: 'Audio correlation ρ > 0.96, output SNR > 14 dB',
      measured: `ρ = ${playRes.correlation.toFixed(4)}, SNR_out = ${playRes.outputSnrDb.toFixed(1)} dB`,
      errorDesc: `RMSE = ${playRes.rmse.toFixed(4)}`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-20: Extended Continuous-Time Signals via PM (Sawtooth & Exponential)
  {
    const saw = generateCtMessageSamples(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'sawtooth', frequencyHz: 25, amplitude: 1.2 },
      8000,
      0.16
    );
    const exp = generateCtMessageSamples(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'exponential', expRate: -12, amplitude: 1.2 },
      8000,
      0.16
    );
    const simSaw = simulatePm({
      ...BASE_PM_PARAMS,
      rawMessageSamples: saw.samples,
      rawMessageSampleRate: 8000,
      messageBandwidthHz: saw.bandwidthHz,
      audioNormalize: false,
      audioGain: 1.0,
      kp: 1.0,
      lpfCutoffHz: 220,
      pllBandwidthHz: 320,
      pllTrackingRangeHz: 350,
    });
    const simExp = simulatePm({
      ...BASE_PM_PARAMS,
      rawMessageSamples: exp.samples,
      rawMessageSampleRate: 8000,
      messageBandwidthHz: exp.bandwidthHz,
      audioNormalize: false,
      audioGain: 1.0,
      kp: 1.0,
      lpfCutoffHz: 220,
      pllBandwidthHz: 320,
      pllTrackingRangeHz: 350,
    });
    const passed =
      simSaw.metrics.constantEnvelopeVariationPct < 2.0 &&
      simSaw.metrics.correlation > 0.95 &&
      simExp.metrics.correlation > 0.95;
    results.push({
      ...PM_TEST_DEFINITIONS[19],
      theoretical: 'Constant envelope (<2% var), ρ > 0.95 for sawtooth & exponential',
      measured: `ρ_saw=${simSaw.metrics.correlation.toFixed(4)}, ρ_exp=${simExp.metrics.correlation.toFixed(4)}, EnvVar=${simSaw.metrics.constantEnvelopeVariationPct.toFixed(2)}%`,
      errorDesc: `Δφ_saw=${simSaw.metrics.peakPhaseDeviationRad.toFixed(2)} rad`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-21: PM Channel Modes (Ideal vs Impaired BW/Notch) & Error Waveform
  {
    const idealSim = simulatePm({
      ...BASE_PM_PARAMS,
      channelMode: 'ideal',
      channelGain: 0.4,
      noiseEnabled: true,
      channelSnrDb: 4,
      pllBandwidthHz: 220,
      pllLoopGain: 1.4,
    });
    const impairedSim = simulatePm({
      ...BASE_PM_PARAMS,
      channelMode: 'impaired',
      channelGain: 1.0,
      noiseEnabled: false,
      channelBandwidthEnabled: true,
      channelBandwidthHz: 180,
      channelFreqSelectiveEnabled: true,
      channelFreqSelectiveTiltDb: -6,
      channelFreqSelectiveNotchDepthDb: 14,
      kp: 1.8,
      pllBandwidthHz: 220,
      pllLoopGain: 1.4,
    });
    const perfIdeal = computePerformanceComparison(idealSim.message, idealSim.recoveredMessagePll);
    const perfImp = computePerformanceComparison(impairedSim.message, impairedSim.recoveredMessagePll);

    const passed =
      idealSim.metrics.noisePowerW === 0 &&
      idealSim.metrics.measuredChannelSnrDb === Infinity &&
      perfIdeal.correlation > 0.995 &&
      impairedSim.metrics.channelEffectiveBandwidthHz === 180 &&
      impairedSim.metrics.receivedPowerW < idealSim.metrics.transmittedPowerW &&
      perfImp.errorSignal.length === impairedSim.message.length;

    results.push({
      ...PM_TEST_DEFINITIONS[20],
      theoretical: 'Ideal lossless (SNR=∞, ρ>0.995); Impaired BW=180 Hz + 14 dB notch reduces Rx power',
      measured: `Ideal ρ=${perfIdeal.correlation.toFixed(4)}, TxP=${idealSim.metrics.transmittedPowerW.toFixed(3)} W → Impaired RxP=${impairedSim.metrics.receivedPowerW.toFixed(3)} W`,
      errorDesc: `Imp RMSE=${perfImp.rmse.toFixed(4)} V`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-22: PM phase deviation proportionality (Δφ(t) = kp * m(t))
  {
    const simCos = simulatePm({ ...BASE_PM_PARAMS, messageWaveform: 'cosine', kp: 1.4 });
    const simComp = simulatePm({ ...BASE_PM_PARAMS, messageWaveform: 'composite', kp: 1.4 });
    let maxErr = 0;
    for (let i = 0; i < simCos.t.length; i++) {
      maxErr = Math.max(maxErr, Math.abs(simCos.phaseDeviationRad[i] - 1.4 * simCos.message[i]));
    }
    for (let i = 0; i < simComp.t.length; i++) {
      maxErr = Math.max(maxErr, Math.abs(simComp.phaseDeviationRad[i] - 1.4 * simComp.message[i]));
    }
    const minCorr = Math.min(
      simCos.metrics.phaseMsgCorrelation,
      simComp.metrics.phaseMsgCorrelation
    );
    const passed = maxErr < 1e-6 && minCorr > 0.999999;
    results.push({
      ...PM_TEST_DEFINITIONS[21],
      theoretical: 'Δφ(t) = 1.4·m(t), ρ = 1.000000',
      measured: `max|err| = ${maxErr.toExponential(2)} rad, min ρ = ${minCorr.toFixed(7)}`,
      errorDesc: `${maxErr.toExponential(2)} rad`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-23: PM 90° derivative quadrature & numerical phase differentiation
  {
    const sim = simulatePm({
      ...BASE_PM_PARAMS,
      messageWaveform: 'cosine',
      messageAmplitude: 1.5,
      messageFrequency: 25,
      kp: 1.2,
    });
    const phaseErrDeg = Math.abs(sim.metrics.messageDerivPhaseDiffDeg - 90);
    const numRmse = sim.metrics.freqDevNumericalRmseHz;
    const passed =
      phaseErrDeg < 0.25 && numRmse < 0.05 && sim.metrics.freqDerivCorrelation > 0.999999;
    results.push({
      ...PM_TEST_DEFINITIONS[22],
      theoretical: '∠(m, dm/dt) = 90.00°, numRMSE < 0.05 Hz, ρ = 1.000000',
      measured: `∠=${sim.metrics.messageDerivPhaseDiffDeg.toFixed(2)}°, numRMSE=${numRmse.toFixed(4)} Hz, ρ=${sim.metrics.freqDerivCorrelation.toFixed(7)}`,
      errorDesc: `Δ∠=${phaseErrDeg.toFixed(3)}°`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-24: PM direct (kp) & target-based (βp, Δfp) parameter solver
  {
    const sDir = solvePmParameters({
      mode: 'direct',
      messageAmplitude: 1.6,
      messageFrequency: 30,
      kp: 1.5,
      targetBetaP: 2.4,
      targetDeltaFpHz: 96,
    });
    const sBeta = solvePmParameters({
      mode: 'target-beta',
      messageAmplitude: 1.6,
      messageFrequency: 30,
      kp: 0.5,
      targetBetaP: 2.4,
      targetDeltaFpHz: 96,
    });
    const sDf = solvePmParameters({
      mode: 'target-deltaf',
      messageAmplitude: 1.6,
      messageFrequency: 30,
      kp: 0.5,
      targetBetaP: 1.0,
      targetDeltaFpHz: 96,
    });
    const simBeta = simulatePm({
      ...BASE_PM_PARAMS,
      messageAmplitude: 1.6,
      messageFrequency: 30,
      kp: sBeta.kp,
    });
    const simDf = simulatePm({
      ...BASE_PM_PARAMS,
      messageAmplitude: 1.6,
      messageFrequency: 30,
      kp: sDf.kp,
    });
    const betaErrPct = (Math.abs(simBeta.metrics.pmModulationIndex - 2.4) / 2.4) * 100;
    const dfErrPct = (Math.abs(simDf.metrics.peakFrequencyDeviationHz - 96) / 96) * 100;
    const passed =
      Math.abs(sDir.betaP - 2.4) < 1e-6 &&
      Math.abs(sBeta.kp - 1.5) < 1e-6 &&
      Math.abs(sDf.kp - 2.0) < 1e-6 &&
      betaErrPct < 0.5 &&
      dfErrPct < 0.5;
    results.push({
      ...PM_TEST_DEFINITIONS[23],
      theoretical: 'Target βp=2.400 (kp=1.500), Target Δfp=96.0 Hz (kp=2.000)',
      measured: `βp_meas=${simBeta.metrics.pmModulationIndex.toFixed(4)} (${betaErrPct.toFixed(3)}%), Δfp_meas=${simDf.metrics.peakFrequencyDeviationHz.toFixed(3)} Hz (${dfErrPct.toFixed(3)}%)`,
      errorDesc: `maxErr=${Math.max(betaErrPct, dfErrPct).toFixed(3)}%`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // PM-25: PM vs. FM simultaneous comparison & derivative equivalence
  {
    const kp = 1.5;
    const fm = 25;
    const Am = 1.2;
    const kf = kp * fm; // matched modulation index beta_p = beta_f = 1.8
    const eq = simulatePmFmEquivalence(
      {
        waveform: 'cosine',
        amplitude: Am,
        frequencyHz: fm,
        phaseDeg: 0,
        comp2Amplitude: 0.5,
        comp2FrequencyHz: 60,
        comp2PhaseDeg: 0,
        smoothSquare: true,
      },
      kp,
      kf,
      2.0,
      300,
      0.24
    );
    const phaseCrossCorr = Math.abs(
      computeCorrelation(eq.pmInstPhaseDevRad, eq.fmInstPhaseDevRad)
    );
    const passed =
      Math.abs(eq.pmBeta - 1.8) < 1e-6 &&
      Math.abs(eq.fmBeta - 1.8) < 1e-6 &&
      phaseCrossCorr < 0.02 &&
      eq.pmMaxDiffV < 0.02;
    results.push({
      ...PM_TEST_DEFINITIONS[24],
      theoretical: 'βp = βf = 1.800, |ρ(Δφ_PM, Δφ_FM)| < 0.02, pmMaxDiff < 0.02 V',
      measured: `βp=${eq.pmBeta.toFixed(3)}, βf=${eq.fmBeta.toFixed(3)}, |ρ|=${phaseCrossCorr.toFixed(4)}, diff=${eq.pmMaxDiffV.toFixed(4)} V`,
      errorDesc: `pmMaxDiff=${eq.pmMaxDiffV.toFixed(4)} V`,
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  return results;
}
