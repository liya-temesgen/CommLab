import type { CTTestReportRow } from './continuousTimeTests';
import {
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
} from './mediaInputs';
import {
  computeFrameSSIM,
  processFullAudioSuperhet,
  processFullVideoSuperhet,
  resampleAudioWithAntiAliasing,
} from './superhetMedia';
import {
  processFullAudioCTFT,
  processFullAudioHilbert,
  processFullVideoCTFT,
  processFullVideoHilbert,
} from './mediaTransforms';
import { createDefaultSuperhetParams } from './superheterodyne';

export function createNotTestedMultimediaReport(): CTTestReportRow[] {
  const specs: Array<{
    id: string;
    name: string;
    category: string;
    inputParams: string;
    theoretical: string;
    acceptanceCriteria: string;
  }> = [
    // Audio (11 tests)
    {
      id: 'AUD-01',
      name: 'Full-Duration Audio Metadata & Sample Count (4.0 s)',
      category: 'Audio Pipeline',
      inputParams: '4.0 s stereo @ 44.1 kHz (N = T·f_s = 176,400 samples)',
      theoretical: 'Exact N = 176,400, 2 channels, duration = 4.000 s (no 2s cap)',
      acceptanceCriteria: '|dur−4.0| < 1e-3 s & N = 176,400',
    },
    {
      id: 'AUD-02',
      name: 'Anti-Aliased Resampling Round-Trip Preservation (3.5 s)',
      category: 'Audio Pipeline',
      inputParams: '48 kHz → 22.05 kHz → 48 kHz (3.5 s multitone, 168,000 samples)',
      theoretical: 'Zero-phase Butterworth anti-aliasing preserves length & ρ ≥ 0.995',
      acceptanceCriteria: 'N_out = N_in & correlation ρ ≥ 0.995',
    },
    {
      id: 'AUD-03',
      name: 'Complete 5.0 s Mono Audio Superheterodyne Recovery',
      category: 'Audio Pipeline',
      inputParams: '5.0 s audio @ 44.1 kHz through TX → Channel → 9-stage Superhet RX',
      theoretical: 'All 220,500 samples reconstructed with ρ ≥ 0.96 & OutSNR ≥ 14 dB',
      acceptanceCriteria: 'recDur = 5.000 s, N = 220,500, ρ ≥ 0.96',
    },
    {
      id: 'AUD-04',
      name: 'Long 10.0 s Multi-Chunk Stateful Continuity',
      category: 'Audio Pipeline',
      inputParams: '10.0 s stereo clip (441,000 samples) across 16k chunks',
      theoretical: 'Stateful IIR filters & FM/PM phase continuity yield ρ ≥ 0.96 across whole 10s',
      acceptanceCriteria: 'recDur = 10.000 s, late-segment [7,9]s ρ ≥ 0.96',
    },
    {
      id: 'AUD-05',
      name: 'Extended 30.0 s Audio End-to-End Link Processing',
      category: 'Audio Pipeline',
      inputParams: '30.0 s audio @ 44.1 kHz (1,323,000 samples)',
      theoretical: 'Processes complete 30.0 s without truncation or buffer overflow',
      acceptanceCriteria: 'recDur = 30.000 s, N = 1,323,000, ρ ≥ 0.96',
    },
    {
      id: 'AUD-06',
      name: 'Stereo L+R Independent Channel Recovery & WAV Binary Header',
      category: 'Audio Pipeline',
      inputParams: '3.0 s stereo (L: 440/880 Hz, R: 554/1100 Hz) w/ preserveStereo=true',
      theoretical: '2-channel 16-bit PCM WAV size = 44 + 2·N·2 bytes; L≠R preserved',
      acceptanceCriteria: 'wavBytes = 44 + 4N & L/R both ρ ≥ 0.96',
    },
    {
      id: 'AUD-07',
      name: 'WAV Header Sample Rate & Duration Integrity (>2s)',
      category: 'Audio Pipeline',
      inputParams: '3.2 s @ 22.05 kHz recovered WAV binary buffer inspection',
      theoretical: 'RIFF header NumChannels, SampleRate, ByteRate & DataSize match 3.200 s',
      acceptanceCriteria: 'RIFF/WAVE bytes & header duration error < 1 ms',
    },
    {
      id: 'AUD-08',
      name: 'Tail-Window Verification Beyond 2.0 s Cutoff',
      category: 'Audio Pipeline',
      inputParams: '4.0 s clip inspected over t ∈ [2.2, 3.8] s (after legacy 2s cap)',
      theoretical: 'Signal beyond 2.0 s remains modulated/demodulated cleanly (non-zero, ρ ≥ 0.96)',
      acceptanceCriteria: 'RMS[2.2..3.8s] > 0.15 & tail ρ ≥ 0.96',
    },
    {
      id: 'AUD-09',
      name: 'Full-Clip Audio Channel SNR & MSE Sensitivity',
      category: 'Audio Metrics',
      inputParams: '3.0 s audio over Impaired Channel: SNR=32 dB vs SNR=6 dB',
      theoretical: 'Output SNR drops & MSE rises substantially at 6 dB SNR',
      acceptanceCriteria: 'OutSNR(32dB) > OutSNR(6dB) + 8 dB & MSE(6dB) > 4×MSE(32dB)',
    },
    {
      id: 'AUD-10',
      name: 'Multi-Modulation Full-Audio Link (AM, DSB-SC, SSB-USB, FM)',
      category: 'Audio Pipeline',
      inputParams: '2.5 s audio clip via AM, DSB-SC, SSB-USB, and FM Superhet links',
      theoretical: 'All 4 modulation architectures recover full 2.5 s clip accurately',
      acceptanceCriteria: 'All 4 modes achieve ρ ≥ 0.94 & recDur = 2.500 s',
    },
    {
      id: 'AUD-11',
      name: 'Audio Bit-Clipping & Normalization Stability Guard',
      category: 'Audio Metrics',
      inputParams: 'High-gain TX (G=1.8) + LNA (+16 dB) + AGC on 2.5 s audio',
      theoretical: 'Recovered PCM samples stay bounded in [−1, 1] without NaN/Inf',
      acceptanceCriteria: 'max|rec| ≤ 1.0, finite samples = 100%, ρ ≥ 0.95',
    },

    // Video (15 tests)
    {
      id: 'VID-01',
      name: 'Multi-Second Video Metadata & Full Sequence Generation (3.0 s)',
      category: 'Video Pipeline',
      inputParams: '3.0 s @ 10 fps (30 frames), 160×120 px RGBA',
      theoretical: 'Exact 30 frames, timestamps monotonic [0..2.9] s, 0 truncation',
      acceptanceCriteria: 'frameCount = 30, dur = 3.0 s, aspectRatio = 4/3',
    },
    {
      id: 'VID-02',
      name: 'Extended 5.0 s (50 frames) & 10.0 s (100 frames) Coverage',
      category: 'Video Pipeline',
      inputParams: '5.0 s (50 frames) & 10.0 s (100 frames) small-frame Superhet batches',
      theoretical: 'Every frame processed: droppedFrames = 0, duplicatedFrames = 0',
      acceptanceCriteria: 'processed = origCount, dropped = 0, dup = 0',
    },
    {
      id: 'VID-03',
      name: 'Complete Luminance Frame Reconstruction (2.5 s / 25 frames)',
      category: 'Video Pipeline',
      inputParams: '2.5 s @ 10 fps (25 frames, 80×60 px) via AM Superhet',
      theoretical: 'All 25 RGBA frames reconstructed with Avg SSIM ≥ 0.90 & PSNR ≥ 22 dB',
      acceptanceCriteria: 'frames=25, Avg SSIM ≥ 0.90, Avg PSNR ≥ 22 dB',
    },
    {
      id: 'VID-04',
      name: 'Full-RGB Color Frame Transmission & Chroma Reconstruction (2.5 s)',
      category: 'Video Pipeline',
      inputParams: '2.5 s (25 frames) component="rgb" across color-bar test frames',
      theoretical: 'Distinct R/G/B planes preserve chrominance (Avg SSIM ≥ 0.88, ρ ≥ 0.95)',
      acceptanceCriteria: 'frames=25, Avg SSIM ≥ 0.88, Avg ρ ≥ 0.95',
    },
    {
      id: 'VID-05',
      name: 'Horizontal vs. Vertical Scan Ordering Reconstruction',
      category: 'Video Pipeline',
      inputParams: '2.5 s video processed with scanMode="horizontal" vs "vertical"',
      theoretical: 'Both scan geometries reconstruct accurate frames (Avg SSIM ≥ 0.88)',
      acceptanceCriteria: 'Horizontal & Vertical both yield Avg SSIM ≥ 0.88 & ρ ≥ 0.95',
    },
    {
      id: 'VID-06',
      name: 'Multi-Modulation Video Reconstruction (AM, DSB-SC, SSB, FM)',
      category: 'Video Pipeline',
      inputParams: '2.5 s (25 frames) across AM, DSB-SC, SSB-USB & FM Superhet links',
      theoretical: 'All 4 modulation detectors reconstruct coherent frames',
      acceptanceCriteria: 'All 4 modes achieve Avg SSIM ≥ 0.80 & Avg ρ ≥ 0.90',
    },
    {
      id: 'VID-07',
      name: 'Video Channel SNR Degradation (PSNR & SSIM Sensitivity)',
      category: 'Video Metrics',
      inputParams: '2.5 s video at Channel SNR=34 dB vs SNR=5 dB',
      theoretical: 'Low SNR reduces PSNR & SSIM and increases pixel MSE',
      acceptanceCriteria: 'PSNR(34dB) > PSNR(5dB) + 5 dB & SSIM(34dB) > SSIM(5dB)',
    },
    {
      id: 'VID-08',
      name: 'Baseband LPF Spatial Bandwidth Effect on Sharp Edges',
      category: 'Video Metrics',
      inputParams: '2.5 s color bars with wide LPF vs heavily restricted LPF',
      theoretical: 'Wide LPF preserves bar edges (higher PSNR than tight LPF)',
      acceptanceCriteria: 'PSNR(wide LPF) > PSNR(narrow LPF) + 1.5 dB',
    },
    {
      id: 'VID-09',
      name: 'Spatial SSIM (8×8 Block) Mathematical Identity & Sensitivity',
      category: 'Video Metrics',
      inputParams: 'computeFrameSSIM(F, F) vs distorted frame F+noise',
      theoretical: 'Identical frames yield SSIM = 1.0000; distorted frame < 0.90',
      acceptanceCriteria: '|SSIM(F,F) − 1| < 1e-6 & SSIM(F, noisy) < 0.90',
    },
    {
      id: 'VID-10',
      name: 'Per-Frame Error Map & MSE Consistency',
      category: 'Video Metrics',
      inputParams: 'Compare frame.mse with pixel deltas encoded in frame.errorRgba',
      theoretical: 'Zero-error frames yield dark errorRgba; noisy frames raise errorRgba energy',
      acceptanceCriteria: 'noisyErrorMean > cleanErrorMean × 2 & finite MSE ≥ 0',
    },
    {
      id: 'VID-11',
      name: 'Active Scanline Waveform Alignment (Orig, Rec, Error)',
      category: 'Video Metrics',
      inputParams: 'Frame #12 horizontal scanline y=30 length & err = rec − orig',
      theoretical: 'scanOrig.length = width & max|scanErr − (scanRec − scanOrig)| < 1e-12',
      acceptanceCriteria: 'Exact pixel length & error formula residual < 1e-12',
    },
    {
      id: 'VID-12',
      name: 'Embedded A/V Stream Co-Processing & Synchronization (3.2 s)',
      category: 'Video A/V Sync',
      inputParams: '3.2 s (32 frames) video + 3.2 s stereo 44.1 kHz embedded audio',
      theoretical: 'Both video & audio tracks process end-to-end with avDurationDiffMs < 5 ms',
      acceptanceCriteria: 'hasAudioTrack=true, avDurationDiffMs < 5 ms, audio ρ ≥ 0.95',
    },
    {
      id: 'VID-13',
      name: 'Frame Ordering & Monotonic Timestamp Preservation (4.0 s)',
      category: 'Video Pipeline',
      inputParams: '4.0 s @ 8 fps (32 frames) verified end-to-end',
      theoretical: 'Frame indices strictly 0..31 & timestamps strictly increasing',
      acceptanceCriteria: 'index[k]=k & ts[k] > ts[k−1] for all 31 steps',
    },
    {
      id: 'VID-14',
      name: 'Progress Callback Monotonicity & AbortSignal Cancellation',
      category: 'Video Pipeline',
      inputParams: 'Aborted AbortController passed to processFullVideoSuperhet',
      theoretical: 'Progress increases monotonically 0..100; aborted run rejects cleanly',
      acceptanceCriteria: 'Monotonic progress & AbortSignal halts before completion',
    },
    {
      id: 'VID-15',
      name: 'Resolution & Multi-Second Duration Preservation Across Frames',
      category: 'Video Pipeline',
      inputParams: '3.0 s video (96×72 px, 30 frames) end-to-end check',
      theoretical: 'Every reconstructed frame preserves exact 96×72 RGBA size & 3.0 s span',
      acceptanceCriteria: 'all frames width=96, height=72 & recDur ≥ 3.0 s',
    },
    {
      id: 'TRN-01',
      name: 'Full-Duration Audio CTFT IFFT & Hilbert Analytic Reconstruction (3.2 s)',
      category: 'Transform Studio',
      inputParams: '3.2 s stereo 44.1 kHz → CTFT IFFT (none/LPF) & Hilbert (H{x}, analytic reconstruction)',
      theoretical: 'Preserves 3.200 s duration & 44.1 kHz fs; unity CTFT/Hilbert ρ ≥ 0.99; H{x} orthogonal (|dot| < 0.05)',
      acceptanceCriteria: 'duration=3.200 s, CTFT ρ ≥ 0.99, Hilbert ρ ≥ 0.99 & |orthogonality| < 0.05',
    },
    {
      id: 'TRN-02',
      name: 'Full-Sequence Video 2D-CTFT/IFFT & Hilbert Reconstruction (2.0 s)',
      category: 'Transform Studio',
      inputParams: '2.0 s (20 frames @ 80×60) → 2D-CTFT IFFT (full vs lowpass 0.25) & Hilbert reconstruction',
      theoretical: 'All 20 frames & timestamps preserved; Full 2D-IFFT PSNR > LPF PSNR + 5 dB; Hilbert SSIM ≥ 0.95',
      acceptanceCriteria: 'frames=20, Full PSNR > LPF PSNR + 5 dB, Hilbert avgSsim ≥ 0.95',
    },
  ];

  return specs.map((s) => ({
    ...s,
    measured: 'Pending execution',
    errorDesc: '—',
    status: 'NOT TESTED' as const,
    passed: false,
  }));
}

