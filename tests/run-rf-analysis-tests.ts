import assert from 'node:assert/strict';
import {
  computeLinkBudget,
  computeNoiseFigureAnalysis,
  createDefaultLinkBudgetConfig,
  createDefaultNoiseFigureConfig,
  dbmToWatts,
  generateNoiseVsBandwidthCurve,
  generateSnrVsNoiseFigureCurve,
  wattsToDbm,
} from '../src/dsp/amRfAnalysis';
import { runAmLabTestSuite } from '../src/dsp/amTests';

// 1. Unit conversions
assert(Math.abs(wattsToDbm(1) - 30) < 1e-9, '1 W must equal 30 dBm');
assert(Math.abs(wattsToDbm(0.001) - 0) < 1e-9, '1 mW must equal 0 dBm');
assert(Math.abs(dbmToWatts(30) - 1) < 1e-9, '30 dBm must equal 1 W');
assert(Math.abs(dbmToWatts(0) - 0.001) < 1e-9, '0 dBm must equal 1 mW');

// 2. Link Budget exact FSPL calculation at 100 MHz, 1 km
const lbCfg = {
  ...createDefaultLinkBudgetConfig(100e6),
  txPowerDbm: 30, // 1 W
  txAntennaGainDbi: 3,
  rxAntennaGainDbi: 2,
  distanceMeters: 1000, // 1 km
  txCableLossDb: 1.5,
  rxCableLossDb: 1.5,
  additionalPathLossDb: 2.0,
  rxSensitivityDbm: -80,
};
const lbRes = computeLinkBudget(lbCfg);
// FSPL(100 MHz, 1 km) = 32.44 + 20*log10(100) + 20*log10(1) = 72.44 dB
assert(Math.abs(lbRes.fsplDb - 72.44) < 1e-6, `Expected FSPL 72.44, got ${lbRes.fsplDb}`);
// Ltotal = 72.44 + 1.5 + 1.5 + 2.0 = 77.44 dB
assert(Math.abs(lbRes.totalLossDb - 77.44) < 1e-6, `Expected Ltotal 77.44, got ${lbRes.totalLossDb}`);
// Pr = 30 + 3 + 2 - 77.44 = -42.44 dBm
assert(Math.abs(lbRes.receivedPowerDbm - -42.44) < 1e-6, `Expected Pr -42.44, got ${lbRes.receivedPowerDbm}`);
// Margin = -42.44 - (-80) = +37.56 dB -> Acceptable
assert(Math.abs(lbRes.linkMarginDb - 37.56) < 1e-6, `Expected Margin 37.56, got ${lbRes.linkMarginDb}`);
assert.equal(lbRes.linkStatus, 'Acceptable');

// 3. Unacceptable Link Margin
const lbFail = computeLinkBudget({ ...lbCfg, rxSensitivityDbm: -40 });
assert(lbFail.linkMarginDb < 0);
assert.equal(lbFail.linkStatus, 'Unacceptable');

// 4. Near-field & invalid input guards
const lbNear = computeLinkBudget({ ...createDefaultLinkBudgetConfig(400), distanceMeters: 1000 });
assert.equal(lbNear.isNearFieldClamped, true);
assert.equal(lbNear.fsplDb, 0);
assert(lbNear.warnings.length > 0);

const lbGuard = computeLinkBudget({
  ...lbCfg,
  carrierFreqHz: -10,
  distanceMeters: 0,
  txCableLossDb: -5,
});
assert(Number.isFinite(lbGuard.fsplDb) && Number.isFinite(lbGuard.receivedPowerDbm));
assert(lbGuard.txCableLossDb === 0);

// 5. Noise Figure at 290 K: -174 + 10log10(B)
const nfCfg = {
  ...createDefaultNoiseFigureConfig(10_000), // 10 kHz -> 10*log10(10000) = 40 dB
  noiseFigureDb: 6,
  temperatureK: 290,
  rxPowerSource: 'manual' as const,
  manualRxPowerDbm: -90,
};
const nfRes = computeNoiseFigureAnalysis(nfCfg, -50);
assert(Math.abs(nfRes.thermalNoiseDbm - -134) < 1e-6, `Expected -134 dBm, got ${nfRes.thermalNoiseDbm}`);
assert(Math.abs(nfRes.receiverNoiseFloorDbm - -128) < 1e-6, `Expected -128 dBm, got ${nfRes.receiverNoiseFloorDbm}`);
assert(Math.abs(nfRes.noiseFactorLinear - Math.pow(10, 0.6)) < 1e-6);
assert(Math.abs(nfRes.snrInDb - 44) < 1e-6);
assert(Math.abs(nfRes.snrOutDb - 38) < 1e-6);

// 6. Noise Figure at non-290 K (e.g. 580 K -> double thermal noise power -> +3.01 dB)
const nfHot = computeNoiseFigureAnalysis({ ...nfCfg, temperatureK: 580 }, -50);
assert(nfHot.thermalNoiseDbm > nfRes.thermalNoiseDbm + 2.9);
assert(nfHot.isStandardTemp290K === false);

// 7. Noiseless receiver (NF = 0 dB) guard
const nfZero = computeNoiseFigureAnalysis({ ...nfCfg, noiseFigureDb: 0 }, -50);
assert.equal(nfZero.rxAddedNoiseWatts, 0);
assert.equal(nfZero.rxAddedNoiseDbm, null);
assert(Math.abs(nfZero.snrOutDb - nfZero.snrInDb) < 1e-9);

// 8. Curves
const bwCurve = generateNoiseVsBandwidthCurve(nfCfg, -50);
const nfCurve = generateSnrVsNoiseFigureCurve(nfCfg, -50);
assert(bwCurve.length >= 50);
assert(nfCurve.length >= 50);

// 9. Existing AM lab test suite still passes 100%
const amRows = runAmLabTestSuite();
const amFailed = amRows.filter((r) => !r.passed);
assert.equal(amFailed.length, 0, `AM tests failed: ${amFailed.map((f) => f.id).join(', ')}`);

console.log(`RF Analysis unit tests passed + all ${amRows.length} existing AM tests passed.`);
