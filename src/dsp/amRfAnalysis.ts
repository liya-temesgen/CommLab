import { BOLTZMANN_K } from './channel';

export const SPEED_OF_LIGHT_M_S = 299_792_458;
export const T0_REF_KELVIN = 290;

export type PowerUnit = 'dBm' | 'W';
export type FrequencyUnit = 'Hz' | 'kHz' | 'MHz';
export type DistanceUnit = 'm' | 'km';
export type PropagationModel = 'fspl';

export interface LinkBudgetConfig {
  // Transmitter parameters
  txPowerDbm: number; // canonical internal value in dBm
  txPowerUnit: PowerUnit;
  syncTxPower?: boolean;
  txAntennaGainDbi: number;
  syncTxCarrierFreq: boolean;
  carrierFreqHz: number; // canonical internal value in Hz
  carrierFreqUnit: FrequencyUnit;

  // Propagation parameters
  distanceMeters: number; // canonical internal value in m
  distanceUnit: DistanceUnit;
  propagationModel: PropagationModel;
  txCableLossDb: number;
  rxCableLossDb: number;
  additionalPathLossDb: number;

  // Receiver parameters
  rxAntennaGainDbi: number;
  rxSensitivityDbm: number;
  syncRxSensitivity?: boolean;
}

export interface LinkBudgetStagePoint {
  stage: string;
  shortLabel: string;
  deltaDb: number;
  levelDbm: number;
  kind: 'source' | 'gain' | 'loss' | 'milestone';
}

export interface LinkBudgetResult {
  // Validated inputs
  txPowerDbm: number;
  txPowerWatts: number;
  txAntennaGainDbi: number;
  carrierFreqHz: number;
  carrierFreqMHz: number;
  wavelengthM: number;
  farFieldBoundaryM: number;
  distanceMeters: number;
  distanceKm: number;
  txCableLossDb: number;
  rxCableLossDb: number;
  additionalPathLossDb: number;
  rxAntennaGainDbi: number;
  rxSensitivityDbm: number;

  // Derived link budget outputs
  fsplRawDb: number;
  fsplDb: number;
  isNearFieldClamped: boolean;
  totalLossDb: number;
  eirpDbm: number;
  receivedPowerDbm: number;
  receivedPowerWatts: number;
  linkMarginDb: number;
  linkStatus: 'Acceptable' | 'Unacceptable';
  cascade: LinkBudgetStagePoint[];
  warnings: string[];
}

export interface NoiseFigureConfig {
  // Receiver parameters
  noiseFigureDb: number;
  syncSuperhetNf?: boolean;
  syncRxBandwidth: boolean;
  bandwidthHz: number; // canonical internal value in Hz
  bandwidthUnit: FrequencyUnit;
  temperatureK: number;
  rxGainDb: number;

  // Input parameters
  rxPowerSource: 'link-budget' | 'manual';
  manualRxPowerDbm: number;
  externalNoiseEnabled: boolean;
  externalNoiseDbm: number;
}

export interface NoiseFigureResult {
  // Validated inputs
  noiseFigureDb: number;
  noiseFactorLinear: number;
  bandwidthHz: number;
  temperatureK: number;
  isStandardTemp290K: boolean;
  rxGainDb: number;
  receivedPowerDbm: number;
  receivedPowerWatts: number;
  externalNoiseEnabled: boolean;
  externalNoiseDbm: number;
  externalNoiseWatts: number;

  // Separated noise components (never double-counted)
  thermalNoiseWatts: number;
  thermalNoiseDbm: number;
  totalInputNoiseWatts: number;
  totalInputNoiseDbm: number;
  equivalentNoiseTempK: number;
  rxAddedNoiseWatts: number;
  rxAddedNoiseDbm: number | null; // null when NF = 0 dB (0 W added noise)
  receiverNoiseFloorWatts: number;
  receiverNoiseFloorDbm: number;

