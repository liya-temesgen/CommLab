import { processAudioTransmission, type AudioTxParams } from './audioTx';
import { generateCtAudioBuffer, DEFAULT_CT_MESSAGE_CONFIG } from './ctMessageAdapter';
import type { LabTestReportRow } from './dsbScTests';
import {
  computeSampledArrayCTFT,
  computeSampledArrayHilbert,
  extractFrameScanline,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
  getAudioChannelArray,
} from './mediaInputs';

const BASE_TEST_PARAMS: AudioTxParams = {
  modulation: 'AM',
  amDemodulator: 'coherent',
  basebandBandwidthHz: 4500,
  carrierFrequencyHz: 24000,
  carrierAmplitude: 1.0,
  modulationIndex: 0.75,
  fmDeviationHz: 8000,
  channelGain: 0.85,
  channelSnrDb: 30,
  agcEnabled: true,
  loPhaseErrorDeg: 0,
};

function makeMultiToneClip(sampleRate = 44100, durationSec = 0.4): Float32Array {
  const N = Math.round(sampleRate * durationSec);
  const out = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const t = i / sampleRate;
    const fade = Math.min(1, t / 0.015) * Math.min(1, (durationSec - t) / 0.015);
    out[i] =
      (0.55 * Math.sin(2 * Math.PI * 440 * t) + 0.35 * Math.cos(2 * Math.PI * 1100 * t)) * fade;
  }
  return out;
}

export function createNotTestedAudioReport(): LabTestReportRow[] {
  return [
    {
      id: 'AUD-01',
      name: 'AM Envelope & Coherent Audio Recovery',
      category: 'AM Audio Link',
      inputParams: '44.1 kHz clip, μ=0.75, fc=24 kHz, SNR=30 dB',
      theoretical: 'Both Envelope & Coherent recover baseband with ρ ≥ 0.96',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'ρ_env ≥ 0.96, ρ_coh ≥ 0.98, Nyquist safe',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'AUD-02',
      name: 'DSB-SC Coherent Audio & Bandwidth (B = 2W)',
      category: 'DSB-SC Audio Link',
      inputParams: 'W=4.5 kHz, fc=24 kHz, SNR=30 dB',
      theoretical: 'RF BW = 2W = 9.0 kHz, zero carrier term, ρ ≥ 0.98',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'BW = 9000 Hz, ρ ≥ 0.98',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'AUD-03',
      name: 'SSB-USB & SSB-LSB Audio Recovery (B = W)',
      category: 'SSB Audio Link',
      inputParams: 'W=4.5 kHz, fc=24 kHz, SSB-USB & SSB-LSB',
      theoretical: '50% bandwidth savings (BW = 4.5 kHz), ρ ≥ 0.96',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'BW = 4500 Hz, ρ_USB ≥ 0.96, ρ_LSB ≥ 0.96',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'AUD-04',
      name: 'Wideband FM Audio & Carson Bandwidth',
      category: 'FM Audio Link',
      inputParams: 'W=4.5 kHz, Δf=8.0 kHz, fc=28 kHz, SNR=30 dB',
      theoretical: 'Carson BW = 2(Δf+W) = 25.0 kHz, ρ ≥ 0.96',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'BW = 25000 Hz, ρ ≥ 0.96, f_RF > 2(fc+Δf+W)',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'AUD-05',
      name: 'CT 11-Waveform Audio Synthesis (Sawtooth & Rect)',
      category: 'Continuous-Time Input',
      inputParams: 'CT Sawtooth 400 Hz & Rect Pulse → AM/FM audio link',
      theoretical: 'Arbitrary CT signals synthesize & recover cleanly (ρ ≥ 0.93)',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'ρ_saw ≥ 0.93, ρ_rect ≥ 0.93',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'AUD-06',
      name: 'Stereo Channel Extraction (Left vs Right vs Mono)',
      category: 'Audio Media Input',
      inputParams: 'Built-in 44.1 kHz Stereo Clip (L: 440/880, R: 554/1100)',
      theoretical: 'Left & Right differ distinctly and transmit accurately',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: '|ρ(L,R)| < 0.35, L/R/Mono link ρ ≥ 0.96',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'AUD-07',
      name: 'Video Scanline Derived Waveform Over Audio Link',
      category: 'Video Media Input',
      inputParams: '160×120 video scanline -> periodic 16 kHz audio -> SSB-USB',
      theoretical: 'Video scanline waveform modulated & demodulated with ρ ≥ 0.94',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'Video-derived link ρ ≥ 0.94',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'AUD-08',
      name: 'AWGN Noise Immunity: FM vs AM at Low SNR (6 dB)',
      category: 'Channel & Noise',
      inputParams: 'Channel SNR = 6 dB (AM μ=0.75 vs Wideband FM Δf=12 kHz)',
      theoretical: 'Wideband FM output SNR & ρ significantly exceed AM at 6 dB',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'FM OutSNR > AM OutSNR + 4 dB',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'AUD-09',
      name: 'AM Over-Modulation (μ=1.45) & Quadrature Null (90°)',
      category: 'Impairments & Phase',
      inputParams: 'Envelope vs Coherent @ μ=1.45; DSB-SC @ Δφ=90°',
      theoretical: 'Envelope distorts at μ=1.45; Coherent recovers; Δφ=90° nulls',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'Coh ρ > Env ρ + 0.03; |rms(90°)| < 0.05',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'AUD-10',
      name: 'Audio Window CTFT & Hilbert Analytic Envelope',
      category: 'Signal Transforms',
      inputParams: 'Original & Recovered 250 ms audio window CTFT + Hilbert',
      theoretical: 'CTFT peaks near 440/1100 Hz; Analytic amplitude > 0',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'Peak within ±20 Hz of 440/1100 Hz; |z(t)| > 0',
      status: 'NOT TESTED',
      passed: false,
    },
  ];
}

