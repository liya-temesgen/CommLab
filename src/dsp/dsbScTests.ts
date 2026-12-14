import {
  simulateDsbSc,
  simulateDsbScAudioPlayback,
  simulateDsbScVideoFrame,
  type DsbScParams,
} from './dsbSc';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtMessageSamples,
} from './ctMessageAdapter';
import {
  extractAudioInterval,
  extractFrameScanline,
  extractTemporalVideoSignal,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
} from './mediaInputs';
import { computePerformanceComparison } from './performance';
import type { VerificationResult } from './types';

export interface LabTestReportRow extends VerificationResult {
  inputParams: string;
  acceptanceCriteria: string;
  status: 'PASS' | 'FAIL' | 'NOT TESTED';
}

export const BASE_DSB_TEST_PARAMS: DsbScParams = {
  messageWaveform: 'sinusoid',
  messageAmplitude: 1.5,
  messageFrequency: 25,
  messagePhaseDeg: 0,
  comp2Amplitude: 0.75,
  comp2Frequency: 60,
  comp2PhaseDeg: 0,
  durationSec: 0.16,
  carrierAmplitude: 2.0,
  carrierFrequency: 500,
  carrierPhaseDeg: 0,
  channelGain: 1.0,
  noiseEnabled: false,
  channelSnrDb: 30,
  channelPhaseDisturbanceDeg: 0,
  noiseSeed: 42,
  loAmplitude: 1.0,
  loPhaseErrorDeg: 0,
  loFreqOffsetHz: 0,
  lpfCutoffHz: 180,
  lpfOrder: 4,
  lpfType: 'fir-blackman',
  costasInitPhaseDeg: 35,
  costasLoopGain: 1.2,
  squaringPhaseFlip180: false,
  windowType: 'hann',
};