  // SNR & gain-stage analysis
  snrInDb: number;
  snrOutDb: number;
  noiseDegradationDb: number;
  outputSignalPowerDbm: number;
  outputNoisePowerDbm: number;
  warnings: string[];
}

export interface NoiseVsBandwidthPoint {
  bandwidthHz: number;
  thermalNoiseDbm: number;
  totalInputNoiseDbm: number;
  receiverNoiseFloorDbm: number;
}

export interface SnrVsNoiseFigurePoint {
  noiseFigureDb: number;
  snrOutDb: number;
}

// =========================================================================
// UNIT CONVERSION & FORMATTING HELPERS
// =========================================================================

export function wattsToDbm(watts: number): number {
  const safeW = Number.isFinite(watts) && watts > 0 ? Math.max(1e-24, watts) : 1e-24;
  return 10 * Math.log10(safeW * 1000);
}

export function dbmToWatts(dbm: number): number {
  const safeDbm = Number.isFinite(dbm) ? Math.max(-240, Math.min(120, dbm)) : -240;
  return Math.pow(10, (safeDbm - 30) / 10);
}

export function freqUnitScale(unit: FrequencyUnit): number {
  if (unit === 'MHz') return 1e6;
  if (unit === 'kHz') return 1e3;
  return 1;
}

export function distUnitScale(unit: DistanceUnit): number {
  return unit === 'km' ? 1000 : 1;
}

export function formatWattsSI(watts: number): string {
  if (!Number.isFinite(watts) || watts <= 0) return '0 W';
  if (watts >= 1) return `${watts.toPrecision(4)} W`;
  if (watts >= 1e-3) return `${(watts * 1e3).toPrecision(4)} mW`;
  if (watts >= 1e-6) return `${(watts * 1e6).toPrecision(4)} µW`;
  if (watts >= 1e-9) return `${(watts * 1e9).toPrecision(4)} nW`;
  if (watts >= 1e-12) return `${(watts * 1e12).toPrecision(4)} pW`;
  if (watts >= 1e-15) return `${(watts * 1e15).toPrecision(4)} fW`;
  if (watts >= 1e-18) return `${(watts * 1e18).toPrecision(4)} aW`;
  return `${watts.toExponential(3)} W`;
}

export function formatHzSI(hz: number): string {
  if (!Number.isFinite(hz) || hz <= 0) return '0 Hz';
  if (hz >= 1e6) return `${(hz / 1e6).toPrecision(4)} MHz`;
  if (hz >= 1e3) return `${(hz / 1e3).toPrecision(4)} kHz`;
  return `${hz.toFixed(hz >= 100 ? 0 : 1)} Hz`;
}

export function formatMetersSI(m: number): string {
  if (!Number.isFinite(m) || m <= 0) return '0 m';
  if (m >= 1000) return `${(m / 1000).toPrecision(4)} km`;
  return `${m.toFixed(m >= 100 ? 0 : 2)} m`;
}

// =========================================================================
// DEFAULTS
// =========================================================================

export function createDefaultLinkBudgetConfig(txCarrierFreqHz: number): LinkBudgetConfig {
  const safeFc = Number.isFinite(txCarrierFreqHz) && txCarrierFreqHz > 0 ? txCarrierFreqHz : 400;
  return {
    txPowerDbm: 30, // 1 W
    txPowerUnit: 'dBm',
    txAntennaGainDbi: 2.0,
    syncTxCarrierFreq: true,
    carrierFreqHz: safeFc,
    carrierFreqUnit: safeFc >= 1e6 ? 'MHz' : safeFc >= 1e3 ? 'kHz' : 'Hz',
    distanceMeters: 1000, // 1 km
    distanceUnit: 'km',
    propagationModel: 'fspl',
    txCableLossDb: 1.5,
    rxCableLossDb: 1.5,
    additionalPathLossDb: 0.0,
    rxAntennaGainDbi: 2.0,
    rxSensitivityDbm: -95.0,
  };
}

