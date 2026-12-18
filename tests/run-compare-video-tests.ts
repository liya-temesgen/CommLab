import assert from 'node:assert/strict';
import {
  buildFrameErrorHeatmapRgba,
  generateFullColorTestVideo,
  processFullColorVideoAcrossSchemes,
} from '../src/dsp/compareVideo';
import type { ExtractedVideoFrameData } from '../src/dsp/mediaInputs';
import type {
  ComparisonChannelConfig,
  ComparisonSchemeParams,
  ModulationSchemeId,
} from '../src/dsp/modulationComparison';

const ALL_SCHEMES: ModulationSchemeId[] = ['am', 'dsb', 'ssb', 'fm', 'pm'];

const DEFAULT_PARAMS: ComparisonSchemeParams = {
  am: { modulationIndex: 0.75, demodulator: 'auto' },
  dsb: { loPhaseErrorDeg: 0 },
  ssb: { sideband: 'USB', method: 'phase-shift' },
  fm: { kf: 120, detector: 'pll' },
  pm: { kp: 1.5, demodulator: 'pll' },
};

function makeColorBarsFrames(width = 64, height = 48, frameCount = 6): ExtractedVideoFrameData[] {
  const frames: ExtractedVideoFrameData[] = [];
  for (let f = 0; f < frameCount; f++) {
    const rgba = new Uint8ClampedArray(width * height * 4);
    const boxX = Math.round(((f + 0.5) / frameCount) * (width - 12));
    const boxY = Math.round(height * 0.65);

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        let r = 30;
        let g = 30;
        let b = 30;

        if (y < Math.floor(height * 0.55)) {
          const third = Math.floor((x / width) * 3);
          if (third === 0) {
            r = 235;
            g = 25;
            b = 25;
          } else if (third === 1) {
            r = 25;
            g = 235;
            b = 25;
          } else {
            r = 25;
            g = 25;
            b = 235;
          }
        } else {
          // Gradient ramp + moving bright magenta/yellow block
          const grad = Math.round((x / Math.max(1, width - 1)) * 200) + 25;
          r = grad;
          g = grad;
          b = grad;
          if (x >= boxX && x < boxX + 10 && y >= boxY && y < boxY + 10) {
            r = 245;
            g = 210;
            b = 20;
          }
        }

        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = 255;
      }
    }

    frames.push({
      index: f,
      timestampSec: f / 15,
      width,
      height,
      rgba,
    });
  }
  return frames;
}

function sampleRegionRgb(rgba: Uint8ClampedArray, width: number, x0: number, y0: number, w: number, h: number) {
  let r = 0;
  let g = 0;
  let b = 0;
  let cnt = 0;
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const idx = (y * width + x) * 4;
      r += rgba[idx];
      g += rgba[idx + 1];
      b += rgba[idx + 2];
      cnt++;
    }
  }
  return { r: r / cnt, g: g / cnt, b: b / cnt };
}

function countByteDifferences(a: Uint8ClampedArray, b: Uint8ClampedArray): number {
  let diff = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2]) {
      diff++;
    }
  }
  return diff;
}