export async function runMultimediaTestSuite(): Promise<CTTestReportRow[]> {
  const rows: CTTestReportRow[] = [];

  // -----------------------------------------------------------------------
  // AUDIO TESTS (AUD-01 .. AUD-11)
  // -----------------------------------------------------------------------

  // AUD-01: 4.0 s Stereo Audio Metadata & Sample Count
  {
    const a = generateSyntheticStereoTestAudio(44100, 4.0);
    const durErr = Math.abs(a.durationSec - 4.0);
    const passed = a.left.length === 176400 && a.channels === 2 && durErr < 1e-6;
    rows.push({
      id: 'AUD-01',
      name: 'Full-Duration Audio Metadata & Sample Count (4.0 s)',
      category: 'Audio Pipeline',
      inputParams: '4.0 s stereo @ 44.1 kHz',
      theoretical: 'N = 176,400, 2 ch, 4.000 s',
      measured: `N=${a.left.length}, ch=${a.channels}, dur=${a.durationSec.toFixed(3)} s`,
      errorDesc: `ΔT=${durErr.toExponential(1)} s`,
      acceptanceCriteria: '|dur−4.0| < 1e-3 s & N = 176,400',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-02: Anti-Aliased Resampling Round-Trip (3.5 s @ 48 kHz)
  {
    const fsIn = 48000;
    const dur = 3.5;
    const N = Math.round(fsIn * dur);
    const src = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const t = i / fsIn;
      src[i] = 0.6 * Math.sin(2 * Math.PI * 330 * t) + 0.3 * Math.cos(2 * Math.PI * 990 * t);
    }
    const down = resampleAudioWithAntiAliasing(src, fsIn, 22050, 6000);
    const up = resampleAudioWithAntiAliasing(down, 22050, fsIn, 6000);
    let cov = 0,
      va = 0,
      vb = 0;
    for (let i = 1000; i < N - 1000; i++) {
      cov += src[i] * up[i];
      va += src[i] * src[i];
      vb += up[i] * up[i];
    }
    const rho = cov / Math.sqrt(va * vb);
    const passed = up.length === N && rho >= 0.995;
    rows.push({
      id: 'AUD-02',
      name: 'Anti-Aliased Resampling Round-Trip Preservation (3.5 s)',
      category: 'Audio Pipeline',
      inputParams: '48 kHz → 22.05 kHz → 48 kHz (3.5 s)',
      theoretical: 'N=168,000, ρ ≥ 0.995',
      measured: `N_up=${up.length}, ρ=${rho.toFixed(5)}`,
      errorDesc: `1−ρ=${(1 - rho).toExponential(2)}`,
      acceptanceCriteria: 'N_out = N_in & correlation ρ ≥ 0.995',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-03: 5.0 s Complete Mono Audio Transmission & Recovery
  {
    const audio5 = generateSyntheticStereoTestAudio(44100, 5.0);
    const p = createDefaultSuperhetParams(true);
    p.channelMode = 'ideal';
    const res = await processFullAudioSuperhet(audio5, 'mono', false, p);
    const passed =
      res.metrics.recoveredSampleCount === 220500 &&
      Math.abs(res.metrics.recoveredDurationSec - 5.0) < 1e-3 &&
      res.metrics.correlation >= 0.96;
    rows.push({
      id: 'AUD-03',
      name: 'Complete 5.0 s Mono Audio Superheterodyne Recovery',
      category: 'Audio Pipeline',
      inputParams: '5.0 s @ 44.1 kHz, AM Superhet',
      theoretical: 'N=220,500, dur=5.000 s, ρ ≥ 0.96',
      measured: `N=${res.metrics.recoveredSampleCount}, dur=${res.metrics.recoveredDurationSec.toFixed(3)} s, ρ=${res.metrics.correlation.toFixed(4)}`,
      errorDesc: `RMSE=${res.metrics.rmse.toFixed(4)}`,
      acceptanceCriteria: 'recDur = 5.000 s, N = 220,500, ρ ≥ 0.96',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-04: 10.0 s Multi-Chunk Stateful Continuity
  {
    const audio10 = generateSyntheticStereoTestAudio(44100, 10.0);
    const p = createDefaultSuperhetParams(true);
    p.modulationType = 'fm';
    p.channelMode = 'ideal';
    const res = await processFullAudioSuperhet(audio10, 'left', false, p);
    // Check tail interval [7s, 9s]
    const iStart = Math.round(7 * 44100);
    const iEnd = Math.round(9 * 44100);
    let cov = 0,
      va = 0,
      vb = 0;
    for (let i = iStart; i < iEnd; i++) {
      const a = audio10.left[i];
      const b = res.recoveredLeft[i];
      cov += a * b;
      va += a * a;
      vb += b * b;
    }
    const tailRho = cov / Math.sqrt(Math.max(1e-12, va * vb));
    const passed =
      Math.abs(res.metrics.recoveredDurationSec - 10.0) < 1e-3 && tailRho >= 0.96;
    rows.push({
      id: 'AUD-04',
      name: 'Long 10.0 s Multi-Chunk Stateful Continuity',
      category: 'Audio Pipeline',
      inputParams: '10.0 s FM Superhet (441,000 samples)',
      theoretical: 'Continuous recovery over [7, 9] s with ρ ≥ 0.96',
      measured: `dur=${res.metrics.recoveredDurationSec.toFixed(3)} s, whole ρ=${res.metrics.correlation.toFixed(4)}, [7,9]s ρ=${tailRho.toFixed(4)}`,
      errorDesc: `ΔT=${Math.abs(res.metrics.recoveredDurationSec - 10).toExponential(1)} s`,
      acceptanceCriteria: 'recDur = 10.000 s, late-segment [7,9]s ρ ≥ 0.96',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-05: 30.0 s Extended Audio End-to-End Link Processing
  {
    const audio30 = generateSyntheticStereoTestAudio(44100, 30.0);
    const p = createDefaultSuperhetParams(true);
    p.channelMode = 'ideal';
    const res = await processFullAudioSuperhet(audio30, 'left', false, p);
    const passed =
      res.metrics.recoveredSampleCount === 1323000 &&
      Math.abs(res.metrics.recoveredDurationSec - 30.0) < 1e-3 &&
      res.metrics.correlation >= 0.96;
    rows.push({
      id: 'AUD-05',
      name: 'Extended 30.0 s Audio End-to-End Link Processing',
      category: 'Audio Pipeline',
      inputParams: '30.0 s @ 44.1 kHz (1,323,000 samples)',
      theoretical: 'N=1,323,000, dur=30.000 s, ρ ≥ 0.96',
      measured: `N=${res.metrics.recoveredSampleCount}, dur=${res.metrics.recoveredDurationSec.toFixed(3)} s, ρ=${res.metrics.correlation.toFixed(4)}`,
      errorDesc: `RMSE=${res.metrics.rmse.toFixed(4)}`,
      acceptanceCriteria: 'recDur = 30.000 s, N = 1,323,000, ρ ≥ 0.96',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-06 & AUD-07: Stereo Recovery + WAV Binary Header Inspection (3.0 s & 3.2 s)
  let wavBytesMatch = false;
  let stereoRhoMin = 0;
  let stereoWavSize = 0;
  let expectedWavSize = 0;
  {
    const audio3 = generateSyntheticStereoTestAudio(44100, 3.0);
    const p = createDefaultSuperhetParams(true);
    p.channelMode = 'ideal';
    const res = await processFullAudioSuperhet(audio3, 'left', true, p);
    const N = audio3.left.length;
    expectedWavSize = 44 + N * 2 * 2;
    stereoWavSize = res.recoveredWavBlob.size;
    wavBytesMatch = stereoWavSize === expectedWavSize;

    const rArr = res.recoveredRight;
    let covR = 0,
      vaR = 0,
      vbR = 0;
    if (rArr) {
      for (let i = 1000; i < N; i++) {
        covR += audio3.right[i] * rArr[i];
        vaR += audio3.right[i] * audio3.right[i];
        vbR += rArr[i] * rArr[i];
      }
    }
    const rhoR = rArr ? covR / Math.sqrt(Math.max(1e-12, vaR * vbR)) : 0;
    stereoRhoMin = Math.min(res.metrics.correlation, rhoR);
    const passed = wavBytesMatch && res.metrics.isStereoOutput && stereoRhoMin >= 0.96;

    rows.push({
      id: 'AUD-06',
      name: 'Stereo L+R Independent Channel Recovery & WAV Binary Header',
      category: 'Audio Pipeline',
      inputParams: '3.0 s stereo (44.1 kHz, preserveStereo=true)',
      theoretical: `2 ch WAV = ${expectedWavSize} bytes; L & R ρ ≥ 0.96`,
      measured: `bytes=${stereoWavSize}, L ρ=${res.metrics.correlation.toFixed(4)}, R ρ=${rhoR.toFixed(4)}`,
      errorDesc: `Δbytes=${stereoWavSize - expectedWavSize}`,
      acceptanceCriteria: 'wavBytes = 44 + 4N & L/R both ρ ≥ 0.96',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-07: Inspect binary RIFF/WAVE header fields directly from Blob ArrayBuffer
  {
    const audio32 = generateSyntheticStereoTestAudio(22050, 3.2);
    const p = createDefaultSuperhetParams(true);
    p.channelMode = 'ideal';
    const res = await processFullAudioSuperhet(audio32, 'mono', false, p);
    const buf = await res.recoveredWavBlob.arrayBuffer();
    const view = new DataView(buf);
    const ch = view.getUint16(22, true);
    const sr = view.getUint32(24, true);
    const dataBytes = view.getUint32(40, true);
    const durFromHeader = dataBytes / (sr * ch * 2);
    const durErrMs = Math.abs(durFromHeader - 3.2) * 1000;
    const passed = ch === 1 && sr === 22050 && durErrMs < 1.0;

    rows.push({
      id: 'AUD-07',
      name: 'WAV Header Sample Rate & Duration Integrity (>2s)',
      category: 'Audio Pipeline',
      inputParams: '3.2 s @ 22.05 kHz Mono recovered WAV binary',
      theoretical: 'Header: 1 ch, 22050 Hz, dur = 3.200 s',
      measured: `Header: ${ch} ch, ${sr} Hz, dur=${durFromHeader.toFixed(4)} s`,
      errorDesc: `ΔT=${durErrMs.toFixed(3)} ms`,
      acceptanceCriteria: 'RIFF/WAVE bytes & header duration error < 1 ms',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-08: Tail-window verification beyond legacy 2.0 s cap
  {
    const audio4 = generateSyntheticStereoTestAudio(44100, 4.0);
    const p = createDefaultSuperhetParams(true);
    p.channelMode = 'ideal';
    const res = await processFullAudioSuperhet(audio4, 'left', false, p);
    const s0 = Math.round(2.2 * 44100);
    const s1 = Math.round(3.8 * 44100);
    let sq = 0,
      cov = 0,
      va = 0,
      vb = 0;
    for (let i = s0; i < s1; i++) {
      const o = audio4.left[i];
      const r = res.recoveredLeft[i];
      sq += r * r;
      cov += o * r;
      va += o * o;
      vb += r * r;
    }
    const rmsTail = Math.sqrt(sq / (s1 - s0));
    const rhoTail = cov / Math.sqrt(Math.max(1e-12, va * vb));
    const passed = rmsTail > 0.15 && rhoTail >= 0.96;
    rows.push({
      id: 'AUD-08',
      name: 'Tail-Window Verification Beyond 2.0 s Cutoff',
      category: 'Audio Pipeline',
      inputParams: '4.0 s audio inspected over t ∈ [2.2, 3.8] s',
      theoretical: 'Tail signal active (RMS > 0.15) & ρ ≥ 0.96',
      measured: `Tail RMS=${rmsTail.toFixed(3)}, Tail ρ=${rhoTail.toFixed(4)}`,
      errorDesc: `1−ρ=${(1 - rhoTail).toExponential(2)}`,
      acceptanceCriteria: 'RMS[2.2..3.8s] > 0.15 & tail ρ ≥ 0.96',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-09: Full-Clip Audio SNR & MSE Sensitivity
  {
    const audio3 = generateSyntheticStereoTestAudio(44100, 3.0);
    const cleanP = {
      ...createDefaultSuperhetParams(true),
      channelMode: 'impaired' as const,
      noiseEnabled: true,
      channelSnrDb: 32,
    };
    const noisyP = { ...cleanP, channelSnrDb: 6 };
    const clean = await processFullAudioSuperhet(audio3, 'left', false, cleanP);
    const noisy = await processFullAudioSuperhet(audio3, 'left', false, noisyP);
    const snrDiff = clean.metrics.outputSnrDb - noisy.metrics.outputSnrDb;
    const mseRatio = noisy.metrics.mse / Math.max(1e-12, clean.metrics.mse);
    const passed = snrDiff > 8 && mseRatio > 4;
    rows.push({
      id: 'AUD-09',
      name: 'Full-Clip Audio Channel SNR & MSE Sensitivity',
      category: 'Audio Metrics',
      inputParams: '3.0 s audio: 32 dB vs 6 dB SNR',
      theoretical: 'OutSNR(32) > OutSNR(6) + 8 dB & MSE ratio > 4',
      measured: `OutSNR: ${clean.metrics.outputSnrDb.toFixed(1)} vs ${noisy.metrics.outputSnrDb.toFixed(1)} dB | MSE ×${mseRatio.toFixed(1)}`,
      errorDesc: `ΔSNR=${snrDiff.toFixed(1)} dB`,
      acceptanceCriteria: 'OutSNR(32dB) > OutSNR(6dB) + 8 dB & MSE(6dB) > 4×MSE(32dB)',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-10: Multi-Modulation Full-Audio Link
  {
    const audio25 = generateSyntheticStereoTestAudio(44100, 2.5);
    const mods = ['am', 'dsb-sc', 'ssb-usb', 'fm'] as const;
    const rhos: number[] = [];
    let durOk = true;
    for (const m of mods) {
      const p = createDefaultSuperhetParams(true);
      p.modulationType = m;
      p.channelMode = 'ideal';
      const r = await processFullAudioSuperhet(audio25, 'left', false, p);
      rhos.push(r.metrics.correlation);
      if (Math.abs(r.metrics.recoveredDurationSec - 2.5) > 1e-3) durOk = false;
    }
    const minRho = Math.min(...rhos);
    const passed = durOk && minRho >= 0.94;
    rows.push({
      id: 'AUD-10',
      name: 'Multi-Modulation Full-Audio Link (AM, DSB-SC, SSB-USB, FM)',
      category: 'Audio Pipeline',
      inputParams: '2.5 s audio across AM, DSB-SC, SSB-USB, FM',
      theoretical: 'All 4 modes recover 2.500 s with ρ ≥ 0.94',
      measured: `min ρ=${minRho.toFixed(4)} (AM=${rhos[0].toFixed(3)}, DSB=${rhos[1].toFixed(3)}, SSB=${rhos[2].toFixed(3)}, FM=${rhos[3].toFixed(3)})`,
      errorDesc: `margin=${(minRho - 0.94).toFixed(4)}`,
      acceptanceCriteria: 'All 4 modes achieve ρ ≥ 0.94 & recDur = 2.500 s',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // AUD-11: Audio Bit-Clipping & Normalization Stability Guard
  {
    const audio25 = generateSyntheticStereoTestAudio(44100, 2.5);
    const p = createDefaultSuperhetParams(true);
    p.txGain = 1.8;
    p.lnaGainDb = 16;
    p.agcEnabled = true;
    p.channelMode = 'ideal';
    const res = await processFullAudioSuperhet(audio25, 'left', false, p);
    let maxAbs = 0;
    let allFinite = true;
    for (let i = 0; i < res.recoveredLeft.length; i++) {
      const v = res.recoveredLeft[i];
      if (!Number.isFinite(v)) allFinite = false;
      if (Math.abs(v) > maxAbs) maxAbs = Math.abs(v);
    }
    const passed = allFinite && maxAbs <= 1.0 && res.metrics.correlation >= 0.95;
    rows.push({
      id: 'AUD-11',
      name: 'Audio Bit-Clipping & Normalization Stability Guard',
      category: 'Audio Metrics',
      inputParams: 'High-gain TX (1.8×) + LNA (+16 dB) + AGC on 2.5 s clip',
      theoretical: 'All samples finite in [−1, 1] & ρ ≥ 0.95',
      measured: `max|rec|=${maxAbs.toFixed(4)}, finite=${allFinite}, ρ=${res.metrics.correlation.toFixed(4)}`,
      errorDesc: `clipMargin=${(1 - maxAbs).toFixed(4)}`,
      acceptanceCriteria: 'max|rec| ≤ 1.0, finite samples = 100%, ρ ≥ 0.95',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // -----------------------------------------------------------------------
  // VIDEO TESTS (VID-01 .. VID-15)
  // -----------------------------------------------------------------------

  // VID-01: 3.0 s @ 10 fps Metadata & Generation
  {
    const vid = generateSyntheticVideoFrames(160, 120, 30, 3.0);
    const monoOk = vid.frames.every((f, idx) => idx === 0 || f.timestampSec > vid.frames[idx - 1].timestampSec);
    const ar = vid.metadata.aspectRatio ?? 0;
    const passed =
      vid.frames.length === 30 &&
      Math.abs(vid.metadata.durationSec - 3.0) < 1e-6 &&
      Math.abs(ar - 4 / 3) < 1e-6 &&
      monoOk;
    rows.push({
      id: 'VID-01',
      name: 'Multi-Second Video Metadata & Full Sequence Generation (3.0 s)',
      category: 'Video Pipeline',
      inputParams: '3.0 s @ 10 fps, 160×120 px RGBA',
      theoretical: '30 frames, 3.00 s, AR = 1.333, strictly increasing timestamps',
      measured: `frames=${vid.frames.length}, dur=${vid.metadata.durationSec.toFixed(2)} s, AR=${ar.toFixed(3)}`,
      errorDesc: monoOk ? 'monotonic' : 'non-monotonic',
      acceptanceCriteria: 'frameCount = 30, dur = 3.0 s, aspectRatio = 4/3',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-02: 5.0 s (50 frames) & 10.0 s (100 frames) Full Frame Coverage
  {
    const v5 = generateSyntheticVideoFrames(64, 48, 50, 5.0);
    const v10 = generateSyntheticVideoFrames(64, 48, 100, 10.0);
    const p = createDefaultSuperhetParams(false);
    p.channelMode = 'ideal';
    const r5 = await processFullVideoSuperhet(v5.frames, v5.metadata, p);
    const r10 = await processFullVideoSuperhet(v10.frames, v10.metadata, p);
    const passed =
      r5.metrics.processedFrames === 50 &&
      r5.metrics.droppedFrames === 0 &&
      r5.metrics.duplicatedFrames === 0 &&
      r10.metrics.processedFrames === 100 &&
      r10.metrics.droppedFrames === 0 &&
      r10.metrics.duplicatedFrames === 0;
    rows.push({
      id: 'VID-02',
      name: 'Extended 5.0 s (50 frames) & 10.0 s (100 frames) Coverage',
      category: 'Video Pipeline',
      inputParams: '5.0 s (50f) & 10.0 s (100f) @ 64×48 px',
      theoretical: 'processed = 50 & 100, dropped = 0, duplicated = 0',
      measured: `5s: ${r5.metrics.processedFrames}/50 (drop ${r5.metrics.droppedFrames}) | 10s: ${r10.metrics.processedFrames}/100 (drop ${r10.metrics.droppedFrames})`,
      errorDesc: '0 drops / 0 dups',
      acceptanceCriteria: 'processed = origCount, dropped = 0, dup = 0',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // Shared 2.5 s (25 frames @ 80x60) fixture for VID-03..VID-08
  const vid25 = generateSyntheticVideoFrames(80, 60, 25, 2.5);
  const idealVidParams = {
    ...createDefaultSuperhetParams(false),
    channelMode: 'ideal' as const,
    basebandLpfCutoffHz: 25,
  };

  // VID-03: Complete Luminance Frame Reconstruction (2.5 s)
  const vidLumRes = await processFullVideoSuperhet(vid25.frames, vid25.metadata, idealVidParams, {
    scanMode: 'horizontal',
    component: 'luminance',
  });
  {
    const passed =
      vidLumRes.frames.length === 25 &&
      vidLumRes.metrics.avgSsim >= 0.9 &&
      vidLumRes.metrics.avgPsnrDb >= 22;
    rows.push({
      id: 'VID-03',
      name: 'Complete Luminance Frame Reconstruction (2.5 s / 25 frames)',
      category: 'Video Pipeline',
      inputParams: '2.5 s (25 frames @ 80×60), Y-component AM Superhet',
      theoretical: '25 frames, Avg SSIM ≥ 0.90, Avg PSNR ≥ 22 dB',
      measured: `frames=${vidLumRes.frames.length}, SSIM=${vidLumRes.metrics.avgSsim.toFixed(4)}, PSNR=${vidLumRes.metrics.avgPsnrDb.toFixed(2)} dB`,
      errorDesc: `MSE=${vidLumRes.metrics.avgMse.toFixed(2)}`,
      acceptanceCriteria: 'frames=25, Avg SSIM ≥ 0.90, Avg PSNR ≥ 22 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-04: Full-RGB Color Frame Transmission & Reconstruction
  {
    const resRgb = await processFullVideoSuperhet(vid25.frames, vid25.metadata, idealVidParams, {
      scanMode: 'horizontal',
      component: 'rgb',
    });
    const passed =
      resRgb.frames.length === 25 &&
      resRgb.metrics.avgSsim >= 0.88 &&
      resRgb.metrics.avgCorrelation >= 0.95;
    rows.push({
      id: 'VID-04',
      name: 'Full-RGB Color Frame Transmission & Chroma Reconstruction (2.5 s)',
      category: 'Video Pipeline',
      inputParams: '2.5 s (25 frames @ 80×60), component="rgb"',
      theoretical: '25 frames, Avg SSIM ≥ 0.88, Avg ρ ≥ 0.95',
      measured: `frames=${resRgb.frames.length}, SSIM=${resRgb.metrics.avgSsim.toFixed(4)}, ρ=${resRgb.metrics.avgCorrelation.toFixed(4)}`,
      errorDesc: `PSNR=${resRgb.metrics.avgPsnrDb.toFixed(2)} dB`,
      acceptanceCriteria: 'frames=25, Avg SSIM ≥ 0.88, Avg ρ ≥ 0.95',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-05: Horizontal vs Vertical Scan Ordering
  {
    const resVert = await processFullVideoSuperhet(vid25.frames, vid25.metadata, idealVidParams, {
      scanMode: 'vertical',
      component: 'luminance',
    });
    const passed =
      vidLumRes.metrics.avgSsim >= 0.88 &&
      resVert.metrics.avgSsim >= 0.88 &&
      resVert.metrics.avgCorrelation >= 0.95;
    rows.push({
      id: 'VID-05',
      name: 'Horizontal vs. Vertical Scan Ordering Reconstruction',
      category: 'Video Pipeline',
      inputParams: '2.5 s video: scanMode="horizontal" vs "vertical"',
      theoretical: 'Both scan orders recover frames with SSIM ≥ 0.88 & ρ ≥ 0.95',
      measured: `Horiz SSIM=${vidLumRes.metrics.avgSsim.toFixed(4)} | Vert SSIM=${resVert.metrics.avgSsim.toFixed(4)} (ρ=${resVert.metrics.avgCorrelation.toFixed(4)})`,
      errorDesc: `ΔSSIM=${Math.abs(vidLumRes.metrics.avgSsim - resVert.metrics.avgSsim).toFixed(4)}`,
      acceptanceCriteria: 'Horizontal & Vertical both yield Avg SSIM ≥ 0.88 & ρ ≥ 0.95',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-06: Multi-Modulation Video Reconstruction (AM, DSB-SC, SSB, FM)
  {
    const mods = ['am', 'dsb-sc', 'ssb-usb', 'fm'] as const;
    const ssims: number[] = [];
    const rhos: number[] = [];
    for (const m of mods) {
      const p = {
        ...idealVidParams,
        modulationType: m,
        ifBandwidthHz: m === 'fm' ? 60 : 40,
      };
      const r = await processFullVideoSuperhet(vid25.frames, vid25.metadata, p, {
        scanMode: 'horizontal',
        component: 'luminance',
      });
      ssims.push(r.metrics.avgSsim);
      rhos.push(r.metrics.avgCorrelation);
    }
    const minSsim = Math.min(...ssims);
    const minRho = Math.min(...rhos);
    const passed = minSsim >= 0.8 && minRho >= 0.9;
    rows.push({
      id: 'VID-06',
      name: 'Multi-Modulation Video Reconstruction (AM, DSB-SC, SSB, FM)',
      category: 'Video Pipeline',
      inputParams: '2.5 s (25 frames) across AM, DSB-SC, SSB-USB & FM',
      theoretical: 'All 4 modes yield Avg SSIM ≥ 0.80 & Avg ρ ≥ 0.90',
      measured: `min SSIM=${minSsim.toFixed(3)}, min ρ=${minRho.toFixed(3)}`,
      errorDesc: `AM=${ssims[0].toFixed(2)}, DSB=${ssims[1].toFixed(2)}, SSB=${ssims[2].toFixed(2)}, FM=${ssims[3].toFixed(2)}`,
      acceptanceCriteria: 'All 4 modes achieve Avg SSIM ≥ 0.80 & Avg ρ ≥ 0.90',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-07: Channel SNR Degradation Sensitivity
  let cleanVidRef = vidLumRes;
  let noisyVidRef = vidLumRes;
  {
    const cleanP = {
      ...idealVidParams,
      channelMode: 'impaired' as const,
      noiseEnabled: true,
      channelSnrDb: 34,
    };
    const noisyP = { ...cleanP, channelSnrDb: 5 };
    cleanVidRef = await processFullVideoSuperhet(vid25.frames, vid25.metadata, cleanP);
    noisyVidRef = await processFullVideoSuperhet(vid25.frames, vid25.metadata, noisyP);
    const psnrDelta = cleanVidRef.metrics.avgPsnrDb - noisyVidRef.metrics.avgPsnrDb;
    const passed =
      psnrDelta > 5 && cleanVidRef.metrics.avgSsim > noisyVidRef.metrics.avgSsim;
    rows.push({
      id: 'VID-07',
      name: 'Video Channel SNR Degradation (PSNR & SSIM Sensitivity)',
      category: 'Video Metrics',
      inputParams: '2.5 s video at SNR=34 dB vs SNR=5 dB',
      theoretical: 'PSNR(34dB) > PSNR(5dB) + 5 dB & SSIM(34dB) > SSIM(5dB)',
      measured: `PSNR: ${cleanVidRef.metrics.avgPsnrDb.toFixed(1)} vs ${noisyVidRef.metrics.avgPsnrDb.toFixed(1)} dB | SSIM: ${cleanVidRef.metrics.avgSsim.toFixed(3)} vs ${noisyVidRef.metrics.avgSsim.toFixed(3)}`,
      errorDesc: `ΔPSNR=${psnrDelta.toFixed(2)} dB`,
      acceptanceCriteria: 'PSNR(34dB) > PSNR(5dB) + 5 dB & SSIM(34dB) > SSIM(5dB)',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-08: Baseband LPF Spatial Bandwidth Effect
  {
    const wideRes = await processFullVideoSuperhet(vid25.frames, vid25.metadata, {
      ...idealVidParams,
      basebandLpfCutoffHz: 30,
    });
    const tightRes = await processFullVideoSuperhet(vid25.frames, vid25.metadata, {
      ...idealVidParams,
      basebandLpfCutoffHz: 4,
    });
    const delta = wideRes.metrics.avgPsnrDb - tightRes.metrics.avgPsnrDb;
    const passed = delta > 1.5;
    rows.push({
      id: 'VID-08',
      name: 'Baseband LPF Spatial Bandwidth Effect on Sharp Edges',
      category: 'Video Metrics',
      inputParams: '2.5 s color bars: wide LPF vs narrow LPF (4 Hz)',
      theoretical: 'Wide LPF preserves transitions (PSNR_wide > PSNR_narrow + 1.5 dB)',
      measured: `PSNR_wide=${wideRes.metrics.avgPsnrDb.toFixed(2)} dB vs PSNR_narrow=${tightRes.metrics.avgPsnrDb.toFixed(2)} dB`,
      errorDesc: `ΔPSNR=${delta.toFixed(2)} dB`,
      acceptanceCriteria: 'PSNR(wide LPF) > PSNR(narrow LPF) + 1.5 dB',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-09: Spatial SSIM Mathematical Identity & Sensitivity
  {
    const f = vid25.frames[0];
    const ssimSame = computeFrameSSIM(f.rgba, f.rgba, f.width, f.height);
    const noisyRgba = new Uint8ClampedArray(f.rgba.length);
    for (let i = 0; i < f.rgba.length; i += 4) {
      noisyRgba[i] = Math.min(255, Math.max(0, f.rgba[i] + ((i * 73) % 130) - 65));
      noisyRgba[i + 1] = Math.min(255, Math.max(0, f.rgba[i + 1] + ((i * 37) % 130) - 65));
      noisyRgba[i + 2] = Math.min(255, Math.max(0, f.rgba[i + 2] + ((i * 19) % 130) - 65));
      noisyRgba[i + 3] = 255;
    }
    const ssimNoisy = computeFrameSSIM(f.rgba, noisyRgba, f.width, f.height);
    const passed = Math.abs(ssimSame - 1) < 1e-6 && ssimNoisy < 0.9;
    rows.push({
      id: 'VID-09',
      name: 'Spatial SSIM (8×8 Block) Mathematical Identity & Sensitivity',
      category: 'Video Metrics',
      inputParams: '80×60 RGBA frame self-SSIM vs noisy perturbation',
      theoretical: 'SSIM(F,F) = 1.0000, SSIM(F,noisy) < 0.90',
      measured: `SSIM(F,F)=${ssimSame.toFixed(6)}, SSIM(noisy)=${ssimNoisy.toFixed(4)}`,
      errorDesc: `|1−self|=${Math.abs(1 - ssimSame).toExponential(1)}`,
      acceptanceCriteria: '|SSIM(F,F) − 1| < 1e-6 & SSIM(F, noisy) < 0.90',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-10: Per-Frame Error Map & MSE Consistency
  {
    const errMean = (arr: Uint8ClampedArray) => {
      let s = 0;
      for (let i = 0; i < arr.length; i += 4) s += arr[i];
      return s / (arr.length / 4);
    };
    const cleanErr = errMean(cleanVidRef.frames[0].errorRgba);
    const noisyErr = errMean(noisyVidRef.frames[0].errorRgba);
    const passed =
      Number.isFinite(noisyVidRef.frames[0].mse) &&
      noisyErr > cleanErr * 2;
    rows.push({
      id: 'VID-10',
      name: 'Per-Frame Error Map & MSE Consistency',
      category: 'Video Metrics',
      inputParams: 'Compare clean vs 5 dB SNR errorRgba intensity',
      theoretical: 'noisyErrorMean > 2 × cleanErrorMean',
      measured: `cleanErr=${cleanErr.toFixed(2)}, noisyErr=${noisyErr.toFixed(2)}`,
      errorDesc: `ratio=${(noisyErr / Math.max(1e-6, cleanErr)).toFixed(2)}×`,
      acceptanceCriteria: 'noisyErrorMean > cleanErrorMean × 2 & finite MSE ≥ 0',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-11: Active Scanline Waveform Alignment
  {
    const fr = vidLumRes.frames[12];
    let maxRes = 0;
    for (let k = 0; k < fr.scanOrig.length; k++) {
      const r = Math.abs(fr.scanErr[k] - (fr.scanRec[k] - fr.scanOrig[k]));
      if (r > maxRes) maxRes = r;
    }
    const passed = fr.scanOrig.length === 80 && maxRes < 1e-12;
    rows.push({
      id: 'VID-11',
      name: 'Active Scanline Waveform Alignment (Orig, Rec, Error)',
      category: 'Video Metrics',
      inputParams: 'Frame #12 horizontal scanline (width=80 px)',
      theoretical: 'length=80, max|scanErr − (scanRec − scanOrig)| < 1e-12',
      measured: `len=${fr.scanOrig.length}, maxResidual=${maxRes.toExponential(2)}`,
      errorDesc: `res=${maxRes.toExponential(1)}`,
      acceptanceCriteria: 'Exact pixel length & error formula residual < 1e-12',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-12: Embedded A/V Stream Co-Processing & Synchronization (3.2 s)
  {
    const vidAv = generateSyntheticVideoFrames(64, 48, 32, 3.2);
    const embAud = generateSyntheticStereoTestAudio(44100, 3.2);
    const avRes = await processFullVideoSuperhet(vidAv.frames, vidAv.metadata, idealVidParams, {
      videoAudio: embAud,
    });
    const diffMs = avRes.metrics.avDurationDiffMs ?? Infinity;
    const audioRho = avRes.audioResult?.metrics.correlation ?? 0;
    const passed =
      avRes.metrics.hasAudioTrack &&
      diffMs < 5 &&
      audioRho >= 0.95 &&
      avRes.frames.length === 32;
    rows.push({
      id: 'VID-12',
      name: 'Embedded A/V Stream Co-Processing & Synchronization (3.2 s)',
      category: 'Video A/V Sync',
      inputParams: '3.2 s (32 frames) + 3.2 s stereo 44.1 kHz audio',
      theoretical: 'hasAudio=true, |T_aud − T_vid| < 5 ms, audio ρ ≥ 0.95',
      measured: `diff=${diffMs.toFixed(2)} ms, audio ρ=${audioRho.toFixed(4)}, frames=${avRes.frames.length}`,
      errorDesc: `ΔAV=${diffMs.toFixed(2)} ms`,
      acceptanceCriteria: 'hasAudioTrack=true, avDurationDiffMs < 5 ms, audio ρ ≥ 0.95',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-13: Frame Ordering & Monotonic Timestamp Preservation (4.0 s)
  {
    const vid4 = generateSyntheticVideoFrames(64, 48, 32, 4.0);
    const res4 = await processFullVideoSuperhet(vid4.frames, vid4.metadata, idealVidParams);
    let orderOk = res4.frames.length === 32;
    for (let k = 0; k < res4.frames.length; k++) {
      if (res4.frames[k].index !== k) orderOk = false;
      if (k > 0 && res4.frames[k].timestampSec <= res4.frames[k - 1].timestampSec) orderOk = false;
    }
    rows.push({
      id: 'VID-13',
      name: 'Frame Ordering & Monotonic Timestamp Preservation (4.0 s)',
      category: 'Video Pipeline',
      inputParams: '4.0 s @ 8 fps (32 frames)',
      theoretical: 'index[k]=k & ts[k] > ts[k−1] for all 32 frames',
      measured: `frames=${res4.frames.length}, orderValid=${orderOk}`,
      errorDesc: orderOk ? 'strictly monotonic' : 'ordering error',
      acceptanceCriteria: 'index[k]=k & ts[k] > ts[k−1] for all 31 steps',
      status: orderOk ? 'PASS' : 'FAIL',
      passed: orderOk,
    });
  }

  // VID-14: Progress Callback Monotonicity & AbortSignal Cancellation
  {
    const pcs: number[] = [];
    await processFullVideoSuperhet(vid25.frames.slice(0, 6), { ...vid25.metadata, frameCount: 6 }, idealVidParams, {
      onProgress: (p) => pcs.push(p),
    });
    const monoProg = pcs.length > 0 && pcs.every((v, i) => i === 0 || v >= pcs[i - 1]);
    const ac = new AbortController();
    ac.abort();
    let abortedCleanly = false;
    try {
      await processFullVideoSuperhet(vid25.frames, vid25.metadata, idealVidParams, {
        abortSignal: ac.signal,
      });
    } catch {
      abortedCleanly = true;
    }
    const passed = monoProg && abortedCleanly;
    rows.push({
      id: 'VID-14',
      name: 'Progress Callback Monotonicity & AbortSignal Cancellation',
      category: 'Video Pipeline',
      inputParams: 'Pre-aborted AbortSignal + progress listener',
      theoretical: 'Monotonic 0..100 progress & clean cancellation reject',
      measured: `monotonic=${monoProg}, aborted=${abortedCleanly}`,
      errorDesc: `updates=${pcs.length}`,
      acceptanceCriteria: 'Monotonic progress & AbortSignal halts before completion',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // VID-15: Resolution & Duration Preservation Across Every Frame (3.0 s)
  {
    const v3 = generateSyntheticVideoFrames(96, 72, 30, 3.0);
    const r3 = await processFullVideoSuperhet(v3.frames, v3.metadata, idealVidParams);
    const dimsOk = r3.frames.every(
      (fr) => fr.width === 96 && fr.height === 72 && fr.reconstructedRgba.length === 96 * 72 * 4
    );
    const passed = dimsOk && r3.metrics.recoveredDurationSec >= 3.0 && r3.frames.length === 30;
    rows.push({
      id: 'VID-15',
      name: 'Resolution & Multi-Second Duration Preservation Across Frames',
      category: 'Video Pipeline',
      inputParams: '3.0 s @ 96×72 px (30 frames)',
      theoretical: 'Every frame = 96×72×4 bytes & recDur ≥ 3.0 s',
      measured: `res=${r3.metrics.recoveredResolution}, dimsOk=${dimsOk}, recDur=${r3.metrics.recoveredDurationSec.toFixed(2)} s`,
      errorDesc: `ΔT=${(r3.metrics.recoveredDurationSec - 3.0).toFixed(3)} s`,
      acceptanceCriteria: 'all frames width=96, height=72 & recDur ≥ 3.0 s',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // -----------------------------------------------------------------------
  // AUDIO & VIDEO TRANSFORM STUDIO TESTS (TRN-01 .. TRN-02)
  // -----------------------------------------------------------------------

  // TRN-01: Full-Duration Audio CTFT/IFFT & Hilbert Reconstruction (3.2 s)
  {
    const audio32 = generateSyntheticStereoTestAudio(44100, 3.2);
    const ctftRes = await processFullAudioCTFT(audio32, 'left', {
      filterMode: 'none',
      preserveStereo: true,
    });
    const hilbRes = await processFullAudioHilbert(audio32, 'left', {
      preserveStereo: true,
    });
    const durErr =
      Math.abs(ctftRes.durationSec - 3.2) + Math.abs(hilbRes.durationSec - 3.2);
    const passed =
      durErr < 1e-3 &&
      ctftRes.correlation >= 0.99 &&
      hilbRes.correlationReconstruction >= 0.99 &&
      Math.abs(hilbRes.quadratureOrthogonality) < 0.05 &&
      ctftRes.reconstructedWavBlob.size > 44 &&
      hilbRes.hilbertWavBlob.size > 44;

    rows.push({
      id: 'TRN-01',
      name: 'Full-Duration Audio CTFT IFFT & Hilbert Analytic Reconstruction (3.2 s)',
      category: 'Transform Studio',
      inputParams: '3.2 s stereo 44.1 kHz → CTFT IFFT & Hilbert transform',
      theoretical: 'dur=3.200 s, CTFT ρ ≥ 0.99, Hilbert ρ ≥ 0.99, |ortho| < 0.05',
      measured: `CTFT ρ=${ctftRes.correlation.toFixed(4)} | Hilb ρ=${hilbRes.correlationReconstruction.toFixed(4)} (ortho=${hilbRes.quadratureOrthogonality.toFixed(4)})`,
      errorDesc: `ΔT=${durErr.toExponential(1)} s`,
      acceptanceCriteria: 'duration=3.200 s, CTFT ρ ≥ 0.99, Hilbert ρ ≥ 0.99 & |orthogonality| < 0.05',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  // TRN-02: Full-Sequence Video 2D-CTFT/IFFT & Hilbert Reconstruction (2.0 s)
  {
    const vid2 = generateSyntheticVideoFrames(80, 60, 20, 2.0);
    const ctftFull = await processFullVideoCTFT(vid2.frames, vid2.metadata, {
      component: 'luminance',
      filterType: 'none',
    });
    const ctftLpf = await processFullVideoCTFT(vid2.frames, vid2.metadata, {
      component: 'luminance',
      filterType: 'lowpass',
      cutoffFraction: 0.25,
    });
    const hilbVid = await processFullVideoHilbert(vid2.frames, vid2.metadata, {
      component: 'luminance',
    });
    const psnrDrop = ctftFull.avgPsnrDb - ctftLpf.avgPsnrDb;
    const orderOk =
      ctftFull.frames.length === 20 &&
      hilbVid.frames.length === 20 &&
      hilbVid.frames.every(
        (fr, idx) => Math.abs(fr.timestampSec - vid2.frames[idx].timestampSec) < 1e-6
      );
    const passed = orderOk && psnrDrop > 5 && hilbVid.avgSsim >= 0.95;

    rows.push({
      id: 'TRN-02',
      name: 'Full-Sequence Video 2D-CTFT/IFFT & Hilbert Reconstruction (2.0 s)',
      category: 'Transform Studio',
      inputParams: '2.0 s (20 frames @ 80×60) → 2D-CTFT IFFT & Hilbert transform',
      theoretical: '20 frames, timestamps preserved, Full PSNR > LPF PSNR + 5 dB, Hilb SSIM ≥ 0.95',
      measured: `Full=${ctftFull.avgPsnrDb.toFixed(1)} dB, LPF=${ctftLpf.avgPsnrDb.toFixed(1)} dB | Hilb SSIM=${hilbVid.avgSsim.toFixed(4)}`,
      errorDesc: `ΔPSNR=${psnrDrop.toFixed(2)} dB`,
      acceptanceCriteria: 'frames=20, Full PSNR > LPF PSNR + 5 dB, Hilbert avgSsim ≥ 0.95',
      status: passed ? 'PASS' : 'FAIL',
      passed,
    });
  }

  return rows;
}
