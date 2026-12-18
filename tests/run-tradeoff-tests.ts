import assert from 'node:assert/strict';
import {
  CUSTOM_MATH_PRESETS,
  runModulationComparison,
  type ComparisonCarrierConfig,
  type ComparisonChannelConfig,
  type ComparisonSchemeParams,
  type ModulationSchemeId,
  type SharedMessageConfig,
} from '../src/dsp/modulationComparison';
import { buildModulationTradeOffSummary } from '../src/dsp/modulationTradeOff';

const BASE_MSG: SharedMessageConfig = {
  type: 'sinusoid',
  amplitude: 1.0,
  frequencyHz: 25,
  phaseDeg: 0,
  comp2Amplitude: 0.5,
  comp2FrequencyHz: 60,
  comp2PhaseDeg: 0,
  customExpression: CUSTOM_MATH_PRESETS[0].expression,
  customBandwidthHz: CUSTOM_MATH_PRESETS[0].bandwidthHz,
  durationSec: 0.16,
};

const BASE_CARRIER: ComparisonCarrierConfig = {
  carrierAmplitude: 1.0,
  carrierFrequencyHz: 1000,
};

const BASE_PARAMS: ComparisonSchemeParams = {
  am: { modulationIndex: 0.7, demodulator: 'auto' },
  dsb: { loPhaseErrorDeg: 0 },
  ssb: { sideband: 'USB', method: 'phase-shift' },
  fm: { kf: 120, detector: 'pll' },
  pm: { kp: 1.5, demodulator: 'pll' },
};

const ALL_FIVE: ModulationSchemeId[] = ['am', 'dsb', 'ssb', 'fm', 'pm'];

