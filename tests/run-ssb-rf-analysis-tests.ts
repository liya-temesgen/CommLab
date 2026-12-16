import assert from 'node:assert/strict';
import { simulateSsbSc } from '../src/dsp/ssbSc';
import { BASE_SSB_TEST_PARAMS, runSsbScTestSuite } from '../src/dsp/ssbScTests';
import { computeSsbRfAnalysis } from '../src/dsp/ssbRfAnalysis';

// 1. Transmitted SSB signal power, 50% DSB-SC power, 50% BW & thermal noise savings
{
  const params = { ...BASE_SSB_TEST_PARAMS, method: 'phase-shift' as const, sideband: 'USB' as const };
  const sim = simulateSsbSc(params);
  const rf = computeSsbRfAnalysis(params, sim);

  // For sine Am=1.5 V, Ac=2.0 V: P_DSB = 2.25 W, P_SSB = 1.125 W
  assert(
    Math.abs(rf.linkBudget.txPowerW - sim.txStats.transmitted.meanPowerW) < 1e-6,
    'Transmitted SSB power must match sim.txStats.transmitted.meanPowerW'
  );
  assert(
    Math.abs(rf.linkBudget.txPowerW - 1.125) < 0.02,
    `Expected ~1.125 W SSB power, got ${rf.linkBudget.txPowerW}`
  );
  assert(
    Math.abs(rf.linkBudget.ssbToDsbPowerRatio - 0.5) < 0.02,
    `Expected SSB/DSB power ratio ~0.5, got ${rf.linkBudget.ssbToDsbPowerRatio}`
  );
  assert.equal(rf.linkBudget.ssbBandwidthHz, sim.metrics.ssbBandwidthHz);
  assert.equal(rf.linkBudget.dsbBandwidthHz, 2 * sim.metrics.ssbBandwidthHz);
  assert(Math.abs(rf.linkBudget.bandwidthSavingsPct - 50) < 1e-6);
  assert(
    Math.abs(rf.linkBudget.thermalNoiseSavingsDb - 3.0103) < 1e-3,
    'Thermal noise savings vs DSB-SC must equal 3.0103 dB'
  );
  assert.equal(rf.linkBudget.rows.length, 7);
}

// 2. USB vs LSB, Filtering vs Phase-Shift, and TX outputGain tracking
{
  const usbFilter = {
    ...BASE_SSB_TEST_PARAMS,
    method: 'filtering' as const,
    sideband: 'USB' as const,
    outputGain: 1.0,
  };
  const lsbBoost = {
    ...BASE_SSB_TEST_PARAMS,
    method: 'filtering' as const,
    sideband: 'LSB' as const,
    outputGain: 2.0, // +6.02 dB
  };
  const rfUsb = computeSsbRfAnalysis(usbFilter, simulateSsbSc(usbFilter));
  const rfLsb = computeSsbRfAnalysis(lsbBoost, simulateSsbSc(lsbBoost));
  assert.equal(rfUsb.linkBudget.activeSideband, 'USB');
  assert.equal(rfUsb.linkBudget.generationMethod, 'filtering');
  assert.equal(rfLsb.linkBudget.activeSideband, 'LSB');
  assert(
    Math.abs(rfLsb.linkBudget.txPowerDbm - (rfUsb.linkBudget.txPowerDbm + 6.0206)) < 0.15,
    'Doubling TX outputGain should raise TX power by ~6.02 dB'
  );
}

// 3. Channel Gain / Loss, Channel Noise, and Link Margin tracking
{
  const cleanParams = {
    ...BASE_SSB_TEST_PARAMS,
    channelMode: 'impaired' as const,
    channelGain: 1.0,
    noiseEnabled: false,
  };
  const attenNoisyParams = {
    ...BASE_SSB_TEST_PARAMS,
    channelMode: 'impaired' as const,
    channelGain: 0.5, // -6.0206 dB power gain
    noiseEnabled: true,
    channelSnrDb: 18,
  };
  const rfClean = computeSsbRfAnalysis(cleanParams, simulateSsbSc(cleanParams));
  const rfAtten = computeSsbRfAnalysis(attenNoisyParams, simulateSsbSc(attenNoisyParams));

  assert(
    Math.abs(rfAtten.linkBudget.netChannelGainDb - -6.0206) < 0.02,
    `Expected ~-6.02 dB channel gain for g=0.5, got ${rfAtten.linkBudget.netChannelGainDb}`
  );
  assert(
    Math.abs(rfAtten.linkBudget.rxSignalPowerDbm - (rfClean.linkBudget.rxSignalPowerDbm - 6.0206)) < 0.05
  );
  assert.equal(rfAtten.linkBudget.simNoiseActive, true);
  assert(Math.abs(rfAtten.linkBudget.measuredChannelSnrDb - 18) < 0.5);
  assert.equal(rfAtten.linkBudget.evaluatedSnrBasis, 'active-channel-snr');
  assert(Math.abs(rfAtten.linkBudget.linkMarginDb - (18 - 12)) < 0.6);
  assert.equal(rfAtten.linkBudget.marginStatus, 'Marginal');
}