export function createNotTestedDsbReport(): LabTestReportRow[] {
  const specs: Array<{
    id: string;
    name: string;
    category: string;
    inputParams: string;
    theoretical: string;
    acceptanceCriteria: string;
  }> = [
    {
      id: 'DSB-01',
      name: 'Sinusoidal message generation',
      category: 'Transmitter · Message',
      inputParams: 'Am = 1.5 V, fm = 25 Hz, φm = 0°, T = 0.16 s',
      theoretical: 'm(t) = 1.5cos(2π·25t); Pm = Am²/2 = 1.125 W',
      acceptanceCriteria: 'max|Δm(t)| < 1e-12 V, |Pm − 1.125| < 1e-4 W',
    },
    {
      id: 'DSB-02',
      name: 'DSB-SC transmitter output',
      category: 'Transmitter · Modulator',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V, fm = 25 Hz, fc = 500 Hz',
      theoretical: 's(t) = Ac·m(t)·cos(2π·500t); peak = 3.000 V',
      acceptanceCriteria: 'max|s(t) − Ac·m(t)·cos(2πfct)| < 1e-12 V',
    },
    {
      id: 'DSB-03',
      name: 'Carrier suppression verification',
      category: 'Transmitter · Spectrum',
      inputParams: 'Zero-DC message, fc = 500 Hz, Hann window',
      theoretical: 'Residual carrier at fc ≈ 0 V (> 50 dB suppression)',
      acceptanceCriteria: 'Residual |S(fc)| < 0.01 V, suppression > 45 dB',
    },
    {
      id: 'DSB-04',
      name: 'Upper and lower sideband generation',
      category: 'Transmitter · Spectrum',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V, fm = 25 Hz, fc = 500 Hz',
      theoretical: 'LSB at 475 Hz, USB at 525 Hz; amplitude = Ac·Am/2 = 1.500 V',
      acceptanceCriteria: '|USB − 1.5| < 0.02 V, |LSB − 1.5| < 0.02 V',
    },
    {
      id: 'DSB-05',
      name: 'Theoretical bandwidth verification (2W)',
      category: 'Transmitter · Bandwidth',
      inputParams: 'Composite m(t): 25 Hz + 60 Hz (W = 60 Hz), fc = 500 Hz',
      theoretical: 'B_DSB = 2W = 120.0 Hz spanning [440, 560] Hz',
      acceptanceCriteria: 'B_DSB = 120.0 Hz, |B_meas − 120| < 15 Hz (window mainlobe)',
    },
    {
      id: 'DSB-06',
      name: 'Transmitted power verification',
      category: 'Transmitter · Power',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V (Pm = 1.125 W)',
      theoretical: 'Ps = (Ac²/2)Pm = 2.250 W',
      acceptanceCriteria: '|Ps_meas − 2.250| < 0.01 W',
    },
    {
      id: 'DSB-07',
      name: 'Perfect coherent demodulation',
      category: 'Receiver · Coherent',
      inputParams: 'φ = 0°, Δf = 0 Hz, g = 1.0, noise off',
      theoretical: 'm̂_lpf(t) = Ac·m(t) (3.000 V peak); normalized ρ = 1.000',
      acceptanceCriteria: 'ρ > 0.999, normalized RMSE < 0.01 V',
    },
    {
      id: 'DSB-08',
      name: 'Receiver phase error at 20°',
      category: 'Receiver · Phase Error',
      inputParams: 'φ = 20°, Δf = 0 Hz, Ac = 2.0 V, Am = 1.5 V',
      theoretical: 'm̂_lpf(t) = Ac·m(t)·cos(20°); scale = 0.9397 (2.819 V peak)',
      acceptanceCriteria: '|scale_meas − cos(20°)| < 0.01, RMSE vs Ac·m·cos(20°) < 0.02 V',
    },
    {
      id: 'DSB-09',
      name: 'Quadrature null at 90°',
      category: 'Receiver · Phase Error',
      inputParams: 'φ = 90°, Δf = 0 Hz',
      theoretical: 'cos(90°) = 0 → m̂(t) ≈ 0.000 V',
      acceptanceCriteria: 'max |m̂_norm(t)| < 0.01 V',
    },
    {
      id: 'DSB-10',
      name: 'Receiver frequency offset',
      category: 'Receiver · Freq Error',
      inputParams: 'Δf = 10 Hz, φ = 0°, T = 0.20 s, fm = 25 Hz',
      theoretical: 'y(t) = Ac·m(t)·cos(2π·10t); 4 sign-reversal envelope nulls in 0.20 s',
      acceptanceCriteria: 'RMSE vs Ac·m(t)·cos(2π·10t) < 0.03 V, null at t = 0.025 s',
    },
    {
      id: 'DSB-11',
      name: 'Squaring-loop carrier recovery',
      category: 'Receiver · Carrier Sync',
      inputParams: 'fc = 500 Hz, r²(t) → BPF at 2fc (1000 Hz) → ÷2',
      theoretical: '2fc peak at 1000 Hz → recovered f = 500.0 Hz (0°/180° phase ambiguity)',
      acceptanceCriteria: '|f_rec − 500| < 2.0 Hz, |cos(Δθ_0°/180°)| > 0.98',
    },
    {
      id: 'DSB-12',
      name: 'Costas-loop carrier recovery',
      category: 'Receiver · Carrier Sync',
      inputParams: 'Initial VCO error = 35°, fc = 500 Hz, T = 0.20 s',
      theoretical: 'Phase error converges toward 0° (or ±180°) & Q-arm settles near 0',
      acceptanceCriteria: '|final phase error (mod 180°)| < 10°',
    },
    {
      id: 'DSB-13',
      name: 'Channel noise and SNR effects',
      category: 'Channel · AWGN',
      inputParams: 'Compare Channel SNR = 28 dB vs 6 dB (g = 0.5)',
      theoretical: '28 dB recovers cleanly (ρ > 0.99); 6 dB increases MSE & lowers SNR_out',
      acceptanceCriteria: 'SNR_out(28 dB) > SNR_out(6 dB) + 15 dB, MSE(6 dB) > MSE(28 dB)',
    },
    {
      id: 'DSB-14',
      name: 'Original versus recovered signal comparison',
      category: 'End-to-End · Metrics',
      inputParams: 'Composite m(t) (25 Hz + 60 Hz), SNR = 35 dB, g = 0.8',
      theoretical: 'High correlation (ρ > 0.99), low MSE, small amplitude error',
      acceptanceCriteria: 'ρ > 0.99, MSE < 0.01 V², amplitude error < 5%',
    },
    {
      id: 'DSB-15',
      name: 'Audio channel selection & DSB-SC recovery',
      category: 'Media Input · Audio',
      inputParams: 'Stereo audio Left vs Right channel (ΔT = 0.06 s, W = 1800 Hz, fc = 8000 Hz)',
      theoretical: 'Distinct L/R channels modulate cleanly with suppressed carrier & ρ > 0.985',
      acceptanceCriteria: 'ρ > 0.985, carrier suppression > 30 dB, L/R channels distinct',
    },
    {
      id: 'DSB-16',
      name: 'End-to-end DSB-SC audio transmission & WAV metrics',
      category: 'Media Input · Audio',
      inputParams: '1.0 s audio clip, fc = 8000 Hz, W = 2500 Hz, coherent LPF',
      theoretical: 'High-fidelity coherent audio reconstruction with high SNR_out & low RMSE',
      acceptanceCriteria: 'ρ > 0.98, SNR_out > 18 dB, RMSE < 0.10',
    },
    {
      id: 'DSB-17',
      name: 'Video scanline & temporal ROI signal extraction',
      category: 'Media Input · Video',
      inputParams: '160×120×12 synthetic video; Row scan, Col scan, Temporal ROI (80,86)',
      theoretical: 'Valid 1D spatial scanlines and temporal ROI brightness trace across frames',
      acceptanceCriteria: 'Spatial p2p > 0.5, temporal ROI p2p > 0.2 across moving target',
    },
    {
      id: 'DSB-18',
      name: 'DSB-SC full-frame video reconstruction (Y & RGB)',
      category: 'Media Input · Video',
      inputParams: '160×120 frame, fc = 1200 Hz, W = 240 Hz, coherent demodulation',
      theoretical: 'Reconstructed frame preserves spatial structure for Luminance and RGB',
      acceptanceCriteria: 'PSNR_Y > 22 dB, PSNR_RGB > 22 dB, ρ > 0.96',
    },
    {
      id: 'DSB-19',
      name: 'Noise & quadrature null on audio/video signals',
      category: 'Media Input · Channel',
      inputParams: 'Audio segment under SNR = 30 dB vs 6 dB, plus φ_LO = 90° null test',
      theoretical: '6 dB AWGN degrades SNR_out by >12 dB; φ_LO = 90° causes cos(90°)=0 null',
      acceptanceCriteria: 'SNR_out(30 dB) > SNR_out(6 dB) + 12 dB, max|m̂(φ=90°)| < 0.03 V',
    },
    {
      id: 'DSB-20',
      name: 'Input-source switching stability (Math ↔ Audio ↔ Video)',
      category: 'System · Stability',
      inputParams: 'Sequential runs across Math → Audio → Video → Math',
      theoretical: 'No NaN/state contamination across input-source switches',
      acceptanceCriteria: 'All metrics finite, Math baseline exact before & after switching',
    },
    {
      id: 'DSB-21',
      name: 'Extended Continuous-Time Signals (Sawtooth & Exponential)',
      category: 'Media Input · CT Signals',
      inputParams: 'Sawtooth (25 Hz) & Causal Exponential (a=-12) via DSB-SC fc=500 Hz',
      theoretical: 'Coherent ρ > 0.96 & suppressed carrier (>30 dB) for arbitrary CT messages',
      acceptanceCriteria: 'ρ > 0.96 for sawtooth/exponential and carrier suppression > 30 dB',
    },
    {
      id: 'DSB-22',
      name: 'DSB-SC Channel Mode (Ideal vs BW-Limited & Frequency-Selective)',
      category: 'Communication Channel',
      inputParams: 'Ideal bypass vs 60 Hz BW limit & 18 dB multipath notch on DSB-SC',
      theoretical: 'Ideal noise=0, ρ>0.999; Narrow BW & notch attenuate sideband energy',
      acceptanceCriteria: 'Ideal SNR=∞ & ρ>0.999; Impaired BW/notch attenuates received power',
    },
    {
      id: 'DSB-23',
      name: 'DSB-SC Receiver AGC & Performance Error Waveform',
      category: 'Receiver & Performance',
      inputParams: 'g = 0.40 channel gain with AGC On vs Off → e(t) = m̂(t) − m(t)',
      theoretical: 'AGC On recovers unity m(t) (ρ > 0.999, SNR_out > 28 dB); AGC Off leaves 0.4× gain',
      acceptanceCriteria: 'AGC On RMSE < 0.02 V & AGC Off RMSE > 10 × AGC On RMSE',
    },
    {
      id: 'DSB-24',
      name: 'Transmitter stage gains (Gm, Gc, Gmod, k_scale) & carrier suppression',
      category: 'Transmitter · Gain Chain',
      inputParams: 'Gm = 1.5, Gc = 1.2, Gmod = 1.25, k_scale = 0.8 (K_tx = 1.80)',
      theoretical: 's_tx(t) = K_tx·m(t)·c(t), Ps = K_tx²·(Ac²/2)·Pm, carrier suppressed > 45 dB',
      acceptanceCriteria: '|K_tx − 1.80| exact, |Ps_meas − Ps_th| < 0.05 W, carrier supp > 45 dB',
    },
    {
      id: 'DSB-25',
      name: 'All 7 channel impairments (gain, AWGN, thermal kTB, impulse, NB, BW, drift)',
      category: 'Channel · 7 Impairments',
      inputParams: 'Combined thermal (290K), impulse (1.5V), NB interferer (540Hz), BW=600Hz, Δθ=30°',
      theoretical: 'All 7 noise/distortion sources contribute positive measurable power & degrade SNR',
      acceptanceCriteria: 'thermal, impulse, NB power > 0, channel BW = 600 Hz, SNR_out finite',
    },
    {
      id: 'DSB-26',
      name: 'Costas Loop tracking under phase & frequency drift vs fixed Coherent LO',
      category: 'Receiver · Costas Sync',
      inputParams: 'Δθ_ch = 45°, Δf_ch = 10 Hz, T = 0.25 s, fn = 18 Hz, ζ = 0.85',
      theoretical: 'Costas NCO locks to fc + 10 Hz (|Δf_res| < 0.5 Hz) while fixed LO suffers beating',
      acceptanceCriteria: 'Costas LOCKED, |Δf_res| < 0.5 Hz, Costas ρ > 0.95 > Coherent ρ + 0.3',
    },
    {
      id: 'DSB-27',
      name: 'Costas Loop 0° vs 180° phase ambiguity equilibrium',
      category: 'Receiver · Phase Ambiguity',
      inputParams: 'Compare initial phase φ₀ = 35° (locks 0°) vs φ₀ = 135° (locks 180°)',
      theoretical: 'sin(2φe) produces 0° normal lock for |φ₀| < 90° and 180° inverted lock for |φ₀| > 90°',
      acceptanceCriteria: 'φ₀=35° → polarity 0° (ρ > +0.96); φ₀=135° → polarity 180° (ρ_inv > 0.96)',
    },
    {
      id: 'DSB-28',
      name: 'Parallel Receiver Comparison metrics & delay diagnostics',
      category: 'Receiver · Comparison',
      inputParams: 'Parallel split at Δθ_ch = 35°, Δf_ch = 8 Hz, SNR = 26 dB',
      theoretical: 'Produces MSE, RMSE, ρ, SNR_out, peak err, and lag for both Coherent & Costas',
      acceptanceCriteria: 'All Coherent & Costas comparison fields finite; Costas RMSE < Coherent RMSE',
    },
  ];

  return specs.map((s) => ({
    ...s,
    measured: 'Not yet executed',
    errorDesc: '—',
    status: 'NOT TESTED',
    passed: false,
  }));
}

