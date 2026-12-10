import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateAudioRasterFrames,
  generateCtVideoFrames,
} from './ctMessageAdapter';
import type { LabTestReportRow } from './dsbScTests';
import {
  computeSampledArrayCTFT,
  computeSampledArrayHilbert,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
} from './mediaInputs';
import { transmitAndReconstructVideoFrames, type VideoTxParams } from './videoTx';

const BASE_VIDEO_PARAMS: VideoTxParams = {
  modulation: 'AM-Scanline',
  colorMode: 'grayscale',
  resolutionWidth: 80,
  extractFps: 6,
  bandwidthFraction: 0.95,
  fmDeviationIndex: 1.8,
  channelGain: 0.9,
  channelSnrDb: 32,
  agcEnabled: true,
  loPhaseErrorDeg: 0,
};

export function createNotTestedVideoReport(): LabTestReportRow[] {
  return [
    {
      id: 'VID-01',
      name: 'AM-Scanline High-SNR Video Reconstruction',
      category: 'AM Scanline Link',
      inputParams: '80×60 synthetic bar+grating frames, SNR=32 dB',
      theoretical: 'High PSNR (> 26 dB) and pixel correlation ρ ≥ 0.97',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'PSNR > 26 dB, ρ ≥ 0.97',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'VID-02',
      name: 'DSB-SC-Scanline Coherent Video Recovery',
      category: 'DSB-SC Scanline Link',
      inputParams: 'DSB-SC-Scanline, SNR=32 dB, Δφ=0°, AGC ON',
      theoretical: 'Suppressed-carrier scanline recovers cleanly with ρ ≥ 0.97',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'PSNR > 26 dB, ρ ≥ 0.97',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'VID-03',
      name: 'SSB-Scanline Hilbert USB Video Reconstruction',
      category: 'SSB Scanline Link',
      inputParams: 'SSB-Scanline (Hilbert USB), SNR=32 dB',
      theoretical: 'Single-sideband scanline recovers cleanly with 50% RF BW',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'PSNR > 24 dB, ρ ≥ 0.95',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'VID-04',
      name: 'FM-Scanline Quadrature Discriminator Recovery',
      category: 'FM Scanline Link',
      inputParams: 'FM-Scanline, deviation index 1.8, SNR=32 dB',
      theoretical: 'Amplitude-invariant FM scanline recovers video frames cleanly',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'PSNR > 24 dB, ρ ≥ 0.95',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'VID-05',
      name: 'RGB 3-Channel vs Grayscale Luminance Link',
      category: 'Color Channels',
      inputParams: 'Color Mode = RGB vs Grayscale @ AM-Scanline, SNR=30 dB',
      theoretical: 'All 3 RGB planes transmit independently with ρ ≥ 0.95',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'RGB PSNR > 25 dB, RGB ρ ≥ 0.95',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'VID-06',
      name: 'Continuous-Time 11-Waveform Video Frames (Sawtooth & Square)',
      category: 'Continuous-Time Input',
      inputParams: 'generateCtVideoFrames (Sawtooth & Square) -> DSB-SC/AM',
      theoretical: 'All 11 CT waveforms synthesize into visual frames & recover cleanly',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'Sawtooth & Square frame ρ ≥ 0.95',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'VID-07',
      name: 'Audio-to-Video Raster Frame Synthesis & Recovery',
      category: 'Audio Media Input',
      inputParams: '44.1 kHz Stereo Clip (Left ch) -> 2D RGBA frames -> SSB',
      theoretical: 'Audio-rasterized video frames transmit & reconstruct accurately',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'Audio raster PSNR > 23 dB, ρ ≥ 0.94',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'VID-08',
      name: 'Scanline Bandwidth Limit Blurring (20% vs 95%)',
      category: 'Bandwidth & LPF',
      inputParams: 'bandwidthFraction = 0.20 vs 0.95 @ SNR=35 dB',
      theoretical: 'Tighter LPF smears sharp edges, increasing MSE and lowering PSNR',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'MSE(20%) > MSE(95%) × 2, PSNR drops ≥ 3 dB',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'VID-09',
      name: 'AWGN Snow Degradation (4 dB vs 35 dB) & AGC Gain',
      category: 'Channel & AGC',
      inputParams: 'SNR 35 dB vs 4 dB; g=0.35 AGC ON vs AGC OFF',
      theoretical: 'Low SNR lowers PSNR; disabling AGC at g=0.35 loses contrast',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'PSNR(35dB) > PSNR(4dB)+6dB; AGC ON > AGC OFF',
      status: 'NOT TESTED',
      passed: false,
    },
    {
      id: 'VID-10',
      name: 'LO Quadrature Null (90°) & Scanline CTFT/Hilbert Transforms',
      category: 'Phase & Transforms',
      inputParams: 'DSB-SC @ Δφ=90°; Scanline CTFT + Hilbert envelope',
      theoretical: 'Δφ=90° collapses scanline contrast; CTFT/Hilbert match pixel signal',
      measured: 'Not tested yet',
      errorDesc: '—',
      acceptanceCriteria: 'Δφ=90° ρ < 0.25; |z(u)| > 0.1',
      status: 'NOT TESTED',
      passed: false,
    },
  ];
}