// 4. Exact 4-Stage Cascaded Friis Noise Figure Verification (Existing SSB-SC Stages Only)
{
  const params = {
    ...BASE_SSB_TEST_PARAMS,
    channelMode: 'impaired' as const,
    channelGain: 0.5,
    loAmplitude: 1.0,
    rxMultiplierGain: 1.0,
    lpfCutoffHz: 2000,
  };
  const sim = simulateSsbSc(params);
  const rf = computeSsbRfAnalysis(params, sim);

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

  // Increasing LO amplitude increases G2, reducing LPF Friis noise contribution
  const highLoParams = { ...params, loAmplitude: 2.0 };
  const rfHighLo = computeSsbRfAnalysis(highLoParams, simulateSsbSc(highLoParams));
  assert(
    rfHighLo.noiseFigure.stages[2].friisTerm < rf.noiseFigure.stages[2].friisTerm,
    'Increasing LO amplitude raises mixer gain G2 and suppresses LPF Friis contribution'
  );
  assert(rfHighLo.noiseFigure.totalNoiseFigureDb < rf.noiseFigure.totalNoiseFigureDb);

  // Tightening LPF cutoff from 4200 Hz to 1000 Hz reduces LPF excess noise bandwidth
  const wideLpf = { ...params, lpfCutoffHz: 4200 };
  const narrowLpf = { ...params, lpfCutoffHz: 1000 };
  const rfWide = computeSsbRfAnalysis(wideLpf, simulateSsbSc(wideLpf));
  const rfNarrow = computeSsbRfAnalysis(narrowLpf, simulateSsbSc(narrowLpf));
  assert(
    rfNarrow.noiseFigure.lpfExcessNoiseBwRatio < rfWide.noiseFigure.lpfExcessNoiseBwRatio,
    'Lower LPF cutoff reduces excess noise bandwidth ratio'
  );
}

// 5. Below-Threshold Link Margin + LO Phase Error & Frequency Drift Metrics
{
  const impairedParams = {
    ...BASE_SSB_TEST_PARAMS,
    messageWaveform: 'composite' as const,
    channelMode: 'impaired' as const,
    noiseEnabled: true,
    channelSnrDb: 6,
    loPhaseErrorDeg: 45,
    loFreqOffsetHz: 60,
  };
  const sim = simulateSsbSc(impairedParams);
  const rf = computeSsbRfAnalysis(impairedParams, sim);

  assert.equal(rf.linkBudget.marginStatus, 'Below Threshold');
  assert(rf.linkBudget.linkMarginDb < 0);
  assert.equal(rf.noiseFigure.loPhaseErrorDeg, 45);
  assert.equal(rf.noiseFigure.loFreqOffsetHz, 60);
  assert(Math.abs(rf.noiseFigure.phaseMixInPhaseCos - Math.SQRT1_2) < 1e-6);
  assert(Math.abs(rf.noiseFigure.phaseMixQuadratureSin - Math.SQRT1_2) < 1e-6);
  assert(Math.abs(rf.noiseFigure.shiftedTone1Hz - 440) < 1e-6);
  assert(
    rf.noiseFigure.shiftedTone2Hz !== null && Math.abs(rf.noiseFigure.shiftedTone2Hz - 1440) < 1e-6
  );
}

// 6. Ideal channel yields 0 dB channel loss
{
  const idealParams = {
    ...BASE_SSB_TEST_PARAMS,
    channelMode: 'ideal' as const,
    channelGain: 0.2, // ignored in ideal mode
    noiseEnabled: true, // ignored in ideal mode
  };
  const sim = simulateSsbSc(idealParams);
  const rf = computeSsbRfAnalysis(idealParams, sim);
  assert(Math.abs(rf.linkBudget.netChannelGainDb) < 1e-6);
  assert.equal(rf.linkBudget.simNoiseActive, false);
  assert.equal(rf.noiseFigure.stages[0].noiseFactor, 1.0);
}

// 7. Existing 32-test SSB-SC DSP suite still passes 100%
{
  const rows = runSsbScTestSuite();
  const failed = rows.filter((r) => !r.passed);
  assert.equal(failed.length, 0, `SSB-SC tests failed: ${failed.map((f) => f.id).join(', ')}`);
  console.log(
    `SSB-SC RF Analysis tests passed + all ${rows.length} existing SSB-SC DSP tests passed.`
  );
}
