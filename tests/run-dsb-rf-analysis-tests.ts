import assert from 'node:assert/strict';
import { simulateDsbSc } from '../src/dsp/dsbSc';
import { BASE_DSB_TEST_PARAMS, runDsbScTestSuite } from '../src/dsp/dsbScTests';
import { computeDsbRfAnalysis } from '../src/dsp/dsbRfAnalysis';

// 1. Transmitted DSB-SC signal power, 2W occupied bandwidth, and carrier suppression
{
  const params = { ...BASE_DSB_TEST_PARAMS };
  const sim = simulateDsbSc(params);
  const rf = computeDsbRfAnalysis(params, sim);

  // For sine Am=1.5 V, Ac=2.0 V: Pm=1.125 W -> P_DSB = (Ac^2/2)*Pm = 2.250 W
  assert(
    Math.abs(rf.linkBudget.txPowerW - sim.txStats.transmitted.meanPowerW) < 1e-6,
    'Transmitted DSB-SC power must match sim.txStats.transmitted.meanPowerW'
  );
  assert(
    Math.abs(rf.linkBudget.txPowerW - 2.25) < 0.02,
    `Expected ~2.250 W DSB-SC power, got ${rf.linkBudget.txPowerW}`
  );
  assert.equal(rf.linkBudget.dsbBandwidthHz, sim.metrics.transmittedBandwidthHz);
  assert.equal(rf.linkBudget.dsbBandwidthHz, 2 * rf.linkBudget.messageBandwidthHz);
  assert(rf.linkBudget.carrierSuppressionDb > 45, 'Carrier must be suppressed > 45 dB');
  assert.equal(rf.linkBudget.rows.length, 7);
}

// 2. TX Gain scaling tracks immediately into Link Budget
{
  const unity = { ...BASE_DSB_TEST_PARAMS, modulatorScalingFactor: 1.0 };
  const doubled = { ...BASE_DSB_TEST_PARAMS, modulatorScalingFactor: 2.0 }; // +6.02 dB
  const rf1 = computeDsbRfAnalysis(unity, simulateDsbSc(unity));
  const rf2 = computeDsbRfAnalysis(doubled, simulateDsbSc(doubled));

  assert(
    Math.abs(rf2.linkBudget.txPowerDbm - (rf1.linkBudget.txPowerDbm + 6.0206)) < 0.05,
    'Doubling TX modulatorScalingFactor should raise TX power by ~6.02 dB'
  );
}

// 3. Channel Gain / Loss, Channel Noise, and Link Margin tracking
{
  const cleanParams = {
    ...BASE_DSB_TEST_PARAMS,
    channelMode: 'impaired' as const,
    channelGain: 1.0,
    noiseEnabled: false,
  };
  const attenNoisyParams = {
    ...BASE_DSB_TEST_PARAMS,
    channelMode: 'impaired' as const,
    channelGain: 0.5, // -6.0206 dB power gain
    noiseEnabled: true,
    channelSnrDb: 16,
  };
  const rfClean = computeDsbRfAnalysis(cleanParams, simulateDsbSc(cleanParams));
  const rfAtten = computeDsbRfAnalysis(attenNoisyParams, simulateDsbSc(attenNoisyParams));

  assert(
    Math.abs(rfAtten.linkBudget.netChannelGainDb - -6.0206) < 0.02,
    `Expected ~-6.02 dB channel gain for g=0.5, got ${rfAtten.linkBudget.netChannelGainDb}`
  );
  assert(
    Math.abs(rfAtten.linkBudget.rxSignalPowerDbm - (rfClean.linkBudget.rxSignalPowerDbm - 6.0206)) < 0.05
  );
  assert.equal(rfAtten.linkBudget.simNoiseActive, true);
  assert(Math.abs(rfAtten.linkBudget.measuredChannelSnrDb - 16) < 0.5);
  assert.equal(rfAtten.linkBudget.evaluatedSnrBasis, 'active-channel-snr');
  assert(Math.abs(rfAtten.linkBudget.linkMarginDb - (16 - 12)) < 0.6);
  assert.equal(rfAtten.linkBudget.marginStatus, 'Marginal');
}