export function runDsbScTestSuite(): LabTestReportRow[] {
  const results: LabTestReportRow[] = [];

  // Baseline synchronized simulation
  const baseSim = simulateDsbSc(BASE_DSB_TEST_PARAMS);

  // DSB-01: Sinusoidal message generation
  {
    let maxErr = 0;
    for (let i = 0; i < baseSim.t.length; i++) {
      const expected = 1.5 * Math.cos(2 * Math.PI * 25 * baseSim.t[i]);
      const e = Math.abs(baseSim.message[i] - expected);
      if (e > maxErr) maxErr = e;
    }
    const pmErr = Math.abs(baseSim.metrics.measuredMessagePowerW - 1.125);
    const passed = maxErr < 1e-12 && pmErr < 1e-4;
    results.push({
      id: 'DSB-01',
      name: 'Sinusoidal message generation',
      category: 'Transmitter · Message',
      inputParams: 'Am = 1.5 V, fm = 25 Hz, φm = 0°, T = 0.16 s',
      theoretical: 'm(t) = 1.5cos(2π·25t); Pm = Am²/2 = 1.125 W',
      measured: `Pm = ${baseSim.metrics.measuredMessagePowerW.toFixed(4)} W, m(0) = ${baseSim.message[0].toFixed(4)} V`,
      errorDesc: `max|Δm| = ${maxErr.toExponential(1)} V, ΔPm = ${pmErr.toExponential(1)} W`,
      acceptanceCriteria: 'max|Δm(t)| < 1e-12 V, |Pm − 1.125| < 1e-4 W',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-02: DSB-SC transmitter output
  {
    let maxErr = 0;
    let peakTx = 0;
    for (let i = 0; i < baseSim.t.length; i++) {
      const expected = 2.0 * baseSim.message[i] * Math.cos(2 * Math.PI * 500 * baseSim.t[i]);
      const e = Math.abs(baseSim.transmitted[i] - expected);
      if (e > maxErr) maxErr = e;
      if (Math.abs(baseSim.transmitted[i]) > peakTx) peakTx = Math.abs(baseSim.transmitted[i]);
    }
    const passed = maxErr < 1e-12 && Math.abs(peakTx - 3.0) < 1e-4;
    results.push({
      id: 'DSB-02',
      name: 'DSB-SC transmitter output',
      category: 'Transmitter · Modulator',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V, fm = 25 Hz, fc = 500 Hz',
      theoretical: 's(t) = Ac·m(t)·cos(2π·500t); peak = 3.000 V',
      measured: `Peak |s(t)| = ${peakTx.toFixed(4)} V, s(0) = ${baseSim.transmitted[0].toFixed(4)} V`,
      errorDesc: `max|Δs| = ${maxErr.toExponential(1)} V`,
      acceptanceCriteria: 'max|s(t) − Ac·m(t)·cos(2πfct)| < 1e-12 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-03: Carrier suppression verification
  {
    const res = baseSim.metrics.residualCarrierV;
    const supp = baseSim.metrics.carrierSuppressionDb;
    const passed = res < 0.01 && supp > 45;
    results.push({
      id: 'DSB-03',
      name: 'Carrier suppression verification',
      category: 'Transmitter · Spectrum',
      inputParams: 'Zero-DC message, fc = 500 Hz, Hann window',
      theoretical: 'Residual carrier at fc ≈ 0 V (> 50 dB suppression)',
      measured: `|S(fc)| = ${res.toExponential(2)} V, suppression = ${supp.toFixed(1)} dB`,
      errorDesc: `Residual carrier = ${res.toExponential(2)} V`,
      acceptanceCriteria: 'Residual |S(fc)| < 0.01 V, suppression > 45 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-04: Upper and lower sideband generation
  {
    const expectedSb = (2.0 * 1.5) / 2; // 1.500 V
    const usbErr = Math.abs(baseSim.metrics.measuredUsbPeakV - expectedSb);
    const lsbErr = Math.abs(baseSim.metrics.measuredLsbPeakV - expectedSb);
    const passed = usbErr < 0.02 && lsbErr < 0.02;
    results.push({
      id: 'DSB-04',
      name: 'Upper and lower sideband generation',
      category: 'Transmitter · Spectrum',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V, fm = 25 Hz, fc = 500 Hz',
      theoretical: 'LSB at 475 Hz, USB at 525 Hz; amplitude = Ac·Am/2 = 1.500 V',
      measured: `LSB = ${baseSim.metrics.measuredLsbPeakV.toFixed(3)} V, USB = ${baseSim.metrics.measuredUsbPeakV.toFixed(3)} V`,
      errorDesc: `ΔLSB = ${lsbErr.toFixed(4)} V, ΔUSB = ${usbErr.toFixed(4)} V`,
      acceptanceCriteria: '|USB − 1.5| < 0.02 V, |LSB − 1.5| < 0.02 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-05: Theoretical bandwidth verification (2W)
  {
    const compSim = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      messageWaveform: 'composite',
      messageFrequency: 25,
      comp2Frequency: 60,
      durationSec: 0.25,
    });
    const bwErr = Math.abs(compSim.metrics.measuredBandwidthHz - 120);
    const passed = compSim.metrics.transmittedBandwidthHz === 120 && bwErr < 18;
    results.push({
      id: 'DSB-05',
      name: 'Theoretical bandwidth verification (2W)',
      category: 'Transmitter · Bandwidth',
      inputParams: 'Composite m(t): 25 Hz + 60 Hz (W = 60 Hz), fc = 500 Hz',
      theoretical: 'B_DSB = 2W = 120.0 Hz spanning [440, 560] Hz',
      measured: `2W = ${compSim.metrics.transmittedBandwidthHz.toFixed(1)} Hz, measured span = ${compSim.metrics.measuredBandwidthHz.toFixed(1)} Hz`,
      errorDesc: `ΔBW = ${bwErr.toFixed(1)} Hz`,
      acceptanceCriteria: 'B_DSB = 120.0 Hz, |B_meas − 120| < 18 Hz (window mainlobe)',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-06: Transmitted power verification
  {
    const pErr = Math.abs(baseSim.metrics.measuredTxPowerW - 2.25);
    const passed = pErr < 0.01;
    results.push({
      id: 'DSB-06',
      name: 'Transmitted power verification',
      category: 'Transmitter · Power',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V (Pm = 1.125 W)',
      theoretical: 'Ps = (Ac²/2)Pm = 2.250 W',
      measured: `Ps_meas = ${baseSim.metrics.measuredTxPowerW.toFixed(4)} W`,
      errorDesc: `ΔPs = ${pErr.toExponential(2)} W`,
      acceptanceCriteria: '|Ps_meas − 2.250| < 0.01 W',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-07: Perfect coherent demodulation
  {
    let maxLpfErr = 0;
    const skip = Math.round(baseSim.t.length * 0.08);
    for (let i = skip; i < baseSim.t.length - skip; i++) {
      const expectedLpf = 2.0 * baseSim.message[i]; // Ac * m(t)
      const e = Math.abs(baseSim.lpfOutput[i] - expectedLpf);
      if (e > maxLpfErr) maxLpfErr = e;
    }
    const passed = baseSim.metrics.correlation > 0.999 && baseSim.metrics.rmseV < 0.01;
    results.push({
      id: 'DSB-07',
      name: 'Perfect coherent demodulation',
      category: 'Receiver · Coherent',
      inputParams: 'φ = 0°, Δf = 0 Hz, g = 1.0, noise off',
      theoretical: 'm̂_lpf(t) = Ac·m(t) (3.000 V peak); normalized ρ = 1.000',
      measured: `ρ = ${baseSim.metrics.correlation.toFixed(5)}, RMSE = ${baseSim.metrics.rmseV.toExponential(2)} V`,
      errorDesc: `max|m̂_lpf − Ac·m| = ${maxLpfErr.toExponential(2)} V`,
      acceptanceCriteria: 'ρ > 0.999, normalized RMSE < 0.01 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-08: Receiver phase error at 20°
  {
    const sim20 = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      loPhaseErrorDeg: 20,
    });
    const expectedScale = Math.cos((20 * Math.PI) / 180);
    const skip = Math.round(sim20.t.length * 0.1);
    let num = 0;
    let den = 0;
    let sumSq = 0;
    let cnt = 0;
    for (let i = skip; i < sim20.t.length - skip; i++) {
      const refLpf = 2.0 * sim20.message[i]; // Ac * m(t)
      num += sim20.lpfOutput[i] * refLpf;
      den += refLpf * refLpf;
      const d = sim20.lpfOutput[i] - refLpf * expectedScale;
      sumSq += d * d;
      cnt++;
    }
    const measScale = num / den;
    const rmseLpf = Math.sqrt(sumSq / cnt);
    const scaleErr = Math.abs(measScale - expectedScale);
    const passed = scaleErr < 0.01 && rmseLpf < 0.02;
    results.push({
      id: 'DSB-08',
      name: 'Receiver phase error at 20°',
      category: 'Receiver · Phase Error',
      inputParams: 'φ = 20°, Δf = 0 Hz, Ac = 2.0 V, Am = 1.5 V',
      theoretical: 'm̂_lpf(t) = Ac·m(t)·cos(20°); scale = 0.9397 (2.819 V peak)',
      measured: `Measured scale = ${measScale.toFixed(4)}, RMSE vs Ac·m·cos(20°) = ${rmseLpf.toExponential(2)} V`,
      errorDesc: `Δscale = ${scaleErr.toExponential(2)}`,
      acceptanceCriteria: '|scale_meas − cos(20°)| < 0.01, RMSE vs Ac·m·cos(20°) < 0.02 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-09: Quadrature null at 90°
  {
    const sim90 = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      loPhaseErrorDeg: 90,
    });
    const skip = Math.round(sim90.t.length * 0.1);
    let maxRes = 0;
    for (let i = skip; i < sim90.t.length - skip; i++) {
      const a = Math.abs(sim90.recoveredMessage[i]);
      if (a > maxRes) maxRes = a;
    }
    const passed = maxRes < 0.01;
    results.push({
      id: 'DSB-09',
      name: 'Quadrature null at 90°',
      category: 'Receiver · Phase Error',
      inputParams: 'φ = 90°, Δf = 0 Hz',
      theoretical: 'cos(90°) = 0 → m̂(t) ≈ 0.000 V',
      measured: `Peak residual |m̂_norm| = ${maxRes.toExponential(2)} V`,
      errorDesc: `Residual = ${maxRes.toFixed(5)} V`,
      acceptanceCriteria: 'max |m̂_norm(t)| < 0.01 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-10: Receiver frequency offset
  {
    const simDf = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      loFreqOffsetHz: 10,
      durationSec: 0.2,
    });
    const skip = Math.round(simDf.t.length * 0.08);
    let sumSq = 0;
    let cnt = 0;
    let nullVal = Infinity;
    for (let i = skip; i < simDf.t.length - skip; i++) {
      const ti = simDf.t[i];
      const expected = 2.0 * simDf.message[i] * Math.cos(2 * Math.PI * 10 * ti);
      const d = simDf.lpfOutput[i] - expected;
      sumSq += d * d;
      cnt++;
      if (Math.abs(ti - 0.025) < 0.0005) {
        nullVal = Math.abs(simDf.recoveredMessage[i]);
      }
    }
    const rmseBeat = Math.sqrt(sumSq / cnt);
    const passed = rmseBeat < 0.03 && nullVal < 0.05;
    results.push({
      id: 'DSB-10',
      name: 'Receiver frequency offset',
      category: 'Receiver · Freq Error',
      inputParams: 'Δf = 10 Hz, φ = 0°, T = 0.20 s, fm = 25 Hz',
      theoretical: 'y(t) = Ac·m(t)·cos(2π·10t); 4 sign-reversal envelope nulls in 0.20 s',
      measured: `RMSE vs beating model = ${rmseBeat.toExponential(2)} V, |m̂(0.025 s)| = ${nullVal.toFixed(4)} V`,
      errorDesc: `RMSE = ${rmseBeat.toFixed(4)} V`,
      acceptanceCriteria: 'RMSE vs Ac·m(t)·cos(2π·10t) < 0.03 V, null at t = 0.025 s',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-11: Squaring-loop carrier recovery
  {
    const freqErr = Math.abs(baseSim.metrics.squaringRecoveredFreqHz - 500);
    // Check carrier correlation in middle steady window (allowing 0 or 180 deg sign ambiguity)
    const start = Math.round(baseSim.t.length * 0.25);
    const end = Math.round(baseSim.t.length * 0.75);
    let dot = 0;
    let normA = 0;
    let normB = 0;
    for (let i = start; i < end; i++) {
      const ref = Math.cos(2 * Math.PI * 500 * baseSim.t[i]);
      const rec = baseSim.squaringRecoveredCarrier[i];
      dot += ref * rec;
      normA += ref * ref;
      normB += rec * rec;
    }
    const absLockCorr = Math.abs(dot) / Math.sqrt(normA * normB);
    const passed = freqErr < 2.0 && absLockCorr > 0.98;
    results.push({
      id: 'DSB-11',
      name: 'Squaring-loop carrier recovery',
      category: 'Receiver · Carrier Sync',
      inputParams: 'fc = 500 Hz, r²(t) → BPF at 2fc (1000 Hz) → ÷2',
      theoretical: '2fc peak at 1000 Hz → recovered f = 500.0 Hz (0°/180° phase ambiguity)',
      measured: `f_rec = ${baseSim.metrics.squaringRecoveredFreqHz.toFixed(2)} Hz, |cos(Δθ)| = ${absLockCorr.toFixed(4)}`,
      errorDesc: `Δf = ${freqErr.toFixed(2)} Hz`,
      acceptanceCriteria: '|f_rec − 500| < 2.0 Hz, |cos(Δθ_0°/180°)| > 0.98',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-12: Costas-loop carrier recovery
  {
    const simCostas = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.2,
      costasInitPhaseDeg: 35,
      costasLoopGain: 1.5,
    });
    const rawErr = Math.abs(simCostas.metrics.costasFinalPhaseErrDeg);
    // Mod 180° ambiguity (0° or 180° is locked)
    const mod180Err = Math.min(rawErr, Math.abs(180 - rawErr));
    const passed = mod180Err < 10;
    results.push({
      id: 'DSB-12',
      name: 'Costas-loop carrier recovery',
      category: 'Receiver · Carrier Sync',
      inputParams: 'Initial VCO error = 35°, fc = 500 Hz, T = 0.20 s',
      theoretical: 'Phase error converges toward 0° (or ±180°) & Q-arm settles near 0',
      measured: `Final phase error = ${simCostas.metrics.costasFinalPhaseErrDeg.toFixed(2)}° (lock residual ${mod180Err.toFixed(2)}°)`,
      errorDesc: `|Δθ_lock| = ${mod180Err.toFixed(2)}°`,
      acceptanceCriteria: '|final phase error (mod 180°)| < 10°',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-13: Channel noise and SNR effects
  {
    const highSnr = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      noiseEnabled: true,
      channelGain: 0.5,
      channelSnrDb: 28,
      noiseSeed: 77,
    });
    const lowSnr = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      noiseEnabled: true,
      channelGain: 0.5,
      channelSnrDb: 6,
      noiseSeed: 77,
    });
    const snrDrop = highSnr.metrics.recoveredSnrDb - lowSnr.metrics.recoveredSnrDb;
    const passed =
      highSnr.metrics.correlation > 0.99 &&
      snrDrop > 15 &&
      lowSnr.metrics.mseV2 > highSnr.metrics.mseV2;
    results.push({
      id: 'DSB-13',
      name: 'Channel noise and SNR effects',
      category: 'Channel · AWGN',
      inputParams: 'Compare Channel SNR = 28 dB vs 6 dB (g = 0.5)',
      theoretical: '28 dB recovers cleanly (ρ > 0.99); 6 dB increases MSE & lowers SNR_out',
      measured: `28 dB → SNR_out=${highSnr.metrics.recoveredSnrDb.toFixed(1)} dB (ρ=${highSnr.metrics.correlation.toFixed(3)}); 6 dB → SNR_out=${lowSnr.metrics.recoveredSnrDb.toFixed(1)} dB`,
      errorDesc: `ΔSNR_out = ${snrDrop.toFixed(1)} dB, MSE(6 dB)=${lowSnr.metrics.mseV2.toFixed(4)} V²`,
      acceptanceCriteria: 'SNR_out(28 dB) > SNR_out(6 dB) + 15 dB, MSE(6 dB) > MSE(28 dB)',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-14: Original versus recovered signal comparison
  {
    const simComp = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      messageWaveform: 'composite',
      messageAmplitude: 1.2,
      messageFrequency: 25,
      comp2Amplitude: 0.8,
      comp2Frequency: 60,
      channelGain: 0.8,
      noiseEnabled: true,
      channelSnrDb: 35,
      lpfCutoffHz: 220,
    });
    const passed =
      simComp.metrics.correlation > 0.99 &&
      simComp.metrics.mseV2 < 0.01 &&
      simComp.metrics.recoveryAmplitudeErrorPct < 5;
    results.push({
      id: 'DSB-14',
      name: 'Original versus recovered signal comparison',
      category: 'End-to-End · Metrics',
      inputParams: 'Composite m(t) (25 Hz + 60 Hz), SNR = 35 dB, g = 0.8',
      theoretical: 'High correlation (ρ > 0.99), low MSE, small amplitude error',
      measured: `ρ = ${simComp.metrics.correlation.toFixed(4)}, MSE = ${simComp.metrics.mseV2.toExponential(2)} V², ΔAmp = ${simComp.metrics.recoveryAmplitudeErrorPct.toFixed(2)}%`,
      errorDesc: `RMSE = ${simComp.metrics.rmseV.toFixed(4)} V`,
      acceptanceCriteria: 'ρ > 0.99, MSE < 0.01 V², amplitude error < 5%',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-15: Audio channel selection & DSB-SC recovery
  const synthAudio = generateSyntheticStereoTestAudio(44100, 1.0);
  const audioIntLeft = extractAudioInterval(synthAudio, 'left', 0.15, 0.06, 2048);
  const audioIntRight = extractAudioInterval(synthAudio, 'right', 0.15, 0.06, 2048);
  {
    const simAudioL = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageAmplitude: 1.5,
      messageBandwidthHz: 1800,
      lpfCutoffHz: 2400,
      rawMessageSamples: audioIntLeft.rawSamples,
      rawMessageSampleRate: synthAudio.sampleRate,
    });
    const simAudioR = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageAmplitude: 1.5,
      messageBandwidthHz: 1800,
      lpfCutoffHz: 2400,
      rawMessageSamples: audioIntRight.rawSamples,
      rawMessageSampleRate: synthAudio.sampleRate,
    });
    let lrDiff = 0;
    for (let i = 0; i < Math.min(simAudioL.message.length, simAudioR.message.length); i++) {
      lrDiff += Math.abs(simAudioL.message[i] - simAudioR.message[i]);
    }
    lrDiff /= Math.max(1, simAudioL.message.length);

    const passed =
      simAudioL.metrics.correlation > 0.985 &&
      simAudioR.metrics.correlation > 0.985 &&
      simAudioL.metrics.carrierSuppressionDb > 30 &&
      lrDiff > 0.1;

    results.push({
      id: 'DSB-15',
      name: 'Audio channel selection & DSB-SC recovery',
      category: 'Media Input · Audio',
      inputParams: 'Stereo audio Left vs Right channel (ΔT = 0.06 s, W = 1800 Hz, fc = 8000 Hz)',
      theoretical: 'Distinct L/R channels modulate cleanly with suppressed carrier & ρ > 0.985',
      measured: `ρ_L=${simAudioL.metrics.correlation.toFixed(4)}, ρ_R=${simAudioR.metrics.correlation.toFixed(4)}, supp=${simAudioL.metrics.carrierSuppressionDb.toFixed(1)} dB`,
      errorDesc: `L/R mean |Δm| = ${lrDiff.toFixed(3)} V`,
      acceptanceCriteria: 'ρ > 0.985, carrier suppression > 30 dB, L/R channels distinct',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-16: End-to-end DSB-SC audio transmission & WAV metrics
  {
    const audioTx = simulateDsbScAudioPlayback(synthAudio.left, synthAudio.sampleRate, {
      carrierAmplitude: 2.0,
      carrierFrequency: 8000,
      messageBandwidthHz: 2500,
      channelGain: 0.85,
      noiseEnabled: false,
      channelSnrDb: 35,
      channelPhaseDisturbanceDeg: 0,
      loAmplitude: 1.0,
      loPhaseErrorDeg: 0,
      loFreqOffsetHz: 0,
      lpfCutoffHz: 2800,
      lpfOrder: 4,
      lpfType: 'fir-blackman',
      maxDurationSec: 1.0,
      noiseSeed: 42,
    });
    const passed =
      audioTx.originalAudio.length === audioTx.recoveredAudio.length &&
      audioTx.correlation > 0.98 &&
      audioTx.outputSnrDb > 18 &&
      audioTx.rmse < 0.1;

    results.push({
      id: 'DSB-16',
      name: 'End-to-end DSB-SC audio transmission & WAV metrics',
      category: 'Media Input · Audio',
      inputParams: '1.0 s audio clip, fc = 8000 Hz, W = 2500 Hz, coherent LPF',
      theoretical: 'High-fidelity coherent audio reconstruction with high SNR_out & low RMSE',
      measured: `ρ = ${audioTx.correlation.toFixed(4)}, SNR_out = ${audioTx.outputSnrDb.toFixed(1)} dB, RMSE = ${audioTx.rmse.toFixed(4)}`,
      errorDesc: `${audioTx.originalAudio.length} samples @ ${audioTx.sampleRate} Hz`,
      acceptanceCriteria: 'ρ > 0.98, SNR_out > 18 dB, RMSE < 0.10',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-17: Video scanline & temporal ROI signal extraction
  const synthVideo = generateSyntheticVideoFrames(80, 60, 12);
  {
    const rowScan = extractFrameScanline(synthVideo.frames[0], 'horizontal', 12, 'luminance', true);
    const colScan = extractFrameScanline(synthVideo.frames[0], 'vertical', 40, 'red', true);
    const temporalRoi = extractTemporalVideoSignal(synthVideo.frames, 40, 43, 3, 'luminance', true);

    const p2p = (arr: number[]) => Math.max(...arr) - Math.min(...arr);
    const rowP2p = p2p(rowScan.signal);
    const colP2p = p2p(colScan.signal);
    const roiP2p = p2p(temporalRoi.signal);
    const passed =
      rowScan.sampleCount === 80 &&
      colScan.sampleCount === 60 &&
      temporalRoi.sampleCount === 12 &&
      rowP2p > 0.5 &&
      colP2p > 0.3 &&
      roiP2p > 0.2;

    results.push({
      id: 'DSB-17',
      name: 'Video scanline & temporal ROI signal extraction',
      category: 'Media Input · Video',
      inputParams: '80×60×12 synthetic video; Row scan, Col scan, Temporal ROI (40,43)',
      theoretical: 'Valid 1D spatial scanlines and temporal ROI brightness trace across frames',
      measured: `Row p2p=${rowP2p.toFixed(2)}, Col p2p=${colP2p.toFixed(2)}, ROI p2p=${roiP2p.toFixed(2)}`,
      errorDesc: `${temporalRoi.roiBounds.pixelCount} px ROI across ${temporalRoi.sampleCount} frames`,
      acceptanceCriteria: 'Spatial p2p > 0.5, temporal ROI p2p > 0.2 across moving target',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-18: DSB-SC full-frame video reconstruction (Y & RGB)
  {
    const vidOpts = {
      carrierAmplitude: 1.5,
      carrierFrequency: 1200,
      messageBandwidthHz: 220,
      channelGain: 1.0,
      noiseEnabled: false,
      channelSnrDb: 35,
      channelPhaseDisturbanceDeg: 0,
      loAmplitude: 1.0,
      loPhaseErrorDeg: 0,
      loFreqOffsetHz: 0,
      lpfCutoffHz: 260,
      lpfOrder: 4,
      lpfType: 'fir-blackman' as const,
      scanDurationSec: 0.25,
      noiseSeed: 42,
    };
    const frameY = simulateDsbScVideoFrame(synthVideo.frames[2], 'luminance', vidOpts);
    const frameRgb = simulateDsbScVideoFrame(synthVideo.frames[2], 'rgb', vidOpts);

    const passed =
      frameY.psnrDb > 22 &&
      frameRgb.psnrDb > 22 &&
      frameY.correlation > 0.96 &&
      frameRgb.correlation > 0.96;

    results.push({
      id: 'DSB-18',
      name: 'DSB-SC full-frame video reconstruction (Y & RGB)',
      category: 'Media Input · Video',
      inputParams: '80×60 frame, fc = 1200 Hz, W = 220 Hz, coherent demodulation',
      theoretical: 'Reconstructed frame preserves spatial structure for Luminance and RGB',
      measured: `PSNR_Y=${frameY.psnrDb.toFixed(1)} dB (ρ=${frameY.correlation.toFixed(3)}), PSNR_RGB=${frameRgb.psnrDb.toFixed(1)} dB`,
      errorDesc: `MSE_Y=${frameY.mse.toFixed(4)}, MSE_RGB=${frameRgb.mse.toFixed(4)}`,
      acceptanceCriteria: 'PSNR_Y > 22 dB, PSNR_RGB > 22 dB, ρ > 0.96',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-19: Noise & quadrature null on audio/video signals
  {
    const cleanAudioSim = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageBandwidthHz: 1800,
      lpfCutoffHz: 2200,
      noiseEnabled: true,
      channelSnrDb: 30,
      noiseSeed: 101,
      rawMessageSamples: audioIntLeft.rawSamples,
      rawMessageSampleRate: synthAudio.sampleRate,
    });
    const noisyAudioSim = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageBandwidthHz: 1800,
      lpfCutoffHz: 2200,
      noiseEnabled: true,
      channelSnrDb: 6,
      noiseSeed: 101,
      rawMessageSamples: audioIntLeft.rawSamples,
      rawMessageSampleRate: synthAudio.sampleRate,
    });
    const quadNullSim = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageBandwidthHz: 1800,
      lpfCutoffHz: 2200,
      loPhaseErrorDeg: 90,
      rawMessageSamples: audioIntLeft.rawSamples,
      rawMessageSampleRate: synthAudio.sampleRate,
    });
    let maxQuad = 0;
    const skip = Math.round(quadNullSim.recoveredMessage.length * 0.08);
    for (let i = skip; i < quadNullSim.recoveredMessage.length - skip; i++) {
      const a = Math.abs(quadNullSim.recoveredMessage[i]);
      if (a > maxQuad) maxQuad = a;
    }
    const snrGap = cleanAudioSim.metrics.recoveredSnrDb - noisyAudioSim.metrics.recoveredSnrDb;
    const passed = snrGap > 12 && maxQuad < 0.03;

    results.push({
      id: 'DSB-19',
      name: 'Noise & quadrature null on audio/video signals',
      category: 'Media Input · Channel',
      inputParams: 'Audio segment under SNR = 30 dB vs 6 dB, plus φ_LO = 90° null test',
      theoretical: '6 dB AWGN degrades SNR_out by >12 dB; φ_LO = 90° causes cos(90°)=0 null',
      measured: `ΔSNR_out=${snrGap.toFixed(1)} dB, peak|m̂(90°)|=${maxQuad.toFixed(4)} V`,
      errorDesc: `SNR(30 dB)=${cleanAudioSim.metrics.recoveredSnrDb.toFixed(1)} vs SNR(6 dB)=${noisyAudioSim.metrics.recoveredSnrDb.toFixed(1)} dB`,
      acceptanceCriteria: 'SNR_out(30 dB) > SNR_out(6 dB) + 12 dB, max|m̂(φ=90°)| < 0.03 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-20: Input-source switching stability (Math ↔ Audio ↔ Video)
  {
    const vidScan = extractFrameScanline(synthVideo.frames[0], 'horizontal', 15, 'luminance', true);
    const rMath1 = simulateDsbSc(BASE_DSB_TEST_PARAMS);
    const rAudio = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageBandwidthHz: 1800,
      lpfCutoffHz: 2200,
      rawMessageSamples: audioIntLeft.rawSamples,
    });
    const rVideo = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.25,
      carrierFrequency: 1200,
      messageBandwidthHz: 220,
      lpfCutoffHz: 260,
      rawMessageSamples: Float64Array.from(vidScan.signal),
    });
    const rMath2 = simulateDsbSc(BASE_DSB_TEST_PARAMS);

    let maxDiff = 0;
    for (let i = 0; i < rMath1.recoveredMessage.length; i++) {
      const d = Math.abs(rMath1.recoveredMessage[i] - rMath2.recoveredMessage[i]);
      if (d > maxDiff) maxDiff = d;
    }
    const allFinite =
      Number.isFinite(rAudio.metrics.correlation) &&
      Number.isFinite(rVideo.metrics.correlation) &&
      Number.isFinite(rMath2.metrics.correlation);
    const passed = allFinite && maxDiff < 1e-12 && rVideo.metrics.correlation > 0.95;

    results.push({
      id: 'DSB-20',
      name: 'Input-source switching stability (Math ↔ Audio ↔ Video)',
      category: 'System · Stability',
      inputParams: 'Sequential runs across Math → Audio → Video → Math',
      theoretical: 'No NaN/state contamination across input-source switches',
      measured: `ρ_audio=${rAudio.metrics.correlation.toFixed(3)}, ρ_video=${rVideo.metrics.correlation.toFixed(3)}, ΔMath=${maxDiff.toExponential(1)}`,
      errorDesc: allFinite ? 'All pipeline metrics finite' : 'Non-finite metric detected',
      acceptanceCriteria: 'All metrics finite, Math baseline exact before & after switching',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-21: Extended Continuous-Time Signals (Sawtooth & Exponential)
  {
    const saw = generateCtMessageSamples(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'sawtooth', frequencyHz: 25, amplitude: 1.5 },
      10000,
      0.16
    );
    const exp = generateCtMessageSamples(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'exponential', expRate: -12, amplitude: 1.5 },
      10000,
      0.16
    );
    const simSaw = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      lpfCutoffHz: 220,
      rawMessageSamples: saw.samples,
      rawMessageSampleRate: 10000,
      messageBandwidthHz: saw.bandwidthHz,
    });
    const simExp = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      lpfCutoffHz: 220,
      rawMessageSamples: exp.samples,
      rawMessageSampleRate: 10000,
      messageBandwidthHz: exp.bandwidthHz,
    });
    const passed =
      simSaw.metrics.correlation > 0.96 &&
      simExp.metrics.correlation > 0.96 &&
      simSaw.metrics.carrierSuppressionDb > 30;
    results.push({
      id: 'DSB-21',
      name: 'Extended Continuous-Time Signals (Sawtooth & Exponential)',
      category: 'Media Input · CT Signals',
      inputParams: 'Sawtooth (25 Hz) & Causal Exponential (a=-12) via DSB-SC fc=500 Hz',
      theoretical: 'Coherent ρ > 0.96 & suppressed carrier (>30 dB) for arbitrary CT messages',
      measured: `ρ_saw=${simSaw.metrics.correlation.toFixed(4)}, ρ_exp=${simExp.metrics.correlation.toFixed(4)}, supp=${simSaw.metrics.carrierSuppressionDb.toFixed(1)} dB`,
      errorDesc: `MSE_saw=${simSaw.metrics.mseV2.toExponential(2)} V²`,
      acceptanceCriteria: 'ρ > 0.96 for sawtooth/exponential and carrier suppression > 30 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-22: DSB-SC Channel Mode (Ideal vs BW-Limited & Frequency-Selective)
  {
    const idealSim = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      channelMode: 'ideal',
      channelGain: 0.3,
      noiseEnabled: true,
      channelSnrDb: 4,
    });
    const bwNotchSim = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      messageWaveform: 'composite',
      messageFrequency: 25,
      comp2Frequency: 60,
      channelMode: 'impaired',
      channelGain: 1.0,
      noiseEnabled: false,
      channelBandwidthEnabled: true,
      channelBandwidthHz: 60,
      channelFreqSelectiveEnabled: true,
      channelFreqSelectiveTiltDb: -6,
      channelFreqSelectiveNotchDepthDb: 18,
    });
    const cleanComp = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      messageWaveform: 'composite',
      messageFrequency: 25,
      comp2Frequency: 60,
      channelMode: 'ideal',
    });

    const passed =
      idealSim.metrics.noisePowerW === 0 &&
      idealSim.metrics.channelSnrDb === Infinity &&
      idealSim.metrics.correlation > 0.999 &&
      bwNotchSim.metrics.channelEffectiveBandwidthHz === 60 &&
      bwNotchSim.metrics.receivedPowerW < cleanComp.metrics.receivedPowerW * 0.85;

    results.push({
      id: 'DSB-22',
      name: 'DSB-SC Channel Mode (Ideal vs BW-Limited & Frequency-Selective)',
      category: 'Communication Channel',
      inputParams: 'Ideal bypass vs 60 Hz BW limit & 18 dB multipath notch on DSB-SC',
      theoretical: 'Ideal noise=0, ρ>0.999; Narrow BW & notch attenuate sideband energy',
      measured: `Ideal ρ=${idealSim.metrics.correlation.toFixed(4)}, Clean Rx=${cleanComp.metrics.receivedPowerW.toFixed(3)} W → Impaired Rx=${bwNotchSim.metrics.receivedPowerW.toFixed(3)} W`,
      errorDesc: `BW=${bwNotchSim.metrics.channelEffectiveBandwidthHz} Hz`,
      acceptanceCriteria: 'Ideal SNR=∞ & ρ>0.999; Impaired BW/notch attenuates received power',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-23: DSB-SC Receiver AGC & Performance Error Waveform
  {
    const agcOn = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      channelMode: 'impaired',
      channelGain: 0.4,
      noiseEnabled: false,
      agcEnabled: true,
    });
    const agcOff = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      channelMode: 'impaired',
      channelGain: 0.4,
      noiseEnabled: false,
      agcEnabled: false,
    });
    const perfOn = computePerformanceComparison(agcOn.message, agcOn.recoveredMessage);
    const perfOff = computePerformanceComparison(agcOff.message, agcOff.recoveredMessage);
    const passed =
      perfOn.correlation > 0.999 &&
      perfOn.rmse < 0.02 &&
      perfOn.outputSnrDb > 28 &&
      perfOff.rmse > perfOn.rmse * 10;

    results.push({
      id: 'DSB-23',
      name: 'DSB-SC Receiver AGC & Performance Error Waveform',
      category: 'Receiver & Performance',
      inputParams: 'g = 0.40 channel gain with AGC On vs Off → e(t) = m̂(t) − m(t)',
      theoretical: 'AGC On recovers unity m(t) (ρ > 0.999, SNR_out > 28 dB); AGC Off leaves 0.4× gain',
      measured: `AGC On RMSE=${perfOn.rmse.toFixed(4)} V (SNR=${perfOn.outputSnrDb.toFixed(1)} dB) | AGC Off RMSE=${perfOff.rmse.toFixed(4)} V`,
      errorDesc: `MSE_on=${perfOn.mse.toExponential(2)} V²`,
      acceptanceCriteria: 'AGC On RMSE < 0.02 V & AGC Off RMSE > 10 × AGC On RMSE',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-24: Transmitter stage gains (Gm, Gc, Gmod, k_scale) & carrier suppression
  {
    const simGain = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      messageInputGain: 1.5,
      carrierInputGain: 1.2,
      productModulatorGain: 1.25,
      modulatorScalingFactor: 0.8,
    });
    const kTx = 1.5 * 1.2 * 1.25 * 0.8; // 1.80
    const expectedTxPow = 0.5 * Math.pow(kTx * 2.0, 2) * 1.125;
    let maxDiff = 0;
    for (let i = 0; i < simGain.transmitted.length; i++) {
      const exact = kTx * simGain.message[i] * simGain.carrier[i];
      maxDiff = Math.max(maxDiff, Math.abs(simGain.transmitted[i] - exact));
    }
    const powErr = Math.abs(simGain.metrics.measuredTxPowerW - expectedTxPow);
    const passed =
      maxDiff < 1e-11 &&
      powErr < 0.05 &&
      simGain.metrics.carrierSuppressionDb > 45;

    results.push({
      id: 'DSB-24',
      name: 'Transmitter stage gains (Gm, Gc, Gmod, k_scale) & carrier suppression',
      category: 'Transmitter · Gain Chain',
      inputParams: 'Gm = 1.5, Gc = 1.2, Gmod = 1.25, k_scale = 0.8 (K_tx = 1.80)',
      theoretical: `Ps = ${expectedTxPow.toFixed(3)} W, carrier suppressed > 45 dB`,
      measured: `Ps=${simGain.metrics.measuredTxPowerW.toFixed(3)} W, supp=${simGain.metrics.carrierSuppressionDb.toFixed(1)} dB`,
      errorDesc: `max|Δs|=${maxDiff.toExponential(2)} V, ΔPs=${powErr.toFixed(4)} W`,
      acceptanceCriteria: '|K_tx − 1.80| exact, |Ps_meas − Ps_th| < 0.05 W, carrier supp > 45 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-25: All 7 channel impairments (gain, AWGN, thermal kTB, impulse, NB, BW, drift)
  {
    const simImp = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      channelMode: 'impaired',
      channelGain: 0.75,
      noiseEnabled: true,
      channelSnrDb: 22,
      thermalNoiseEnabled: true,
      temperatureK: 290,
      noiseBandwidthHz: 500,
      thermalLoadOhms: 50,
      thermalPreampGainDb: 115,
      impulseNoiseEnabled: true,
      impulseAmplitude: 1.5,
      impulseRatePerSec: 25,
      impulseDurationMs: 2.0,
      narrowbandInterfererEnabled: true,
      narrowbandFreqHz: 540,
      narrowbandAmplitude: 0.45,
      channelBandwidthEnabled: true,
      channelBandwidthHz: 600,
      channelPhaseDisturbanceDeg: 30,
      channelFreqOffsetHz: 5,
    });
    const ch = simImp.channelDetail;
    const passed =
      ch.thermalNoisePowerW > 0 &&
      ch.awgnPowerW > 0 &&
      ch.impulsePowerW > 0 &&
      ch.interferencePowerW > 0 &&
      ch.effectiveBandwidthHz === 600 &&
      Number.isFinite(simImp.metrics.channelSnrDb);

    results.push({
      id: 'DSB-25',
      name: 'All 7 channel impairments (gain, AWGN, thermal kTB, impulse, NB, BW, drift)',
      category: 'Channel · 7 Impairments',
      inputParams: 'Combined thermal (290K), impulse (1.5V), NB interferer (540Hz), BW=600Hz, Δθ=30°',
      theoretical: 'All 7 noise/distortion sources contribute positive measurable power & degrade SNR',
      measured: `AWGN=${ch.awgnPowerW.toExponential(1)}W, Th=${ch.thermalNoisePowerW.toExponential(1)}W, Imp=${ch.impulsePowerW.toExponential(1)}W, NB=${ch.interferencePowerW.toExponential(1)}W`,
      errorDesc: `Channel SNR=${simImp.metrics.channelSnrDb.toFixed(2)} dB, BW=${ch.effectiveBandwidthHz} Hz`,
      acceptanceCriteria: 'thermal, impulse, NB power > 0, channel BW = 600 Hz, SNR_out finite',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-26: Costas Loop tracking under phase & frequency drift vs fixed Coherent LO
  {
    const simTrack = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.25,
      costasSimulationDurationSec: 0.25,
      channelMode: 'impaired',
      channelPhaseDisturbanceDeg: 45,
      channelFreqOffsetHz: 10,
      costasInitPhaseDeg: 20,
      costasLoopBandwidthHz: 18,
      costasDampingFactor: 0.85,
    });
    const d = simTrack.costasStage.diagnostics;
    const cohRho = simTrack.metrics.coherentComparison.correlation;
    const cosRho = simTrack.metrics.costasComparison.correlation;
    const passed =
      d.lockStatus === 'LOCKED' &&
      Math.abs(d.residualFreqErrHz) < 0.5 &&
      cosRho > 0.95 &&
      cosRho > cohRho + 0.3;

    results.push({
      id: 'DSB-26',
      name: 'Costas Loop tracking under phase & frequency drift vs fixed Coherent LO',
      category: 'Receiver · Costas Sync',
      inputParams: 'Δθ_ch = 45°, Δf_ch = 10 Hz, T = 0.25 s, fn = 18 Hz, ζ = 0.85',
      theoretical: 'Costas NCO locks to fc + 10 Hz (|Δf_res| < 0.5 Hz) while fixed LO suffers beating',
      measured: `Costas ${d.lockStatus}: f_est=${d.estimatedFreqHz.toFixed(2)} Hz, ρ_costas=${cosRho.toFixed(3)} vs ρ_coh=${cohRho.toFixed(3)}`,
      errorDesc: `Residual Δf=${d.residualFreqErrHz.toFixed(3)} Hz, phase mod 180=${d.phaseErrMod180Deg.toFixed(2)}°`,
      acceptanceCriteria: 'Costas LOCKED, |Δf_res| < 0.5 Hz, Costas ρ > 0.95 > Coherent ρ + 0.3',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-27: Costas Loop 0° vs 180° phase ambiguity equilibrium
  {
    const sim0 = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.2,
      costasSimulationDurationSec: 0.2,
      costasInitPhaseDeg: 35,
      costasLoopBandwidthHz: 14,
      costasDampingFactor: 0.85,
    });
    const sim180 = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.2,
      costasSimulationDurationSec: 0.2,
      costasInitPhaseDeg: 135,
      costasLoopBandwidthHz: 14,
      costasDampingFactor: 0.85,
    });
    const invCorr = computePerformanceComparison(
      sim180.costasStage.referenceMessage,
      Float64Array.from(sim180.costasRecoveredMessage, (v) => -v)
    ).correlation;

    const passed =
      sim0.metrics.costasPhasePolarityDeg === 0 &&
      sim180.metrics.costasPhasePolarityDeg === 180 &&
      sim0.metrics.costasComparison.correlation > 0.96 &&
      invCorr > 0.96;

    results.push({
      id: 'DSB-27',
      name: 'Costas Loop 0° vs 180° phase ambiguity equilibrium',
      category: 'Receiver · Phase Ambiguity',
      inputParams: 'Compare initial phase φ₀ = 35° (locks 0°) vs φ₀ = 135° (locks 180°)',
      theoretical: 'sin(2φe) produces 0° normal lock for |φ₀| < 90° and 180° inverted lock for |φ₀| > 90°',
      measured: `φ₀=35° → ${sim0.metrics.costasPhasePolarityDeg}° (ρ=${sim0.metrics.costasComparison.correlation.toFixed(3)}) | φ₀=135° → ${sim180.metrics.costasPhasePolarityDeg}° (ρ_inv=${invCorr.toFixed(3)})`,
      errorDesc: `Phase mod 180°: ${sim0.metrics.costasPhaseErrMod180Deg.toFixed(2)}° / ${sim180.metrics.costasPhaseErrMod180Deg.toFixed(2)}°`,
      acceptanceCriteria: 'φ₀=35° → polarity 0° (ρ > +0.96); φ₀=135° → polarity 180° (ρ_inv > 0.96)',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // DSB-28: Parallel Receiver Comparison metrics & delay diagnostics
  {
    const simCmp = simulateDsbSc({
      ...BASE_DSB_TEST_PARAMS,
      durationSec: 0.24,
      costasSimulationDurationSec: 0.24,
      channelMode: 'impaired',
      channelPhaseDisturbanceDeg: 35,
      channelFreqOffsetHz: 8,
      noiseEnabled: true,
      channelSnrDb: 26,
      costasInitPhaseDeg: 20,
      costasLoopBandwidthHz: 18,
    });
    const coh = simCmp.metrics.coherentComparison;
    const cos = simCmp.metrics.costasComparison;
    const allFinite =
      Number.isFinite(coh.mseV2) &&
      Number.isFinite(coh.rmseV) &&
      Number.isFinite(coh.correlation) &&
      Number.isFinite(coh.outputSnrDb) &&
      Number.isFinite(coh.peakAbsErrorV) &&
      Number.isFinite(coh.recoveryDelayMs) &&
      Number.isFinite(cos.mseV2) &&
      Number.isFinite(cos.rmseV) &&
      Number.isFinite(cos.correlation) &&
      Number.isFinite(cos.outputSnrDb) &&
      Number.isFinite(cos.peakAbsErrorV) &&
      Number.isFinite(cos.recoveryDelayMs);
    const passed = allFinite && cos.rmseV < coh.rmseV && cos.correlation > coh.correlation;

    results.push({
      id: 'DSB-28',
      name: 'Parallel Receiver Comparison metrics & delay diagnostics',
      category: 'Receiver · Comparison',
      inputParams: 'Parallel split at Δθ_ch = 35°, Δf_ch = 8 Hz, SNR = 26 dB',
      theoretical: 'Produces MSE, RMSE, ρ, SNR_out, peak err, and lag for both Coherent & Costas',
      measured: `Coh RMSE=${coh.rmseV.toFixed(3)} V (ρ=${coh.correlation.toFixed(3)}) | Costas RMSE=${cos.rmseV.toFixed(3)} V (ρ=${cos.correlation.toFixed(3)})`,
      errorDesc: `Delay Coh=${coh.recoveryDelayMs.toFixed(2)} ms, Costas=${cos.recoveryDelayMs.toFixed(2)} ms`,
      acceptanceCriteria: 'All Coherent & Costas comparison fields finite; Costas RMSE < Coherent RMSE',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  return results;
}