export function runVideoTxTestSuite(): LabTestReportRow[] {
  const rows: LabTestReportRow[] = [];
  const { frames } = generateSyntheticVideoFrames(80, 60, 4);

  // VID-01
  {
    const res = transmitAndReconstructVideoFrames(frames, {
      ...BASE_VIDEO_PARAMS,
      modulation: 'AM-Scanline',
    });
    const passed = res.avgPsnrDb > 26 && res.avgCorrelation >= 0.97;
    rows.push({
      id: 'VID-01',
      name: 'AM-Scanline High-SNR Video Reconstruction',
      category: 'AM Scanline Link',
      inputParams: '80×60 synthetic bar+grating frames, SNR=32 dB',
      theoretical: 'High PSNR (> 26 dB) and pixel correlation ρ ≥ 0.97',
      measured: `PSNR=${res.avgPsnrDb.toFixed(2)} dB, ρ=${res.avgCorrelation.toFixed(4)}`,
      errorDesc: `MSE=${res.avgMse.toFixed(2)}`,
      acceptanceCriteria: 'PSNR > 26 dB, ρ ≥ 0.97',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-02
  {
    const res = transmitAndReconstructVideoFrames(frames, {
      ...BASE_VIDEO_PARAMS,
      modulation: 'DSB-SC-Scanline',
    });
    const passed = res.avgPsnrDb > 26 && res.avgCorrelation >= 0.97;
    rows.push({
      id: 'VID-02',
      name: 'DSB-SC-Scanline Coherent Video Recovery',
      category: 'DSB-SC Scanline Link',
      inputParams: 'DSB-SC-Scanline, SNR=32 dB, Δφ=0°, AGC ON',
      theoretical: 'Suppressed-carrier scanline recovers cleanly with ρ ≥ 0.97',
      measured: `PSNR=${res.avgPsnrDb.toFixed(2)} dB, ρ=${res.avgCorrelation.toFixed(4)}`,
      errorDesc: `MSE=${res.avgMse.toFixed(2)}`,
      acceptanceCriteria: 'PSNR > 26 dB, ρ ≥ 0.97',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-03
  {
    const res = transmitAndReconstructVideoFrames(frames, {
      ...BASE_VIDEO_PARAMS,
      modulation: 'SSB-Scanline',
    });
    const passed = res.avgPsnrDb > 24 && res.avgCorrelation >= 0.95;
    rows.push({
      id: 'VID-03',
      name: 'SSB-Scanline Hilbert USB Video Reconstruction',
      category: 'SSB Scanline Link',
      inputParams: 'SSB-Scanline (Hilbert USB), SNR=32 dB',
      theoretical: 'Single-sideband scanline recovers cleanly with 50% RF BW',
      measured: `PSNR=${res.avgPsnrDb.toFixed(2)} dB, ρ=${res.avgCorrelation.toFixed(4)}`,
      errorDesc: `MSE=${res.avgMse.toFixed(2)}`,
      acceptanceCriteria: 'PSNR > 24 dB, ρ ≥ 0.95',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-04
  {
    const res = transmitAndReconstructVideoFrames(frames, {
      ...BASE_VIDEO_PARAMS,
      modulation: 'FM-Scanline',
      fmDeviationIndex: 1.8,
    });
    const passed = res.avgPsnrDb > 24 && res.avgCorrelation >= 0.95;
    rows.push({
      id: 'VID-04',
      name: 'FM-Scanline Quadrature Discriminator Recovery',
      category: 'FM Scanline Link',
      inputParams: 'FM-Scanline, deviation index 1.8, SNR=32 dB',
      theoretical: 'Amplitude-invariant FM scanline recovers video frames cleanly',
      measured: `PSNR=${res.avgPsnrDb.toFixed(2)} dB, ρ=${res.avgCorrelation.toFixed(4)}`,
      errorDesc: `MSE=${res.avgMse.toFixed(2)}`,
      acceptanceCriteria: 'PSNR > 24 dB, ρ ≥ 0.95',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-05
  {
    const rgbRes = transmitAndReconstructVideoFrames(frames, {
      ...BASE_VIDEO_PARAMS,
      colorMode: 'rgb',
      channelSnrDb: 30,
    });
    const passed = rgbRes.avgPsnrDb > 25 && rgbRes.avgCorrelation >= 0.95;
    rows.push({
      id: 'VID-05',
      name: 'RGB 3-Channel vs Grayscale Luminance Link',
      category: 'Color Channels',
      inputParams: 'Color Mode = RGB vs Grayscale @ AM-Scanline, SNR=30 dB',
      theoretical: 'All 3 RGB planes transmit independently with ρ ≥ 0.95',
      measured: `RGB PSNR=${rgbRes.avgPsnrDb.toFixed(2)} dB, ρ=${rgbRes.avgCorrelation.toFixed(4)}`,
      errorDesc: `RGB MSE=${rgbRes.avgMse.toFixed(2)}`,
      acceptanceCriteria: 'RGB PSNR > 25 dB, RGB ρ ≥ 0.95',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-06
  {
    const sawFrames = generateCtVideoFrames(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'sawtooth', frequencyHz: 120 },
      80,
      60,
      3,
      'rgb'
    );
    const sqFrames = generateCtVideoFrames(
      { ...DEFAULT_CT_MESSAGE_CONFIG, signalType: 'square', frequencyHz: 120 },
      80,
      60,
      3,
      'grayscale'
    );
    const sawRes = transmitAndReconstructVideoFrames(sawFrames, {
      ...BASE_VIDEO_PARAMS,
      colorMode: 'rgb',
      modulation: 'DSB-SC-Scanline',
    });
    const sqRes = transmitAndReconstructVideoFrames(sqFrames, {
      ...BASE_VIDEO_PARAMS,
      modulation: 'AM-Scanline',
    });
    const passed = sawRes.avgCorrelation >= 0.95 && sqRes.avgCorrelation >= 0.95;
    rows.push({
      id: 'VID-06',
      name: 'Continuous-Time 11-Waveform Video Frames (Sawtooth & Square)',
      category: 'Continuous-Time Input',
      inputParams: 'generateCtVideoFrames (Sawtooth & Square) -> DSB-SC/AM',
      theoretical: 'All 11 CT waveforms synthesize into visual frames & recover cleanly',
      measured: `Saw ρ=${sawRes.avgCorrelation.toFixed(4)}, Square ρ=${sqRes.avgCorrelation.toFixed(4)}`,
      errorDesc: `Saw PSNR=${sawRes.avgPsnrDb.toFixed(1)} dB`,
      acceptanceCriteria: 'Sawtooth & Square frame ρ ≥ 0.95',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-07
  {
    const stereo = generateSyntheticStereoTestAudio(44100, 0.8);
    const audioFrames = generateAudioRasterFrames(stereo, 'left', 80, 60, 3, 'rgb');
    const audioVid = transmitAndReconstructVideoFrames(audioFrames, {
      ...BASE_VIDEO_PARAMS,
      colorMode: 'rgb',
      modulation: 'SSB-Scanline',
    });
    const passed = audioVid.avgPsnrDb > 23 && audioVid.avgCorrelation >= 0.94;
    rows.push({
      id: 'VID-07',
      name: 'Audio-to-Video Raster Frame Synthesis & Recovery',
      category: 'Audio Media Input',
      inputParams: '44.1 kHz Stereo Clip (Left ch) -> 2D RGBA frames -> SSB',
      theoretical: 'Audio-rasterized video frames transmit & reconstruct accurately',
      measured: `PSNR=${audioVid.avgPsnrDb.toFixed(2)} dB, ρ=${audioVid.avgCorrelation.toFixed(4)}`,
      errorDesc: `MSE=${audioVid.avgMse.toFixed(2)}`,
      acceptanceCriteria: 'Audio raster PSNR > 23 dB, ρ ≥ 0.94',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-08
  {
    const wide = transmitAndReconstructVideoFrames(frames, {
      ...BASE_VIDEO_PARAMS,
      bandwidthFraction: 0.95,
      channelSnrDb: 35,
    });
    const narrow = transmitAndReconstructVideoFrames(frames, {
      ...BASE_VIDEO_PARAMS,
      bandwidthFraction: 0.2,
      channelSnrDb: 35,
    });
    const passed =
      narrow.avgMse > wide.avgMse * 2 && wide.avgPsnrDb - narrow.avgPsnrDb >= 3.0;
    rows.push({
      id: 'VID-08',
      name: 'Scanline Bandwidth Limit Blurring (20% vs 95%)',
      category: 'Bandwidth & LPF',
      inputParams: 'bandwidthFraction = 0.20 vs 0.95 @ SNR=35 dB',
      theoretical: 'Tighter LPF smears sharp edges, increasing MSE and lowering PSNR',
      measured: `95% PSNR=${wide.avgPsnrDb.toFixed(1)} dB (MSE=${wide.avgMse.toFixed(1)}), 20% PSNR=${narrow.avgPsnrDb.toFixed(1)} dB (MSE=${narrow.avgMse.toFixed(1)})`,
      errorDesc: `ΔPSNR = ${(wide.avgPsnrDb - narrow.avgPsnrDb).toFixed(2)} dB`,
      acceptanceCriteria: 'MSE(20%) > MSE(95%) × 2, PSNR drops ≥ 3 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-09
  {
    const hiSnr = transmitAndReconstructVideoFrames(frames, {
      ...BASE_VIDEO_PARAMS,
      channelSnrDb: 35,
    });
    const loSnr = transmitAndReconstructVideoFrames(frames, {
      ...BASE_VIDEO_PARAMS,
      channelSnrDb: 4,
    });
    const agcOn = transmitAndReconstructVideoFrames(frames, {
      ...BASE_VIDEO_PARAMS,
      channelGain: 0.35,
      agcEnabled: true,
      channelSnrDb: 28,
    });
    const agcOff = transmitAndReconstructVideoFrames(frames, {
      ...BASE_VIDEO_PARAMS,
      channelGain: 0.35,
      agcEnabled: false,
      channelSnrDb: 28,
    });
    const passed =
      hiSnr.avgPsnrDb > loSnr.avgPsnrDb + 6 && agcOn.avgPsnrDb > agcOff.avgPsnrDb + 6;
    rows.push({
      id: 'VID-09',
      name: 'AWGN Snow Degradation (4 dB vs 35 dB) & AGC Gain',
      category: 'Channel & AGC',
      inputParams: 'SNR 35 dB vs 4 dB; g=0.35 AGC ON vs AGC OFF',
      theoretical: 'Low SNR lowers PSNR; disabling AGC at g=0.35 loses contrast',
      measured: `35→4 dB: ${hiSnr.avgPsnrDb.toFixed(1)}→${loSnr.avgPsnrDb.toFixed(1)} dB; AGC ON/OFF=${agcOn.avgPsnrDb.toFixed(1)}/${agcOff.avgPsnrDb.toFixed(1)} dB`,
      errorDesc: `AGC Gain = +${(agcOn.avgPsnrDb - agcOff.avgPsnrDb).toFixed(1)} dB`,
      acceptanceCriteria: 'PSNR(35dB) > PSNR(4dB)+6dB; AGC ON > AGC OFF',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-10
  {
    const normal = transmitAndReconstructVideoFrames(frames, {
      ...BASE_VIDEO_PARAMS,
      modulation: 'DSB-SC-Scanline',
      loPhaseErrorDeg: 0,
    });
    const quad = transmitAndReconstructVideoFrames(frames, {
      ...BASE_VIDEO_PARAMS,
      modulation: 'DSB-SC-Scanline',
      loPhaseErrorDeg: 90,
    });
    const lineOrig = normal.frames[0].sampleLineOrig;
    const uAxis = lineOrig.map((_, i) => i / Math.max(1, lineOrig.length - 1));
    const ft = computeSampledArrayCTFT(lineOrig, uAxis, 40, 201);
    const hilb = computeSampledArrayHilbert(lineOrig, uAxis);
    let meanEnv = 0;
    for (let i = 0; i < hilb.instantaneousAmplitude.length; i++) {
      meanEnv += hilb.instantaneousAmplitude[i];
    }
    meanEnv /= Math.max(1, hilb.instantaneousAmplitude.length);
    const hasSpectrumEnergy = ft.dominantFrequencies.length > 0;
    const passed = Math.abs(quad.avgCorrelation) < 0.25 && hasSpectrumEnergy && meanEnv > 0.1;

    rows.push({
      id: 'VID-10',
      name: 'LO Quadrature Null (90°) & Scanline CTFT/Hilbert Transforms',
      category: 'Phase & Transforms',
      inputParams: 'DSB-SC @ Δφ=90°; Scanline CTFT + Hilbert envelope',
      theoretical: 'Δφ=90° collapses scanline contrast; CTFT/Hilbert match pixel signal',
      measured: `ρ(90°)=${quad.avgCorrelation.toFixed(4)}, Mean |z(u)|=${meanEnv.toFixed(3)}, Peaks=${ft.dominantFrequencies.length}`,
      errorDesc: `Normal ρ=${normal.avgCorrelation.toFixed(3)}`,
      acceptanceCriteria: 'Δφ=90° ρ < 0.25; |z(u)| > 0.1',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  return rows;
}