// 4. Exact 4-Stage Cascaded Friis Noise Figure Verification (Existing DSB-SC Stages Only)
{
  const params = {
    ...BASE_DSB_TEST_PARAMS,
    channelMode: 'impaired' as const,
    channelGain: 0.5,
    loAmplitude: 1.0,
    rxMultiplierGain: 1.0,
    lpfCutoffHz: 180,
  };
  const sim = simulateDsbSc(params);
  const rf = computeDsbRfAnalysis(params, sim);

  const st = rf.noiseFigure.stages;
  assert.equal(st.length, 4);
  assert.equal(st[0].id, 'channel');
  assert.equal(st[1].id, 'coherent-mixer');
  assert.equal(st[2].id, 'baseband-lpf');
  assert.equal(st[3].id, 'agc-output');

  const expectedF =
    st[0].noiseFactor +
    (st[1].noiseFactor - 1) / st[0].gainLinear +
    (st[2].noiseFactor - 1) / (st[0].gainLinear * st[1].gainLinear) +
    (st[3].noiseFactor - 1) / (st[0].gainLinear * st[1].gainLinear * st[2].gainLinear);
  const expectedNfDb = 10 * Math.log10(expectedF);

  assert(
    Math.abs(rf.noiseFigure.totalNoiseFactor - expectedF) < 1e-9,
    'Friis totalNoiseFactor must satisfy F1 + (F2-1)/G1 + (F3-1)/(G1*G2) + (F4-1)/(G1*G2*G3)'
  );
  assert(Math.abs(rf.noiseFigure.totalNoiseFigureDb - expectedNfDb) < 1e-9);
  assert.equal(st[3].noiseFactor, 1.0, 'AGC & output gain stage adds zero excess noise');

  // Increasing LO amplitude increases G2, suppressing LPF Friis noise contribution
  const highLoParams = { ...params, loAmplitude: 2.0 };
  const rfHighLo = computeDsbRfAnalysis(highLoParams, simulateDsbSc(highLoParams));
  assert(
    rfHighLo.noiseFigure.stages[2].friisTerm < rf.noiseFigure.stages[2].friisTerm,
    'Increasing LO amplitude raises mixer gain G2 and suppresses LPF Friis contribution'
  );
  assert(rfHighLo.noiseFigure.totalNoiseFigureDb < rf.noiseFigure.totalNoiseFigureDb);

  // Tightening LPF cutoff reduces excess noise bandwidth ratio
  const wideLpf = { ...params, lpfCutoffHz: 350 };
  const narrowLpf = { ...params, lpfCutoffHz: 60 };
  const rfWide = computeDsbRfAnalysis(wideLpf, simulateDsbSc(wideLpf));
  const rfNarrow = computeDsbRfAnalysis(narrowLpf, simulateDsbSc(narrowLpf));
  assert(
    rfNarrow.noiseFigure.lpfExcessNoiseBwRatio < rfWide.noiseFigure.lpfExcessNoiseBwRatio,
    'Lower LPF cutoff reduces excess noise bandwidth ratio'
  );
}

// 5. Quadrature null (90 deg) & Costas Loop Tracking Diagnostics
{
  const quadNullParams = {
    ...BASE_DSB_TEST_PARAMS,
    loPhaseErrorDeg: 90,
  };
  const rfNull = computeDsbRfAnalysis(quadNullParams, simulateDsbSc(quadNullParams));
  assert.equal(rfNull.noiseFigure.isQuadratureNull, true);
  assert(Math.abs(rfNull.noiseFigure.phaseScaleCosPhi) < 1e-6);
  assert(rfNull.noiseFigure.phaseFadePenaltyDb >= 60);

  const driftParams = {
    ...BASE_DSB_TEST_PARAMS,
    channelMode: 'impaired' as const,
    noiseEnabled: true,
    channelSnrDb: 6,
    channelPhaseDisturbanceDeg: 45,
    channelFreqOffsetHz: 10,
    durationSec: 0.25,
    costasSimulationDurationSec: 0.25,
    costasLoopBandwidthHz: 18,
  };
  const rfDrift = computeDsbRfAnalysis(driftParams, simulateDsbSc(driftParams));
  assert.equal(rfDrift.linkBudget.marginStatus, 'Below Threshold');
  assert(rfDrift.linkBudget.linkMarginDb < 0);
  assert.equal(rfDrift.noiseFigure.costasLockStatus, 'LOCKED');
  assert(rfDrift.noiseFigure.costasCorrelation > 0.85);
}

// 6. Ideal channel yields 0 dB channel loss
{
  const idealParams = {
    ...BASE_DSB_TEST_PARAMS,
    channelMode: 'ideal' as const,
    channelGain: 0.2,
    noiseEnabled: true,
  };
  const sim = simulateDsbSc(idealParams);
  const rf = computeDsbRfAnalysis(idealParams, sim);
  assert(Math.abs(rf.linkBudget.netChannelGainDb) < 1e-6);
  assert.equal(rf.linkBudget.simNoiseActive, false);
  assert.equal(rf.noiseFigure.stages[0].noiseFactor, 1.0);
}

// 7. Existing DSB-SC DSP verification suite still passes 100%
{
  const rows = runDsbScTestSuite();
  const failed = rows.filter((r) => !r.passed);
  assert.equal(failed.length, 0, `DSB-SC tests failed: ${failed.map((f) => f.id).join(', ')}`);
  console.log(
    `DSB-SC RF Analysis tests passed + all ${rows.length} existing DSB-SC DSP tests passed.`
  );
}
