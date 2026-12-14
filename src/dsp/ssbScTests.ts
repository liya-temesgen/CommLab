import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtMessageSamples,
} from './ctMessageAdapter';
import { computeHilbertTransform } from './hilbert';
import {
  extractAudioInterval,
  extractFrameScanline,
  extractTemporalVideoSignal,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
} from './mediaInputs';
import { computePerformanceComparison } from './performance';
import {
  simulateSsbSc,
  simulateSsbScAudioPlayback,
  simulateSsbScVideoFrame,
  type SsbScParams,
} from './ssbSc';
import type { LabTestReportRow } from './dsbScTests';

export const BASE_SSB_TEST_PARAMS: SsbScParams = {
  messageWaveform: 'sinusoid',
  messageAmplitude: 1.5,
  messageFrequency: 500,
  messagePhaseDeg: 0,
  comp2Amplitude: 1.0,
  comp2Frequency: 1500,
  comp2PhaseDeg: 0,
  durationSec: 0.04,
  carrierAmplitude: 2.0,
  carrierFrequency: 8000,
  carrierPhaseDeg: 0,
  method: 'phase-shift',
  sideband: 'USB',
  autoAlignFilter: true,
  bpfLowHz: 8050,
  bpfHighHz: 10500,
  bpfBandwidthHz: 2500,
  bpfTransitionHz: 350,
  phaseShiftErrorDeg: 0,
  channelGain: 1.0,
  noiseEnabled: false,
  channelSnrDb: 30,
  channelPhaseDisturbanceDeg: 0,
  noiseSeed: 42,
  loAmplitude: 1.0,
  loPhaseErrorDeg: 0,
  loFreqOffsetHz: 0,
  lpfCutoffHz: 4200,
  lpfOrder: 4,
  lpfType: 'fir-blackman',
  windowType: 'hann',
};

