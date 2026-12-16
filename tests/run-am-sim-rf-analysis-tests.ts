import assert from 'node:assert/strict';
import {
  compareAmSamplingReconstructions,
  createDefaultAmEndToEndConfig,
  runAmEnvelopeVsSuperhetComparison,
  simulateAmEndToEnd,
} from '../src/dsp/amEndToEnd';
import {
  AM_SIM_LOAD_OHMS,
  computeAmSimulationRfAnalysis,
} from '../src/dsp/amSimulationRfAnalysis';
import { runAmLabTestSuite } from '../src/dsp/amTests';
import { generateSyntheticStereoTestAudio } from '../src/dsp/mediaInputs';

// 1. Single-tone conventional AM power & carrier/LSB/USB decomposition (default Square-Law, Ac=2V, mu=0.5)
const defCfg = createDefaultAmEndToEndConfig('math');
const defE2e = simulateAmEndToEnd(defCfg);
const defRf = computeAmSimulationRfAnalysis({
  e2e: defE2e,
  config: defCfg,
  inputSource: 'math',
  isClassicSinusoid: true,
});

assert.equal(defRf.linkBudget.loadResistanceOhms, AM_SIM_LOAD_OHMS);
assert.equal(defRf.linkBudget.singleToneTheoryApplicable, true);
assert(
  Math.abs(defRf.linkBudget.carrierPowerW - 2.0) < 0.06,
  `Expected Pc ~ 2.0 W (within finite-window RF BPF transient), got ${defRf.linkBudget.carrierPowerW}`
);
assert(
  Math.abs(defRf.linkBudget.lsbPowerW - 0.125) < 0.02,
  `Expected P_LSB ~ 0.125 W, got ${defRf.linkBudget.lsbPowerW}`
);
assert(
  Math.abs(defRf.linkBudget.usbPowerW - 0.125) < 0.02,
  `Expected P_USB ~ 0.125 W, got ${defRf.linkBudget.usbPowerW}`
);
assert(
  Math.abs(
    defRf.linkBudget.carrierPowerW +
      defRf.linkBudget.lsbPowerW +
      defRf.linkBudget.usbPowerW -
      defRf.linkBudget.txPowerW
  ) < 1e-9,
  'Carrier + LSB + USB power must sum to total transmitted AM power'
);
assert(
  Math.abs(defRf.linkBudget.modulationEfficiencyPct - 11.111) < 0.6,
  `Expected modulation efficiency ~11.11%, got ${defRf.linkBudget.modulationEfficiencyPct}`
);

// 2. Modulation index variation: mu = 0.85 vs mu = 0.30
const lowMuCfg = createDefaultAmEndToEndConfig('math');
lowMuCfg.tx.modulationIndex = 0.3;
const lowMuRf = computeAmSimulationRfAnalysis({
  e2e: simulateAmEndToEnd(lowMuCfg),
  config: lowMuCfg,
  inputSource: 'math',
  isClassicSinusoid: true,
});

const highMuCfg = createDefaultAmEndToEndConfig('math');
highMuCfg.tx.modulationIndex = 0.85;
const highMuRf = computeAmSimulationRfAnalysis({
  e2e: simulateAmEndToEnd(highMuCfg),
  config: highMuCfg,
  inputSource: 'math',
  isClassicSinusoid: true,
});

assert(highMuRf.linkBudget.totalSidebandPowerW > lowMuRf.linkBudget.totalSidebandPowerW * 6);
assert(highMuRf.linkBudget.modulationEfficiencyPct > lowMuRf.linkBudget.modulationEfficiencyPct);

// 3. Non-sinusoidal waveforms (square wave & audio) avoid single-tone assumption
const sqCfg = createDefaultAmEndToEndConfig('math');
sqCfg.tx.messageWaveform = 'square';
const sqRf = computeAmSimulationRfAnalysis({
  e2e: simulateAmEndToEnd(sqCfg),
  config: sqCfg,
  inputSource: 'math',
  isClassicSinusoid: false,
});
assert.equal(sqRf.linkBudget.singleToneTheoryApplicable, false);
assert(
  Math.abs(
    sqRf.linkBudget.carrierPowerW +
      sqRf.linkBudget.lsbPowerW +
      sqRf.linkBudget.usbPowerW -
      sqRf.linkBudget.txPowerW
  ) < 1e-9
);
assert(sqRf.linkBudget.messageNormMeanSq > 0.85, 'Square wave normalized mean square should approach 1.0');