async function runTests() {
  console.log('=== Compare Lab Full-Color RGB Video E2E Verification ===');

  // 1. Test synthetic color video generator presets
  const synth = generateFullColorTestVideo('balanced', '15', 0.6);
  assert.equal(synth.metadata.qualityPreset, 'balanced');
  assert.equal(synth.metadata.extractWidth, 96);
  assert.equal(synth.frames.length, 9);
  console.log(`[PASS] CV-01: Full-color synthetic generator created ${synth.frames.length} frames (${synth.metadata.extractWidth}x${synth.metadata.extractHeight})`);

  // 2. Test full 5-scheme pipeline on RGB color bars + moving target
  const colorFrames = makeColorBarsFrames(64, 48, 6);
  const progressEvents: number[] = [];

  const cleanChannel: ComparisonChannelConfig = {
    noiseEnabled: false,
    snrDb: 25,
    channelGain: 1.0,
    noiseSeed: 1337,
  };
  const highSnrChannel: ComparisonChannelConfig = {
    noiseEnabled: true,
    snrDb: 30,
    channelGain: 1.0,
    noiseSeed: 1337,
  };
  const lowSnrChannel: ComparisonChannelConfig = {
    noiseEnabled: true,
    snrDb: 4,
    channelGain: 1.0,
    noiseSeed: 1337,
  };

  const highRes = await processFullColorVideoAcrossSchemes(
    colorFrames,
    15,
    colorFrames.length / 15,
    DEFAULT_PARAMS,
    highSnrChannel,
    {
      onProgress: (p) => progressEvents.push(p.pct),
    }
  );

  assert.equal(highRes.frameCount, colorFrames.length, 'Must process all frames without skipping');
  assert.equal(progressEvents[progressEvents.length - 1], 100, 'Progress should reach 100%');

  // Verify RGB color preservation & independent reconstruction across all 5 schemes
  for (const schemeId of ALL_SCHEMES) {
    const schemeOut = highRes.schemes[schemeId];
    assert.equal(schemeOut.frames.length, colorFrames.length, `${schemeId} must reconstruct all frames`);

    const f0 = schemeOut.frames[0];
    // Interior centers of Red, Green, Blue bars (avoiding horizontal transition edges)
    const redPatch = sampleRegionRgb(f0.rgba, 64, 6, 8, 8, 8);
    const greenPatch = sampleRegionRgb(f0.rgba, 64, 28, 8, 8, 8);
    const bluePatch = sampleRegionRgb(f0.rgba, 64, 50, 8, 8, 8);

    assert.ok(
      redPatch.r > redPatch.g + 90 && redPatch.r > redPatch.b + 90,
      `${schemeId} red bar must preserve red dominance: ${JSON.stringify(redPatch)}`
    );
    assert.ok(
      greenPatch.g > greenPatch.r + 90 && greenPatch.g > greenPatch.b + 90,
      `${schemeId} green bar must preserve green dominance: ${JSON.stringify(greenPatch)}`
    );
    assert.ok(
      bluePatch.b > bluePatch.r + 90 && bluePatch.b > bluePatch.g + 90,
      `${schemeId} blue bar must preserve blue dominance: ${JSON.stringify(bluePatch)}`
    );

    // Ensure reconstructed frames are not a raw copy of original
    const diffPixels = countByteDifferences(colorFrames[0].rgba, f0.rgba);
    assert.ok(diffPixels > 100, `${schemeId} output must come from DSP reconstruction, not original copy`);

    // Ensure valid finite quality metrics
    assert.ok(Number.isFinite(schemeOut.avgPsnrDb) && schemeOut.avgPsnrDb > 18, `${schemeId} 30dB PSNR=${schemeOut.avgPsnrDb}`);
    assert.ok(Number.isFinite(schemeOut.avgSsim) && schemeOut.avgSsim > 0.75 && schemeOut.avgSsim <= 1, `${schemeId} 30dB SSIM=${schemeOut.avgSsim}`);
    assert.ok(Number.isFinite(schemeOut.avgMse) && schemeOut.avgMse >= 0);
    assert.ok(Number.isFinite(schemeOut.avgRmse) && schemeOut.avgRmse >= 0);
  }
  console.log('[PASS] CV-02: All 5 schemes independently reconstruct full-color RGB frames with accurate color separation & metrics');

  // Verify all 5 schemes produce distinct outputs from one another
  for (let i = 0; i < ALL_SCHEMES.length; i++) {
    for (let j = i + 1; j < ALL_SCHEMES.length; j++) {
      const a = highRes.schemes[ALL_SCHEMES[i]].frames[0].rgba;
      const b = highRes.schemes[ALL_SCHEMES[j]].frames[0].rgba;
      const diff = countByteDifferences(a, b);
      assert.ok(
        diff > 10,
        `${ALL_SCHEMES[i]} and ${ALL_SCHEMES[j]} must produce distinct reconstructions (diff=${diff})`
      );
    }
  }
  console.log('[PASS] CV-03: All 5 modulation schemes produce distinct reconstructed outputs');

  // 3. Test real AWGN SNR impact (30 dB vs 4 dB)
  const lowRes = await processFullColorVideoAcrossSchemes(
    colorFrames,
    15,
    colorFrames.length / 15,
    DEFAULT_PARAMS,
    lowSnrChannel
  );

  for (const schemeId of ALL_SCHEMES) {
    const hi = highRes.schemes[schemeId];
    const lo = lowRes.schemes[schemeId];
    assert.ok(
      hi.avgPsnrDb > lo.avgPsnrDb + 2.0,
      `${schemeId}: 30 dB PSNR (${hi.avgPsnrDb.toFixed(2)} dB) must exceed 4 dB PSNR (${lo.avgPsnrDb.toFixed(2)} dB)`
    );
    assert.ok(
      hi.avgSsim > lo.avgSsim,
      `${schemeId}: 30 dB SSIM (${hi.avgSsim.toFixed(3)}) must exceed 4 dB SSIM (${lo.avgSsim.toFixed(3)})`
    );
    assert.ok(
      hi.avgMse < lo.avgMse && hi.avgRmse < lo.avgRmse,
      `${schemeId}: higher SNR must reduce MSE and RMSE`
    );
    console.log(
      `[INFO] ${schemeId.toUpperCase().padEnd(3)} | 30 dB PSNR=${hi.avgPsnrDb.toFixed(2)} dB SSIM=${hi.avgSsim.toFixed(3)} | 4 dB PSNR=${lo.avgPsnrDb.toFixed(2)} dB SSIM=${lo.avgSsim.toFixed(3)}`
    );
  }
  console.log('[PASS] CV-04: Channel SNR measurably impacts PSNR, SSIM, MSE, and RMSE across all 5 schemes');

  // 4. Test modulation parameter physics (AM overmodulation, DSB LO phase error, PM phase offset)
  const overmodEnvParams: ComparisonSchemeParams = {
    ...DEFAULT_PARAMS,
    am: { modulationIndex: 1.45, demodulator: 'auto' },
    dsb: { loPhaseErrorDeg: 60 },
    pm: { kp: 1.5, demodulator: 'pll', phaseEstimationErrorDeg: 45 },
  };
  const overmodCoherentParams: ComparisonSchemeParams = {
    ...overmodEnvParams,
    am: { modulationIndex: 1.45, demodulator: 'coherent' },
  };

  const cleanNormal = await processFullColorVideoAcrossSchemes(
    colorFrames.slice(0, 2),
    15,
    2 / 15,
    DEFAULT_PARAMS,
    cleanChannel
  );
  const cleanImpaired = await processFullColorVideoAcrossSchemes(
    colorFrames.slice(0, 2),
    15,
    2 / 15,
    overmodEnvParams,
    cleanChannel
  );
  const cleanCoherentAm = await processFullColorVideoAcrossSchemes(
    colorFrames.slice(0, 2),
    15,
    2 / 15,
    overmodCoherentParams,
    cleanChannel
  );

  assert.ok(
    cleanNormal.schemes.am.avgPsnrDb > cleanImpaired.schemes.am.avgPsnrDb + 2,
    'AM envelope detector should degrade under overmodulation (mu=1.45)'
  );
  assert.ok(
    cleanCoherentAm.schemes.am.avgPsnrDb > cleanImpaired.schemes.am.avgPsnrDb + 2,
    'Coherent AM detector should outperform envelope detector under overmodulation'
  );
  assert.ok(
    cleanNormal.schemes.dsb.avgPsnrDb > cleanImpaired.schemes.dsb.avgPsnrDb + 3,
    'DSB-SC with 60 deg LO phase error should degrade PSNR'
  );
  assert.ok(
    cleanNormal.schemes.pm.avgPsnrDb > cleanImpaired.schemes.pm.avgPsnrDb + 3,
    'PM with 45 deg phase estimation error should degrade PSNR'
  );
  console.log('[PASS] CV-05: Modulation & receiver parameters (AM mu/coherent, DSB LO phase, PM phase offset) physically affect reconstructed videos');

  // 5. Test Error Heatmap & AbortController cancellation
  const heatHi = buildFrameErrorHeatmapRgba(colorFrames[0].rgba, highRes.schemes.am.frames[0].rgba, 3);
  const heatLo = buildFrameErrorHeatmapRgba(colorFrames[0].rgba, lowRes.schemes.am.frames[0].rgba, 3);
  const sumHeat = (buf: Uint8ClampedArray) => {
    let s = 0;
    for (let i = 0; i < buf.length; i += 4) s += buf[i] + buf[i + 1] + buf[i + 2];
    return s;
  };
  assert.ok(sumHeat(heatLo) > sumHeat(heatHi), 'Error heatmap intensity should increase at lower SNR');

  const ac = new AbortController();
  ac.abort();
  await assert.rejects(
    () =>
      processFullColorVideoAcrossSchemes(
        colorFrames,
        15,
        colorFrames.length / 15,
        DEFAULT_PARAMS,
        cleanChannel,
        { abortSignal: ac.signal }
      ),
    /cancelled/i
  );
  console.log('[PASS] CV-06: Pixel error heatmap & AbortSignal cancellation verified');
  console.log('\nALL COMPARE LAB FULL-COLOR VIDEO E2E TESTS PASSED.');
}

void runTests().catch((err) => {
  console.error('Compare video test suite failed:', err);
  process.exit(1);
});