export function runAudioTxTestSuite(): LabTestReportRow[] {
  const rows: LabTestReportRow[] = [];
  const clip = makeMultiToneClip(44100, 0.45);

  // AUD-01
  {
    const env = processAudioTransmission(
      clip,
      44100,
      { ...BASE_TEST_PARAMS, modulation: 'AM', amDemodulator: 'envelope' },
      1,
      101
    );
    const coh = processAudioTransmission(
      clip,
      44100,
      { ...BASE_TEST_PARAMS, modulation: 'AM', amDemodulator: 'coherent' },
      1,
      101
    );
    const passed =
      env.metrics.correlation >= 0.96 &&
      coh.metrics.correlation >= 0.98 &&
      env.metrics.isCarrierNyquistSafe;
    rows.push({
      id: 'AUD-01',
      name: 'AM Envelope & Coherent Audio Recovery',
      category: 'AM Audio Link',
      inputParams: '44.1 kHz clip, μ=0.75, fc=24 kHz, SNR=30 dB',
      theoretical: 'Both Envelope & Coherent recover baseband with ρ ≥ 0.96',
      measured: `Env ρ=${env.metrics.correlation.toFixed(4)} (${env.metrics.recoveredOutputSnrDb.toFixed(1)} dB), Coh ρ=${coh.metrics.correlation.toFixed(4)}`,
      errorDesc: `Env MSE=${env.metrics.mse.toExponential(2)}`,
      acceptanceCriteria: 'ρ_env ≥ 0.96, ρ_coh ≥ 0.98, Nyquist safe',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-02
  {
    const dsb = processAudioTransmission(
      clip,
      44100,
      { ...BASE_TEST_PARAMS, modulation: 'DSB-SC' },
      1,
      102
    );
    const passed =
      dsb.metrics.theoreticalBandwidthHz === 9000 && dsb.metrics.correlation >= 0.98;
    rows.push({
      id: 'AUD-02',
      name: 'DSB-SC Coherent Audio & Bandwidth (B = 2W)',
      category: 'DSB-SC Audio Link',
      inputParams: 'W=4.5 kHz, fc=24 kHz, SNR=30 dB',
      theoretical: 'RF BW = 2W = 9.0 kHz, zero carrier term, ρ ≥ 0.98',
      measured: `BW=${dsb.metrics.theoreticalBandwidthHz} Hz, ρ=${dsb.metrics.correlation.toFixed(4)}, OutSNR=${dsb.metrics.recoveredOutputSnrDb.toFixed(1)} dB`,
      errorDesc: `MSE=${dsb.metrics.mse.toExponential(2)}`,
      acceptanceCriteria: 'BW = 9000 Hz, ρ ≥ 0.98',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-03
  {
    const usb = processAudioTransmission(
      clip,
      44100,
      { ...BASE_TEST_PARAMS, modulation: 'SSB-USB' },
      1,
      103
    );
    const lsb = processAudioTransmission(
      clip,
      44100,
      { ...BASE_TEST_PARAMS, modulation: 'SSB-LSB' },
      1,
      103
    );
    const passed =
      usb.metrics.theoreticalBandwidthHz === 4500 &&
      usb.metrics.correlation >= 0.96 &&
      lsb.metrics.correlation >= 0.96;
    rows.push({
      id: 'AUD-03',
      name: 'SSB-USB & SSB-LSB Audio Recovery (B = W)',
      category: 'SSB Audio Link',
      inputParams: 'W=4.5 kHz, fc=24 kHz, SSB-USB & SSB-LSB',
      theoretical: '50% bandwidth savings (BW = 4.5 kHz), ρ ≥ 0.96',
      measured: `BW=${usb.metrics.theoreticalBandwidthHz} Hz, USB ρ=${usb.metrics.correlation.toFixed(4)}, LSB ρ=${lsb.metrics.correlation.toFixed(4)}`,
      errorDesc: `USB MSE=${usb.metrics.mse.toExponential(2)}`,
      acceptanceCriteria: 'BW = 4500 Hz, ρ_USB ≥ 0.96, ρ_LSB ≥ 0.96',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-04
  {
    const fm = processAudioTransmission(
      clip,
      44100,
      { ...BASE_TEST_PARAMS, modulation: 'FM', carrierFrequencyHz: 28000, fmDeviationHz: 8000 },
      1,
      104
    );
    const passed =
      fm.metrics.theoreticalBandwidthHz === 25000 &&
      fm.metrics.correlation >= 0.96 &&
      fm.metrics.isCarrierNyquistSafe;
    rows.push({
      id: 'AUD-04',
      name: 'Wideband FM Audio & Carson Bandwidth',
      category: 'FM Audio Link',
      inputParams: 'W=4.5 kHz, Δf=8.0 kHz, fc=28 kHz, SNR=30 dB',
      theoretical: 'Carson BW = 2(Δf+W) = 25.0 kHz, ρ ≥ 0.96',
      measured: `BW=${fm.metrics.theoreticalBandwidthHz} Hz, ρ=${fm.metrics.correlation.toFixed(4)}, f_RF=${fm.metrics.rfSampleRate / 1000} kHz`,
      errorDesc: `OutSNR=${fm.metrics.recoveredOutputSnrDb.toFixed(1)} dB`,
      acceptanceCriteria: 'BW = 25000 Hz, ρ ≥ 0.96, f_RF > 2(fc+Δf+W)',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-05
  {
    const sawBuf = generateCtAudioBuffer(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'sawtooth', frequencyHz: 350, amplitude: 1 },
      16000,
      0.5
    );
    const rectBuf = generateCtAudioBuffer(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'rect', frequencyHz: 440, pulseWidthSec: 0.08 },
      16000,
      0.5
    );
    const sawTx = processAudioTransmission(
      sawBuf.samples,
      sawBuf.sampleRate,
      { ...BASE_TEST_PARAMS, modulation: 'AM', basebandBandwidthHz: 5500 },
      1,
      105
    );
    const rectTx = processAudioTransmission(
      rectBuf.samples,
      rectBuf.sampleRate,
      { ...BASE_TEST_PARAMS, modulation: 'FM', carrierFrequencyHz: 28000, basebandBandwidthHz: 5500 },
      1,
      105
    );
    const passed = sawTx.metrics.correlation >= 0.93 && rectTx.metrics.correlation >= 0.93;
    rows.push({
      id: 'AUD-05',
      name: 'CT 11-Waveform Audio Synthesis (Sawtooth & Rect)',
      category: 'Continuous-Time Input',
      inputParams: 'CT Sawtooth 350 Hz & Rect Pulse → AM/FM audio link',
      theoretical: 'Arbitrary CT signals synthesize & recover cleanly (ρ ≥ 0.93)',
      measured: `Sawtooth (AM) ρ=${sawTx.metrics.correlation.toFixed(4)}, Rect (FM) ρ=${rectTx.metrics.correlation.toFixed(4)}`,
      errorDesc: `Saw MSE=${sawTx.metrics.mse.toExponential(2)}`,
      acceptanceCriteria: 'ρ_saw ≥ 0.93, ρ_rect ≥ 0.93',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-06
  {
    const stereo = generateSyntheticStereoTestAudio(44100, 0.5);
    const L = getAudioChannelArray(stereo, 'left');
    const R = getAudioChannelArray(stereo, 'right');
    const M = getAudioChannelArray(stereo, 'mono');

    let dot = 0;
    let normL = 0;
    let normR = 0;
    for (let i = 0; i < L.length; i++) {
      dot += L[i] * R[i];
      normL += L[i] * L[i];
      normR += R[i] * R[i];
    }
    const lrCorr = dot / Math.sqrt(Math.max(1e-12, normL * normR));

    const resL = processAudioTransmission(L, 44100, { ...BASE_TEST_PARAMS, modulation: 'DSB-SC' }, 1, 106);
    const resR = processAudioTransmission(R, 44100, { ...BASE_TEST_PARAMS, modulation: 'DSB-SC' }, 1, 107);
    const resM = processAudioTransmission(M, 44100, { ...BASE_TEST_PARAMS, modulation: 'DSB-SC' }, 1, 108);

    const passed =
      Math.abs(lrCorr) < 0.35 &&
      resL.metrics.correlation >= 0.96 &&
      resR.metrics.correlation >= 0.96 &&
      resM.metrics.correlation >= 0.96;
    rows.push({
      id: 'AUD-06',
      name: 'Stereo Channel Extraction (Left vs Right vs Mono)',
      category: 'Audio Media Input',
      inputParams: 'Built-in 44.1 kHz Stereo Clip (L: 440/880, R: 554/1100)',
      theoretical: 'Left & Right differ distinctly and transmit accurately',
      measured: `ρ(L,R)=${lrCorr.toFixed(3)}, Link ρ: L=${resL.metrics.correlation.toFixed(3)}, R=${resR.metrics.correlation.toFixed(3)}, M=${resM.metrics.correlation.toFixed(3)}`,
      errorDesc: `R OutSNR=${resR.metrics.recoveredOutputSnrDb.toFixed(1)} dB`,
      acceptanceCriteria: '|ρ(L,R)| < 0.35, L/R/Mono link ρ ≥ 0.96',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-07
  {
    const { frames } = generateSyntheticVideoFrames(160, 120, 6);
    const scan = extractFrameScanline(frames[0], 'horizontal', 70, 'luminance', true);
    // Repeat smooth scanline cycle to create 16 kHz audio-rate stream (~0.4 s)
    const audioLen = 6400;
    const vidAudio = new Float32Array(audioLen);
    const periodSamples = 80; // 16000 / 80 = 200 Hz fundamental scan frequency
    for (let i = 0; i < audioLen; i++) {
      const pos = ((i % periodSamples) / periodSamples) * (scan.signal.length - 1);
      const i0 = Math.floor(pos);
      const i1 = Math.min(scan.signal.length - 1, i0 + 1);
      const f = pos - i0;
      vidAudio[i] = (scan.signal[i0] * (1 - f) + scan.signal[i1] * f) * 0.8;
    }
    const vidTx = processAudioTransmission(
      vidAudio,
      16000,
      { ...BASE_TEST_PARAMS, modulation: 'SSB-USB', basebandBandwidthHz: 4500 },
      1,
      109
    );
    const passed = vidTx.metrics.correlation >= 0.94;
    rows.push({
      id: 'AUD-07',
      name: 'Video Scanline Derived Waveform Over Audio Link',
      category: 'Video Media Input',
      inputParams: '160×120 video scanline -> periodic 16 kHz audio -> SSB-USB',
      theoretical: 'Video scanline waveform modulated & demodulated with ρ ≥ 0.94',
      measured: `ρ=${vidTx.metrics.correlation.toFixed(4)}, OutSNR=${vidTx.metrics.recoveredOutputSnrDb.toFixed(1)} dB`,
      errorDesc: `MSE=${vidTx.metrics.mse.toExponential(2)}`,
      acceptanceCriteria: 'Video-derived link ρ ≥ 0.94',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-08
  {
    const amNoisy = processAudioTransmission(
      clip,
      44100,
      { ...BASE_TEST_PARAMS, modulation: 'AM', amDemodulator: 'coherent', channelSnrDb: 6 },
      1,
      110
    );
    const fmNoisy = processAudioTransmission(
      clip,
      44100,
      {
        ...BASE_TEST_PARAMS,
        modulation: 'FM',
        carrierFrequencyHz: 32000,
        fmDeviationHz: 12000,
        channelSnrDb: 6,
      },
      1,
      110
    );
    const snrGain = fmNoisy.metrics.recoveredOutputSnrDb - amNoisy.metrics.recoveredOutputSnrDb;
    const passed = snrGain > 4.0 && fmNoisy.metrics.correlation > amNoisy.metrics.correlation;
    rows.push({
      id: 'AUD-08',
      name: 'AWGN Noise Immunity: FM vs AM at Low SNR (6 dB)',
      category: 'Channel & Noise',
      inputParams: 'Channel SNR = 6 dB (AM μ=0.75 vs Wideband FM Δf=12 kHz)',
      theoretical: 'Wideband FM output SNR & ρ significantly exceed AM at 6 dB',
      measured: `AM OutSNR=${amNoisy.metrics.recoveredOutputSnrDb.toFixed(1)} dB (ρ=${amNoisy.metrics.correlation.toFixed(3)}), FM OutSNR=${fmNoisy.metrics.recoveredOutputSnrDb.toFixed(1)} dB (ρ=${fmNoisy.metrics.correlation.toFixed(3)})`,
      errorDesc: `FM Advantage = +${snrGain.toFixed(1)} dB`,
      acceptanceCriteria: 'FM OutSNR > AM OutSNR + 4 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-09
  {
    const envOver = processAudioTransmission(
      clip,
      44100,
      { ...BASE_TEST_PARAMS, modulation: 'AM', amDemodulator: 'envelope', modulationIndex: 1.45 },
      1,
      111
    );
    const cohOver = processAudioTransmission(
      clip,
      44100,
      { ...BASE_TEST_PARAMS, modulation: 'AM', amDemodulator: 'coherent', modulationIndex: 1.45 },
      1,
      111
    );
    const nullTx = processAudioTransmission(
      clip,
      44100,
      { ...BASE_TEST_PARAMS, modulation: 'DSB-SC', loPhaseErrorDeg: 90 },
      1,
      111
    );
    let rmsNull = 0;
    for (let i = 0; i < nullTx.recoveredBaseband.length; i++) {
      rmsNull += nullTx.recoveredBaseband[i] * nullTx.recoveredBaseband[i];
    }
    rmsNull = Math.sqrt(rmsNull / Math.max(1, nullTx.recoveredBaseband.length));

    const passed =
      envOver.metrics.mse > cohOver.metrics.mse * 5 &&
      cohOver.metrics.correlation > envOver.metrics.correlation + 0.015 &&
      rmsNull < 0.05;
    rows.push({
      id: 'AUD-09',
      name: 'AM Over-Modulation (μ=1.45) & Quadrature Null (90°)',
      category: 'Impairments & Phase',
      inputParams: 'Envelope vs Coherent @ μ=1.45; DSB-SC @ Δφ=90°',
      theoretical: 'Envelope distorts at μ=1.45; Coherent recovers; Δφ=90° nulls',
      measured: `Env ρ=${envOver.metrics.correlation.toFixed(4)} vs Coh ρ=${cohOver.metrics.correlation.toFixed(4)}; RMS(90°)=${rmsNull.toFixed(4)}`,
      errorDesc: `Env/Coh MSE ratio=${(envOver.metrics.mse / Math.max(1e-9, cohOver.metrics.mse)).toFixed(1)}×`,
      acceptanceCriteria: 'Env MSE > 5× Coh MSE & Coh ρ > Env ρ; |rms(90°)| < 0.05',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-10
  {
    const tx = processAudioTransmission(clip, 44100, { ...BASE_TEST_PARAMS, modulation: 'AM' }, 1, 112);
    const tSec = tx.audioWindowTimeMs.map((ms) => ms / 1000);
    const ft = computeSampledArrayCTFT(tx.recoveredWindow, tSec, 2000, 401);
    const hilb = computeSampledArrayHilbert(tx.recoveredWindow, tSec);
    const peakFreq = Math.abs(ft.dominantFrequencies[0]?.frequencyHz ?? 0);
    const nearExpectedTone =
      Math.abs(peakFreq - 440) < 25 || Math.abs(peakFreq - 1100) < 25;
    let avgEnv = 0;
    for (let i = 0; i < hilb.instantaneousAmplitude.length; i++) {
      avgEnv += hilb.instantaneousAmplitude[i];
    }
    avgEnv /= Math.max(1, hilb.instantaneousAmplitude.length);
    const passed = nearExpectedTone && avgEnv > 0.2;
    rows.push({
      id: 'AUD-10',
      name: 'Audio Window CTFT & Hilbert Analytic Envelope',
      category: 'Signal Transforms',
      inputParams: 'Original & Recovered 250 ms audio window CTFT + Hilbert',
      theoretical: 'CTFT peaks near 440/1100 Hz; Analytic amplitude > 0',
      measured: `Peak |X(f)|=${peakFreq.toFixed(1)} Hz, Mean |z(t)|=${avgEnv.toFixed(3)}`,
      errorDesc: `Nearest tone Δf=${Math.min(Math.abs(peakFreq - 440), Math.abs(peakFreq - 1100)).toFixed(1)} Hz`,
      acceptanceCriteria: 'Peak within ±25 Hz of 440/1100 Hz; |z(t)| > 0',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  return rows;
}