const audioData = generateSyntheticStereoTestAudio(44100, 0.4);
const audioCfg = createDefaultAmEndToEndConfig('audio');
const audioSamples = audioData.mono.slice(0, Math.round(0.03 * 44100));
const audioE2e = simulateAmEndToEnd(audioCfg, {
  rawMessageSamples: audioSamples,
  isAudioSource: true,
});
const audioRf = computeAmSimulationRfAnalysis({
  e2e: audioE2e,
  config: audioCfg,
  inputSource: 'audio',
  isClassicSinusoid: false,
});
assert.equal(audioRf.linkBudget.singleToneTheoryApplicable, false);
assert(audioRf.linkBudget.amOccupiedBandwidthHz === 2 * audioE2e.stage1Tx.messageBandwidthHz);

// 4. Switching Modulator duty cycle variation
const swCfg = createDefaultAmEndToEndConfig('math');
swCfg.tx.method = 'switching';
swCfg.tx.switchingDutyCycle = 0.35;
const swRf = computeAmSimulationRfAnalysis({
  e2e: simulateAmEndToEnd(swCfg),
  config: swCfg,
  inputSource: 'math',
  isClassicSinusoid: true,
});
assert(
  Math.abs(swRf.linkBudget.effectiveCarrierAmpV - 0.35 * swCfg.tx.carrierAmplitude) < 1e-6
);
assert(swRf.linkBudget.txPowerW > 0);

// 5. Channel gain/attenuation & Ideal channel checks
const attCfg = createDefaultAmEndToEndConfig('math');
attCfg.channel.mode = 'impaired';
attCfg.channel.gain = 0.5;
const attRf = computeAmSimulationRfAnalysis({
  e2e: simulateAmEndToEnd(attCfg),
  config: attCfg,
  inputSource: 'math',
  isClassicSinusoid: true,
});
assert(
  Math.abs(attRf.linkBudget.netChannelGainDb - -6.0206) < 0.05,
  `Expected ~ -6.02 dB, got ${attRf.linkBudget.netChannelGainDb}`
);
assert(
  Math.abs(attRf.linkBudget.rxCleanSignalPowerW - attRf.linkBudget.txPowerW * 0.25) < 0.01
);

const idealCfg = createDefaultAmEndToEndConfig('math');
idealCfg.channel.mode = 'ideal';
const idealRf = computeAmSimulationRfAnalysis({
  e2e: simulateAmEndToEnd(idealCfg),
  config: idealCfg,
  inputSource: 'math',
  isClassicSinusoid: true,
});
assert(Math.abs(idealRf.linkBudget.netChannelGainDb) < 1e-6);
assert.equal(idealRf.linkBudget.simNoiseActive, false);

// 6. Active channel noise & SNR measurement + BW limiting
const noisyCfg = createDefaultAmEndToEndConfig('math');
noisyCfg.channel.mode = 'impaired';
noisyCfg.channel.noiseEnabled = true;
noisyCfg.channel.snrDb = 15;
const noisyRf = computeAmSimulationRfAnalysis({
  e2e: simulateAmEndToEnd(noisyCfg),
  config: noisyCfg,
  inputSource: 'math',
  isClassicSinusoid: true,
});
assert.equal(noisyRf.linkBudget.simNoiseActive, true);
assert(
  Math.abs(noisyRf.linkBudget.measuredChannelSnrDb - 15) < 0.7,
  `Expected measured channel SNR ~15 dB, got ${noisyRf.linkBudget.measuredChannelSnrDb}`
);
assert(noisyRf.noiseFigure.effectiveDetectionSnrDiffDb !== null);