export function createNotTestedSsbReport(): LabTestReportRow[] {
  const specs: Array<{
    id: string;
    name: string;
    category: string;
    inputParams: string;
    theoretical: string;
    acceptanceCriteria: string;
  }> = [
    {
      id: 'SSB-01',
      name: 'Message signal generation',
      category: 'Transmitter · Message',
      inputParams: 'Am = 1.5 V, fm = 500 Hz, φm = 0°, T = 0.04 s',
      theoretical: 'm(t) = 1.5cos(2π·500t); Pm = 1.125 W',
      acceptanceCriteria: 'max|Δm(t)| < 1e-12 V, |Pm − 1.125| < 1e-4 W',
    },
    {
      id: 'SSB-02',
      name: 'DSB-SC intermediate signal generation',
      category: 'Transmitter · DSB Stage',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V, fm = 500 Hz, fc = 8000 Hz',
      theoretical: 's_DSB(t) = Ac·m(t)·cos(2π·8000t); both 7500 & 8500 Hz at 1.500 V',
      acceptanceCriteria: 'max|Δs_DSB| < 1e-12 V, |USB−1.5| < 0.02 V, |LSB−1.5| < 0.02 V',
    },
    {
      id: 'SSB-03',
      name: 'USB generation using filtering',
      category: 'Transmitter · Filtering',
      inputParams: 'Method = Filtering, Sideband = USB, fc = 8000 Hz, fm = 500 Hz',
      theoretical: '8500 Hz USB retained (1.500 V); 7500 Hz LSB suppressed (> 40 dB)',
      acceptanceCriteria: '|USB − 1.5| < 0.03 V, suppression > 40 dB',
    },
    {
      id: 'SSB-04',
      name: 'LSB generation using filtering',
      category: 'Transmitter · Filtering',
      inputParams: 'Method = Filtering, Sideband = LSB, fc = 8000 Hz, fm = 500 Hz',
      theoretical: '7500 Hz LSB retained (1.500 V); 8500 Hz USB suppressed (> 40 dB)',
      acceptanceCriteria: '|LSB − 1.5| < 0.03 V, suppression > 40 dB',
    },
    {
      id: 'SSB-05',
      name: 'USB generation using phase-shift method',
      category: 'Transmitter · Phase-Shift',
      inputParams: 'Method = Phase-Shift, Sideband = USB, φ_err = 0°',
      theoretical: 's_USB(t) = (Ac/2)[m(t)cos(ωct) − m̂(t)sin(ωct)] = 1.5cos(2π·8500t)',
      acceptanceCriteria: 'max|s_USB − 1.5cos(2π·8500t)| < 0.01 V, suppression > 50 dB',
    },
    {
      id: 'SSB-06',
      name: 'LSB generation using phase-shift method',
      category: 'Transmitter · Phase-Shift',
      inputParams: 'Method = Phase-Shift, Sideband = LSB, φ_err = 0°',
      theoretical: 's_LSB(t) = (Ac/2)[m(t)cos(ωct) + m̂(t)sin(ωct)] = 1.5cos(2π·7500t)',
      acceptanceCriteria: 'max|s_LSB − 1.5cos(2π·7500t)| < 0.01 V, suppression > 50 dB',
    },
    {
      id: 'SSB-07',
      name: 'Hilbert-transform output verification',
      category: 'Transmitter · Hilbert',
      inputParams: 'm(t) = 1.5cos(2π·500t), T = 0.04 s',
      theoretical: 'm̂(t) = H{m(t)} = 1.5sin(2π·500t)',
      acceptanceCriteria: 'max|m̂(t) − 1.5sin(2π·500t)| < 0.01 V',
    },
    {
      id: 'SSB-08',
      name: 'Sideband suppression verification',
      category: 'Transmitter · Phase Error',
      inputParams: 'Ideal φ_err = 0° vs inaccurate quadrature φ_err = 15°',
      theoretical: '0° cancels unwanted sideband (>50 dB); 15° leaks image at ~17.6 dB ratio',
      acceptanceCriteria: 'Suppression(0°) > 50 dB, 14 dB < Suppression(15°) < 21 dB',
    },
    {
      id: 'SSB-09',
      name: 'Theoretical bandwidth verification (W)',
      category: 'Transmitter · Bandwidth',
      inputParams: 'Composite m(t): 500 Hz + 1500 Hz (W = 1500 Hz)',
      theoretical: 'B_DSB = 2W = 3000 Hz, B_SSB = W = 1500 Hz (50.0% reduction)',
      acceptanceCriteria: 'B_SSB = 1500 Hz, B_DSB = 3000 Hz, reduction = 50.0%',
    },
    {
      id: 'SSB-10',
      name: 'SSB power verification',
      category: 'Transmitter · Power',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V (Pm = 1.125 W)',
      theoretical: 'P_DSB = (Ac²/2)Pm = 2.250 W, P_SSB = (Ac²/4)Pm = 1.125 W = ½ P_DSB',
      acceptanceCriteria: '|P_SSB_meas − 1.125| < 0.01 W, |P_SSB / P_DSB − 0.5| < 0.005',
    },
    {
      id: 'SSB-11',
      name: 'Perfect coherent demodulation',
      category: 'Receiver · Coherent',
      inputParams: 'USB & LSB, φ = 0°, Δf = 0 Hz, noise off',
      theoretical: 'm̂_lpf(t) = (Ac/2)m(t); normalized ρ > 0.999',
      acceptanceCriteria: 'ρ_USB > 0.999, ρ_LSB > 0.999, RMSE < 0.01 V',
    },
    {
      id: 'SSB-12',
      name: 'Receiver phase-error experiment',
      category: 'Receiver · Phase Error',
      inputParams: 'φ = 45° for USB and LSB (Ac = 2.0 V)',
      theoretical: 'USB: (Ac/2)[m cosφ + m̂ sinφ]; LSB: (Ac/2)[m cosφ − m̂ sinφ]',
      acceptanceCriteria: 'RMSE vs theoretical Hilbert mixture < 0.02 V for both USB & LSB',
    },
    {
      id: 'SSB-13',
      name: 'Receiver frequency-offset experiment',
      category: 'Receiver · Freq Error',
      inputParams: 'Composite 1000 Hz + 3000 Hz, fc = 15000 Hz, Δf = 50 Hz',
      theoretical: 'USB shifts to 950 Hz & 2950 Hz; LSB shifts to 1050 Hz & 3050 Hz',
      acceptanceCriteria: 'Measured output spectral peaks within ±10 Hz of exact shifted tones',
    },
    {
      id: 'SSB-14',
      name: 'Channel noise and SNR effects',
      category: 'Channel · AWGN',
      inputParams: 'Channel SNR = 28 dB vs 6 dB (g = 0.6)',
      theoretical: '28 dB recovers cleanly (ρ > 0.98); 6 dB raises MSE & drops SNR_out',
      acceptanceCriteria: 'SNR_out(28 dB) > SNR_out(6 dB) + 15 dB, MSE(6 dB) > MSE(28 dB)',
    },
    {
      id: 'SSB-15',
      name: 'Original versus recovered signal comparison',
      category: 'End-to-End · Metrics',
      inputParams: 'Composite m(t) (500 Hz + 1500 Hz), SNR = 35 dB, g = 0.8',
      theoretical: 'High correlation (ρ > 0.99) and low MSE',
      acceptanceCriteria: 'ρ > 0.99, MSE < 0.015 V²',
    },
    {
      id: 'SSB-16',
      name: 'Audio channel selection & SSB-SC USB/LSB recovery',
      category: 'Media Input · Audio',
      inputParams: 'Stereo audio Left (USB) & Right (LSB), ΔT = 0.06 s, fc = 8000 Hz, W = 1800 Hz',
      theoretical: 'Distinct L/R channels achieve high ρ and sideband suppression > 25 dB',
      acceptanceCriteria: 'ρ_USB > 0.98, ρ_LSB > 0.98, suppression > 25 dB',
    },
    {
      id: 'SSB-17',
      name: 'End-to-end SSB-SC audio transmission & WAV metrics',
      category: 'Media Input · Audio',
      inputParams: '1.0 s audio clip via Phase-Shift USB & Filtering LSB, fc = 8000 Hz',
      theoretical: 'Coherent SSB reconstruction preserves speech/tone fidelity for both methods',
      acceptanceCriteria: 'ρ > 0.97, SNR_out > 16 dB, RMSE < 0.12',
    },
    {
      id: 'SSB-18',
      name: 'Video scanline & temporal ROI signal extraction',
      category: 'Media Input · Video',
      inputParams: '80×60×12 synthetic video; Row scan, Col scan, Temporal ROI (40,43)',
      theoretical: 'Valid 1D spatial scanlines and temporal ROI trace across moving frames',
      acceptanceCriteria: 'Spatial p2p > 0.5, temporal ROI p2p > 0.2',
    },
    {
      id: 'SSB-19',
      name: 'SSB-SC video frame reconstruction (Filtering & Phase-Shift)',
      category: 'Media Input · Video',
      inputParams: '80×60 frame (Y & RGB), fc = 1500 Hz, W = 220 Hz, USB & LSB',
      theoretical: 'Both Filtering and Phase-Shift SSB reconstruct spatial frames accurately',
      acceptanceCriteria: 'PSNR > 21 dB and ρ > 0.95 for both Filtering & Phase-Shift',
    },
    {
      id: 'SSB-20',
      name: 'AWGN & LO frequency-offset distortion on media',
      category: 'Media Input · Channel',
      inputParams: 'Audio segment SNR = 30 dB vs 6 dB, plus Δf = 120 Hz LO offset',
      theoretical: '6 dB AWGN degrades SNR_out by >12 dB; Δf = 120 Hz distorts audio waveform',
      acceptanceCriteria: 'SNR_out(30 dB) > SNR_out(6 dB) + 12 dB, ρ(Δf=120 Hz) < 0.5',
    },
    {
      id: 'SSB-21',
      name: 'Input-source switching stability (Math ↔ Audio ↔ Video)',
      category: 'System · Stability',
      inputParams: 'Sequential runs across Math → Audio → Video → Math',
      theoretical: 'No NaN/state contamination across input-source switches',
      acceptanceCriteria: 'All metrics finite, Math baseline exact before & after switching',
    },
    {
      id: 'SSB-22',
      name: 'Extended Continuous-Time Signals (Sawtooth & Rect)',
      category: 'Media Input · CT Signals',
      inputParams: 'Sawtooth (400 Hz, USB) & Rect Pulse (12 ms, LSB) @ fc=8000 Hz',
      theoretical: 'Coherent ρ > 0.96 & sideband suppression > 22 dB for CT waveforms',
      acceptanceCriteria: 'ρ > 0.96 for sawtooth/rect and sideband suppression > 22 dB',
    },
    {
      id: 'SSB-23',
      name: 'SSB-SC Channel Mode (Ideal vs BW-Limited & Frequency-Selective)',
      category: 'Communication Channel',
      inputParams: 'Ideal bypass vs 1200 Hz BW limit & 18 dB multipath notch on composite SSB-USB',
      theoretical: 'Ideal noise=0, ρ>0.999; Narrow BW & notch attenuate USB received power',
      acceptanceCriteria: 'Ideal SNR=∞ & ρ>0.999; Impaired BW/notch attenuates received power',
    },
    {
      id: 'SSB-24',
      name: 'SSB-SC Receiver AGC & Performance Error Waveform',
      category: 'Receiver & Performance',
      inputParams: 'g = 0.50 channel gain with AGC On vs Off → e(t) = m̂(t) − m(t)',
      theoretical: 'AGC On recovers unity m(t) (ρ > 0.999, SNR_out > 28 dB); AGC Off leaves 0.5× gain',
      acceptanceCriteria: 'AGC On RMSE < 0.02 V & AGC Off RMSE > 10 × AGC On RMSE',
    },
    {
      id: 'SSB-25',
      name: 'TX Gain Staging (G_m, G_mod, G_out) & Power Scaling',
      category: 'Transmitter · Gain Staging',
      inputParams: 'G_m=1.5, G_mod=2.0, G_out=0.5 → K_tx=1.5 vs baseline K_tx=1.0',
      theoretical: 'P_SSB scales by K_tx² = 2.25× and coherent RX normalizes back to m(t)',
      acceptanceCriteria: '|P_ratio − 2.25| < 0.03 and ρ > 0.999',
    },
    {
      id: 'SSB-26',
      name: 'Selectable BPF Families (Blackman FIR, Butterworth, Chebyshev)',
      category: 'Transmitter · Filter Method',
      inputParams: 'Method=filtering, USB @ fc=8000 Hz, fm=500 Hz across 3 filter families',
      theoretical: 'All 3 BPF families achieve > 25 dB sideband suppression & ρ > 0.99',
      acceptanceCriteria: 'Supp > 25 dB and ρ > 0.99 for FIR, Butterworth & Chebyshev',
    },
    {
      id: 'SSB-27',
      name: 'FIR Hilbert Transformer vs. Analytic FFT Mode',
      category: 'Transmitter · Phase-Shift',
      inputParams: 'hilbertMode=fir-hilbert (255 taps vs 41 taps) on 500 Hz SSB-USB',
      theoretical: '255-tap FIR achieves > 35 dB suppression and outperforms 41-tap low-order FIR',
      acceptanceCriteria: '255-tap supp > 35 dB, ρ > 0.995 & supp(255) > supp(41)',
    },
    {
      id: 'SSB-28',
      name: 'Multi-Source Channel Impairments (Thermal, Impulse, Narrowband, Drift)',
      category: 'Communication Channel',
      inputParams: 'Thermal (290K) + Impulse + Narrowband (8400 Hz) + Δf_ch = 15 Hz',
      theoretical: 'All individual noise components > 0 W and total noise equals sum of components',
      acceptanceCriteria: 'P_th>0, P_imp>0, P_int>0 and channel SNR < clean',
    },
    {
      id: 'SSB-29',
      name: 'Coherent Receiver Gain Controls (G_mult, G_out, f_LO)',
      category: 'Receiver · Coherent',
      inputParams: 'G_mult=2.0, G_out=1.5 vs baseline G_out=1.0; f_LO = fc + 0',
      theoretical: 'Recovered amplitude scales by G_out = 1.5× while G_mult is normalized',
      acceptanceCriteria: '|RMS_ratio − 1.50| < 0.01 and ρ > 0.999',
    },
    {
      id: 'SSB-30',
      name: 'Blind Suppressed-Carrier Recovery under Drift (USB & LSB)',
      category: 'Receiver · Carrier Recovery',
      inputParams: 'Square SSB USB & LSB, Δθ_ch=−20°, Δf_ch=15 Hz, crInitPhase=20°, fn=22 Hz (no pilot)',
      theoretical: 'Blind FLL + 4th-order HOS achieves LOCKED on both USB & LSB with suppressed carrier',
      acceptanceCriteria: 'USB & LSB both LOCKED, |Δf_res| < 5 Hz, |φ_ss| < 12°, ρ > 0.95, fc_supp > 45 dB',
    },
    {
      id: 'SSB-31',
      name: '4-State Sync Distinction (LOCKED/TRACKING/ACQUIRING/UNLOCKED) & Blind Ambiguities',
      category: 'Receiver · Carrier Recovery',
      inputParams: 'Sinusoid (unobservable), Square 165° (polarity), Square 15ms transient, Δf=350Hz out-of-range',
      theoretical: 'Reports UNLOCKED/TRACKING/ACQUIRING honestly with explicit limitation notes instead of forcing lock',
      acceptanceCriteria: 'Sinusoid=UNLOCKED, 165°=TRACKING, 15ms=ACQUIRING, out-of-range=UNLOCKED',
    },
    {
      id: 'SSB-32',
      name: 'USB vs. LSB Comparative Parity & 50% Bandwidth Efficiency',
      category: 'Receiver · Comparison',
      inputParams: 'Equal TX/Channel/RX settings comparing USB vs LSB side-by-side',
      theoretical: 'Both USB and LSB achieve ρ > 0.999, > 60 dB suppression, B_SSB = 0.5 B_DSB',
      acceptanceCriteria: 'ρ_USB > 0.999, ρ_LSB > 0.999, |P_USB − P_LSB| < 0.01 W',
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

export function runSsbScTestSuite(): LabTestReportRow[] {
  const results: LabTestReportRow[] = [];

  const basePsUsb = simulateSsbSc(BASE_SSB_TEST_PARAMS);

  // SSB-01: Message signal generation
  {
    let maxErr = 0;
    for (let i = 0; i < basePsUsb.t.length; i++) {
      const expected = 1.5 * Math.cos(2 * Math.PI * 500 * basePsUsb.t[i]);
      const e = Math.abs(basePsUsb.message[i] - expected);
      if (e > maxErr) maxErr = e;
    }
    const pmErr = Math.abs(basePsUsb.metrics.measuredMessagePowerW - 1.125);
    const passed = maxErr < 1e-12 && pmErr < 1e-4;
    results.push({
      id: 'SSB-01',
      name: 'Message signal generation',
      category: 'Transmitter · Message',
      inputParams: 'Am = 1.5 V, fm = 500 Hz, φm = 0°, T = 0.04 s',
      theoretical: 'm(t) = 1.5cos(2π·500t); Pm = 1.125 W',
      measured: `Pm = ${basePsUsb.metrics.measuredMessagePowerW.toFixed(4)} W, m(0) = ${basePsUsb.message[0].toFixed(4)} V`,
      errorDesc: `max|Δm| = ${maxErr.toExponential(1)} V, ΔPm = ${pmErr.toExponential(1)} W`,
      acceptanceCriteria: 'max|Δm(t)| < 1e-12 V, |Pm − 1.125| < 1e-4 W',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-02: DSB-SC intermediate signal generation
  {
    let maxErr = 0;
    for (let i = 0; i < basePsUsb.t.length; i++) {
      const expected = 2.0 * basePsUsb.message[i] * Math.cos(2 * Math.PI * 8000 * basePsUsb.t[i]);
      const e = Math.abs(basePsUsb.dsbSignal[i] - expected);
      if (e > maxErr) maxErr = e;
    }
    const specDsb = basePsUsb.spectrumDsb;
    const usbIdx = specDsb.freqsSingle.findIndex((f) => Math.abs(f - 8500) < specDsb.df * 0.7);
    const lsbIdx = specDsb.freqsSingle.findIndex((f) => Math.abs(f - 7500) < specDsb.df * 0.7);
    const usbAmp = usbIdx >= 0 ? specDsb.ampSingle[usbIdx] : 0;
    const lsbAmp = lsbIdx >= 0 ? specDsb.ampSingle[lsbIdx] : 0;
    const passed = maxErr < 1e-12 && Math.abs(usbAmp - 1.5) < 0.02 && Math.abs(lsbAmp - 1.5) < 0.02;
    results.push({
      id: 'SSB-02',
      name: 'DSB-SC intermediate signal generation',
      category: 'Transmitter · DSB Stage',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V, fm = 500 Hz, fc = 8000 Hz',
      theoretical: 's_DSB(t) = Ac·m(t)·cos(2π·8000t); both 7500 & 8500 Hz at 1.500 V',
      measured: `LSB (7500 Hz) = ${lsbAmp.toFixed(3)} V, USB (8500 Hz) = ${usbAmp.toFixed(3)} V`,
      errorDesc: `max|Δs_DSB| = ${maxErr.toExponential(1)} V`,
      acceptanceCriteria: 'max|Δs_DSB| < 1e-12 V, |USB−1.5| < 0.02 V, |LSB−1.5| < 0.02 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-03: USB generation using filtering
  {
    const simUsbFilt = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      method: 'filtering',
      sideband: 'USB',
    });
    const usbErr = Math.abs(simUsbFilt.metrics.desiredSidebandPeakV - 1.5);
    const supp = simUsbFilt.metrics.sidebandSuppressionDb;
    const passed = usbErr < 0.03 && supp > 40;
    results.push({
      id: 'SSB-03',
      name: 'USB generation using filtering',
      category: 'Transmitter · Filtering',
      inputParams: 'Method = Filtering, Sideband = USB, fc = 8000 Hz, fm = 500 Hz',
      theoretical: '8500 Hz USB retained (1.500 V); 7500 Hz LSB suppressed (> 40 dB)',
      measured: `USB = ${simUsbFilt.metrics.desiredSidebandPeakV.toFixed(3)} V, LSB = ${simUsbFilt.metrics.suppressedSidebandPeakV.toExponential(2)} V (${supp.toFixed(1)} dB supp.)`,
      errorDesc: `ΔUSB = ${usbErr.toFixed(4)} V`,
      acceptanceCriteria: '|USB − 1.5| < 0.03 V, suppression > 40 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-04: LSB generation using filtering
  {
    const simLsbFilt = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      method: 'filtering',
      sideband: 'LSB',
    });
    const lsbErr = Math.abs(simLsbFilt.metrics.desiredSidebandPeakV - 1.5);
    const supp = simLsbFilt.metrics.sidebandSuppressionDb;
    const passed = lsbErr < 0.03 && supp > 40;
    results.push({
      id: 'SSB-04',
      name: 'LSB generation using filtering',
      category: 'Transmitter · Filtering',
      inputParams: 'Method = Filtering, Sideband = LSB, fc = 8000 Hz, fm = 500 Hz',
      theoretical: '7500 Hz LSB retained (1.500 V); 8500 Hz USB suppressed (> 40 dB)',
      measured: `LSB = ${simLsbFilt.metrics.desiredSidebandPeakV.toFixed(3)} V, USB = ${simLsbFilt.metrics.suppressedSidebandPeakV.toExponential(2)} V (${supp.toFixed(1)} dB supp.)`,
      errorDesc: `ΔLSB = ${lsbErr.toFixed(4)} V`,
      acceptanceCriteria: '|LSB − 1.5| < 0.03 V, suppression > 40 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-05: USB generation using phase-shift method
  {
    let maxErr = 0;
    for (let i = 0; i < basePsUsb.t.length; i++) {
      const expected = 1.5 * Math.cos(2 * Math.PI * 8500 * basePsUsb.t[i]);
      const e = Math.abs(basePsUsb.transmitted[i] - expected);
      if (e > maxErr) maxErr = e;
    }
    const passed = maxErr < 0.01 && basePsUsb.metrics.sidebandSuppressionDb > 50;
    results.push({
      id: 'SSB-05',
      name: 'USB generation using phase-shift method',
      category: 'Transmitter · Phase-Shift',
      inputParams: 'Method = Phase-Shift, Sideband = USB, φ_err = 0°',
      theoretical: 's_USB(t) = (Ac/2)[m(t)cos(ωct) − m̂(t)sin(ωct)] = 1.5cos(2π·8500t)',
      measured: `USB = ${basePsUsb.metrics.desiredSidebandPeakV.toFixed(3)} V, supp. = ${basePsUsb.metrics.sidebandSuppressionDb.toFixed(1)} dB`,
      errorDesc: `max|s_USB − 1.5cos(2π·8500t)| = ${maxErr.toExponential(2)} V`,
      acceptanceCriteria: 'max|s_USB − 1.5cos(2π·8500t)| < 0.01 V, suppression > 50 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-06: LSB generation using phase-shift method
  {
    const simPsLsb = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      method: 'phase-shift',
      sideband: 'LSB',
    });
    let maxErr = 0;
    for (let i = 0; i < simPsLsb.t.length; i++) {
      const expected = 1.5 * Math.cos(2 * Math.PI * 7500 * simPsLsb.t[i]);
      const e = Math.abs(simPsLsb.transmitted[i] - expected);
      if (e > maxErr) maxErr = e;
    }
    const passed = maxErr < 0.01 && simPsLsb.metrics.sidebandSuppressionDb > 50;
    results.push({
      id: 'SSB-06',
      name: 'LSB generation using phase-shift method',
      category: 'Transmitter · Phase-Shift',
      inputParams: 'Method = Phase-Shift, Sideband = LSB, φ_err = 0°',
      theoretical: 's_LSB(t) = (Ac/2)[m(t)cos(ωct) + m̂(t)sin(ωct)] = 1.5cos(2π·7500t)',
      measured: `LSB = ${simPsLsb.metrics.desiredSidebandPeakV.toFixed(3)} V, supp. = ${simPsLsb.metrics.sidebandSuppressionDb.toFixed(1)} dB`,
      errorDesc: `max|s_LSB − 1.5cos(2π·7500t)| = ${maxErr.toExponential(2)} V`,
      acceptanceCriteria: 'max|s_LSB − 1.5cos(2π·7500t)| < 0.01 V, suppression > 50 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-07: Hilbert-transform output verification
  {
    let maxErr = 0;
    for (let i = 0; i < basePsUsb.t.length; i++) {
      const expected = 1.5 * Math.sin(2 * Math.PI * 500 * basePsUsb.t[i]);
      const e = Math.abs(basePsUsb.hilbertMessage[i] - expected);
      if (e > maxErr) maxErr = e;
    }
    const passed = maxErr < 0.01;
    results.push({
      id: 'SSB-07',
      name: 'Hilbert-transform output verification',
      category: 'Transmitter · Hilbert',
      inputParams: 'm(t) = 1.5cos(2π·500t), T = 0.04 s',
      theoretical: 'm̂(t) = H{m(t)} = 1.5sin(2π·500t)',
      measured: `max |m̂(t) − 1.5sin(2π·500t)| = ${maxErr.toExponential(2)} V`,
      errorDesc: `max|Δm̂| = ${maxErr.toExponential(2)} V`,
      acceptanceCriteria: 'max|m̂(t) − 1.5sin(2π·500t)| < 0.01 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-08: Sideband suppression verification
  {
    const simErr15 = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      method: 'phase-shift',
      sideband: 'USB',
      phaseShiftErrorDeg: 15,
    });
    const suppIdeal = basePsUsb.metrics.sidebandSuppressionDb;
    const suppErr15 = simErr15.metrics.sidebandSuppressionDb;
    // Theoretical image rejection for 15 deg phase error = 20*log10(cot(7.5 deg)) ≈ 17.61 dB
    const passed = suppIdeal > 50 && suppErr15 > 14 && suppErr15 < 21;
    results.push({
      id: 'SSB-08',
      name: 'Sideband suppression verification',
      category: 'Transmitter · Phase Error',
      inputParams: 'Ideal φ_err = 0° vs inaccurate quadrature φ_err = 15°',
      theoretical: '0° cancels unwanted sideband (>50 dB); 15° leaks image at ~17.6 dB ratio',
      measured: `0° supp. = ${suppIdeal.toFixed(1)} dB; 15° supp. = ${suppErr15.toFixed(2)} dB`,
      errorDesc: `Δsupp vs 17.61 dB theory = ${Math.abs(suppErr15 - 17.61).toFixed(2)} dB`,
      acceptanceCriteria: 'Suppression(0°) > 50 dB, 14 dB < Suppression(15°) < 21 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-09: Theoretical bandwidth verification (W)
  {
    const simComp = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      messageWaveform: 'composite',
      messageFrequency: 500,
      comp2Frequency: 1500,
    });
    const passed =
      simComp.metrics.ssbBandwidthHz === 1500 &&
      simComp.metrics.dsbBandwidthHz === 3000 &&
      simComp.metrics.bandwidthReductionPct === 50;
    results.push({
      id: 'SSB-09',
      name: 'Theoretical bandwidth verification (W)',
      category: 'Transmitter · Bandwidth',
      inputParams: 'Composite m(t): 500 Hz + 1500 Hz (W = 1500 Hz)',
      theoretical: 'B_DSB = 2W = 3000 Hz, B_SSB = W = 1500 Hz (50.0% reduction)',
      measured: `B_DSB = ${simComp.metrics.dsbBandwidthHz} Hz, B_SSB = ${simComp.metrics.ssbBandwidthHz} Hz (${simComp.metrics.bandwidthReductionPct.toFixed(1)}% red.)`,
      errorDesc: `ΔBW = ${Math.abs(simComp.metrics.ssbBandwidthHz - 1500).toFixed(1)} Hz`,
      acceptanceCriteria: 'B_SSB = 1500 Hz, B_DSB = 3000 Hz, reduction = 50.0%',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-10: SSB power verification
  {
    const pErr = Math.abs(basePsUsb.metrics.measuredSsbPowerW - 1.125);
    const ratio = basePsUsb.metrics.measuredSsbPowerW / basePsUsb.metrics.theoreticalDsbPowerW;
    const ratioErr = Math.abs(ratio - 0.5);
    const passed = pErr < 0.01 && ratioErr < 0.005;
    results.push({
      id: 'SSB-10',
      name: 'SSB power verification',
      category: 'Transmitter · Power',
      inputParams: 'Am = 1.5 V, Ac = 2.0 V (Pm = 1.125 W)',
      theoretical: 'P_DSB = (Ac²/2)Pm = 2.250 W, P_SSB = (Ac²/4)Pm = 1.125 W = ½ P_DSB',
      measured: `P_SSB_meas = ${basePsUsb.metrics.measuredSsbPowerW.toFixed(4)} W, P_SSB / P_DSB = ${ratio.toFixed(4)}`,
      errorDesc: `ΔP_SSB = ${pErr.toExponential(2)} W, Δratio = ${ratioErr.toExponential(2)}`,
      acceptanceCriteria: '|P_SSB_meas − 1.125| < 0.01 W, |P_SSB / P_DSB − 0.5| < 0.005',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-11: Perfect coherent demodulation
  {
    const simLsb = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      sideband: 'LSB',
    });
    const passed =
      basePsUsb.metrics.correlation > 0.999 &&
      simLsb.metrics.correlation > 0.999 &&
      basePsUsb.metrics.rmseV < 0.01 &&
      simLsb.metrics.rmseV < 0.01;
    results.push({
      id: 'SSB-11',
      name: 'Perfect coherent demodulation',
      category: 'Receiver · Coherent',
      inputParams: 'USB & LSB, φ = 0°, Δf = 0 Hz, noise off',
      theoretical: 'm̂_lpf(t) = (Ac/2)m(t); normalized ρ > 0.999',
      measured: `USB ρ = ${basePsUsb.metrics.correlation.toFixed(5)} (RMSE=${basePsUsb.metrics.rmseV.toExponential(1)}), LSB ρ = ${simLsb.metrics.correlation.toFixed(5)}`,
      errorDesc: `max RMSE = ${Math.max(basePsUsb.metrics.rmseV, simLsb.metrics.rmseV).toExponential(2)} V`,
      acceptanceCriteria: 'ρ_USB > 0.999, ρ_LSB > 0.999, RMSE < 0.01 V',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-12: Receiver phase-error experiment
  {
    const simUsb45 = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      sideband: 'USB',
      loPhaseErrorDeg: 45,
    });
    const simLsb45 = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      sideband: 'LSB',
      loPhaseErrorDeg: 45,
    });
    const phiRad = (45 * Math.PI) / 180;
    const c = Math.cos(phiRad);
    const s = Math.sin(phiRad);

    const calcMixRmse = (sim: ReturnType<typeof simulateSsbSc>, sign: 1 | -1) => {
      const mHatRef = computeHilbertTransform(sim.message);
      const skip = Math.round(sim.t.length * 0.12);
      let sumSq = 0;
      let cnt = 0;
      for (let i = skip; i < sim.t.length - skip; i++) {
        const expectedLpf =
          0.5 * 2.0 * (sim.message[i] * c + sign * mHatRef[i] * s);
        const d = sim.lpfOutput[i] - expectedLpf;
        sumSq += d * d;
        cnt++;
      }
      return Math.sqrt(sumSq / cnt);
    };

    const rmseUsb = calcMixRmse(simUsb45, 1);
    const rmseLsb = calcMixRmse(simLsb45, -1);
    const passed = rmseUsb < 0.02 && rmseLsb < 0.02;
    results.push({
      id: 'SSB-12',
      name: 'Receiver phase-error experiment',
      category: 'Receiver · Phase Error',
      inputParams: 'φ = 45° for USB and LSB (Ac = 2.0 V)',
      theoretical: 'USB: (Ac/2)[m cosφ + m̂ sinφ]; LSB: (Ac/2)[m cosφ − m̂ sinφ]',
      measured: `USB RMSE vs (Ac/2)[m·cos45° + m̂·sin45°] = ${rmseUsb.toExponential(2)} V; LSB RMSE = ${rmseLsb.toExponential(2)} V`,
      errorDesc: `max RMSE = ${Math.max(rmseUsb, rmseLsb).toExponential(2)} V`,
      acceptanceCriteria: 'RMSE vs theoretical Hilbert mixture < 0.02 V for both USB & LSB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-13: Receiver frequency-offset experiment (Lecture 1000 Hz + 3000 Hz with 50 Hz offset)
  {
    const simUsbShift = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      messageWaveform: 'composite',
      messageAmplitude: 1.0,
      messageFrequency: 1000,
      comp2Amplitude: 1.0,
      comp2Frequency: 3000,
      carrierFrequency: 15000,
      durationSec: 0.08,
      method: 'phase-shift',
      sideband: 'USB',
      loFreqOffsetHz: 50,
      lpfCutoffHz: 5000,
    });
    const simLsbShift = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      messageWaveform: 'composite',
      messageAmplitude: 1.0,
      messageFrequency: 1000,
      comp2Amplitude: 1.0,
      comp2Frequency: 3000,
      carrierFrequency: 15000,
      durationSec: 0.08,
      method: 'phase-shift',
      sideband: 'LSB',
      loFreqOffsetHz: 50,
      lpfCutoffHz: 5000,
    });

    const findPeakNear = (sim: ReturnType<typeof simulateSsbSc>, targetHz: number) => {
      const sp = sim.spectrumRecovered;
      let bestF = 0;
      let bestA = -1;
      for (let k = 0; k < sp.freqsSingle.length; k++) {
        const f = sp.freqsSingle[k];
        if (Math.abs(f - targetHz) <= 60 && sp.ampSingle[k] > bestA) {
          bestA = sp.ampSingle[k];
          bestF = f;
        }
      }
      return bestF;
    };

    const u1 = findPeakNear(simUsbShift, 950);
    const u2 = findPeakNear(simUsbShift, 2950);
    const l1 = findPeakNear(simLsbShift, 1050);
    const l2 = findPeakNear(simLsbShift, 3050);
    const maxShiftErr = Math.max(
      Math.abs(u1 - 950),
      Math.abs(u2 - 2950),
      Math.abs(l1 - 1050),
      Math.abs(l2 - 3050)
    );
    const passed = maxShiftErr < 10;
    results.push({
      id: 'SSB-13',
      name: 'Receiver frequency-offset experiment',
      category: 'Receiver · Freq Error',
      inputParams: 'Composite 1000 Hz + 3000 Hz, fc = 15000 Hz, Δf = 50 Hz',
      theoretical: 'USB shifts to 950 Hz & 2950 Hz; LSB shifts to 1050 Hz & 3050 Hz',
      measured: `USB → ${u1.toFixed(1)} & ${u2.toFixed(1)} Hz; LSB → ${l1.toFixed(1)} & ${l2.toFixed(1)} Hz`,
      errorDesc: `max |Δf_shifted| = ${maxShiftErr.toFixed(2)} Hz`,
      acceptanceCriteria: 'Measured output spectral peaks within ±10 Hz of exact shifted tones',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-14: Channel noise and SNR effects
  {
    const highSnr = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      noiseEnabled: true,
      channelGain: 0.6,
      channelSnrDb: 28,
      noiseSeed: 99,
    });
    const lowSnr = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      noiseEnabled: true,
      channelGain: 0.6,
      channelSnrDb: 6,
      noiseSeed: 99,
    });
    const snrDrop = highSnr.metrics.recoveredSnrDb - lowSnr.metrics.recoveredSnrDb;
    const passed =
      highSnr.metrics.correlation > 0.98 &&
      snrDrop > 15 &&
      lowSnr.metrics.mseV2 > highSnr.metrics.mseV2;
    results.push({
      id: 'SSB-14',
      name: 'Channel noise and SNR effects',
      category: 'Channel · AWGN',
      inputParams: 'Channel SNR = 28 dB vs 6 dB (g = 0.6)',
      theoretical: '28 dB recovers cleanly (ρ > 0.98); 6 dB raises MSE & drops SNR_out',
      measured: `28 dB → SNR_out=${highSnr.metrics.recoveredSnrDb.toFixed(1)} dB (ρ=${highSnr.metrics.correlation.toFixed(3)}); 6 dB → SNR_out=${lowSnr.metrics.recoveredSnrDb.toFixed(1)} dB`,
      errorDesc: `ΔSNR_out = ${snrDrop.toFixed(1)} dB, MSE(6 dB)=${lowSnr.metrics.mseV2.toFixed(4)} V²`,
      acceptanceCriteria: 'SNR_out(28 dB) > SNR_out(6 dB) + 15 dB, MSE(6 dB) > MSE(28 dB)',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-15: Original versus recovered signal comparison
  {
    const simComp = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      messageWaveform: 'composite',
      messageFrequency: 500,
      comp2Frequency: 1500,
      channelGain: 0.8,
      noiseEnabled: true,
      channelSnrDb: 35,
    });
    const passed = simComp.metrics.correlation > 0.99 && simComp.metrics.mseV2 < 0.015;
    results.push({
      id: 'SSB-15',
      name: 'Original versus recovered signal comparison',
      category: 'End-to-End · Metrics',
      inputParams: 'Composite m(t) (500 Hz + 1500 Hz), SNR = 35 dB, g = 0.8',
      theoretical: 'High correlation (ρ > 0.99) and low MSE',
      measured: `ρ = ${simComp.metrics.correlation.toFixed(4)}, MSE = ${simComp.metrics.mseV2.toExponential(2)} V²`,
      errorDesc: `RMSE = ${simComp.metrics.rmseV.toFixed(4)} V`,
      acceptanceCriteria: 'ρ > 0.99, MSE < 0.015 V²',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-16: Audio channel selection & SSB-SC USB/LSB recovery
  const synthAudio = generateSyntheticStereoTestAudio(44100, 1.0);
  const audioIntLeft = extractAudioInterval(synthAudio, 'left', 0.15, 0.06, 2048);
  const audioIntRight = extractAudioInterval(synthAudio, 'right', 0.15, 0.06, 2048);
  {
    const simUsbL = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageAmplitude: 1.5,
      messageBandwidthHz: 1800,
      bpfBandwidthHz: 2200,
      lpfCutoffHz: 2400,
      sideband: 'USB',
      method: 'phase-shift',
      rawMessageSamples: audioIntLeft.rawSamples,
      rawMessageSampleRate: synthAudio.sampleRate,
    });
    const simLsbR = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageAmplitude: 1.5,
      messageBandwidthHz: 1800,
      bpfBandwidthHz: 2200,
      lpfCutoffHz: 2400,
      sideband: 'LSB',
      method: 'phase-shift',
      rawMessageSamples: audioIntRight.rawSamples,
      rawMessageSampleRate: synthAudio.sampleRate,
    });
    let lrDiff = 0;
    for (let i = 0; i < Math.min(simUsbL.message.length, simLsbR.message.length); i++) {
      lrDiff += Math.abs(simUsbL.message[i] - simLsbR.message[i]);
    }
    lrDiff /= Math.max(1, simUsbL.message.length);

    const passed =
      simUsbL.metrics.correlation > 0.98 &&
      simLsbR.metrics.correlation > 0.98 &&
      simUsbL.metrics.sidebandSuppressionDb > 25 &&
      simLsbR.metrics.sidebandSuppressionDb > 25 &&
      lrDiff > 0.1;

    results.push({
      id: 'SSB-16',
      name: 'Audio channel selection & SSB-SC USB/LSB recovery',
      category: 'Media Input · Audio',
      inputParams: 'Stereo audio Left (USB) & Right (LSB), ΔT = 0.06 s, fc = 8000 Hz, W = 1800 Hz',
      theoretical: 'Distinct L/R channels achieve high ρ and sideband suppression > 25 dB',
      measured: `ρ_USB=${simUsbL.metrics.correlation.toFixed(4)} (${simUsbL.metrics.sidebandSuppressionDb.toFixed(1)} dB), ρ_LSB=${simLsbR.metrics.correlation.toFixed(4)}`,
      errorDesc: `L/R mean |Δm| = ${lrDiff.toFixed(3)} V`,
      acceptanceCriteria: 'ρ_USB > 0.98, ρ_LSB > 0.98, suppression > 25 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-17: End-to-end SSB-SC audio transmission & WAV metrics
  {
    const txPs = simulateSsbScAudioPlayback(synthAudio.left, synthAudio.sampleRate, {
      carrierAmplitude: 2.0,
      carrierFrequency: 8000,
      messageBandwidthHz: 2500,
      sideband: 'USB',
      method: 'phase-shift',
      phaseShiftErrorDeg: 0,
      bpfTransitionHz: 350,
      channelGain: 0.9,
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
    const txFilt = simulateSsbScAudioPlayback(synthAudio.right, synthAudio.sampleRate, {
      carrierAmplitude: 2.0,
      carrierFrequency: 8000,
      messageBandwidthHz: 2500,
      sideband: 'LSB',
      method: 'filtering',
      phaseShiftErrorDeg: 0,
      bpfTransitionHz: 250,
      channelGain: 0.9,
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
      txPs.correlation > 0.97 &&
      txFilt.correlation > 0.97 &&
      txPs.outputSnrDb > 16 &&
      txFilt.outputSnrDb > 16 &&
      txPs.rmse < 0.12 &&
      txFilt.rmse < 0.12;

    results.push({
      id: 'SSB-17',
      name: 'End-to-end SSB-SC audio transmission & WAV metrics',
      category: 'Media Input · Audio',
      inputParams: '1.0 s audio clip via Phase-Shift USB & Filtering LSB, fc = 8000 Hz',
      theoretical: 'Coherent SSB reconstruction preserves speech/tone fidelity for both methods',
      measured: `PS-USB ρ=${txPs.correlation.toFixed(4)} (${txPs.outputSnrDb.toFixed(1)} dB); Filt-LSB ρ=${txFilt.correlation.toFixed(4)} (${txFilt.outputSnrDb.toFixed(1)} dB)`,
      errorDesc: `RMSE_PS=${txPs.rmse.toFixed(4)}, RMSE_Filt=${txFilt.rmse.toFixed(4)}`,
      acceptanceCriteria: 'ρ > 0.97, SNR_out > 16 dB, RMSE < 0.12',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-18: Video scanline & temporal ROI signal extraction
  const synthVideo = generateSyntheticVideoFrames(80, 60, 12);
  {
    const rowScan = extractFrameScanline(synthVideo.frames[0], 'horizontal', 12, 'luminance', true);
    const colScan = extractFrameScanline(synthVideo.frames[0], 'vertical', 40, 'blue', true);
    const temporalRoi = extractTemporalVideoSignal(synthVideo.frames, 40, 43, 3, 'luminance', true);
    const p2p = (arr: number[]) => Math.max(...arr) - Math.min(...arr);
    const rowP2p = p2p(rowScan.signal);
    const roiP2p = p2p(temporalRoi.signal);
    const passed =
      rowScan.sampleCount === 80 &&
      colScan.sampleCount === 60 &&
      temporalRoi.sampleCount === 12 &&
      rowP2p > 0.5 &&
      roiP2p > 0.2;

    results.push({
      id: 'SSB-18',
      name: 'Video scanline & temporal ROI signal extraction',
      category: 'Media Input · Video',
      inputParams: '80×60×12 synthetic video; Row scan, Col scan, Temporal ROI (40,43)',
      theoretical: 'Valid 1D spatial scanlines and temporal ROI trace across moving frames',
      measured: `Row p2p=${rowP2p.toFixed(2)}, Col samples=${colScan.sampleCount}, ROI p2p=${roiP2p.toFixed(2)}`,
      errorDesc: `${temporalRoi.roiBounds.pixelCount} px ROI across ${temporalRoi.sampleCount} frames`,
      acceptanceCriteria: 'Spatial p2p > 0.5, temporal ROI p2p > 0.2',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-19: SSB-SC video frame reconstruction (Filtering & Phase-Shift)
  {
    const baseVidOpts = {
      carrierAmplitude: 1.5,
      carrierFrequency: 1500,
      messageBandwidthHz: 220,
      phaseShiftErrorDeg: 0,
      bpfTransitionHz: 60,
      channelGain: 1.0,
      noiseEnabled: false,
      channelSnrDb: 35,
      channelPhaseDisturbanceDeg: 0,
      loAmplitude: 1.0,
      loPhaseErrorDeg: 0,
      loFreqOffsetHz: 0,
      lpfCutoffHz: 280,
      lpfOrder: 4,
      lpfType: 'fir-blackman' as const,
      scanDurationSec: 0.25,
      noiseSeed: 42,
    };
    const framePsY = simulateSsbScVideoFrame(synthVideo.frames[2], 'luminance', {
      ...baseVidOpts,
      sideband: 'USB',
      method: 'phase-shift',
    });
    const frameFiltRgb = simulateSsbScVideoFrame(synthVideo.frames[2], 'rgb', {
      ...baseVidOpts,
      sideband: 'LSB',
      method: 'filtering',
    });
    const passed =
      framePsY.psnrDb > 21 &&
      frameFiltRgb.psnrDb > 21 &&
      framePsY.correlation > 0.95 &&
      frameFiltRgb.correlation > 0.95;

    results.push({
      id: 'SSB-19',
      name: 'SSB-SC video frame reconstruction (Filtering & Phase-Shift)',
      category: 'Media Input · Video',
      inputParams: '80×60 frame (Y & RGB), fc = 1500 Hz, W = 220 Hz, USB & LSB',
      theoretical: 'Both Filtering and Phase-Shift SSB reconstruct spatial frames accurately',
      measured: `PS-Y PSNR=${framePsY.psnrDb.toFixed(1)} dB (ρ=${framePsY.correlation.toFixed(3)}), Filt-RGB PSNR=${frameFiltRgb.psnrDb.toFixed(1)} dB`,
      errorDesc: `MSE_PS=${framePsY.mse.toFixed(4)}, MSE_Filt=${frameFiltRgb.mse.toFixed(4)}`,
      acceptanceCriteria: 'PSNR > 21 dB and ρ > 0.95 for both Filtering & Phase-Shift',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-20: AWGN & LO frequency-offset distortion on media
  {
    const cleanAudio = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageBandwidthHz: 1800,
      bpfBandwidthHz: 2200,
      lpfCutoffHz: 2400,
      noiseEnabled: true,
      channelSnrDb: 30,
      noiseSeed: 105,
      rawMessageSamples: audioIntLeft.rawSamples,
      rawMessageSampleRate: synthAudio.sampleRate,
    });
    const noisyAudio = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageBandwidthHz: 1800,
      bpfBandwidthHz: 2200,
      lpfCutoffHz: 2400,
      noiseEnabled: true,
      channelSnrDb: 6,
      noiseSeed: 105,
      rawMessageSamples: audioIntLeft.rawSamples,
      rawMessageSampleRate: synthAudio.sampleRate,
    });
    const shiftedAudio = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageBandwidthHz: 1800,
      bpfBandwidthHz: 2200,
      lpfCutoffHz: 2400,
      loFreqOffsetHz: 120,
      rawMessageSamples: audioIntLeft.rawSamples,
      rawMessageSampleRate: synthAudio.sampleRate,
    });

    const snrGap = cleanAudio.metrics.recoveredSnrDb - noisyAudio.metrics.recoveredSnrDb;
    const passed = snrGap > 12 && Math.abs(shiftedAudio.metrics.correlation) < 0.5;

    results.push({
      id: 'SSB-20',
      name: 'AWGN & LO frequency-offset distortion on media',
      category: 'Media Input · Channel',
      inputParams: 'Audio segment SNR = 30 dB vs 6 dB, plus Δf = 120 Hz LO offset',
      theoretical: '6 dB AWGN degrades SNR_out by >12 dB; Δf = 120 Hz distorts audio waveform',
      measured: `ΔSNR_out=${snrGap.toFixed(1)} dB, ρ(Δf=120 Hz)=${shiftedAudio.metrics.correlation.toFixed(3)}`,
      errorDesc: `SNR(30 dB)=${cleanAudio.metrics.recoveredSnrDb.toFixed(1)} vs SNR(6 dB)=${noisyAudio.metrics.recoveredSnrDb.toFixed(1)} dB`,
      acceptanceCriteria: 'SNR_out(30 dB) > SNR_out(6 dB) + 12 dB, ρ(Δf=120 Hz) < 0.5',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-21: Input-source switching stability (Math ↔ Audio ↔ Video)
  {
    const vidScan = extractFrameScanline(synthVideo.frames[0], 'horizontal', 15, 'luminance', true);
    const rMath1 = simulateSsbSc(BASE_SSB_TEST_PARAMS);
    const rAudio = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      durationSec: 0.06,
      carrierFrequency: 8000,
      messageBandwidthHz: 1800,
      bpfBandwidthHz: 2200,
      lpfCutoffHz: 2400,
      rawMessageSamples: audioIntLeft.rawSamples,
    });
    const rVideo = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      durationSec: 0.25,
      carrierFrequency: 1500,
      messageBandwidthHz: 220,
      bpfBandwidthHz: 280,
      lpfCutoffHz: 280,
      rawMessageSamples: Float64Array.from(vidScan.signal),
    });
    const rMath2 = simulateSsbSc(BASE_SSB_TEST_PARAMS);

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
      id: 'SSB-21',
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

  // SSB-22: Extended Continuous-Time Signals (Sawtooth & Rect)
  {
    const saw = generateCtMessageSamples(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'sawtooth', frequencyHz: 400, amplitude: 1.5 },
      48000,
      0.04
    );
    const rect = generateCtMessageSamples(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'rect', pulseWidthSec: 0.012, amplitude: 1.5 },
      48000,
      0.04
    );
    const simSaw = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      method: 'phase-shift',
      sideband: 'USB',
      lpfCutoffHz: 3200,
      rawMessageSamples: saw.samples,
      rawMessageSampleRate: 48000,
      messageBandwidthHz: saw.bandwidthHz,
    });
    const simRect = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      method: 'phase-shift',
      sideband: 'LSB',
      lpfCutoffHz: 3200,
      rawMessageSamples: rect.samples,
      rawMessageSampleRate: 48000,
      messageBandwidthHz: rect.bandwidthHz,
    });
    const passed =
      simSaw.metrics.correlation > 0.96 &&
      simRect.metrics.correlation > 0.96 &&
      simSaw.metrics.sidebandSuppressionDb > 22;

    results.push({
      id: 'SSB-22',
      name: 'Extended Continuous-Time Signals (Sawtooth & Rect Pulse)',
      category: 'Media Input · CT Signals',
      inputParams: 'Sawtooth (400 Hz, USB) & Rect Pulse (12 ms, LSB) @ fc=8000 Hz',
      theoretical: 'Coherent ρ > 0.96 & sideband suppression > 22 dB for CT waveforms',
      measured: `ρ_saw=${simSaw.metrics.correlation.toFixed(4)} (${simSaw.metrics.sidebandSuppressionDb.toFixed(1)} dB), ρ_rect=${simRect.metrics.correlation.toFixed(4)}`,
      errorDesc: `MSE_saw=${simSaw.metrics.mseV2.toExponential(2)} V²`,
      acceptanceCriteria: 'ρ > 0.96 for sawtooth/rect and sideband suppression > 22 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-23: SSB-SC Channel Mode (Ideal vs BW-Limited & Frequency-Selective)
  {
    const idealSim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      channelMode: 'ideal',
      channelGain: 0.35,
      noiseEnabled: true,
      channelSnrDb: 4,
    });
    const cleanComp = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      messageWaveform: 'composite',
      messageFrequency: 500,
      comp2Frequency: 1500,
      channelMode: 'ideal',
    });
    const bwNotchSim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      messageWaveform: 'composite',
      messageFrequency: 500,
      comp2Frequency: 1500,
      channelMode: 'impaired',
      channelGain: 1.0,
      noiseEnabled: false,
      channelBandwidthEnabled: true,
      channelBandwidthHz: 700,
      channelFreqSelectiveEnabled: true,
      channelFreqSelectiveTiltDb: 0,
      channelFreqSelectiveNotchDepthDb: 18,
    });
    const passed =
      idealSim.metrics.noisePowerW === 0 &&
      idealSim.metrics.channelSnrDb === Infinity &&
      idealSim.metrics.correlation > 0.999 &&
      bwNotchSim.metrics.channelEffectiveBandwidthHz === 700 &&
      bwNotchSim.metrics.receivedPowerW < cleanComp.metrics.receivedPowerW * 0.8;

    results.push({
      id: 'SSB-23',
      name: 'SSB-SC Channel Mode (Ideal vs BW-Limited & Frequency-Selective)',
      category: 'Communication Channel',
      inputParams: 'Ideal bypass vs 700 Hz BW limit & 18 dB multipath notch on composite SSB-USB',
      theoretical: 'Ideal noise=0, ρ>0.999; Narrow BW & notch attenuate USB received power',
      measured: `Ideal ρ=${idealSim.metrics.correlation.toFixed(4)}, Clean Rx=${cleanComp.metrics.receivedPowerW.toFixed(3)} W → Impaired Rx=${bwNotchSim.metrics.receivedPowerW.toFixed(3)} W`,
      errorDesc: `BW=${bwNotchSim.metrics.channelEffectiveBandwidthHz} Hz`,
      acceptanceCriteria: 'Ideal SNR=∞ & ρ>0.999; Impaired BW/notch attenuates received power',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-24: SSB-SC Receiver AGC & Performance Error Waveform
  {
    const agcOn = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      channelMode: 'impaired',
      channelGain: 0.5,
      noiseEnabled: false,
      agcEnabled: true,
    });
    const agcOff = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      channelMode: 'impaired',
      channelGain: 0.5,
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
      id: 'SSB-24',
      name: 'SSB-SC Receiver AGC & Performance Error Waveform',
      category: 'Receiver & Performance',
      inputParams: 'g = 0.50 channel gain with AGC On vs Off → e(t) = m̂(t) − m(t)',
      theoretical: 'AGC On recovers unity m(t) (ρ > 0.999, SNR_out > 28 dB); AGC Off leaves 0.5× gain',
      measured: `AGC On RMSE=${perfOn.rmse.toFixed(4)} V (SNR=${perfOn.outputSnrDb.toFixed(1)} dB) | AGC Off RMSE=${perfOff.rmse.toFixed(4)} V`,
      errorDesc: `MSE_on=${perfOn.mse.toExponential(2)} V²`,
      acceptanceCriteria: 'AGC On RMSE < 0.02 V & AGC Off RMSE > 10 × AGC On RMSE',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-25: TX Gain Staging (Gm, Gmod, Gout)
  {
    const gained = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      messageInputGain: 1.5,
      productModulatorGain: 2.0,
      outputGain: 0.5,
    });
    const ratio = gained.metrics.measuredSsbPowerW / Math.max(1e-12, basePsUsb.metrics.measuredSsbPowerW);
    const passed = Math.abs(ratio - 2.25) < 0.03 && gained.metrics.correlation > 0.999;
    results.push({
      id: 'SSB-25',
      name: 'TX Gain Staging (G_m, G_mod, G_out) & Power Scaling',
      category: 'Transmitter · Gain Staging',
      inputParams: 'G_m=1.5, G_mod=2.0, G_out=0.5 → K_tx=1.5 vs baseline K_tx=1.0',
      theoretical: 'P_SSB scales by K_tx² = 2.25× and coherent RX normalizes back to m(t)',
      measured: `P_ratio=${ratio.toFixed(4)}, ρ=${gained.metrics.correlation.toFixed(5)}`,
      errorDesc: `Δratio=${Math.abs(ratio - 2.25).toExponential(2)}`,
      acceptanceCriteria: '|P_ratio − 2.25| < 0.03 and ρ > 0.999',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-26: Selectable BPF Families (FIR Blackman, Butterworth, Chebyshev)
  {
    const firSim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      method: 'filtering',
      bpfType: 'fir-blackman',
      bpfTransitionHz: 250,
    });
    const bwSim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      method: 'filtering',
      bpfType: 'butterworth',
      bpfOrder: 6,
    });
    const chebSim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      method: 'filtering',
      bpfType: 'chebyshev',
      bpfOrder: 6,
    });
    const passed =
      firSim.metrics.sidebandSuppressionDb > 25 &&
      bwSim.metrics.sidebandSuppressionDb > 25 &&
      chebSim.metrics.sidebandSuppressionDb > 25 &&
      firSim.metrics.correlation > 0.99 &&
      bwSim.metrics.correlation > 0.99 &&
      chebSim.metrics.correlation > 0.99;
    results.push({
      id: 'SSB-26',
      name: 'Selectable BPF Families (Blackman FIR, Butterworth, Chebyshev)',
      category: 'Transmitter · Filter Method',
      inputParams: 'Method=filtering, USB @ fc=8000 Hz, fm=500 Hz across 3 filter families',
      theoretical: 'All 3 BPF families achieve > 25 dB sideband suppression & ρ > 0.99',
      measured: `FIR=${firSim.metrics.sidebandSuppressionDb.toFixed(1)} dB, Butter=${bwSim.metrics.sidebandSuppressionDb.toFixed(1)} dB, Cheb=${chebSim.metrics.sidebandSuppressionDb.toFixed(1)} dB`,
      errorDesc: `ρ_min=${Math.min(firSim.metrics.correlation, bwSim.metrics.correlation, chebSim.metrics.correlation).toFixed(4)}`,
      acceptanceCriteria: 'Supp > 25 dB and ρ > 0.99 for FIR, Butterworth & Chebyshev',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-27: FIR Hilbert Transformer vs Analytic FFT
  {
    const fir255 = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      method: 'phase-shift',
      hilbertMode: 'fir-hilbert',
      hilbertOrder: 255,
    });
    const fir41 = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      method: 'phase-shift',
      hilbertMode: 'fir-hilbert',
      hilbertOrder: 41,
    });
    const passed =
      fir255.metrics.sidebandSuppressionDb > 35 &&
      fir255.metrics.correlation > 0.995 &&
      fir255.metrics.sidebandSuppressionDb > fir41.metrics.sidebandSuppressionDb;
    results.push({
      id: 'SSB-27',
      name: 'FIR Hilbert Transformer vs. Analytic FFT Mode',
      category: 'Transmitter · Phase-Shift',
      inputParams: 'hilbertMode=fir-hilbert (255 taps vs 41 taps) on 500 Hz SSB-USB',
      theoretical: '255-tap FIR achieves > 35 dB suppression and outperforms 41-tap low-order FIR',
      measured: `255-tap=${fir255.metrics.sidebandSuppressionDb.toFixed(1)} dB (ρ=${fir255.metrics.correlation.toFixed(4)}) vs 41-tap=${fir41.metrics.sidebandSuppressionDb.toFixed(1)} dB`,
      errorDesc: `ΔSupp=${(fir255.metrics.sidebandSuppressionDb - fir41.metrics.sidebandSuppressionDb).toFixed(1)} dB`,
      acceptanceCriteria: '255-tap supp > 35 dB, ρ > 0.995 & supp(255) > supp(41)',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-28: All 7 Channel Impairments
  {
    const chSim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      channelMode: 'impaired',
      channelGain: 0.75,
      noiseEnabled: true,
      channelSnrDb: 22,
      thermalNoiseEnabled: true,
      temperatureK: 290,
      noiseBandwidthHz: 4000,
      thermalPreampGainDb: 115,
      impulseNoiseEnabled: true,
      impulseAmplitude: 1.1,
      impulseRatePerSec: 40,
      impulseDurationMs: 1.5,
      narrowbandInterfererEnabled: true,
      narrowbandFreqHz: 8400,
      narrowbandAmplitude: 0.3,
      channelFreqOffsetHz: 15,
    });
    const cd = chSim.channelDetail;
    const passed =
      cd.thermalNoisePowerW > 0 &&
      cd.awgnPowerW > 0 &&
      cd.impulsePowerW > 0 &&
      cd.interferencePowerW > 0 &&
      Number.isFinite(cd.measuredSnrDb) &&
      cd.measuredSnrDb < 25;
    results.push({
      id: 'SSB-28',
      name: 'Multi-Source Channel Impairments (Thermal, Impulse, Narrowband, Drift)',
      category: 'Communication Channel',
      inputParams: 'Thermal (290K) + Impulse + Narrowband (8400 Hz) + Δf_ch = 15 Hz',
      theoretical: 'All individual noise components > 0 W and total noise degrades channel SNR',
      measured: `SNR=${cd.measuredSnrDb.toFixed(1)} dB (P_th=${cd.thermalNoisePowerW.toExponential(1)}, P_imp=${cd.impulsePowerW.toExponential(1)}, P_int=${cd.interferencePowerW.toExponential(1)})`,
      errorDesc: `P_total=${cd.noisePowerW.toExponential(2)} W`,
      acceptanceCriteria: 'P_th>0, P_imp>0, P_int>0 and channel SNR < 25 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-29: Coherent Receiver Gain Controls
  {
    const rxGainSim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      loFrequencyHz: 8000,
      rxMultiplierGain: 2.0,
      rxOutputGain: 1.5,
    });
    const rmsRatio = rxGainSim.coherentStats.recovered.rmsV / Math.max(1e-12, basePsUsb.coherentStats.recovered.rmsV);
    const passed = Math.abs(rmsRatio - 1.5) < 0.01 && rxGainSim.metrics.correlation > 0.999;
    results.push({
      id: 'SSB-29',
      name: 'Coherent Receiver Gain Controls (G_mult, G_out, f_LO)',
      category: 'Receiver · Coherent',
      inputParams: 'G_mult=2.0, G_out=1.5 vs baseline G_out=1.0; f_LO = fc',
      theoretical: 'Recovered amplitude scales by G_out = 1.5× while G_mult is normalized',
      measured: `RMS_ratio=${rmsRatio.toFixed(4)}, ρ=${rxGainSim.metrics.correlation.toFixed(5)}`,
      errorDesc: `Δratio=${Math.abs(rmsRatio - 1.5).toExponential(2)}`,
      acceptanceCriteria: '|RMS_ratio − 1.50| < 0.01 and ρ > 0.999',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-30: Blind Suppressed-Carrier Recovery under Drift (USB & LSB Independently)
  {
    const usbBlindSim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      messageWaveform: 'square',
      sideband: 'USB',
      durationSec: 0.14,
      crSimulationDurationSec: 0.14,
      carrierRecoveryMode: 'blind-analytic-hos',
      channelMode: 'impaired',
      channelPhaseDisturbanceDeg: -20,
      channelFreqOffsetHz: 15,
      crInitPhaseDeg: 20,
      crLoopBandwidthHz: 22,
      crDampingFactor: 0.85,
    });
    const lsbBlindSim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      messageWaveform: 'square',
      sideband: 'LSB',
      durationSec: 0.14,
      crSimulationDurationSec: 0.14,
      carrierRecoveryMode: 'blind-analytic-hos',
      channelMode: 'impaired',
      channelPhaseDisturbanceDeg: -20,
      channelFreqOffsetHz: 15,
      crInitPhaseDeg: 20,
      crLoopBandwidthHz: 22,
      crDampingFactor: 0.85,
    });
    const crU = usbBlindSim.carrierRecoveryStage;
    const crL = lsbBlindSim.carrierRecoveryStage;
    const passed =
      usbBlindSim.metrics.carrierSuppressionDb > 45 &&
      lsbBlindSim.metrics.carrierSuppressionDb > 45 &&
      crU.diagnostics.lockStatus === 'LOCKED' &&
      crL.diagnostics.lockStatus === 'LOCKED' &&
      Math.abs(crU.diagnostics.residualFreqErrHz) < 5.0 &&
      Math.abs(crL.diagnostics.residualFreqErrHz) < 5.0 &&
      Math.abs(crU.diagnostics.steadyStatePhaseErrDeg) < 12.0 &&
      Math.abs(crL.diagnostics.steadyStatePhaseErrDeg) < 12.0 &&
      crU.metrics.correlation > 0.95 &&
      crL.metrics.correlation > 0.95;
    results.push({
      id: 'SSB-30',
      name: 'Blind Suppressed-Carrier Recovery under Drift (USB & LSB)',
      category: 'Receiver · Carrier Recovery',
      inputParams: 'Square SSB USB & LSB, Δθ_ch=−20°, Δf_ch=15 Hz, crInitPhase=20°, fn=22 Hz (no pilot)',
      theoretical: 'Blind FLL + 4th-order HOS achieves LOCKED on both USB & LSB with suppressed carrier',
      measured: `USB=${crU.diagnostics.lockStatus} (Δf=${crU.diagnostics.residualFreqErrHz.toFixed(2)}Hz, φ=${crU.diagnostics.steadyStatePhaseErrDeg.toFixed(1)}°, ρ=${crU.metrics.correlation.toFixed(3)}) | LSB=${crL.diagnostics.lockStatus} (φ=${crL.diagnostics.steadyStatePhaseErrDeg.toFixed(1)}°, ρ=${crL.metrics.correlation.toFixed(3)})`,
      errorDesc: `fc_supp=${usbBlindSim.metrics.carrierSuppressionDb.toFixed(1)}/${lsbBlindSim.metrics.carrierSuppressionDb.toFixed(1)} dB`,
      acceptanceCriteria: 'USB & LSB both LOCKED, |Δf_res| < 5 Hz, |φ_ss| < 12°, ρ > 0.95, fc_supp > 45 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-31: 4-State Sync Distinction & Blind Carrier Ambiguity Diagnostics
  {
    const toneSim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      messageWaveform: 'sinusoid',
      durationSec: 0.1,
      crSimulationDurationSec: 0.1,
      carrierRecoveryMode: 'blind-analytic-hos',
      channelFreqOffsetHz: 12,
    });
    const invSim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      messageWaveform: 'square',
      durationSec: 0.14,
      crSimulationDurationSec: 0.14,
      carrierRecoveryMode: 'blind-analytic-hos',
      channelFreqOffsetHz: 15,
      crInitPhaseDeg: 165,
      crLoopBandwidthHz: 22,
    });
    const acqSim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      messageWaveform: 'square',
      durationSec: 0.015,
      crSimulationDurationSec: 0.015,
      carrierRecoveryMode: 'blind-analytic-hos',
      crInitFreqOffsetHz: 55,
      channelFreqOffsetHz: 25,
      crLoopBandwidthHz: 6,
    });
    const oorSim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      messageWaveform: 'square',
      durationSec: 0.1,
      crSimulationDurationSec: 0.1,
      carrierRecoveryMode: 'blind-analytic-hos',
      channelFreqOffsetHz: 350,
      crFreqRangeHz: 120,
    });

    const dTone = toneSim.carrierRecoveryStage.diagnostics;
    const dInv = invSim.carrierRecoveryStage.diagnostics;
    const dAcq = acqSim.carrierRecoveryStage.diagnostics;
    const dOor = oorSim.carrierRecoveryStage.diagnostics;

    const passed =
      dTone.lockStatus === 'UNLOCKED' &&
      !dTone.blindObservable &&
      dTone.limitationNote.length > 40 &&
      dInv.lockStatus === 'TRACKING' &&
      Math.abs(dInv.residualFreqErrHz) < 5 &&
      Math.abs(dInv.steadyStatePhaseErrDeg) > 15 &&
      dAcq.lockStatus === 'ACQUIRING' &&
      dOor.lockStatus === 'UNLOCKED' &&
      Number.isFinite(dTone.estimatedFreqHz) &&
      Number.isFinite(dOor.estimatedFreqHz);

    results.push({
      id: 'SSB-31',
      name: '4-State Sync Distinction (LOCKED/TRACKING/ACQUIRING/UNLOCKED) & Blind Ambiguities',
      category: 'Receiver · Carrier Recovery',
      inputParams: 'Sinusoid (unobservable), Square 165° (polarity), Square 15ms transient, Δf=350Hz out-of-range',
      theoretical: 'Reports UNLOCKED/TRACKING/ACQUIRING honestly with explicit limitation notes instead of forcing lock',
      measured: `Tone=${dTone.lockStatus}, 165°=${dInv.lockStatus} (φ=${dInv.steadyStatePhaseErrDeg.toFixed(0)}°), 15ms=${dAcq.lockStatus}, OOR=${dOor.lockStatus}`,
      errorDesc: `BlindObs(tone)=${dTone.blindObservable}, Δf(165°)=${dInv.residualFreqErrHz.toFixed(2)} Hz`,
      acceptanceCriteria: 'Sinusoid=UNLOCKED, 165°=TRACKING, 15ms=ACQUIRING, out-of-range=UNLOCKED',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-32: USB vs. LSB Comparative Parity
  {
    const cmp = basePsUsb.usbVsLsbComparison;
    const pDiff = Math.abs(cmp.usb.measuredPowerW - cmp.lsb.measuredPowerW);
    const passed =
      cmp.usb.correlation > 0.999 &&
      cmp.lsb.correlation > 0.999 &&
      cmp.usb.sidebandSuppressionDb > 60 &&
      cmp.lsb.sidebandSuppressionDb > 60 &&
      pDiff < 0.01 &&
      basePsUsb.metrics.bandwidthReductionPct === 50;
    results.push({
      id: 'SSB-32',
      name: 'USB vs. LSB Comparative Parity & 50% Bandwidth Efficiency',
      category: 'Receiver · Comparison',
      inputParams: 'Equal TX/Channel/RX settings comparing USB vs LSB side-by-side',
      theoretical: 'Both USB and LSB achieve ρ > 0.999, > 60 dB suppression, B_SSB = 0.5 B_DSB',
      measured: `USB ρ=${cmp.usb.correlation.toFixed(5)} (${cmp.usb.sidebandSuppressionDb.toFixed(1)} dB) | LSB ρ=${cmp.lsb.correlation.toFixed(5)} (${cmp.lsb.sidebandSuppressionDb.toFixed(1)} dB)`,
      errorDesc: `|P_USB − P_LSB|=${pDiff.toExponential(2)} W`,
      acceptanceCriteria: 'ρ_USB > 0.999, ρ_LSB > 0.999, |P_USB − P_LSB| < 0.01 W',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-33: Filter Characteristics (Chebyshev Ripple, FIR Window & Manual Cutoff Rejection)
  {
    const firBlackman = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      method: 'filtering',
      sideband: 'USB',
      bpfType: 'fir-blackman',
      bpfWindowType: 'blackman',
      bpfOrder: 6,
      autoAlignFilter: true,
      bpfBandwidthHz: 2000,
    });
    const firHann = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      method: 'filtering',
      sideband: 'USB',
      bpfType: 'fir-blackman',
      bpfWindowType: 'hann',
      bpfOrder: 6,
      autoAlignFilter: true,
      bpfBandwidthHz: 2000,
    });
    const cheb = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      method: 'filtering',
      sideband: 'USB',
      bpfType: 'chebyshev',
      bpfOrder: 6,
      bpfRippleDb: 0.5,
      autoAlignFilter: true,
      bpfBandwidthHz: 2000,
    });
    const misTuned = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      method: 'filtering',
      sideband: 'USB',
      bpfType: 'butterworth',
      bpfOrder: 6,
      autoAlignFilter: false,
      bpfLowHz: 5000,
      bpfHighHz: 7000,
    });
    const passed =
      firBlackman.metrics.sidebandSuppressionDb > 25 &&
      firHann.metrics.sidebandSuppressionDb > 18 &&
      firBlackman.metrics.sidebandSuppressionDb >= firHann.metrics.sidebandSuppressionDb - 1 &&
      cheb.metrics.sidebandSuppressionDb > 20 &&
      misTuned.metrics.desiredSidebandPeakV < firBlackman.metrics.desiredSidebandPeakV * 0.25;
    results.push({
      id: 'SSB-33',
      name: 'Filter Characteristics (FIR Window, Chebyshev Ripple & Manual Cutoffs)',
      category: 'Transmitter · Filter Method',
      inputParams: 'Blackman vs Hann FIR, Chebyshev (0.5 dB ripple), and mis-aligned 5–7 kHz manual BPF',
      theoretical: 'Aligned Blackman/Hann/Chebyshev reject LSB; mis-aligned BPF attenuates USB > 12 dB',
      measured: `Blackman=${firBlackman.metrics.sidebandSuppressionDb.toFixed(1)} dB, Hann=${firHann.metrics.sidebandSuppressionDb.toFixed(1)} dB, Cheb=${cheb.metrics.sidebandSuppressionDb.toFixed(1)} dB`,
      errorDesc: `Mis-tuned USB=${misTuned.metrics.desiredSidebandPeakV.toFixed(4)} V`,
      acceptanceCriteria: 'Blackman>25 dB, Hann>18 dB, Cheb>20 dB, mis-tuned USB < 25% of aligned',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-34: Carrier Input Gain (G_c) & Initial LO Phase (loPhaseDeg)
  {
    const gcSim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      carrierInputGain: 1.5,
      loPhaseDeg: 0,
      loPhaseErrorDeg: 0,
    });
    const lo90Sim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      carrierInputGain: 1.0,
      loPhaseDeg: 90,
      loPhaseErrorDeg: 0,
    });
    const txRatio = gcSim.txStats.transmitted.rmsV / Math.max(1e-12, basePsUsb.txStats.transmitted.rmsV);
    const passed =
      Math.abs(txRatio - 1.5) < 0.01 &&
      Math.abs(lo90Sim.metrics.correlation) < 0.08 &&
      lo90Sim.metrics.alignedCorrelation > 0.99;
    results.push({
      id: 'SSB-34',
      name: 'Carrier Input Gain (G_c) & Initial LO Phase (φ_LO) Coherent Response',
      category: 'Transmitter & Coherent RX',
      inputParams: 'G_c=1.5 (TX scaling) and φ_LO=90° (orthogonal quadrature phase shift)',
      theoretical: 'TX RMS scales by 1.5× with G_c; φ_LO=90° gives m̂_H(t) (zero-lag ρ≈0, lag-aligned ρ>0.99)',
      measured: `TX_ratio=${txRatio.toFixed(4)}, φ_LO=90° zero-lag ρ=${lo90Sim.metrics.correlation.toFixed(4)}, aligned ρ=${lo90Sim.metrics.alignedCorrelation.toFixed(4)}`,
      errorDesc: `Δratio=${Math.abs(txRatio - 1.5).toExponential(2)}`,
      acceptanceCriteria: '|TX_ratio − 1.50| < 0.01, |ρ(90°)| < 0.08, aligned ρ > 0.99',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // SSB-35: Quantitative Spectral & Carrier-Recovery Stage Metrics
  {
    const m = basePsUsb.metrics;
    const cr = basePsUsb.carrierRecoveryStage;
    const compSim = simulateSsbSc({
      ...BASE_SSB_TEST_PARAMS,
      messageWaveform: 'composite',
      messageFrequency: 500,
      comp2Frequency: 1500,
    });
    const passed =
      m.carrierSuppressionDb > 60 &&
      m.usbLevelV > 1.4 &&
      m.lsbLevelV < 0.01 &&
      m.occupiedBandwidthHz > 20 &&
      m.occupiedBandwidthHz <= 300 &&
      compSim.metrics.occupiedBandwidthHz > 900 &&
      m.messagePeakV > 1.4 &&
      m.txPeakV > 1.4 &&
      m.rxPeakV > 1.4 &&
      m.recoveredPeakV > 1.4 &&
      m.txRmsV > 0 &&
      m.recoveredRmsV > 0 &&
      cr.stats.loopFilter.peakV >= 0 &&
      cr.stats.syncLpf.rmsV > 0 &&
      cr.spectrumLoopFilter.freqsSingle.length > 0 &&
      cr.spectrumSyncLpf.freqsSingle.length > 0;
    results.push({
      id: 'SSB-35',
      name: 'Quantitative SSB Spectral, Power & Stage Telemetry Consistency',
      category: 'System Metrics',
      inputParams: 'USB Phase-Shift tone (500 Hz) & composite (500 + 1500 Hz) @ fc=8000 Hz',
      theoretical: 'Carrier suppression > 60 dB, USB > 1.4 V, LSB < 0.01 V, composite 99% BW > 900 Hz',
      measured: `Fc_supp=${m.carrierSuppressionDb.toFixed(1)} dB, USB=${m.usbLevelV.toFixed(3)} V, LSB=${m.lsbLevelV.toFixed(4)} V, B_occ(tone)=${m.occupiedBandwidthHz.toFixed(1)} Hz, B_occ(comp)=${compSim.metrics.occupiedBandwidthHz.toFixed(1)} Hz`,
      errorDesc: `TX_rms=${m.txRmsV.toFixed(3)} V, RX_rec_rms=${m.recoveredRmsV.toFixed(3)} V`,
      acceptanceCriteria: 'Carrier supp > 60 dB, USB > 1.4 V, LSB < 0.01 V, B_occ(comp) > 900 Hz',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  return results;
}