export function createDefaultNoiseFigureConfig(rxBandwidthHz: number): NoiseFigureConfig {
  const safeBw = Number.isFinite(rxBandwidthHz) && rxBandwidthHz > 0 ? rxBandwidthHz : 60;
  return {
    noiseFigureDb: 6.0,
    syncRxBandwidth: true,
    bandwidthHz: safeBw,
    bandwidthUnit: safeBw >= 1e6 ? 'MHz' : safeBw >= 1e3 ? 'kHz' : 'Hz',
    temperatureK: T0_REF_KELVIN,
    rxGainDb: 20.0,
    rxPowerSource: 'link-budget',
    manualRxPowerDbm: -65.0,
    externalNoiseEnabled: false,
    externalNoiseDbm: -130.0,
  };
}

// =========================================================================
// LINK BUDGET CALCULATIONS
// =========================================================================

export function computeLinkBudget(config: LinkBudgetConfig): LinkBudgetResult {
  const warnings: string[] = [];

  const txPowerDbm = Number.isFinite(config.txPowerDbm)
    ? Math.max(-60, Math.min(90, config.txPowerDbm))
    : 30;
  const txPowerWatts = dbmToWatts(txPowerDbm);

  const txAntennaGainDbi = Number.isFinite(config.txAntennaGainDbi)
    ? Math.max(-30, Math.min(70, config.txAntennaGainDbi))
    : 0;
  const rxAntennaGainDbi = Number.isFinite(config.rxAntennaGainDbi)
    ? Math.max(-30, Math.min(70, config.rxAntennaGainDbi))
    : 0;

  let carrierFreqHz = config.carrierFreqHz;
  if (!Number.isFinite(carrierFreqHz) || carrierFreqHz <= 0) {
    carrierFreqHz = 1;
    warnings.push('Carrier frequency must be strictly positive (> 0 Hz); clamped to 1 Hz.');
  }

  let distanceMeters = config.distanceMeters;
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) {
    distanceMeters = 1;
    warnings.push('Transmission distance must be strictly positive (> 0 m); clamped to 1 m.');
  }

  let txCableLossDb = config.txCableLossDb;
  if (!Number.isFinite(txCableLossDb) || txCableLossDb < 0) {
    txCableLossDb = 0;
    warnings.push('Transmitter cable loss cannot be negative; clamped to 0 dB.');
  }

  let rxCableLossDb = config.rxCableLossDb;
  if (!Number.isFinite(rxCableLossDb) || rxCableLossDb < 0) {
    rxCableLossDb = 0;
    warnings.push('Receiver cable loss cannot be negative; clamped to 0 dB.');
  }

  let additionalPathLossDb = config.additionalPathLossDb;
  if (!Number.isFinite(additionalPathLossDb) || additionalPathLossDb < 0) {
    additionalPathLossDb = 0;
    warnings.push('Additional path loss cannot be negative; clamped to 0 dB.');
  }

  const rxSensitivityDbm = Number.isFinite(config.rxSensitivityDbm)
    ? Math.max(-170, Math.min(20, config.rxSensitivityDbm))
    : -95;

  const carrierFreqMHz = carrierFreqHz / 1e6;
  const distanceKm = distanceMeters / 1000;
  const wavelengthM = SPEED_OF_LIGHT_M_S / carrierFreqHz;
  const farFieldBoundaryM = wavelengthM / (4 * Math.PI);

  // FSPL(dB) = 32.44 + 20*log10(f_MHz) + 20*log10(d_km)
  const fsplRawDb = 32.44 + 20 * Math.log10(carrierFreqMHz) + 20 * Math.log10(distanceKm);
  const isNearFieldClamped = fsplRawDb < 0;
  const fsplDb = isNearFieldClamped ? 0 : fsplRawDb;

  if (isNearFieldClamped) {
    warnings.push(
      `Near-field condition: At fc = ${formatHzSI(carrierFreqHz)} (λ = ${formatMetersSI(wavelengthM)}), d = ${formatMetersSI(distanceMeters)} is below λ/(4π) = ${formatMetersSI(farFieldBoundaryM)}, giving raw FSPL = ${fsplRawDb.toFixed(2)} dB. Passive free-space path loss is clamped to 0.00 dB to avoid nonphysical path gain. Unlock fc and select an RF carrier (e.g. 1 MHz or 100 MHz) for physical far-field RF analysis.`
    );
  }

  const totalLossDb = fsplDb + txCableLossDb + rxCableLossDb + additionalPathLossDb;
  const eirpDbm = txPowerDbm - txCableLossDb + txAntennaGainDbi;
  const receivedPowerDbm =
    txPowerDbm + txAntennaGainDbi + rxAntennaGainDbi - totalLossDb;
  const receivedPowerWatts = dbmToWatts(receivedPowerDbm);
  const linkMarginDb = receivedPowerDbm - rxSensitivityDbm;
  const linkStatus: 'Acceptable' | 'Unacceptable' =
    linkMarginDb >= 0 ? 'Acceptable' : 'Unacceptable';

  const afterTxCable = txPowerDbm - txCableLossDb;
  const afterGt = afterTxCable + txAntennaGainDbi;
  const afterFspl = afterGt - fsplDb;
  const afterAddLoss = afterFspl - additionalPathLossDb;
  const afterGr = afterAddLoss + rxAntennaGainDbi;
  const afterRxCable = afterGr - rxCableLossDb;

  const cascade: LinkBudgetStagePoint[] = [
    {
      stage: 'TX Power (Pt)',
      shortLabel: 'Pt',
      deltaDb: txPowerDbm,
      levelDbm: txPowerDbm,
      kind: 'source',
    },
    {
      stage: 'TX Cable Loss',
      shortLabel: '−L_tx',
      deltaDb: -txCableLossDb,
      levelDbm: afterTxCable,
      kind: 'loss',
    },
    {
      stage: 'TX Antenna (Gt)',
      shortLabel: '+Gt (EIRP)',
      deltaDb: txAntennaGainDbi,
      levelDbm: afterGt,
      kind: 'gain',
    },
    {
      stage: 'Free-Space Loss',
      shortLabel: '−FSPL',
      deltaDb: -fsplDb,
      levelDbm: afterFspl,
      kind: 'loss',
    },
    {
      stage: 'Additional Loss',
      shortLabel: '−L_add',
      deltaDb: -additionalPathLossDb,
      levelDbm: afterAddLoss,
      kind: 'loss',
    },
    {
      stage: 'RX Antenna (Gr)',
      shortLabel: '+Gr',
      deltaDb: rxAntennaGainDbi,
      levelDbm: afterGr,
      kind: 'gain',
    },
    {
      stage: 'RX Cable Loss',
      shortLabel: '−L_rx',
      deltaDb: -rxCableLossDb,
      levelDbm: afterRxCable,
      kind: 'loss',
    },
    {
      stage: 'RX Input (Pr)',
      shortLabel: 'Pr',
      deltaDb: 0,
      levelDbm: receivedPowerDbm,
      kind: 'milestone',
    },
  ];

  return {
    txPowerDbm,
    txPowerWatts,
    txAntennaGainDbi,
    carrierFreqHz,
    carrierFreqMHz,
    wavelengthM,
    farFieldBoundaryM,
    distanceMeters,
    distanceKm,
    txCableLossDb,
    rxCableLossDb,
    additionalPathLossDb,
    rxAntennaGainDbi,
    rxSensitivityDbm,
    fsplRawDb,
    fsplDb,
    isNearFieldClamped,
    totalLossDb,
    eirpDbm,
    receivedPowerDbm,
    receivedPowerWatts,
    linkMarginDb,
    linkStatus,
    cascade,
    warnings,
  };
}