const bwClipCfg = createDefaultAmEndToEndConfig('math');
bwClipCfg.channel.mode = 'impaired';
bwClipCfg.channel.bandwidthLimitEnabled = true;
bwClipCfg.channel.bandwidthHz = 30; // < 2 * 25 = 50 Hz
const bwClipRf = computeAmSimulationRfAnalysis({
  e2e: simulateAmEndToEnd(bwClipCfg),
  config: bwClipCfg,
  inputSource: 'math',
  isClassicSinusoid: true,
});
assert.equal(bwClipRf.linkBudget.isSidebandClippedByChannel, true);
assert(bwClipRf.linkBudget.channelBwLimitLossDb > 0.01);

// 7. Adaptive Receiver Check: Envelope Detector (No Superhet stages, no dummy component NFs)
assert.equal(noisyRf.noiseFigure.receiverMethod, 'envelope');
assert.equal(noisyRf.noiseFigure.componentFriisDeterminable, false);
assert.equal(noisyRf.noiseFigure.stages.length, 4);
assert.equal(noisyRf.noiseFigure.fullFrontEndNfDb, null);
for (const st of noisyRf.noiseFigure.stages) {
  assert.equal(st.noiseFigureDb, null, `Envelope stage "${st.stageName}" must not invent NF`);
  assert(!/LNA|Mixer|Preselector|IF Filter/i.test(st.stageName));
}

// 8. Adaptive Receiver Check: 9-Stage Superheterodyne (Exact Friis formula match)
const shCfg = createDefaultAmEndToEndConfig('math');
shCfg.receiver.method = 'superhet';
shCfg.channel.mode = 'impaired';
shCfg.channel.noiseEnabled = true;
shCfg.channel.snrDb = 18;
const shE2e = simulateAmEndToEnd(shCfg);
const shRf = computeAmSimulationRfAnalysis({
  e2e: shE2e,
  config: shCfg,
  inputSource: 'math',
  isClassicSinusoid: true,
});

assert.equal(shRf.noiseFigure.receiverMethod, 'superhet');
assert.equal(shRf.noiseFigure.componentFriisDeterminable, true);
assert(shRf.noiseFigure.activeBlocksOnlyNfDb !== null);
assert(shRf.noiseFigure.fullFrontEndNfDb !== null);

const shP = shCfg.receiver.superhet;
const fLna = Math.pow(10, shP.lnaNoiseFigureDb / 10);
const gLna = Math.pow(10, shP.lnaGainDb / 10);
const fMix = Math.pow(10, shP.mixerNoiseFigureDb / 10);
const gMix = Math.pow(10, shP.mixerConversionGainDb / 10);
const fIf = Math.pow(10, shP.ifAmpNoiseFigureDb / 10);
const expectedActiveNfDb = 10 * Math.log10(fLna + (fMix - 1) / gLna + (fIf - 1) / (gLna * gMix));

assert(
  Math.abs(shRf.noiseFigure.activeBlocksOnlyNfDb! - expectedActiveNfDb) < 1e-6,
  `Expected active Friis NF ${expectedActiveNfDb}, got ${shRf.noiseFigure.activeBlocksOnlyNfDb}`
);
assert(
  shE2e.stage4Receiver.method === 'superhet' &&
    Math.abs(
      shRf.noiseFigure.fullFrontEndNfDb! -
        shE2e.stage4Receiver.superhet.metrics.cascadedNoiseFigureDb
    ) < 1e-4,
  'Full front-end Friis NF must match Superhet simulation metric'
);

// 9. Overmodulation diagnostic (Envelope distorted vs Coherent Superhet clean)
const overEnvCfg = createDefaultAmEndToEndConfig('math');
overEnvCfg.tx.modulationIndex = 1.4;
overEnvCfg.receiver.method = 'envelope';
const overEnvRf = computeAmSimulationRfAnalysis({
  e2e: simulateAmEndToEnd(overEnvCfg),
  config: overEnvCfg,
  inputSource: 'math',
  isClassicSinusoid: true,
});