function runCase() {
  console.log('=== Compare Lab Modulation Trade-Off Comparison Tests ===');

  // 1. Default 15 dB case: verify exact theoretical formulas + measured engine values
  const ch15: ComparisonChannelConfig = {
    noiseEnabled: true,
    snrDb: 15,
    channelGain: 1.0,
    noiseSeed: 1337,
  };
  const exp15 = runModulationComparison({
    messageConfig: BASE_MSG,
    selectedSchemes: ALL_FIVE,
    carrier: BASE_CARRIER,
    schemeParams: BASE_PARAMS,
    channel: ch15,
  });
  const sum15 = buildModulationTradeOffSummary({
    experiment: exp15,
    messageConfig: BASE_MSG,
    carrier: BASE_CARRIER,
    schemeParams: BASE_PARAMS,
    channel: ch15,
    receiverArchitecture: 'direct',
  });

  assert.equal(sum15.rows.length, 5);
  const amRow = sum15.rows.find((r) => r.schemeId === 'am')!;
  const dsbRow = sum15.rows.find((r) => r.schemeId === 'dsb')!;
  const ssbRow = sum15.rows.find((r) => r.schemeId === 'ssb')!;
  const fmRow = sum15.rows.find((r) => r.schemeId === 'fm')!;
  const pmRow = sum15.rows.find((r) => r.schemeId === 'pm')!;

  // Theoretical bandwidth checks (W = 25 Hz, fm = 25 Hz, kf = 120 -> deltaF = 120, kp = 1.5 -> deltaF_pm = 1.5*25 = 37.5)
  assert.equal(amRow.theoreticalBwHz, 50);
  assert.equal(dsbRow.theoreticalBwHz, 50);
  assert.equal(ssbRow.theoreticalBwHz, 25);
  assert.ok(Math.abs(fmRow.theoreticalBwHz - 290) < 2, `FM Carson BW=${fmRow.theoreticalBwHz}`);
  assert.ok(Math.abs(pmRow.theoreticalBwHz - 125) < 5, `PM Carson BW=${pmRow.theoreticalBwHz}`);

  // Measured passthrough checks (must match experiment.results exactly)
  for (const r of exp15.results) {
    const row = sum15.rows.find((x) => x.schemeId === r.id)!;
    assert.equal(row.measuredBwHz, r.metrics.measuredBandwidthHz);
    assert.equal(row.measuredTxPowerW, r.metrics.transmittedPowerW);
    assert.equal(row.outputSnrDb, r.metrics.outputSnrDb);
  }

  // AM power efficiency: 0.7^2 / (2 + 0.7^2) = 0.49 / 2.49 = 19.68%
  assert.ok(amRow.powerEfficiencyBadge.includes('19.7%'), `AM eff=${amRow.powerEfficiencyBadge}`);
  assert.equal(amRow.complexityLevel, 'Low');
  assert.equal(dsbRow.complexityLevel, 'Medium');
  assert.equal(ssbRow.complexityLevel, 'High');
  assert.equal(fmRow.complexityLevel, 'High'); // PLL detector
  assert.equal(pmRow.complexityLevel, 'High');

  // FM noise immunity distinction
  assert.ok(
    fmRow.noiseImmunityDetail.toLowerCase().includes('amplitude') &&
      fmRow.noiseImmunityDetail.toLowerCase().includes('phase/freq'),
    'FM noise immunity must distinguish AM rejection from phase/freq noise'
  );
  console.log('[PASS] TO-01: Theoretical formulas, measured engine passthrough, complexity & efficiency verified');

  // 2. Low-SNR (4 dB FM threshold) & scheme subset (no invented numbers for inactive schemes)
  const ch4: ComparisonChannelConfig = { ...ch15, snrDb: 4 };
  const activeThree: ModulationSchemeId[] = ['am', 'dsb', 'fm'];
  const paramsDisc: ComparisonSchemeParams = {
    ...BASE_PARAMS,
    am: { modulationIndex: 0.85, demodulator: 'coherent' },
    fm: { kf: 120, detector: 'balanced' },
  };
  const exp4 = runModulationComparison({
    messageConfig: BASE_MSG,
    selectedSchemes: activeThree,
    carrier: BASE_CARRIER,
    schemeParams: paramsDisc,
    channel: ch4,
  });
  const sum4 = buildModulationTradeOffSummary({
    experiment: exp4,
    messageConfig: BASE_MSG,
    carrier: BASE_CARRIER,
    schemeParams: paramsDisc,
    channel: ch4,
    receiverArchitecture: 'superheterodyne',
  });

  const ssbInactive = sum4.rows.find((r) => r.schemeId === 'ssb')!;
  const pmInactive = sum4.rows.find((r) => r.schemeId === 'pm')!;
  const amCoherent = sum4.rows.find((r) => r.schemeId === 'am')!;
  const fmDisc = sum4.rows.find((r) => r.schemeId === 'fm')!;

  assert.equal(ssbInactive.isActive, false);
  assert.equal(ssbInactive.measuredBwHz, null);
  assert.equal(ssbInactive.measuredTxPowerW, null);
  assert.equal(ssbInactive.outputSnrDb, null);
  assert.equal(ssbInactive.outputSnrText, '—');
  assert.equal(pmInactive.isActive, false);
  assert.equal(pmInactive.outputSnrDb, null);

  assert.equal(amCoherent.complexityLevel, 'Medium'); // coherent AM
  assert.ok(amCoherent.complexityExplanation.includes('Superhet'));
  assert.ok(fmDisc.noiseImmunitySummary.includes('threshold'));

  // Best measured Output SNR must match the actual highest measured result among active schemes (never hardcoded FM)
  const expectedBestSnr = exp4.results.reduce((a, b) =>
    b.metrics.outputSnrDb > a.metrics.outputSnrDb ? b : a
  );
  assert.equal(
    sum4.interpretation.bestMeasuredOutputSnr.schemeLabel,
    expectedBestSnr.shortName
  );
  assert.ok(
    sum4.interpretation.generalPrinciple.toLowerCase().includes('no single modulation scheme'),
    'Must state no scheme is universally best'
  );
  console.log('[PASS] TO-02: Inactive schemes omit invented measurements, low-SNR FM threshold & Superhet reactivity verified');
  console.log('ALL MODULATION TRADE-OFF COMPARISON TESTS PASSED.');
}

runCase();