// =========================================================================
// NOISE FIGURE CALCULATIONS
// =========================================================================

export function computeNoiseFigureAnalysis(
  config: NoiseFigureConfig,
  linkedRxPowerDbm: number
): NoiseFigureResult {
  const warnings: string[] = [];

  let noiseFigureDb = config.noiseFigureDb;
  if (!Number.isFinite(noiseFigureDb) || noiseFigureDb < 0) {
    noiseFigureDb = 0;
    warnings.push('Receiver noise figure (NF) cannot be negative; clamped to 0 dB.');
  }

  let bandwidthHz = config.bandwidthHz;
  if (!Number.isFinite(bandwidthHz) || bandwidthHz <= 0) {
    bandwidthHz = 1;
    warnings.push('Receiver noise bandwidth (B) must be positive (> 0 Hz); clamped to 1 Hz.');
  }

  let temperatureK = config.temperatureK;
  if (!Number.isFinite(temperatureK) || temperatureK <= 0) {
    temperatureK = 1;
    warnings.push('Reference temperature (T) must be strictly positive (> 0 K); clamped to 1 K.');
  }

  const rxGainDb = Number.isFinite(config.rxGainDb)
    ? Math.max(-40, Math.min(120, config.rxGainDb))
    : 0;

  const receivedPowerDbm =
    config.rxPowerSource === 'link-budget'
      ? Number.isFinite(linkedRxPowerDbm)
        ? linkedRxPowerDbm
        : -95
      : Number.isFinite(config.manualRxPowerDbm)
        ? config.manualRxPowerDbm
        : -65;

  const receivedPowerWatts = dbmToWatts(receivedPowerDbm);
  const externalNoiseEnabled = Boolean(config.externalNoiseEnabled);
  const externalNoiseDbm = Number.isFinite(config.externalNoiseDbm)
    ? config.externalNoiseDbm
    : -130;
  const externalNoiseWatts = externalNoiseEnabled ? dbmToWatts(externalNoiseDbm) : 0;

  const noiseFactorLinear = Math.pow(10, noiseFigureDb / 10);
  const isStandardTemp290K = Math.abs(temperatureK - T0_REF_KELVIN) < 1e-6;

  // Input thermal noise power: N = k * T * B
  const thermalNoiseWatts = BOLTZMANN_K * temperatureK * bandwidthHz;
  // At 290 K, follow exact textbook -174 + 10*log10(B); at other T use actual 10*log10(k*T*B*1000)
  const thermalNoiseDbm = isStandardTemp290K
    ? -174 + 10 * Math.log10(bandwidthHz)
    : 10 * Math.log10(thermalNoiseWatts * 1000);

  // Receiver internal added noise contribution referenced to input (IEEE standard T0 = 290 K):
  // N_rx_added = (F - 1) * k * T0 * B
  const equivalentNoiseTempK = (noiseFactorLinear - 1) * T0_REF_KELVIN;
  const rxAddedNoiseWatts = (noiseFactorLinear - 1) * BOLTZMANN_K * T0_REF_KELVIN * bandwidthHz;
  const rxAddedNoiseDbm =
    rxAddedNoiseWatts > 0 ? 10 * Math.log10(rxAddedNoiseWatts * 1000) : null;

  // Input noise (thermal + optional external)
  const totalInputNoiseWatts = thermalNoiseWatts + externalNoiseWatts;
  const totalInputNoiseDbm = externalNoiseEnabled
    ? 10 * Math.log10(totalInputNoiseWatts * 1000)
    : thermalNoiseDbm;

  // Total receiver-equivalent noise floor (never double-counted)
  let receiverNoiseFloorWatts: number;
  let receiverNoiseFloorDbm: number;
  if (isStandardTemp290K && !externalNoiseEnabled) {
    receiverNoiseFloorDbm = -174 + 10 * Math.log10(bandwidthHz) + noiseFigureDb;
    receiverNoiseFloorWatts = dbmToWatts(receiverNoiseFloorDbm);
  } else {
    receiverNoiseFloorWatts = totalInputNoiseWatts + rxAddedNoiseWatts;
    receiverNoiseFloorDbm = 10 * Math.log10(receiverNoiseFloorWatts * 1000);
  }

  const snrInDb = receivedPowerDbm - totalInputNoiseDbm;
  const snrOutDb =
    isStandardTemp290K && !externalNoiseEnabled
      ? snrInDb - noiseFigureDb
      : receivedPowerDbm - receiverNoiseFloorDbm;
  const noiseDegradationDb = snrInDb - snrOutDb;

  const outputSignalPowerDbm = receivedPowerDbm + rxGainDb;
  const outputNoisePowerDbm = receiverNoiseFloorDbm + rxGainDb;

  return {
    noiseFigureDb,
    noiseFactorLinear,
    bandwidthHz,
    temperatureK,
    isStandardTemp290K,
    rxGainDb,
    receivedPowerDbm,
    receivedPowerWatts,
    externalNoiseEnabled,
    externalNoiseDbm,
    externalNoiseWatts,
    thermalNoiseWatts,
    thermalNoiseDbm,
    totalInputNoiseWatts,
    totalInputNoiseDbm,
    equivalentNoiseTempK,
    rxAddedNoiseWatts,
    rxAddedNoiseDbm,
    receiverNoiseFloorWatts,
    receiverNoiseFloorDbm,
    snrInDb,
    snrOutDb,
    noiseDegradationDb,
    outputSignalPowerDbm,
    outputNoisePowerDbm,
    warnings,
  };
}