const overCohCfg = createDefaultAmEndToEndConfig('math');
overCohCfg.tx.modulationIndex = 1.4;
overCohCfg.receiver.method = 'superhet';
overCohCfg.receiver.superhet.amDetectorType = 'coherent';
const overCohRf = computeAmSimulationRfAnalysis({
  e2e: simulateAmEndToEnd(overCohCfg),
  config: overCohCfg,
  inputSource: 'math',
  isClassicSinusoid: true,
});

assert.equal(overEnvRf.noiseFigure.isOvermodulated, true);
assert(overCohRf.noiseFigure.correlation > overEnvRf.noiseFigure.correlation);

// 10. Numerical consistency & new AM comparison helpers
// 10a. Default math Nyquist rate = 2*(400 + 25) = 850 Hz, default sampling = 2 * Nyquist = 1700 Hz
assert.equal(defE2e.stage2Sampling.nyquistRateHz, 850);
assert.equal(defCfg.sampling.samplingRateHz, 2 * defE2e.stage2Sampling.nyquistRateHz);
assert.equal(defCfg.sampling.samplingRateHz, 1700);

// 10b. Inactive thermal noise displays 0 W channel thermal contribution even when reference kTB is reported
assert.equal(noisyRf.linkBudget.thermalChannelNoisePowerW, 0);
assert(noisyRf.linkBudget.thermalNoiseAmBwW > 0);

// 10c. Mixer measured broadband +3.01 dB reconciliation vs design gain, and IF Filter -3.01 dB
const mixerRow = shRf.noiseFigure.stages.find((s) => s.stageName.includes('Mixer'));
const ifFilterRow = shRf.noiseFigure.stages.find((s) => s.stageName.includes('IF Bandpass Filter'));
assert(mixerRow && ifFilterRow, 'Superhet stage breakdown must include Mixer and IF Bandpass Filter');
assert(
  Math.abs(mixerRow.measuredPowerGainDb - (mixerRow.stageGainDb + 3.0103)) < 0.2,
  `Mixer broadband measured gain (${mixerRow.measuredPowerGainDb} dB) should be ~ +3.01 dB above conversion gain (${mixerRow.stageGainDb} dB)`
);
assert(
  ifFilterRow.measuredPowerGainDb < ifFilterRow.stageGainDb - 2.0,
  `IF Filter strips mixer sum product (~ -3 dB measured vs design ${ifFilterRow.stageGainDb} dB)`
);

// 10d. Sinc vs Linear vs ZOH sampling reconstruction comparison on the same discrete s[n]
const reconRows = compareAmSamplingReconstructions(defE2e.stage1Tx, defCfg.tx, {
  ...defCfg.sampling,
  samplingRateHz: 4000,
});
assert.equal(reconRows.length, 3);
assert(reconRows[0].correlation > reconRows[2].correlation, 'Sinc LPF must outperform ZOH at 4000 Hz');

// 10e. Side-by-side Envelope vs Superhet comparison on identical TX + Channel
const cmpOver = runAmEnvelopeVsSuperhetComparison(
  simulateAmEndToEnd(overCohCfg).stage1Tx,
  simulateAmEndToEnd(overCohCfg).stage3Channel,
  overCohCfg
);
assert(
  cmpOver.snrAdvantageSuperhetDb > 10 && cmpOver.corrAdvantageSuperhet > 0.02,
  `Coherent Superhet should outperform Envelope on overmodulated AM (ΔSNR=${cmpOver.snrAdvantageSuperhetDb.toFixed(2)} dB, Δρ=${cmpOver.corrAdvantageSuperhet.toFixed(4)})`
);

// 11. Existing AM lab tests remain 100% green
const existingAmRows = runAmLabTestSuite();
const failedExisting = existingAmRows.filter((r) => !r.passed);
assert.equal(
  failedExisting.length,
  0,
  `Existing AM tests failed: ${failedExisting.map((r) => r.id).join(', ')}`
);

console.log(
  `AM Simulation-Derived Link Budget & Noise Figure tests passed + all ${existingAmRows.length} existing AM tests passed.`
);
