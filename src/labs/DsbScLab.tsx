import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  ClipboardCheck,
  FlaskConical,
  Radio,
  RotateCcw,
  Waves,
} from 'lucide-react';
import { ChannelControlsCard } from '../components/ChannelControlsCard';
import { ControlSlider } from '../components/ControlSlider';
import { CtSignalControls } from '../components/CtSignalControls';
import {
  DsbRfAnalysisPanel,
  type DsbQuickJumpTarget,
} from '../components/DsbRfAnalysisPanel';
import {
  DsbChannelStagePanel,
  DsbCoherentReceiverPanel,
  DsbCostasLoopPanel,
  DsbReceiverComparisonPanel,
  DsbTransmitterStagePanel,
} from '../components/DsbScStagePanels';
import {
  AudioSourceControls,
  InputSourceSelector,
  VideoSourceControls,
  type LabInputSource,
} from '../components/MediaInputPanel';
import { TestReportPanel } from '../components/TestReportPanel';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtMessageSamples,
  type CtMessageConfig,
} from '../dsp/ctMessageAdapter';
import { computeDsbRfAnalysis } from '../dsp/dsbRfAnalysis';
import {
  simulateDsbSc,
  type CostasParamMode,
  type DsbFilterType,
  type DsbMessageWaveform,
  type DsbScParams,
} from '../dsp/dsbSc';
import {
  createNotTestedDsbReport,
  runDsbScTestSuite,
  type LabTestReportRow,
} from '../dsp/dsbScTests';
import {
  decodeMultiChannelAudioFile,
  extractAudioInterval,
  extractAudioTrackFromVideoFile,
  extractFrameScanline,
  extractTemporalVideoSignal,
  extractVideoFramesFromFile,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
  type AudioChannelChoice,
  type ExtractedVideoFrameData,
  type ExtractedVideoMetadata,
  type MultiChannelAudioData,
  type VideoComponentChoice,
  type VideoExtractionMode,
} from '../dsp/mediaInputs';
import {
  createDefaultSuperhetParams,
  type SuperhetParams,
} from '../dsp/superheterodyne';
import {
  processFullAudioSuperhet,
  processFullVideoSuperhet,
  type FullAudioSuperhetResult,
  type FullVideoSuperhetResult,
} from '../dsp/superhetMedia';
import type { WindowType } from '../dsp/types';
import { createWavBlobFromMono, createWavBlobFromStereo } from '../dsp/webAudio';

export const DEFAULT_DSB_PARAMS: DsbScParams = {
  messageWaveform: 'sinusoid',
  messageAmplitude: 1.5,
  messageFrequency: 25,
  messagePhaseDeg: 0,
  comp2Amplitude: 0.75,
  comp2Frequency: 60,
  comp2PhaseDeg: 0,
  durationSec: 0.16,
  messageInputGain: 1.0,
  carrierAmplitude: 2.0,
  carrierFrequency: 500,
  carrierPhaseDeg: 0,
  carrierInputGain: 1.0,
  productModulatorGain: 1.0,
  modulatorScalingFactor: 1.0,
  channelMode: 'impaired',
  channelGain: 1.0,
  noiseEnabled: false,
  channelSnrDb: 28,
  awgnMode: 'snr',
  awgnPowerW: 0.01,
  thermalNoiseEnabled: false,
  temperatureK: 290,
  noiseBandwidthHz: 500,
  thermalLoadOhms: 50,
  thermalPreampGainDb: 110,
  impulseNoiseEnabled: false,
  impulseAmplitude: 1.2,
  impulseRatePerSec: 15,
  impulseDurationMs: 1.5,
  narrowbandInterfererEnabled: false,
  narrowbandFreqHz: 540,
  narrowbandAmplitude: 0.35,
  narrowbandPhaseDeg: 0,
  channelPhaseDisturbanceDeg: 0,
  channelFreqOffsetHz: 0,
  channelBandwidthEnabled: false,
  channelBandwidthHz: 800,
  channelFreqSelectiveEnabled: false,
  channelFreqSelectiveTiltDb: 0,
  channelFreqSelectiveNotchDepthDb: 0,
  noiseSeed: 42,
  loAmplitude: 1.0,
  loFrequencyHz: undefined,
  loPhaseDeg: 0,
  loPhaseErrorDeg: 0,
  loFreqOffsetHz: 0,
  rxMultiplierGain: 1.0,
  lpfCutoffHz: 180,
  lpfOrder: 4,
  lpfType: 'fir-blackman',
  agcEnabled: true,
  rxOutputGain: 1.0,
  costasParamMode: 'bw-damping',
  costasInitPhaseDeg: 35,
  costasFreqOffsetHz: 0,
  costasLoopGain: 1.5,
  costasLoopBandwidthHz: 12,
  costasDampingFactor: 0.85,
  costasKp: 128,
  costasKi: 5685,
  ncoMaxOffsetHz: 120,
  costasILpfCutoffHz: 180,
  costasQLpfCutoffHz: 180,
  costasOutputCutoffHz: 180,
  costasSimulationDurationSec: 0.16,
  costasAgcEnabled: true,
  squaringPhaseFlip180: false,
  windowType: 'hann',
};

type DsbPipelineTab = 'tx' | 'channel' | 'receiver' | 'rf-analysis' | 'tests';
type DsbReceiverMode = 'coherent' | 'costas' | 'comparison';

function buildDsbSyncedSuperhetParams(
  params: DsbScParams,
  isAudio: boolean,
  mediaBandwidthHz: number
): SuperhetParams {
  const base = createDefaultSuperhetParams(isAudio);
  const fc = isAudio
    ? Math.max(4000, params.carrierFrequency)
    : Math.max(400, params.carrierFrequency);
  const Gm = params.messageInputGain ?? 1.0;
  const Gc = params.carrierInputGain ?? 1.0;
  const Gmod = params.productModulatorGain ?? 1.0;
  const kScale = params.modulatorScalingFactor ?? 1.0;
  const txGain = Math.max(0.05, Gm * Gc * Gmod * kScale);
  const rxMultGain = params.rxMultiplierGain ?? 1.0;
  const rxOutGain = params.rxOutputGain ?? 1.0;
  const audioAmpGainDb = 20 * Math.log10(Math.max(1e-3, rxMultGain * rxOutGain));
  const loPhaseDeg = (params.loPhaseDeg ?? 0) + params.loPhaseErrorDeg;
  const loFreqOffsetHz =
    (params.loFrequencyHz !== undefined ? params.loFrequencyHz - params.carrierFrequency : 0) +
    params.loFreqOffsetHz -
    (params.channelMode === 'ideal' ? 0 : (params.channelFreqOffsetHz ?? 0));

  return {
    ...base,
    modulationType: 'dsb-sc',
    carrierFreqHz: fc,
    carrierAmplitude: Math.max(0.1, params.carrierAmplitude),
    txGain,
    adjacentInterfererEnabled: false,
    imageInterfererEnabled: false,
    channelMode: params.channelMode ?? 'impaired',
    channelGain: params.channelGain,
    noiseEnabled: params.noiseEnabled,
    channelSnrDb: params.channelSnrDb,
    awgnMode: params.awgnMode,
    awgnPowerW: params.awgnPowerW,
    thermalNoiseEnabled: params.thermalNoiseEnabled,
    temperatureK: params.temperatureK,
    noiseBandwidthHz: params.noiseBandwidthHz,
    thermalLoadOhms: params.thermalLoadOhms,
    thermalPreampGainDb: params.thermalPreampGainDb,
    impulseNoiseEnabled: params.impulseNoiseEnabled,
    impulseAmplitude: params.impulseAmplitude,
    impulseRatePerSec: params.impulseRatePerSec,
    impulseDurationMs: params.impulseDurationMs,
    narrowbandInterfererEnabled: params.narrowbandInterfererEnabled,
    narrowbandFreqHz: params.narrowbandFreqHz,
    narrowbandAmplitude: params.narrowbandAmplitude,
    narrowbandPhaseDeg: params.narrowbandPhaseDeg,
    channelBandwidthEnabled: params.channelBandwidthEnabled ?? false,
    channelBandwidthHz: params.channelBandwidthHz ?? Math.max(mediaBandwidthHz * 2.5, 2000),
    channelPhaseDistortionDeg: params.channelPhaseDisturbanceDeg,
    channelFreqSelectiveEnabled: params.channelFreqSelectiveEnabled ?? false,
    channelFreqSelectiveTiltDb: params.channelFreqSelectiveTiltDb ?? 0,
    channelFreqSelectiveNotchDepthDb: params.channelFreqSelectiveNotchDepthDb ?? 0,
    rfBypass: true,
    rfCenterFreqHz: fc,
    rfBandwidthHz: Math.max(fc * 0.9, mediaBandwidthHz * 3),
    rfPassGainDb: 0,
    lnaGainDb: 0,
    lnaNoiseFigureDb: 0,
    lnaCompressionEnabled: false,
    mixerConversionGainDb: 0,
    mixerNoiseFigureDb: 0,
    ifTargetFreqHz: isAudio ? 4000 : Math.max(150, Math.round(fc * 0.35)),
    ifCenterFreqHz: isAudio ? 4000 : Math.max(150, Math.round(fc * 0.35)),
    ifBandwidthHz: Math.max(mediaBandwidthHz * 3.5, 2000),
    ifPassbandGainDb: 0,
    ifAmpGainDb: 0,
    ifAmpNoiseFigureDb: 0,
    ifAmpCompressionEnabled: false,
    loAmplitude: params.loAmplitude,
    loPhaseDeg,
    loFreqOffsetHz,
    loDriftHz: 0,
    amDetectorType: 'coherent',
    basebandLpfCutoffHz: Math.max(isAudio ? 400 : 40, params.lpfCutoffHz),
    basebandLpfOrder: params.lpfOrder,
    agcEnabled: params.agcEnabled ?? true,
    audioAmpGainDb,
    noiseSeed: params.noiseSeed,
  };
}