export function generateNoiseVsBandwidthCurve(
  config: NoiseFigureConfig,
  linkedRxPowerDbm: number
): NoiseVsBandwidthPoint[] {
  const safeBw = Math.max(1, config.bandwidthHz);
  const minExp = Math.min(1, Math.floor(Math.log10(safeBw)) - 1);
  const maxExp = Math.max(7, Math.ceil(Math.log10(safeBw)) + 1);
  const bwGrid = new Set<number>();
  const steps = 60;
  for (let i = 0; i <= steps; i++) {
    const exp = minExp + ((maxExp - minExp) * i) / steps;
    bwGrid.add(Math.pow(10, exp));
  }
  bwGrid.add(safeBw);

  const sorted = Array.from(bwGrid).sort((a, b) => a - b);
  return sorted.map((bw) => {
    const res = computeNoiseFigureAnalysis({ ...config, bandwidthHz: bw }, linkedRxPowerDbm);
    return {
      bandwidthHz: bw,
      thermalNoiseDbm: res.thermalNoiseDbm,
      totalInputNoiseDbm: res.totalInputNoiseDbm,
      receiverNoiseFloorDbm: res.receiverNoiseFloorDbm,
    };
  });
}

export function generateSnrVsNoiseFigureCurve(
  config: NoiseFigureConfig,
  linkedRxPowerDbm: number
): SnrVsNoiseFigurePoint[] {
  const safeNf = Math.max(0, config.noiseFigureDb);
  const maxNf = Math.max(25, Math.ceil(safeNf / 5) * 5 + 5);
  const nfGrid = new Set<number>();
  for (let nf = 0; nf <= maxNf; nf += 0.5) {
    nfGrid.add(Number(nf.toFixed(2)));
  }
  nfGrid.add(safeNf);

  const sorted = Array.from(nfGrid).sort((a, b) => a - b);
  return sorted.map((nf) => {
    const res = computeNoiseFigureAnalysis({ ...config, noiseFigureDb: nf }, linkedRxPowerDbm);
    return {
      noiseFigureDb: nf,
      snrOutDb: res.snrOutDb,
    };
  });
}