export function DsbScLab() {
  const [inputSource, setInputSource] = useState<LabInputSource>('math');
  const [mathMode, setMathMode] = useState<'classic' | 'ct'>('classic');
  const [ctConfig, setCtConfig] = useState<CtMessageConfig>(() => ({
    ...DEFAULT_CT_MESSAGE_CONFIG,
    signalType: 'sawtooth',
    amplitude: 1.5,
    frequencyHz: 25,
  }));

  const [params, setParams] = useState<DsbScParams>(DEFAULT_DSB_PARAMS);
  const [activeTab, setActiveTab] = useState<DsbPipelineTab>('tx');
  const [receiverMode, setReceiverMode] = useState<DsbReceiverMode>('coherent');
  const [bottomTab, setBottomTab] = useState<'experiments' | 'tests' | 'theory'>('experiments');
  const stageWorkspaceRef = useRef<HTMLDivElement | null>(null);
  const bottomSectionRef = useRef<HTMLElement | null>(null);
  const [testReport, setTestReport] = useState<LabTestReportRow[]>(() =>
    createNotTestedDsbReport()
  );

  // Audio Input State (Full-duration non-blocking pipeline)
  const [audioData, setAudioData] = useState<MultiChannelAudioData>(() =>
    generateSyntheticStereoTestAudio(44100, 1.5)
  );
  const [audioChannel, setAudioChannel] = useState<AudioChannelChoice>('mono');
  const [preserveStereo, setPreserveStereo] = useState(true);
  const [audioStartSec, setAudioStartSec] = useState(0.05);
  const [audioIntervalSec, setAudioIntervalSec] = useState(0.04);
  const [audioBandwidthHz, setAudioBandwidthHz] = useState(2200);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [origAudioUrl, setOrigAudioUrl] = useState<string | null>(null);
  const [recAudioUrl, setRecAudioUrl] = useState<string | null>(null);
  const [fullAudioResult, setFullAudioResult] = useState<FullAudioSuperhetResult | null>(null);
  const [fullAudioProgress, setFullAudioProgress] = useState<{
    pct: number;
    detail: string;
  } | null>(null);
  const audioRunIdRef = useRef(0);

  // Video Input State (Full-frame sequence non-blocking pipeline)
  const [videoFrames, setVideoFrames] = useState<ExtractedVideoFrameData[]>(
    () => generateSyntheticVideoFrames(160, 120, 12, 2.0).frames
  );
  const [videoMeta, setVideoMeta] = useState<ExtractedVideoMetadata>(
    () => generateSyntheticVideoFrames(160, 120, 12, 2.0).metadata
  );
  const [videoAudioTrack, setVideoAudioTrack] = useState<MultiChannelAudioData | null>(null);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState(0);
  const [extractionMode, setExtractionMode] = useState<VideoExtractionMode>('horizontal');
  const [scanPosition, setScanPosition] = useState(84);
  const [roiX, setRoiX] = useState(80);
  const [roiY, setRoiY] = useState(86);
  const [roiRadius, setRoiRadius] = useState(3);
  const [videoComponent, setVideoComponent] = useState<VideoComponentChoice>('luminance');
  const [videoBandwidthHz, setVideoBandwidthHz] = useState(180);
  const [videoProgress, setVideoProgress] = useState<number | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);
  const [fullVideoResult, setFullVideoResult] = useState<FullVideoSuperhetResult | null>(null);
  const [fullVideoProgress, setFullVideoProgress] = useState<{
    pct: number;
    detail: string;
  } | null>(null);
  const [videoRecAudioUrl, setVideoRecAudioUrl] = useState<string | null>(null);
  const videoRunIdRef = useRef(0);

  useEffect(() => {
    setTestReport(runDsbScTestSuite());
  }, []);

  const updateParam = <K extends keyof DsbScParams>(key: K, value: DsbScParams[K]) => {
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const handleSelectInputSource = (next: LabInputSource) => {
    setInputSource(next);
    if (next === 'math') {
      setParams((p) => ({
        ...DEFAULT_DSB_PARAMS,
        channelMode: p.channelMode,
        channelGain: p.channelGain,
        noiseEnabled: p.noiseEnabled,
        channelSnrDb: p.channelSnrDb,
        channelPhaseDisturbanceDeg: p.channelPhaseDisturbanceDeg,
        channelFreqOffsetHz: p.channelFreqOffsetHz,
        loPhaseErrorDeg: p.loPhaseErrorDeg,
        loFreqOffsetHz: p.loFreqOffsetHz,
      }));
    } else if (next === 'audio') {
      setParams((p) => ({
        ...p,
        messageAmplitude: 1.5,
        carrierAmplitude: 2.0,
        carrierFrequency: 8000,
        lpfCutoffHz: 2400,
        costasILpfCutoffHz: 2400,
        costasQLpfCutoffHz: 2400,
        costasOutputCutoffHz: 2400,
        durationSec: audioIntervalSec,
      }));
    } else {
      setParams((p) => ({
        ...p,
        messageAmplitude: 1.5,
        carrierAmplitude: 2.0,
        carrierFrequency: 1000,
        lpfCutoffHz: 240,
        costasILpfCutoffHz: 240,
        costasQLpfCutoffHz: 240,
        costasOutputCutoffHz: 240,
        durationSec: 0.25,
      }));
    }
  };

  const handleUploadAudio = async (file: File) => {
    setAudioError(null);
    try {
      const decoded = await decodeMultiChannelAudioFile(file);
      setAudioData(decoded);
      setAudioStartSec(0);
      setAudioIntervalSec(Math.min(0.04, Math.max(0.015, decoded.durationSec * 0.2)));
      if (decoded.channels < 2 && audioChannel === 'right') setAudioChannel('mono');
      setInputSource('audio');
      setParams((p) => ({
        ...p,
        carrierFrequency: Math.max(8000, p.carrierFrequency),
        lpfCutoffHz: Math.max(2400, p.lpfCutoffHz),
        costasILpfCutoffHz: Math.max(2400, p.costasILpfCutoffHz ?? 2400),
        costasQLpfCutoffHz: Math.max(2400, p.costasQLpfCutoffHz ?? 2400),
        costasOutputCutoffHz: Math.max(2400, p.costasOutputCutoffHz ?? 2400),
      }));
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'Unable to decode audio file.');
    }
  };

  const handleLoadSampleAudio = () => {
    setAudioError(null);
    setAudioData(generateSyntheticStereoTestAudio(44100, 1.5));
    setAudioStartSec(0.05);
    setAudioIntervalSec(0.04);
    handleSelectInputSource('audio');
  };

  const handleUploadVideo = async (file: File) => {
    setVideoError(null);
    setVideoProgress(0);
    const url = URL.createObjectURL(file);
    try {
      const [extracted, embeddedAudio] = await Promise.all([
        extractVideoFramesFromFile(url, file.name, 160, 72, setVideoProgress),
        extractAudioTrackFromVideoFile(file),
      ]);
      setVideoMeta({
        ...extracted.metadata,
        hasAudioTrack: Boolean(embeddedAudio),
      });
      setVideoFrames(extracted.frames);
      setVideoAudioTrack(embeddedAudio);
      setSelectedFrameIdx(0);
      setScanPosition(Math.floor(extracted.metadata.extractHeight / 2));
      setRoiX(Math.floor(extracted.metadata.extractWidth / 2));
      setRoiY(Math.floor(extracted.metadata.extractHeight / 2));
      setInputSource('video');
      setParams((p) => ({
        ...p,
        carrierFrequency: 1000,
        lpfCutoffHz: 240,
        costasILpfCutoffHz: 240,
        costasQLpfCutoffHz: 240,
        costasOutputCutoffHz: 240,
        durationSec: 0.25,
      }));
    } catch (err) {
      setVideoError(err instanceof Error ? err.message : 'Unable to process uploaded video.');
    } finally {
      URL.revokeObjectURL(url);
      setVideoProgress(null);
    }
  };

  const handleLoadSampleVideo = () => {
    setVideoError(null);
    const synth = generateSyntheticVideoFrames(160, 120, 12, 2.0);
    setVideoMeta(synth.metadata);
    setVideoFrames(synth.frames);
    setVideoAudioTrack(null);
    setSelectedFrameIdx(0);
    setScanPosition(84);
    setRoiX(80);
    setRoiY(86);
    handleSelectInputSource('video');
  };

  const audioInterval = useMemo(() => {
    if (inputSource !== 'audio') return null;
    return extractAudioInterval(audioData, audioChannel, audioStartSec, audioIntervalSec, 4096);
  }, [inputSource, audioData, audioChannel, audioStartSec, audioIntervalSec]);

  const activeFrame = videoFrames[Math.min(selectedFrameIdx, Math.max(0, videoFrames.length - 1))];
  const maxScanPos = activeFrame
    ? extractionMode === 'vertical'
      ? activeFrame.width - 1
      : activeFrame.height - 1
    : 0;
  const clampedScanPos = Math.max(0, Math.min(maxScanPos, scanPosition));

  const videoExtracted = useMemo(() => {
    if (inputSource !== 'video' || !activeFrame) return null;
    if (extractionMode === 'temporal-roi') {
      const temporal = extractTemporalVideoSignal(
        videoFrames,
        roiX,
        roiY,
        roiRadius,
        videoComponent,
        true
      );
      return { kind: 'temporal' as const, samples: temporal.signal };
    }
    const scan = extractFrameScanline(
      activeFrame,
      extractionMode,
      clampedScanPos,
      videoComponent,
      true
    );
    return { kind: 'scan' as const, samples: scan.signal };
  }, [
    inputSource,
    activeFrame,
    extractionMode,
    videoFrames,
    roiX,
    roiY,
    roiRadius,
    clampedScanPos,
    videoComponent,
  ]);

  const effectiveParams = useMemo<DsbScParams>(() => {
    if (inputSource === 'audio' && audioInterval) {
      const dur = Math.max(0.01, audioInterval.actualEndSec - audioInterval.actualStartSec);
      return {
        ...params,
        carrierFrequency: Math.max(2500, params.carrierFrequency),
        messageBandwidthHz: audioBandwidthHz,
        durationSec: dur,
        costasSimulationDurationSec: dur,
        rawMessageSamples: audioInterval.rawSamples,
        rawMessageSampleRate: audioData.sampleRate,
      };
    }
    if (inputSource === 'video' && videoExtracted) {
      return {
        ...params,
        carrierFrequency: Math.max(400, params.carrierFrequency),
        messageBandwidthHz: videoBandwidthHz,
        durationSec: 0.25,
        costasSimulationDurationSec: 0.25,
        rawMessageSamples: Float64Array.from(videoExtracted.samples),
      };
    }
    if (inputSource === 'math' && mathMode === 'ct') {
      const fsCt = Math.max(10000, Math.ceil(params.carrierFrequency * 12));
      const ctGen = generateCtMessageSamples(ctConfig, fsCt, params.durationSec);
      return {
        ...params,
        messageAmplitude: ctConfig.amplitude,
        messageFrequency: ctConfig.frequencyHz,
        messageBandwidthHz: ctGen.bandwidthHz,
        rawMessageSamples: ctGen.samples,
        rawMessageSampleRate: fsCt,
      };
    }
    return {
      ...params,
      rawMessageSamples: null,
    };
  }, [
    inputSource,
    mathMode,
    ctConfig,
    params,
    audioInterval,
    audioBandwidthHz,
    audioData.sampleRate,
    videoExtracted,
    videoBandwidthHz,
  ]);

  const sim = useMemo(() => simulateDsbSc(effectiveParams), [effectiveParams]);
  const { metrics } = sim;
  const rfAnalysis = useMemo(() => computeDsbRfAnalysis(effectiveParams, sim), [effectiveParams, sim]);

  const handleJumpFromRf = (target: DsbQuickJumpTarget) => {
    const scrollTo = (el: HTMLElement | null) => {
      if (!el) return;
      window.requestAnimationFrame(() => {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    };
    if (target === 'tx-spectrum') {
      setActiveTab('tx');
      scrollTo(stageWorkspaceRef.current);
    } else if (target === 'channel-rx') {
      setActiveTab('channel');
      scrollTo(stageWorkspaceRef.current);
    } else if (target === 'carrier-recovery') {
      setActiveTab('receiver');
      setReceiverMode('costas');
      scrollTo(stageWorkspaceRef.current);
    } else if (target === 'all-plots') {
      setActiveTab('receiver');
      setReceiverMode('coherent');
      scrollTo(stageWorkspaceRef.current);
    } else if (target === 'bottom-experiments') {
      setBottomTab('experiments');
      scrollTo(bottomSectionRef.current);
    } else if (target === 'bottom-theory') {
      setBottomTab('theory');
      scrollTo(bottomSectionRef.current);
    } else if (target === 'bottom-tests') {
      setBottomTab('tests');
      scrollTo(bottomSectionRef.current);
    }
  };

  // Full-duration Audio & Full-Sequence Video Superhet-backed DSB-SC Link
  const syncedMediaParams = useMemo(() => {
    const isAud = inputSource === 'audio';
    const wHz = isAud ? audioBandwidthHz : videoBandwidthHz;
    return buildDsbSyncedSuperhetParams(effectiveParams, isAud, wHz);
  }, [effectiveParams, inputSource, audioBandwidthHz, videoBandwidthHz]);

  useEffect(() => {
    if (inputSource !== 'audio') {
      setOrigAudioUrl(null);
      return;
    }
    const blob =
      preserveStereo && audioData.channels >= 2
        ? createWavBlobFromStereo(audioData.left, audioData.right, audioData.sampleRate)
        : createWavBlobFromMono(
            audioChannel === 'left'
              ? audioData.left
              : audioChannel === 'right'
                ? audioData.right
                : audioData.mono,
            audioData.sampleRate
          );
    const url = URL.createObjectURL(blob);
    setOrigAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [inputSource, audioData, audioChannel, preserveStereo]);

  useEffect(() => {
    if (inputSource !== 'audio') return;
    const runId = ++audioRunIdRef.current;
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      try {
        setFullAudioProgress({ pct: 2, detail: 'Initializing full-duration DSB-SC audio link…' });
        const res = await processFullAudioSuperhet(
          audioData,
          audioChannel,
          preserveStereo,
          syncedMediaParams,
          {
            yieldToUi: true,
            abortSignal: controller.signal,
            onProgress: (pct, detail) => {
              if (audioRunIdRef.current === runId) {
                setFullAudioProgress({ pct, detail });
              }
            },
          }
        );
        if (audioRunIdRef.current !== runId || controller.signal.aborted) return;
        setFullAudioResult(res);
        setFullAudioProgress(null);
        setAudioError(null);
      } catch (err) {
        if (controller.signal.aborted || audioRunIdRef.current !== runId) return;
        setFullAudioProgress(null);
        setAudioError(
          err instanceof Error ? err.message : 'Full-duration DSB-SC audio simulation failed.'
        );
      }
    }, 160);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [inputSource, audioData, audioChannel, preserveStereo, syncedMediaParams]);

  useEffect(() => {
    if (!fullAudioResult) {
      setRecAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(fullAudioResult.recoveredWavBlob);
    setRecAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [fullAudioResult]);

  useEffect(() => {
    if (inputSource !== 'video' || videoFrames.length === 0) return;
    const runId = ++videoRunIdRef.current;
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      try {
        setFullVideoProgress({
          pct: 2,
          detail: `Processing ${videoFrames.length} frames through DSB-SC link…`,
        });
        const res = await processFullVideoSuperhet(
          videoFrames,
          videoMeta,
          syncedMediaParams,
          {
            scanMode: extractionMode,
            component: videoComponent,
            scanPosition: clampedScanPos,
            videoAudio: videoAudioTrack,
            yieldToUi: true,
            abortSignal: controller.signal,
            onProgress: (pct, detail) => {
              if (videoRunIdRef.current === runId) {
                setFullVideoProgress({ pct, detail });
              }
            },
          }
        );
        if (videoRunIdRef.current !== runId || controller.signal.aborted) return;
        setFullVideoResult(res);
        setFullVideoProgress(null);
        setVideoError(null);
      } catch (err) {
        if (controller.signal.aborted || videoRunIdRef.current !== runId) return;
        setFullVideoProgress(null);
        setVideoError(
          err instanceof Error ? err.message : 'Full-sequence DSB-SC video reconstruction failed.'
        );
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    inputSource,
    videoFrames,
    videoMeta,
    videoAudioTrack,
    syncedMediaParams,
    extractionMode,
    videoComponent,
    clampedScanPos,
  ]);

  useEffect(() => {
    if (!fullVideoResult?.audioResult) {
      setVideoRecAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(fullVideoResult.audioResult.recoveredWavBlob);
    setVideoRecAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [fullVideoResult]);

  const guidedExperiments = [
    {
      id: 'dsb-exp-1',
      title: '1. Balanced Modulator & Suppressed Carrier (φ = 0°)',
      objective:
        'Verify DSB-SC balanced modulation with zero carrier at fc and clean coherent recovery.',
      instructions:
        'Inspect Stage 1 TX blocks and spectra, then check Receiver → Coherent Detector.',
      expectedObservation:
        'Carrier at fc = 500 Hz is suppressed (> 45 dB); USB/LSB appear at 475 & 525 Hz; recovered m̂(t) matches m(t) with ρ = 1.000.',
      explanation:
        'Multiplying zero-DC m(t) by cos(ωct) removes the carrier line and concentrates 100% of TX power in the two sidebands.',
      apply: () => {
        setInputSource('math');
        setParams({ ...DEFAULT_DSB_PARAMS });
        setActiveTab('tx');
      },
    },
    {
      id: 'dsb-exp-2a',
      title: '2. Quadrature Null Effect in Coherent Detector (φ = 90°)',
      objective:
        'Demonstrate total message cancellation when the coherent LO is 90° out of phase.',
      instructions: 'Open Receiver → Coherent Detector and inspect m̂_lpf(t) at φ = 90°.',
      expectedObservation:
        'Coherent Detector output collapses to ≈ 0.000 V because cos(90°) = 0.',
      explanation:
        'At φ = ±90°, the baseband term cos(φ) vanishes, leaving only double-frequency 2fc energy which the LPF rejects.',
      apply: () => {
        setInputSource('math');
        setParams({ ...DEFAULT_DSB_PARAMS, loPhaseErrorDeg: 90 });
        setActiveTab('receiver');
        setReceiverMode('coherent');
      },
    },
    {
      id: 'dsb-exp-3',
      title: '3. Costas Loop Automatic Carrier Tracking (Δθ_ch = 55°, Δf_ch = 12 Hz)',
      objective:
        'Compare fixed-LO Coherent Detector against closed-loop Costas Loop under channel phase & frequency drift.',
      instructions:
        'Open Receiver → Parallel Comparison and inspect Coherent vs. Costas correlation and waveforms.',
      expectedObservation:
        'Coherent Detector suffers beating/attenuation from Δf_ch = 12 Hz, while Costas Loop locks its NCO onto fc + 12 Hz and recovers m(t).',
      explanation:
        'The PI loop filter integrates phase error e(t) = I·Q to steer the NCO frequency until residual frequency and phase errors converge to 0.',
      apply: () => {
        setInputSource('math');
        setParams({
          ...DEFAULT_DSB_PARAMS,
          channelPhaseDisturbanceDeg: 55,
          channelFreqOffsetHz: 12,
          durationSec: 0.25,
          costasSimulationDurationSec: 0.25,
          costasLoopBandwidthHz: 18,
          costasDampingFactor: 0.85,
        });
        setActiveTab('receiver');
        setReceiverMode('comparison');
      },
    },
    {
      id: 'dsb-exp-4',
      title: '4. Costas 180° Phase Ambiguity (Init Phase = 135°)',
      objective:
        'Observe Costas Loop locking to the stable 180° equilibrium when initial phase error exceeds ±90°.',
      instructions:
        'Inspect Receiver → Costas Loop Phase Error Convergence and Polarity indicator.',
      expectedObservation:
        'Phase error settles cleanly to ±180° (0° mod 180°), locking frequency while inverting recovered message sign −m(t).',
      explanation:
        'Because sin(2φ_e) is π-periodic, both φ_e = 0° and φ_e = ±180° are stable equilibria for suppressed-carrier DSB-SC.',
      apply: () => {
        setInputSource('math');
        setParams({
          ...DEFAULT_DSB_PARAMS,
          costasInitPhaseDeg: 135,
          durationSec: 0.2,
          costasSimulationDurationSec: 0.2,
        });
        setActiveTab('receiver');
        setReceiverMode('costas');
      },
    },
    {
      id: 'dsb-exp-5',
      title: '5. Multi-Impairment Channel Stress Test (AWGN + Narrowband + BW Limit)',
      objective:
        'Evaluate how bandwidth limiting, attenuation, AWGN, and narrowband interference impact DSB-SC.',
      instructions:
        'Open 2. Communication Channel to view stage-by-stage waveforms, then inspect 3. DSB-SC Receiver.',
      expectedObservation:
        'Channel steps isolate attenuation, passband shaping, and additive noise components before reaching both receivers.',
      explanation:
        'Coherent downconversion translates channel noise and in-band tones around fc down to baseband inside the LPF passband.',
      apply: () => {
        setInputSource('math');
        setParams({
          ...DEFAULT_DSB_PARAMS,
          channelMode: 'impaired',
          channelGain: 0.6,
          noiseEnabled: true,
          channelSnrDb: 12,
          narrowbandInterfererEnabled: true,
          narrowbandFreqHz: 535,
          narrowbandAmplitude: 0.4,
        });
        setActiveTab('channel');
      },
    },
  ];

  const isAudio = inputSource === 'audio';
  const fc = effectiveParams.carrierFrequency;
  const W = metrics.messageBandwidthHz;
  const channelGainDb = 20 * Math.log10(Math.max(0.05, params.channelGain));
  const loFreqActual = (params.loFrequencyHz ?? fc) + params.loFreqOffsetHz;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-5 py-4 shadow-[var(--card-shadow)]">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700 dark:text-sky-300">
            <Radio className="h-3.5 w-3.5" />
            <span>Double Sideband Suppressed Carrier (DSB-SC) Laboratory</span>
          </div>
          <h1 className="mt-0.5 text-xl font-bold text-slate-900 dark:text-slate-100">
            DSB-SC Balanced Modulator, Impaired Channel &amp; Parallel Coherent / Costas Receivers
          </h1>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            Input m(t) → 1. DSB-SC Transmitter s_tx(t) → 2. Communication Channel r(t) → 3. Parallel
            Split [Coherent Detector ∥ Costas Loop] → m̂(t).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className="rounded-md border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 px-3 py-1.5 font-mono text-xs font-medium text-emerald-800 dark:text-emerald-300 tabular-nums">
            Carrier Supp: {metrics.carrierSuppressionDb.toFixed(1)} dB · Costas:{' '}
            {metrics.costasLockStatus}
          </span>
          <button
            type="button"
            onClick={() => {
              setInputSource('math');
              setMathMode('classic');
              setParams(DEFAULT_DSB_PARAMS);
            }}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B] whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Defaults
          </button>
        </div>
      </div>

      {/* Stage Navigation */}
      <div
        ref={stageWorkspaceRef}
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-5 py-3 ${
          activeTab === 'tx'
            ? 'stage-panel-tx'
            : activeTab === 'channel'
              ? 'stage-panel-channel'
              : activeTab === 'tests'
                ? 'stage-panel-display'
                : 'stage-panel-receiver'
        }`}
      >
        <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
          {activeTab === 'tx' && 'Stage 1: Input Message & DSB-SC Balanced Product Transmitter'}
          {activeTab === 'channel' && 'Stage 2: Communication Channel (Fed by DSB-SC TX Output)'}
          {activeTab === 'receiver' &&
            'Stage 3: DSB-SC Receiver (Parallel Coherent Detector & Costas Loop)'}
          {activeTab === 'rf-analysis' &&
            'Link Budget & Noise Figure Analysis (Derived Directly from Active DSB-SC Simulation)'}
          {activeTab === 'tests' && 'Automated DSB-SC Verification Suite'}
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
          {(
            [
              { id: 'tx', label: '1. DSB-SC Transmitter' },
              { id: 'channel', label: '2. Communication Channel' },
              { id: 'receiver', label: '3. DSB-SC Receiver' },
              { id: 'rf-analysis', label: 'Link Budget & Noise Figure' },
              { id: 'tests', label: `Test Suite (${testReport.length})` },
            ] as { id: DsbPipelineTab; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === tab.id
                  ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Split Workspace */}
      {activeTab === 'rf-analysis' ? (
        <DsbRfAnalysisPanel result={rfAnalysis} onJumpToSection={handleJumpFromRf} />
      ) : (
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Controls Sidebar — Strictly Stage-Scoped */}
        <aside
          className={`space-y-5 rounded-xl border p-5 lg:col-span-4 ${
            activeTab === 'tx'
              ? 'stage-panel-tx'
              : activeTab === 'channel'
                ? 'stage-panel-channel'
                : activeTab === 'tests'
                  ? 'stage-panel-display'
                  : 'stage-panel-receiver'
          }`}
        >
          {/* STAGE 1 ONLY: Input Message Selector */}
          {activeTab === 'tx' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Input Message
                </span>
                <span className="stage-badge-tx rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold">
                  TX Source
                </span>
              </div>
              <InputSourceSelector value={inputSource} onChange={handleSelectInputSource} compact />

              {inputSource === 'math' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Waveform Mode</span>
                    <div className="flex items-center gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
                      <button
                        type="button"
                        onClick={() => setMathMode('classic')}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          mathMode === 'classic'
                            ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Preset (4)
                      </button>
                      <button
                        type="button"
                        onClick={() => setMathMode('ct')}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          mathMode === 'ct'
                            ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        All 11 CT
                      </button>
                    </div>
                  </div>

                  {mathMode === 'classic' ? (
                    <>
                      <div className="grid grid-cols-4 gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
                        {(
                          [
                            { id: 'sinusoid', label: 'Sine' },
                            { id: 'square', label: 'Square' },
                            { id: 'triangle', label: 'Tri' },
                            { id: 'composite', label: 'Comp' },
                          ] as { id: DsbMessageWaveform; label: string }[]
                        ).map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => updateParam('messageWaveform', w.id)}
                            className={`rounded py-1 text-[11px] font-medium ${
                              params.messageWaveform === w.id
                                ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                            }`}
                          >
                            {w.label}
                          </button>
                        ))}
                      </div>
                      <ControlSlider
                        label="Message Amplitude (Am)"
                        value={params.messageAmplitude}
                        min={0.2}
                        max={5.0}
                        step={0.1}
                        unit="V"
                        decimals={2}
                        onChange={(v) => updateParam('messageAmplitude', v)}
                      />
                      <ControlSlider
                        label="Message Frequency (fm)"
                        value={params.messageFrequency}
                        min={5}
                        max={150}
                        step={5}
                        unit="Hz"
                        decimals={0}
                        onChange={(v) => updateParam('messageFrequency', v)}
                      />
                      <ControlSlider
                        label="Message Phase (φm)"
                        value={params.messagePhaseDeg}
                        min={-180}
                        max={180}
                        step={15}
                        unit="deg"
                        decimals={0}
                        onChange={(v) => updateParam('messagePhaseDeg', v)}
                      />

                      {params.messageWaveform === 'composite' && (
                        <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                          <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                            2nd Composite Tone
                          </div>
                          <ControlSlider
                            label="Tone 2 Amplitude"
                            value={params.comp2Amplitude}
                            min={0.1}
                            max={3.0}
                            step={0.05}
                            unit="V"
                            decimals={2}
                            onChange={(v) => updateParam('comp2Amplitude', v)}
                          />
                          <ControlSlider
                            label="Tone 2 Frequency"
                            value={params.comp2Frequency}
                            min={10}
                            max={200}
                            step={5}
                            unit="Hz"
                            decimals={0}
                            onChange={(v) => updateParam('comp2Frequency', v)}
                          />
                        </div>
                      )}
                    </>
                  ) : (
                    <CtSignalControls
                      config={ctConfig}
                      onChange={(next) => {
                        setCtConfig(next);
                        setParams((p) => ({
                          ...p,
                          messageAmplitude: next.amplitude,
                          messageFrequency: next.frequencyHz,
                        }));
                      }}
                      freqRange={{ min: 5, max: 150, step: 5 }}
                      amplitudeRange={{ min: 0.2, max: 4.0, step: 0.1 }}
                      label="Continuous-Time / Expression m(t)"
                    />
                  )}
                </div>
              )}

              {inputSource === 'audio' && (
                <AudioSourceControls
                  audioData={audioData}
                  audioChannel={audioChannel}
                  onChannelChange={setAudioChannel}
                  audioStartSec={audioStartSec}
                  onStartSecChange={setAudioStartSec}
                  audioIntervalSec={audioIntervalSec}
                  onIntervalSecChange={setAudioIntervalSec}
                  maxIntervalSec={0.12}
                  onUploadFile={handleUploadAudio}
                  onLoadSample={handleLoadSampleAudio}
                  audioError={audioError}
                  origPlayUrl={origAudioUrl}
                  preserveStereo={preserveStereo}
                  onPreserveStereoChange={setPreserveStereo}
                  messageBandwidthHz={audioBandwidthHz}
                  onMessageBandwidthChange={setAudioBandwidthHz}
                />
              )}

              {inputSource === 'video' && (
                <VideoSourceControls
                  videoMeta={videoMeta}
                  frames={videoFrames}
                  selectedFrameIdx={selectedFrameIdx}
                  onFrameIdxChange={setSelectedFrameIdx}
                  extractionMode={extractionMode}
                  onExtractionModeChange={setExtractionMode}
                  scanPosition={clampedScanPos}
                  onScanPositionChange={setScanPosition}
                  roiX={roiX}
                  onRoiXChange={setRoiX}
                  roiY={roiY}
                  onRoiYChange={setRoiY}
                  roiRadius={roiRadius}
                  onRoiRadiusChange={setRoiRadius}
                  videoComponent={videoComponent}
                  onVideoComponentChange={setVideoComponent}
                  onUploadFile={handleUploadVideo}
                  onLoadSample={handleLoadSampleVideo}
                  videoProgress={videoProgress}
                  videoError={videoError}
                  messageBandwidthHz={videoBandwidthHz}
                  onMessageBandwidthChange={setVideoBandwidthHz}
                />
              )}
            </div>
          )}

          {/* Connected Input Cards on Stage 2 & Stage 3 */}
          {activeTab === 'channel' && (
            <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Connected Input: DSB-SC Transmitter Output s_tx(t)
              </div>
              <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Source: {inputSource.toUpperCase()} · fc={fc} Hz · P_tx=
                {metrics.measuredTxPowerW.toFixed(4)} W · BW={(2 * W).toFixed(0)} Hz
              </div>
            </div>
          )}

          {activeTab === 'receiver' && (
            <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Connected Input: Communication Channel Output r(t)
              </div>
              <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Channel → Parallel RX · P_rx={metrics.receivedPowerW.toFixed(4)} W · SNR=
                {Number.isFinite(metrics.channelSnrDb)
                  ? `${metrics.channelSnrDb.toFixed(1)} dB`
                  : '∞'}
              </div>
            </div>
          )}

          {/* STAGE 1 SIDEBAR: Balanced Product Modulator Controls */}
          {activeTab === 'tx' && (
            <div className="space-y-3 border-t border-slate-100 dark:border-slate-700/50 pt-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  1. Balanced Product Modulator
                </span>
                <span className="rounded bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-sky-300">
                  Stage 1
                </span>
              </div>

              <ControlSlider
                label="Message Input Gain (G_m)"
                value={params.messageInputGain ?? 1.0}
                min={0.2}
                max={3.0}
                step={0.05}
                unit="×"
                decimals={2}
                onChange={(v) => updateParam('messageInputGain', v)}
              />

              <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                  Carrier Oscillator &amp; Buffer Gain
                </div>
                <ControlSlider
                  label="Carrier Amplitude (Ac)"
                  value={params.carrierAmplitude}
                  min={0.5}
                  max={5.0}
                  step={0.1}
                  unit="V"
                  decimals={2}
                  onChange={(v) => updateParam('carrierAmplitude', v)}
                />
                <ControlSlider
                  label="Carrier Frequency (fc)"
                  value={params.carrierFrequency}
                  min={isAudio ? 2500 : 120}
                  max={isAudio ? 20000 : 1800}
                  step={isAudio ? 250 : 20}
                  unit="Hz"
                  decimals={0}
                  onChange={(v) => updateParam('carrierFrequency', v)}
                />
                <ControlSlider
                  label="Carrier Phase (φc)"
                  value={params.carrierPhaseDeg}
                  min={-180}
                  max={180}
                  step={5}
                  unit="deg"
                  decimals={0}
                  onChange={(v) => updateParam('carrierPhaseDeg', v)}
                />
                <ControlSlider
                  label="Carrier Input Gain (G_c)"
                  value={params.carrierInputGain ?? 1.0}
                  min={0.2}
                  max={3.0}
                  step={0.05}
                  unit="×"
                  decimals={2}
                  onChange={(v) => updateParam('carrierInputGain', v)}
                />
              </div>

              <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                  Product Modulator Output Stage
                </div>
                <ControlSlider
                  label="Product Modulator Gain (G_mod)"
                  value={params.productModulatorGain ?? 1.0}
                  min={0.2}
                  max={3.0}
                  step={0.05}
                  unit="×"
                  decimals={2}
                  onChange={(v) => updateParam('productModulatorGain', v)}
                />
                <ControlSlider
                  label="Modulator Scaling Factor (k_scale)"
                  value={params.modulatorScalingFactor ?? 1.0}
                  min={0.2}
                  max={3.0}
                  step={0.05}
                  unit="×"
                  decimals={2}
                  onChange={(v) => updateParam('modulatorScalingFactor', v)}
                />
              </div>

              {inputSource === 'math' && (
                <ControlSlider
                  label="Simulation Window (T)"
                  value={params.durationSec}
                  min={0.04}
                  max={0.4}
                  step={0.02}
                  unit="s"
                  decimals={2}
                  onChange={(v) =>
                    setParams((p) => ({
                      ...p,
                      durationSec: v,
                      costasSimulationDurationSec: v,
                    }))
                  }
                />
              )}

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Spectrum Window
                </label>
                <select
                  value={params.windowType}
                  onChange={(e) => updateParam('windowType', e.target.value as WindowType)}
                  className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="hann">Hann</option>
                  <option value="rectangular">Rectangular</option>
                </select>
              </div>
            </div>
          )}

          {/* STAGE 2 SIDEBAR: Communication Channel Controls */}
          {activeTab === 'channel' && (
            <div className="space-y-3 border-t border-slate-100 dark:border-slate-700/50 pt-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  2. Communication Channel
                </span>
                <span className="rounded bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-sky-300">
                  Stage 2
                </span>
              </div>

              {params.channelMode !== 'ideal' && (
                <ControlSlider
                  label="Path Gain / Attenuation (dB)"
                  value={Number(channelGainDb.toFixed(1))}
                  min={-26}
                  max={6}
                  step={0.5}
                  unit="dB"
                  decimals={1}
                  helperText={`Linear g = ${params.channelGain.toFixed(2)}×`}
                  onChange={(db) =>
                    updateParam(
                      'channelGain',
                      Number(Math.max(0.05, Math.min(2.0, Math.pow(10, db / 20))).toFixed(3))
                    )
                  }
                />
              )}

              <ChannelControlsCard
                showMultiNoise
                showFreqOffset
                freqOffsetMaxHz={60}
                channelMode={params.channelMode ?? 'impaired'}
                onChannelModeChange={(mode) => updateParam('channelMode', mode)}
                channelGain={params.channelGain}
                onChannelGainChange={(g) => updateParam('channelGain', g)}
                noiseEnabled={params.noiseEnabled}
                onNoiseEnabledChange={(v) => updateParam('noiseEnabled', v)}
                awgnMode={params.awgnMode ?? 'snr'}
                onAwgnModeChange={(m) => updateParam('awgnMode', m)}
                channelSnrDb={params.channelSnrDb}
                onChannelSnrDbChange={(v) => updateParam('channelSnrDb', v)}
                awgnPowerW={params.awgnPowerW ?? 0.01}
                onAwgnPowerWChange={(v) => updateParam('awgnPowerW', v)}
                thermalNoiseEnabled={Boolean(params.thermalNoiseEnabled)}
                onThermalNoiseEnabledChange={(v) => updateParam('thermalNoiseEnabled', v)}
                temperatureK={params.temperatureK ?? 290}
                onTemperatureKChange={(v) => updateParam('temperatureK', v)}
                noiseBandwidthHz={params.noiseBandwidthHz ?? 500}
                onNoiseBandwidthHzChange={(v) => updateParam('noiseBandwidthHz', v)}
                thermalPreampGainDb={params.thermalPreampGainDb ?? 110}
                onThermalPreampGainDbChange={(v) => updateParam('thermalPreampGainDb', v)}
                impulseNoiseEnabled={Boolean(params.impulseNoiseEnabled)}
                onImpulseNoiseEnabledChange={(v) => updateParam('impulseNoiseEnabled', v)}
                impulseAmplitude={params.impulseAmplitude ?? 1.2}
                onImpulseAmplitudeChange={(v) => updateParam('impulseAmplitude', v)}
                impulseRatePerSec={params.impulseRatePerSec ?? 15}
                onImpulseRatePerSecChange={(v) => updateParam('impulseRatePerSec', v)}
                impulseDurationMs={params.impulseDurationMs ?? 1.5}
                onImpulseDurationMsChange={(v) => updateParam('impulseDurationMs', v)}
                narrowbandInterfererEnabled={Boolean(params.narrowbandInterfererEnabled)}
                onNarrowbandInterfererEnabledChange={(v) =>
                  updateParam('narrowbandInterfererEnabled', v)
                }
                narrowbandFreqHz={params.narrowbandFreqHz ?? fc + 40}
                onNarrowbandFreqHzChange={(v) => updateParam('narrowbandFreqHz', v)}
                narrowbandFreqMaxHz={Math.round(metrics.sampleRateHz * 0.45)}
                narrowbandAmplitude={params.narrowbandAmplitude ?? 0.35}
                onNarrowbandAmplitudeChange={(v) => updateParam('narrowbandAmplitude', v)}
                narrowbandPhaseDeg={params.narrowbandPhaseDeg ?? 0}
                onNarrowbandPhaseDegChange={(v) => updateParam('narrowbandPhaseDeg', v)}
                bandwidthLimitEnabled={Boolean(params.channelBandwidthEnabled)}
                onBandwidthLimitEnabledChange={(v) => updateParam('channelBandwidthEnabled', v)}
                channelBandwidthHz={params.channelBandwidthHz ?? 800}
                onChannelBandwidthHzChange={(v) => updateParam('channelBandwidthHz', v)}
                bwMinHz={isAudio ? 500 : 30}
                bwMaxHz={isAudio ? 12000 : 1600}
                bwStepHz={isAudio ? 100 : 10}
                phaseDistortionDeg={params.channelPhaseDisturbanceDeg}
                onPhaseDistortionDegChange={(v) => updateParam('channelPhaseDisturbanceDeg', v)}
                freqOffsetHz={params.channelFreqOffsetHz ?? 0}
                onFreqOffsetHzChange={(v) => updateParam('channelFreqOffsetHz', v)}
                freqSelectiveEnabled={Boolean(params.channelFreqSelectiveEnabled)}
                onFreqSelectiveEnabledChange={(v) => updateParam('channelFreqSelectiveEnabled', v)}
                freqSelectiveTiltDb={params.channelFreqSelectiveTiltDb ?? 0}
                onFreqSelectiveTiltDbChange={(v) => updateParam('channelFreqSelectiveTiltDb', v)}
                freqSelectiveNotchDepthDb={params.channelFreqSelectiveNotchDepthDb ?? 0}
                onFreqSelectiveNotchDepthDbChange={(v) =>
                  updateParam('channelFreqSelectiveNotchDepthDb', v)
                }
              />
            </div>
          )}

          {/* STAGE 3 SIDEBAR: DSB-SC Receiver (Coherent | Costas | Comparison) */}
          {activeTab === 'receiver' && (
            <div className="space-y-3 border-t border-slate-100 dark:border-slate-700/50 pt-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  3. DSB-SC Receiver Branch
                </span>
                <span className="rounded bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-sky-300">
                  Stage 3
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
                {(
                  [
                    { id: 'coherent', label: 'Coherent' },
                    { id: 'costas', label: 'Costas Loop' },
                    { id: 'comparison', label: 'Compare' },
                  ] as { id: DsbReceiverMode; label: string }[]
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setReceiverMode(m.id)}
                    className={`rounded px-2 py-1 text-[11px] font-semibold transition-colors ${
                      receiverMode === m.id
                        ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {receiverMode === 'coherent' && (
                <div className="space-y-3">
                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      Local Oscillator (LO) &amp; Sync Errors
                    </div>
                    <ControlSlider
                      label="LO Center Frequency (f_LO)"
                      value={params.loFrequencyHz ?? fc}
                      min={Math.max(40, Math.round(fc * 0.6))}
                      max={Math.round(fc * 1.4)}
                      step={isAudio ? 50 : 5}
                      unit="Hz"
                      decimals={0}
                      helperText={`Total LO = ${loFreqActual.toFixed(1)} Hz`}
                      onChange={(v) => updateParam('loFrequencyHz', v)}
                    />
                    <ControlSlider
                      label="LO Amplitude (A'c)"
                      value={params.loAmplitude}
                      min={0.2}
                      max={3.0}
                      step={0.1}
                      unit="V"
                      decimals={2}
                      onChange={(v) => updateParam('loAmplitude', v)}
                    />
                    <ControlSlider
                      label="LO Nominal Phase (φ_LO)"
                      value={params.loPhaseDeg ?? 0}
                      min={-180}
                      max={180}
                      step={5}
                      unit="deg"
                      decimals={0}
                      onChange={(v) => updateParam('loPhaseDeg', v)}
                    />
                    <ControlSlider
                      label="LO Phase Error (Δφ)"
                      value={params.loPhaseErrorDeg}
                      min={-180}
                      max={180}
                      step={5}
                      unit="deg"
                      decimals={0}
                      helperText={`cos(φ_tot) = ${metrics.theoreticalPhaseScale.toFixed(3)}`}
                      onChange={(v) => updateParam('loPhaseErrorDeg', v)}
                    />
                    <ControlSlider
                      label="LO Frequency Error (Δf)"
                      value={params.loFreqOffsetHz}
                      min={-40}
                      max={40}
                      step={1}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateParam('loFreqOffsetHz', v)}
                    />
                  </div>

                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      Multiplier, Baseband LPF &amp; Output Gain
                    </div>
                    <ControlSlider
                      label="Multiplier Gain (G_mult)"
                      value={params.rxMultiplierGain ?? 1.0}
                      min={0.2}
                      max={3.0}
                      step={0.05}
                      unit="×"
                      decimals={2}
                      onChange={(v) => updateParam('rxMultiplierGain', v)}
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          LPF Type
                        </label>
                        <select
                          value={params.lpfType}
                          onChange={(e) =>
                            updateParam('lpfType', e.target.value as DsbFilterType)
                          }
                          className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                        >
                          <option value="fir-blackman">Blackman FIR</option>
                          <option value="butterworth">Butterworth IIR</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Filter Order
                        </label>
                        <select
                          value={params.lpfOrder}
                          onChange={(e) => updateParam('lpfOrder', Number(e.target.value))}
                          className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                        >
                          <option value={2}>2nd Order</option>
                          <option value={4}>4th Order</option>
                          <option value={6}>6th Order</option>
                          <option value={8}>8th Order</option>
                        </select>
                      </div>
                    </div>
                    <ControlSlider
                      label="LPF Cutoff Frequency"
                      value={params.lpfCutoffHz}
                      min={20}
                      max={4500}
                      step={20}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateParam('lpfCutoffHz', v)}
                    />
                    <ControlSlider
                      label="Output Scaling Gain"
                      value={params.rxOutputGain ?? 1.0}
                      min={0.2}
                      max={3.0}
                      step={0.05}
                      unit="×"
                      decimals={2}
                      onChange={(v) => updateParam('rxOutputGain', v)}
                    />
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={params.agcEnabled !== false}
                        onChange={(e) => updateParam('agcEnabled', e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                      />
                      <span>Receiver AGC (compensate 1/g)</span>
                    </label>
                  </div>
                </div>
              )}

              {receiverMode === 'costas' && (
                <div className="space-y-3">
                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      NCO Initial Error &amp; Pull-In Range
                    </div>
                    <ControlSlider
                      label="Initial Phase Offset"
                      value={params.costasInitPhaseDeg}
                      min={-180}
                      max={180}
                      step={5}
                      unit="deg"
                      decimals={0}
                      onChange={(v) => updateParam('costasInitPhaseDeg', v)}
                    />
                    <ControlSlider
                      label="Initial NCO Freq Offset"
                      value={params.costasFreqOffsetHz ?? 0}
                      min={-50}
                      max={50}
                      step={1}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateParam('costasFreqOffsetHz', v)}
                    />
                    <ControlSlider
                      label="NCO Max Deviation (±Δf_max)"
                      value={params.ncoMaxOffsetHz ?? 120}
                      min={15}
                      max={Math.max(200, Math.round(fc * 0.5))}
                      step={5}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateParam('ncoMaxOffsetHz', v)}
                    />
                  </div>

                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                        PI Loop Filter Tuning
                      </span>
                      <div className="inline-flex rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-0.5 text-[10px]">
                        {(
                          [
                            { id: 'bw-damping', label: 'fn / ζ' },
                            { id: 'manual-pi', label: 'Kp / Ki' },
                          ] as { id: CostasParamMode; label: string }[]
                        ).map((pm) => (
                          <button
                            key={pm.id}
                            type="button"
                            onClick={() => updateParam('costasParamMode', pm.id)}
                            className={`rounded px-1.5 py-0.5 font-medium ${
                              (params.costasParamMode ?? 'bw-damping') === pm.id
                                ? 'bg-blue-600 text-white'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {pm.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {(params.costasParamMode ?? 'bw-damping') === 'bw-damping' ? (
                      <>
                        <ControlSlider
                          label="Loop Natural Bandwidth (fn)"
                          value={params.costasLoopBandwidthHz ?? 12}
                          min={2}
                          max={60}
                          step={1}
                          unit="Hz"
                          decimals={0}
                          onChange={(v) => updateParam('costasLoopBandwidthHz', v)}
                        />
                        <ControlSlider
                          label="Damping Factor (ζ)"
                          value={params.costasDampingFactor ?? 0.85}
                          min={0.2}
                          max={2.0}
                          step={0.05}
                          unit="—"
                          decimals={2}
                          onChange={(v) => updateParam('costasDampingFactor', v)}
                        />
                      </>
                    ) : (
                      <>
                        <ControlSlider
                          label="Proportional Gain (Kp)"
                          value={params.costasKp ?? 128}
                          min={10}
                          max={500}
                          step={5}
                          unit="rad/s"
                          decimals={0}
                          onChange={(v) => updateParam('costasKp', v)}
                        />
                        <ControlSlider
                          label="Integral Gain (Ki)"
                          value={params.costasKi ?? 5685}
                          min={0}
                          max={25000}
                          step={250}
                          unit="rad/s²"
                          decimals={0}
                          onChange={(v) => updateParam('costasKi', v)}
                        />
                      </>
                    )}
                  </div>

                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      I/Q Arm Filters &amp; Baseband Output
                    </div>
                    <ControlSlider
                      label="I-Arm LPF Cutoff"
                      value={params.costasILpfCutoffHz ?? 180}
                      min={20}
                      max={4500}
                      step={10}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateParam('costasILpfCutoffHz', v)}
                    />
                    <ControlSlider
                      label="Q-Arm LPF Cutoff"
                      value={params.costasQLpfCutoffHz ?? 180}
                      min={20}
                      max={4500}
                      step={10}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateParam('costasQLpfCutoffHz', v)}
                    />
                    <ControlSlider
                      label="Output Baseband LPF Cutoff"
                      value={params.costasOutputCutoffHz ?? params.lpfCutoffHz}
                      min={20}
                      max={4500}
                      step={10}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateParam('costasOutputCutoffHz', v)}
                    />
                    {inputSource === 'math' && (
                      <ControlSlider
                        label="Costas Simulation Duration"
                        value={params.costasSimulationDurationSec ?? params.durationSec}
                        min={0.05}
                        max={0.5}
                        step={0.01}
                        unit="s"
                        decimals={2}
                        onChange={(v) => updateParam('costasSimulationDurationSec', v)}
                      />
                    )}
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={(params.costasAgcEnabled ?? params.agcEnabled) !== false}
                        onChange={(e) => updateParam('costasAgcEnabled', e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                      />
                      <span>Costas Branch AGC</span>
                    </label>
                  </div>
                </div>
              )}

              {receiverMode === 'comparison' && (
                <div className="space-y-3">
                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      Coherent vs. Costas Stress Controls
                    </div>
                    <ControlSlider
                      label="Coherent LO Phase Error (Δφ)"
                      value={params.loPhaseErrorDeg}
                      min={-180}
                      max={180}
                      step={5}
                      unit="deg"
                      decimals={0}
                      onChange={(v) => updateParam('loPhaseErrorDeg', v)}
                    />
                    <ControlSlider
                      label="Coherent LO Freq Offset (Δf)"
                      value={params.loFreqOffsetHz}
                      min={-40}
                      max={40}
                      step={1}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateParam('loFreqOffsetHz', v)}
                    />
                    <ControlSlider
                      label="Costas Init Phase Error"
                      value={params.costasInitPhaseDeg}
                      min={-180}
                      max={180}
                      step={5}
                      unit="deg"
                      decimals={0}
                      onChange={(v) => updateParam('costasInitPhaseDeg', v)}
                    />
                    <ControlSlider
                      label="Costas Loop Bandwidth (fn)"
                      value={params.costasLoopBandwidthHz ?? 12}
                      min={2}
                      max={60}
                      step={1}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateParam('costasLoopBandwidthHz', v)}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'tests' && (
            <div className="space-y-3 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              <div className="font-semibold text-slate-900 dark:text-slate-100">Verification Console</div>
              <p>
                Executes deterministic mathematical, modulation, channel-impairment, coherent
                demodulation, Costas carrier-recovery, and audio/video tests directly against{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">simulateDsbSc()</span>.
              </p>
              <button
                type="button"
                onClick={() => setTestReport(runDsbScTestSuite())}
                className="w-full rounded-md bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Re-Run All {testReport.length} Verification Tests
              </button>
            </div>
          )}
        </aside>

        {/* Right Interactive Visualization Stage */}
        <div className="space-y-5 lg:col-span-8">
          {activeTab === 'tx' && (
            <DsbTransmitterStagePanel
              params={effectiveParams}
              sim={sim}
              inputSource={inputSource}
              audioChannel={audioChannel}
              extractionMode={extractionMode}
              videoComponent={videoComponent}
            />
          )}

          {activeTab === 'channel' && (
            <DsbChannelStagePanel params={effectiveParams} sim={sim} inputSource={inputSource} />
          )}

          {activeTab === 'receiver' && (
            <div className="space-y-4">
              {/* Sub-mode switcher bar on main panel for rapid switching */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-4 py-2.5 shadow-[var(--card-shadow)]">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Parallel Receiver Architecture View
                </div>
                <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-0.5">
                  {(
                    [
                      { id: 'coherent', label: 'Coherent Detector' },
                      { id: 'costas', label: 'Costas Loop' },
                      { id: 'comparison', label: 'Parallel Comparison' },
                    ] as { id: DsbReceiverMode; label: string }[]
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setReceiverMode(m.id)}
                      className={`rounded px-2.5 py-1 text-xs font-medium ${
                        receiverMode === m.id
                          ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {receiverMode === 'coherent' && (
                <DsbCoherentReceiverPanel
                  params={effectiveParams}
                  sim={sim}
                  inputSource={inputSource}
                  audioData={audioData}
                  origAudioUrl={origAudioUrl}
                  recAudioUrl={recAudioUrl}
                  fullAudioResult={fullAudioResult}
                  fullAudioProgress={fullAudioProgress}
                  fullAudioError={audioError}
                  videoFrames={videoFrames}
                  selectedFrameIdx={selectedFrameIdx}
                  onSelectFrame={setSelectedFrameIdx}
                  extractionMode={extractionMode}
                  scanPosition={clampedScanPos}
                  roiX={roiX}
                  roiY={roiY}
                  roiRadius={roiRadius}
                  videoComponent={videoComponent}
                  fullVideoResult={fullVideoResult}
                  fullVideoProgress={fullVideoProgress}
                  fullVideoError={videoError}
                  videoRecAudioUrl={videoRecAudioUrl}
                />
              )}

              {receiverMode === 'costas' && (
                <DsbCostasLoopPanel params={effectiveParams} sim={sim} />
              )}

              {receiverMode === 'comparison' && <DsbReceiverComparisonPanel sim={sim} />}
            </div>
          )}

          {activeTab === 'tests' && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-5 shadow-[var(--card-shadow)]">
              <TestReportPanel
                title={`DSB-SC Verification Suite (${testReport.length} Test Cases)`}
                subtitle="Executed directly against simulateDsbSc(), simulateDsbScAudioPlayback(), and simulateDsbScVideoFrame() across transmitter gains, all 7 channel impairments, coherent demodulator, Costas loop, and multimedia links."
                rows={testReport}
                onExecute={() => setTestReport(runDsbScTestSuite())}
                onReset={() => setTestReport(createNotTestedDsbReport())}
              />
            </div>
          )}
        </div>
      </div>
      )}

      {/* Bottom Guided Experiments, Test Suite & Theory */}
      <section
        ref={bottomSectionRef}
        className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] shadow-[var(--card-shadow)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-700/60 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            DSB-SC Guided Experiments, Verification Suite &amp; Theory
          </h2>
          <div className="flex items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
            <button
              type="button"
              onClick={() => setBottomTab('experiments')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                bottomTab === 'experiments'
                  ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Guided Experiments ({guidedExperiments.length})
            </button>
            <button
              type="button"
              onClick={() => setBottomTab('tests')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                bottomTab === 'tests'
                  ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <ClipboardCheck className="h-3.5 w-3.5" />
              Test Suite ({testReport.length})
            </button>
            <button
              type="button"
              onClick={() => setBottomTab('theory')}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                bottomTab === 'theory'
                  ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              <BookOpen className="h-3.5 w-3.5" />
              Theory &amp; Block Diagrams
            </button>
          </div>
        </div>

        <div className="p-5">
          {bottomTab === 'experiments' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {guidedExperiments.map((exp) => (
                <div
                  key={exp.id}
                  className="flex flex-col justify-between rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-4"
                >
                  <div className="space-y-2 text-xs leading-relaxed">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{exp.title}</h3>
                    <p className="text-slate-700 dark:text-slate-300">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">Objective: </span>
                      {exp.objective}
                    </p>
                    <p className="text-slate-600 dark:text-slate-400">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">Instructions: </span>
                      {exp.instructions}
                    </p>
                    <p className="text-slate-700 dark:text-slate-300">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">Expected Observation: </span>
                      {exp.expectedObservation}
                    </p>
                    <p className="text-slate-600 dark:text-slate-400">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">Explanation: </span>
                      {exp.explanation}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={exp.apply}
                    className="mt-4 w-full rounded-md border border-blue-600 dark:border-sky-400 bg-white dark:bg-[#131C2E] px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-sky-300 hover:bg-blue-50 dark:hover:bg-sky-500/15 transition-colors whitespace-nowrap"
                  >
                    Load Experiment
                  </button>
                </div>
              ))}
            </div>
          )}

          {bottomTab === 'tests' && (
            <TestReportPanel
              title={`DSB-SC Verification Suite (${testReport.length} Test Cases)`}
              subtitle="Executed directly against simulateDsbSc(), simulateDsbScAudioPlayback(), and simulateDsbScVideoFrame() across transmitter gains, all 7 channel impairments, coherent demodulator, Costas loop, and multimedia pipelines."
              rows={testReport}
              onExecute={() => setTestReport(runDsbScTestSuite())}
              onReset={() => setTestReport(createNotTestedDsbReport())}
            />
          )}

          {bottomTab === 'theory' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-4">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-3 flex items-center gap-1.5">
                    <Radio className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
                    DSB-SC Balanced Product Modulator
                  </div>
                  <svg
                    viewBox="0 0 540 120"
                    className="w-full h-auto text-xs diagram-svg"
                    role="img"
                    aria-label="DSB-SC Transmitter Block Diagram"
                  >
                    <rect x="10" y="25" width="110" height="44" rx="6" fill="#ffffff" stroke="#cbd5e1" />
                    <text x="65" y="45" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="11">
                      Gm · m(t)
                    </text>
                    <text x="65" y="60" textAnchor="middle" fill="#64748b" fontSize="9.5">
                      BW = W
                    </text>

                    <line x1="120" y1="47" x2="185" y2="47" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="185,43 193,47 185,51" fill="#475569" />

                    <circle cx="215" cy="47" r="20" fill="#eff6ff" stroke="#2563eb" strokeWidth="1.8" />
                    <text x="215" y="52" textAnchor="middle" fill="#1d4ed8" fontWeight="700" fontSize="15">
                      ×
                    </text>

                    <rect x="145" y="84" width="140" height="30" rx="6" fill="#ffffff" stroke="#cbd5e1" />
                    <text x="215" y="103" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10.5">
                      Gc·Ac cos(2πfct+φc)
                    </text>
                    <line x1="215" y1="84" x2="215" y2="70" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="211,73 215,67 219,73" fill="#475569" />

                    <line x1="235" y1="47" x2="315" y2="47" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="315,43 323,47 315,51" fill="#475569" />

                    <rect x="325" y="20" width="205" height="54" rx="6" fill="#ffffff" stroke="#2563eb" />
                    <text x="427" y="42" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="11">
                      s_tx(t) = k_scale·G_mod·m_g·c_g
                    </text>
                    <text x="427" y="59" textAnchor="middle" fill="#0e7490" fontSize="10">
                      USB + LSB · Carrier Suppressed · BW = 2W
                    </text>
                  </svg>
                </div>

                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-4">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-3 flex items-center gap-1.5">
                    <Waves className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    Parallel Coherent &amp; Costas Loop Receivers
                  </div>
                  <svg
                    viewBox="0 0 540 120"
                    className="w-full h-auto text-xs diagram-svg"
                    role="img"
                    aria-label="DSB-SC Receiver Parallel Split Block Diagram"
                  >
                    <rect x="8" y="38" width="90" height="44" rx="6" fill="#ffffff" stroke="#cbd5e1" />
                    <text x="53" y="58" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="11">
                      Channel r(t)
                    </text>
                    <text x="53" y="73" textAnchor="middle" fill="#64748b" fontSize="9">
                      Split → Both RX
                    </text>

                    <path d="M 98 60 L 145 30" stroke="#475569" strokeWidth="1.5" fill="none" />
                    <path d="M 98 60 L 145 90" stroke="#475569" strokeWidth="1.5" fill="none" />

                    <rect x="148" y="10" width="185" height="38" rx="6" fill="#eff6ff" stroke="#2563eb" />
                    <text x="240" y="28" textAnchor="middle" fill="#1e3a8a" fontWeight="600" fontSize="10.5">
                      Coherent: × c_LO(t) → LPF
                    </text>
                    <text x="240" y="42" textAnchor="middle" fill="#3b82f6" fontSize="9">
                      Fixed LO + Δf / Δφ testing
                    </text>

                    <rect x="148" y="72" width="185" height="38" rx="6" fill="#ecfdf5" stroke="#059669" />
                    <text x="240" y="90" textAnchor="middle" fill="#065f46" fontWeight="600" fontSize="10.5">
                      Costas Loop: I/Q Mix → I·Q → PI → NCO
                    </text>
                    <text x="240" y="104" textAnchor="middle" fill="#047857" fontSize="9">
                      Closed-loop carrier sync
                    </text>

                    <line x1="333" y1="29" x2="395" y2="55" stroke="#475569" strokeWidth="1.5" />
                    <line x1="333" y1="91" x2="395" y2="65" stroke="#475569" strokeWidth="1.5" />

                    <rect x="398" y="34" width="132" height="52" rx="6" fill="#ffffff" stroke="#0f172a" />
                    <text x="464" y="55" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10.5">
                      Parallel Comparison
                    </text>
                    <text x="464" y="72" textAnchor="middle" fill="#64748b" fontSize="9">
                      MSE · RMSE · ρ · SNR · Delay
                    </text>
                  </svg>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 text-xs leading-relaxed">
                <div className="space-y-3 lg:col-span-7">
                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-4 space-y-2">
                    <h3 className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <Activity className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
                      DSB-SC Equations &amp; Costas Feedback Dynamics
                    </h3>
                    <div className="font-mono text-slate-900 dark:text-slate-100 space-y-1">
                      <div>TX: s_tx(t) = k_scale·G_mod·[G_m·m(t)]·[G_c·Ac cos(2πfct + φc)]</div>
                      <div>Spectrum: S(f) = (K_tx·Ac/2) [M(f − fc) + M(f + fc)]</div>
                      <div>Coherent Out: y(t) ∝ m(t)·cos(2πΔft + φ)</div>
                      <div>Costas PD: e(t) = I_LPF(t)·Q_LPF(t) = −½ A_rx² m²(t) sin(2φ_e)</div>
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-5 space-y-2 divide-y divide-slate-200 dark:divide-slate-700/60 rounded-md border border-slate-200 dark:border-slate-700/60 p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Receiver Architecture Contrast
                  </h3>
                  <div className="pt-2">
                    <strong className="text-slate-900 dark:text-slate-100">Coherent Detector:</strong> Requires exact
                    frequency and phase match; Δφ = 90° causes total quadrature null.
                  </div>
                  <div className="pt-2">
                    <strong className="text-slate-900 dark:text-slate-100">Costas Loop:</strong> Tracks frequency drift
                    and channel phase rotation via negative feedback I/Q error, with 0°/180° polarity
                    equilibrium.
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
