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
  AudioSourceControls,
  InputSourceSelector,
  VideoSourceControls,
  type LabInputSource,
} from '../components/MediaInputPanel';
import {
  SsbCarrierRecoveryPanel,
  SsbChannelStagePanel,
  SsbCoherentReceiverPanel,
  SsbTransmitterStagePanel,
  SsbUsbLsbComparisonPanel,
} from '../components/SsbScStagePanels';
import {
  SsbRfAnalysisPanel,
  type SsbQuickJumpTarget,
} from '../components/SsbRfAnalysisPanel';
import { TestReportPanel } from '../components/TestReportPanel';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtMessageSamples,
  type CtMessageConfig,
} from '../dsp/ctMessageAdapter';
import { type DsbFilterType } from '../dsp/dsbSc';
import type { LabTestReportRow } from '../dsp/dsbScTests';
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
  simulateSsbSc,
  type SsbBpfType,
  type SsbBpfWindowType,
  type SsbCarrierRecoveryMode,
  type SsbCarrierRecoveryParamMode,
  type SsbGenerationMethod,
  type SsbHilbertMode,
  type SsbHilbertWindowType,
  type SsbMessageWaveform,
  type SsbReceiverMode,
  type SsbScParams,
  type SsbSideband,
} from '../dsp/ssbSc';
import { createNotTestedSsbReport, runSsbScTestSuite } from '../dsp/ssbScTests';
import { computeSsbRfAnalysis } from '../dsp/ssbRfAnalysis';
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

export const DEFAULT_SSB_PARAMS: SsbScParams = {
  messageWaveform: 'sinusoid',
  messageAmplitude: 1.5,
  messageFrequency: 500,
  messagePhaseDeg: 0,
  comp2Amplitude: 1.0,
  comp2Frequency: 1500,
  comp2PhaseDeg: 0,
  durationSec: 0.04,
  messageInputGain: 1.0,
  customAudioSamples: null,
  customAudioSampleRate: 44100,
  customAudioName: '',
  carrierAmplitude: 2.0,
  carrierFrequency: 8000,
  carrierPhaseDeg: 0,
  carrierInputGain: 1.0,
  productModulatorGain: 1.0,
  outputGain: 1.0,
  method: 'phase-shift',
  sideband: 'USB',
  autoAlignFilter: true,
  bpfLowHz: 8040,
  bpfHighHz: 10500,
  bpfBandwidthHz: 2500,
  bpfTransitionHz: 350,
  bpfType: 'fir-blackman',
  bpfOrder: 6,
  bpfRippleDb: 0.5,
  bpfWindowType: 'blackman',
  phaseShiftErrorDeg: 0,
  hilbertMode: 'analytic-fft',
  hilbertOrder: 255,
  hilbertWindowType: 'kaiser',
  channelMode: 'impaired',
  channelGain: 1.0,
  noiseEnabled: false,
  channelSnrDb: 28,
  awgnMode: 'snr',
  awgnPowerW: 0.01,
  thermalNoiseEnabled: false,
  temperatureK: 290,
  noiseBandwidthHz: 4000,
  thermalLoadOhms: 50,
  thermalPreampGainDb: 110,
  impulseNoiseEnabled: false,
  impulseAmplitude: 1.2,
  impulseRatePerSec: 15,
  impulseDurationMs: 1.5,
  narrowbandInterfererEnabled: false,
  narrowbandFreqHz: 8400,
  narrowbandAmplitude: 0.35,
  narrowbandPhaseDeg: 0,
  channelPhaseDisturbanceDeg: 0,
  channelFreqOffsetHz: 0,
  channelBandwidthEnabled: false,
  channelBandwidthHz: 3000,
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
  lpfCutoffHz: 4200,
  lpfOrder: 4,
  lpfType: 'fir-blackman',
  agcEnabled: true,
  rxOutputGain: 1.0,
  carrierRecoveryMode: 'blind-analytic-hos',
  crInitFreqOffsetHz: 0,
  crInitPhaseDeg: 25,
  crFreqRangeHz: 400,
  crPhaseDetectorGain: 1.0,
  crParamMode: 'bw-damping',
  crLoopBandwidthHz: 22,
  crDampingFactor: 0.85,
  crKp: 235,
  crKi: 19108,
  crSimulationDurationSec: 0.08,
  crAgcEnabled: true,
  crOutputCutoffHz: 4200,
  windowType: 'hann',
};

type SsbPipelineTab = 'tx' | 'channel' | 'receiver' | 'rf-analysis' | 'tests';

function buildSsbSyncedSuperhetParams(
  params: SsbScParams,
  isAudio: boolean,
  mediaBandwidthHz: number
): SuperhetParams {
  const base = createDefaultSuperhetParams(isAudio);
  const fc = isAudio
    ? Math.max(4000, params.carrierFrequency)
    : Math.max(500, params.carrierFrequency);
  const Gm = params.messageInputGain ?? 1.0;
  const Gc = params.carrierInputGain ?? 1.0;
  const Gmod = params.productModulatorGain ?? 1.0;
  const Gout = params.outputGain ?? 1.0;
  const txGain = Math.max(0.05, Gm * Gc * Gmod * Gout);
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
    modulationType: params.sideband === 'USB' ? 'ssb-usb' : 'ssb-lsb',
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
    channelBandwidthHz: params.channelBandwidthHz ?? Math.max(mediaBandwidthHz * 1.4, 2500),
    channelPhaseDistortionDeg: params.channelPhaseDisturbanceDeg,
    channelFreqSelectiveEnabled: params.channelFreqSelectiveEnabled ?? false,
    channelFreqSelectiveTiltDb: params.channelFreqSelectiveTiltDb ?? 0,
    channelFreqSelectiveNotchDepthDb: params.channelFreqSelectiveNotchDepthDb ?? 0,
    rfBypass: true,
    rfCenterFreqHz: fc,
    rfBandwidthHz: Math.max(fc * 0.9, mediaBandwidthHz * 2.5),
    rfPassGainDb: 0,
    lnaGainDb: 0,
    lnaNoiseFigureDb: 0,
    lnaCompressionEnabled: false,
    mixerConversionGainDb: 0,
    mixerNoiseFigureDb: 0,
    ifTargetFreqHz: isAudio ? 4000 : Math.max(150, Math.round(fc * 0.35)),
    ifCenterFreqHz: isAudio ? 4000 : Math.max(150, Math.round(fc * 0.35)),
    ifBandwidthHz: Math.max(mediaBandwidthHz * 2.5, 2200),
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

export function SsbScLab() {
  const [inputSource, setInputSource] = useState<LabInputSource>('math');
  const [mathMode, setMathMode] = useState<'classic' | 'ct'>('classic');
  const [ctConfig, setCtConfig] = useState<CtMessageConfig>(() => ({
    ...DEFAULT_CT_MESSAGE_CONFIG,
    signalType: 'sawtooth',
    amplitude: 1.5,
    frequencyHz: 500,
    comp2FrequencyHz: 1500,
    pulseWidthSec: 0.012,
    impulseWidthSec: 0.005,
  }));

  const [params, setParams] = useState<SsbScParams>(DEFAULT_SSB_PARAMS);
  const [activeTab, setActiveTab] = useState<SsbPipelineTab>('tx');
  const [receiverMode, setReceiverMode] = useState<SsbReceiverMode>('coherent');
  const [bottomTab, setBottomTab] = useState<'experiments' | 'tests' | 'theory'>('experiments');
  const stageWorkspaceRef = useRef<HTMLDivElement | null>(null);
  const bottomSectionRef = useRef<HTMLElement | null>(null);
  const [testReport, setTestReport] = useState<LabTestReportRow[]>(() =>
    createNotTestedSsbReport()
  );

  const [audioData, setAudioData] = useState<MultiChannelAudioData>(() =>
    generateSyntheticStereoTestAudio(44100, 1.5)
  );
  const [audioChannel, setAudioChannel] = useState<AudioChannelChoice>('mono');
  const [preserveStereo, setPreserveStereo] = useState(true);
  const [audioStartSec, setAudioStartSec] = useState(0.05);
  const [audioIntervalSec, setAudioIntervalSec] = useState(0.04);
  const [audioBandwidthHz, setAudioBandwidthHz] = useState(2500);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [origAudioUrl, setOrigAudioUrl] = useState<string | null>(null);
  const [recAudioUrl, setRecAudioUrl] = useState<string | null>(null);
  const [fullAudioResult, setFullAudioResult] = useState<FullAudioSuperhetResult | null>(null);
  const [fullAudioProgress, setFullAudioProgress] = useState<{
    pct: number;
    detail: string;
  } | null>(null);
  const audioRunIdRef = useRef(0);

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
  const [videoBandwidthHz, setVideoBandwidthHz] = useState(220);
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
    setTestReport(runSsbScTestSuite());
  }, []);

  const updateParam = <K extends keyof SsbScParams>(key: K, value: SsbScParams[K]) => {
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  const handleSelectInputSource = (next: LabInputSource) => {
    setInputSource(next);
    if (next === 'math') {
      setParams((p) => ({
        ...DEFAULT_SSB_PARAMS,
        method: p.method,
        sideband: p.sideband,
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
        messageWaveform: 'sinusoid',
        messageAmplitude: 1.5,
        carrierAmplitude: 2.0,
        carrierFrequency: 8000,
        bpfBandwidthHz: 2600,
        lpfCutoffHz: 2800,
        crOutputCutoffHz: 2800,
        durationSec: audioIntervalSec,
      }));
    } else {
      setParams((p) => ({
        ...p,
        messageWaveform: 'sinusoid',
        messageAmplitude: 1.5,
        carrierAmplitude: 2.0,
        carrierFrequency: 1500,
        bpfBandwidthHz: 320,
        lpfCutoffHz: 300,
        crOutputCutoffHz: 300,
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
        bpfBandwidthHz: 2600,
        lpfCutoffHz: 2800,
        crOutputCutoffHz: 2800,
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
        carrierFrequency: 1500,
        bpfBandwidthHz: 320,
        lpfCutoffHz: 300,
        crOutputCutoffHz: 300,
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

  const effectiveParams = useMemo<SsbScParams>(() => {
    if (inputSource === 'audio' && audioInterval) {
      const dur = Math.max(0.01, audioInterval.actualEndSec - audioInterval.actualStartSec);
      return {
        ...params,
        carrierFrequency: Math.max(4000, params.carrierFrequency),
        messageBandwidthHz: audioBandwidthHz,
        durationSec: dur,
        crSimulationDurationSec: dur,
        rawMessageSamples: audioInterval.rawSamples,
        rawMessageSampleRate: audioData.sampleRate,
      };
    }
    if (inputSource === 'video' && videoExtracted) {
      return {
        ...params,
        carrierFrequency: Math.max(500, params.carrierFrequency),
        messageBandwidthHz: videoBandwidthHz,
        durationSec: 0.25,
        crSimulationDurationSec: 0.25,
        rawMessageSamples: Float64Array.from(videoExtracted.samples),
      };
    }
    if (inputSource === 'math' && mathMode === 'ct') {
      const fsCt = Math.max(16000, Math.ceil(10 * (params.carrierFrequency + ctConfig.frequencyHz)));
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

  const sim = useMemo(() => simulateSsbSc(effectiveParams), [effectiveParams]);
  const { metrics } = sim;
  const rfAnalysis = useMemo(() => computeSsbRfAnalysis(effectiveParams, sim), [effectiveParams, sim]);

  const handleJumpFromRf = (target: SsbQuickJumpTarget) => {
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

  const syncedMediaParams = useMemo(() => {
    const isAud = inputSource === 'audio';
    const wHz = isAud ? audioBandwidthHz : videoBandwidthHz;
    return buildSsbSyncedSuperhetParams(effectiveParams, isAud, wHz);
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
        setFullAudioProgress({
          pct: 2,
          detail: `Initializing full-duration SSB-${params.sideband} audio link…`,
        });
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
          err instanceof Error ? err.message : 'Full-duration SSB-SC audio simulation failed.'
        );
      }
    }, 160);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [inputSource, audioData, audioChannel, preserveStereo, syncedMediaParams, params.sideband]);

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
          detail: `Processing ${videoFrames.length} frames through SSB-${params.sideband} link…`,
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
          err instanceof Error ? err.message : 'Full-sequence SSB-SC video reconstruction failed.'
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
    params.sideband,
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
      id: 'ssb-exp-1',
      title: '1. Pure USB vs. LSB Generation & 50% Bandwidth Savings',
      objective:
        'Verify single-sideband spectral occupancy (B_SSB = W vs. B_DSB = 2W) and >50 dB suppression.',
      instructions:
        'Inspect Stage 1 TX spectrum comparing SSB against DSB-SC, then inspect Stage 3C USB vs. LSB Comparison.',
      expectedObservation:
        'Only fc + fm (8500 Hz) appears for USB with >70 dB suppression of LSB (7500 Hz) and half the transmitted power of DSB-SC.',
      explanation:
        'Canceling or filtering out the redundant mirror sideband preserves 100% of message information in half the RF bandwidth.',
      apply: () => {
        setInputSource('math');
        setParams({ ...DEFAULT_SSB_PARAMS, method: 'phase-shift', sideband: 'USB' });
        setActiveTab('tx');
      },
    },
    {
      id: 'ssb-exp-2',
      title: '2. Bandpass Filter Method vs. Sideband Skirt Roll-Off',
      objective:
        'Observe sideband-selective bandpass filtering with FIR Blackman, Butterworth, or Chebyshev IIR filters.',
      instructions:
        'Inspect Stage 1 TX Filter Method plots showing |H_BPF(f)| overlaid on |S_DSB(f)|, and vary Transition Width or Filter Order.',
      expectedObservation:
        'Sharp transition widths isolate USB cleanly; wider transition widths leak residual LSB near fc.',
      explanation:
        'Filter-method SSB relies on steep filter skirts between fc − fm and fc + fm to reject the unwanted sideband.',
      apply: () => {
        setInputSource('math');
        setParams({
          ...DEFAULT_SSB_PARAMS,
          method: 'filtering',
          sideband: 'USB',
          bpfType: 'fir-blackman',
          bpfTransitionHz: 250,
        });
        setActiveTab('tx');
      },
    },
    {
      id: 'ssb-exp-3',
      title: '3. Quadrature Phase-Shift Error in Hilbert Modulator (δ = 25°)',
      objective:
        'Measure opposite-sideband leakage when the quadrature oscillator departs from exact 90°.',
      instructions:
        'Check Stage 1 TX I/Q Combiner and RF spectrum for residual energy at the suppressed sideband.',
      expectedObservation:
        'Sideband suppression drops sharply from >90 dB to ~13 dB as unwanted LSB reappears.',
      explanation:
        'Imperfect quadrature sin(ωct + δ) prevents complete cancellation of the opposite sideband.',
      apply: () => {
        setInputSource('math');
        setParams({
          ...DEFAULT_SSB_PARAMS,
          method: 'phase-shift',
          sideband: 'USB',
          phaseShiftErrorDeg: 25,
        });
        setActiveTab('tx');
      },
    },
    {
      id: 'ssb-exp-4',
      title: '4. Coherent LO Phase Distortion (φ = 45°) & Frequency Drift (Δf = 60 Hz)',
      objective:
        'Compare SSB phase distortion (Hilbert m̂_H mix) and frequency translation against DSB-SC.',
      instructions:
        'Open Stage 3 → Coherent Detector to inspect m(t) vs. m̂(t) and shifted tone readout.',
      expectedObservation:
        'For composite tones (500 + 1500 Hz) with USB and Δf = +60 Hz, recovered tones shift downward to 440 Hz and 1440 Hz.',
      explanation:
        'Unlike DSB-SC (which suffers amplitude scaling cos φ and fades to 0 at 90°), SSB shifts every tone linearly by ∓Δf.',
      apply: () => {
        setInputSource('math');
        setParams({
          ...DEFAULT_SSB_PARAMS,
          messageWaveform: 'composite',
          loPhaseErrorDeg: 45,
          loFreqOffsetHz: 60,
        });
        setActiveTab('receiver');
        setReceiverMode('coherent');
      },
    },
    {
      id: 'ssb-exp-5',
      title: '5. Blind Suppressed-Carrier Recovery under Drift (Square SSB)',
      objective:
        'Recover carrier frequency (Δf_ch = +15 Hz) and phase (Δθ_ch = −20°) blindly from pure SSB-SC without any pilot tone.',
      instructions:
        'Open Stage 3 → Carrier Recovery Loop to inspect Hilbert analytic staging, spectral FLL + 4th-order HOS lock acquisition, and recovered m̂_CR(t).',
      expectedObservation:
        'Status converges to LOCKED, NCO settles to 8015 Hz (|Δf| < 1 Hz), phase error settles within ±12°, and coherent demodulation recovers m(t) with ρ > 0.96.',
      explanation:
        'Blind harmonic spacing resolves fc without a pilot, and 4th-order kurtosis (HOS) separates the true message polarity from 90°-shifted Hilbert spikes.',
      apply: () => {
        setInputSource('math');
        setMathMode('classic');
        setParams({
          ...DEFAULT_SSB_PARAMS,
          messageWaveform: 'square',
          carrierRecoveryMode: 'blind-analytic-hos',
          channelPhaseDisturbanceDeg: -20,
          channelFreqOffsetHz: 15,
          durationSec: 0.14,
          crSimulationDurationSec: 0.14,
          crInitPhaseDeg: 25,
          crLoopBandwidthHz: 22,
        });
        setActiveTab('receiver');
        setReceiverMode('carrier-recovery');
      },
    },
    {
      id: 'ssb-exp-6',
      title: '6. Single-Tone Blind SSB-SC Ambiguity (Sinusoid → UNLOCKED)',
      objective:
        'Observe the fundamental blind carrier-recovery limit on a pure single-tone SSB-SC transmission.',
      instructions:
        'Open Stage 3 → Carrier Recovery Loop with a pure sinusoidal message under Δf_ch = 12 Hz channel drift.',
      expectedObservation:
        'Status stays UNLOCKED and displays a theoretical limitation notice instead of forcing an artificial lock.',
      explanation:
        'A pure sinusoid produces a single shifted line at fc ± fm; without harmonics, kurtosis contrast, or a pilot carrier, fc and θ cannot be uniquely identified blindly.',
      apply: () => {
        setInputSource('math');
        setMathMode('classic');
        setParams({
          ...DEFAULT_SSB_PARAMS,
          messageWaveform: 'sinusoid',
          carrierRecoveryMode: 'blind-analytic-hos',
          channelFreqOffsetHz: 12,
          durationSec: 0.1,
          crSimulationDurationSec: 0.1,
        });
        setActiveTab('receiver');
        setReceiverMode('carrier-recovery');
      },
    },
  ];

  const isAudio = inputSource === 'audio';
  const fc = effectiveParams.carrierFrequency;
  const W = metrics.messageBandwidthHz;
  const loFreqActual = (params.loFrequencyHz ?? fc) + params.loFreqOffsetHz;
  const alignedBpfLowHz = Math.round(
    params.sideband === 'USB'
      ? fc + Math.min(40, params.bpfBandwidthHz * 0.05)
      : Math.max(80, fc - params.bpfBandwidthHz)
  );
  const alignedBpfHighHz = Math.round(
    params.sideband === 'USB'
      ? fc + params.bpfBandwidthHz
      : Math.max(120, fc - Math.min(40, params.bpfBandwidthHz * 0.05))
  );
  const displayedBpfLowHz = params.autoAlignFilter ? alignedBpfLowHz : params.bpfLowHz;
  const displayedBpfHighHz = params.autoAlignFilter ? alignedBpfHighHz : params.bpfHighHz;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-5 py-4 shadow-[var(--card-shadow)]">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700 dark:text-sky-300">
            <Radio className="h-3.5 w-3.5" />
            <span>Single Sideband Suppressed Carrier (SSB-SC) Laboratory</span>
          </div>
          <h1 className="mt-0.5 text-xl font-bold text-slate-900 dark:text-slate-100">
            SSB-SC Transmitter (Filter &amp; Hilbert), Communication Channel &amp; Coherent / Carrier-Recovery Receivers
          </h1>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            Input m(t) → 1. Pure SSB-SC Transmitter (Filter / Phase-Shift) → 2. Communication Channel r(t) → 3. SSB-SC Receiver (Coherent / Blind Carrier Recovery / USB vs. LSB).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className="rounded-md border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 px-3 py-1.5 font-mono text-xs font-medium text-emerald-800 dark:text-emerald-300 tabular-nums">
            {params.sideband} · Supp: {metrics.sidebandSuppressionDb.toFixed(1)} dB · ρ = {metrics.correlation.toFixed(3)}
          </span>
          <button
            type="button"
            onClick={() => {
              setInputSource('math');
              setMathMode('classic');
              setParams(DEFAULT_SSB_PARAMS);
            }}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B] whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Defaults
          </button>
        </div>
      </div>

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
          {activeTab === 'tx' && 'Stage 1: Input Message & SSB-SC Transmitter (Filter or Phase-Shift Method)'}
          {activeTab === 'channel' && 'Stage 2: Communication Channel (Fed by Stage 1 SSB-SC TX Output)'}
          {activeTab === 'receiver' && 'Stage 3: SSB-SC Receiver (Coherent Detector, Carrier Recovery & USB/LSB Comparison)'}
          {activeTab === 'rf-analysis' &&
            'Link Budget & Noise Figure Analysis (Derived Directly from Active SSB-SC Simulation)'}
          {activeTab === 'tests' && 'Automated SSB-SC DSP Verification Suite'}
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
          {(
            [
              { id: 'tx', label: '1. SSB-SC Transmitter' },
              { id: 'channel', label: '2. Communication Channel' },
              { id: 'receiver', label: '3. SSB-SC Receiver' },
              { id: 'rf-analysis', label: 'Link Budget & Noise Figure' },
              { id: 'tests', label: `Test Suite (${testReport.length})` },
            ] as { id: SsbPipelineTab; label: string }[]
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

      {activeTab === 'rf-analysis' ? (
        <SsbRfAnalysisPanel result={rfAnalysis} onJumpToSection={handleJumpFromRf} />
      ) : (
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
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
          {activeTab === 'tx' && (
            <>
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
                            ] as { id: SsbMessageWaveform; label: string }[]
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
                          min={100}
                          max={3000}
                          step={50}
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
                              step={0.1}
                              unit="V"
                              decimals={2}
                              onChange={(v) => updateParam('comp2Amplitude', v)}
                            />
                            <ControlSlider
                              label="Tone 2 Frequency"
                              value={params.comp2Frequency}
                              min={200}
                              max={4000}
                              step={50}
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
                        freqRange={{ min: 150, max: 3000, step: 50 }}
                        amplitudeRange={{ min: 0.2, max: 4.0, step: 0.1 }}
                        label="Continuous-Time Message m(t)"
                      />
                    )}

                    <ControlSlider
                      label="Simulation Window (T)"
                      value={params.durationSec}
                      min={0.02}
                      max={0.25}
                      step={0.01}
                      unit="s"
                      decimals={2}
                      onChange={(v) =>
                        setParams((p) => ({
                          ...p,
                          durationSec: v,
                          crSimulationDurationSec: v,
                        }))
                      }
                    />
                  </div>
                )}

                {inputSource === 'audio' && (
                  <>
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
                    <ControlSlider
                      label="Message Scaling (Am)"
                      value={params.messageAmplitude}
                      min={0.2}
                      max={5.0}
                      step={0.1}
                      unit="V"
                      decimals={2}
                      onChange={(v) => updateParam('messageAmplitude', v)}
                    />
                  </>
                )}

                {inputSource === 'video' && (
                  <>
                    <VideoSourceControls
                      videoMeta={videoMeta}
                      frames={videoFrames}
                      selectedFrameIdx={selectedFrameIdx}
                      onFrameIdxChange={setSelectedFrameIdx}
                      extractionMode={extractionMode}
                      onExtractionModeChange={setExtractionMode}
                      scanPosition={scanPosition}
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
                    <ControlSlider
                      label="Message Scaling (Am)"
                      value={params.messageAmplitude}
                      min={0.2}
                      max={5.0}
                      step={0.1}
                      unit="V"
                      decimals={2}
                      onChange={(v) => updateParam('messageAmplitude', v)}
                    />
                  </>
                )}
              </div>

              <div className="space-y-3 border-t border-slate-100 dark:border-slate-700/50 pt-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    SSB-SC Transmitter Controls
                  </span>
                  <span className="rounded bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-sky-300">
                    Stage 1
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">Sideband</div>
                    <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
                      {(['USB', 'LSB'] as SsbSideband[]).map((sb) => (
                        <button
                          key={sb}
                          type="button"
                          onClick={() => updateParam('sideband', sb)}
                          className={`rounded py-1 text-xs font-semibold transition-colors ${
                            params.sideband === sb
                              ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          {sb}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">TX Method</div>
                    <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
                      {(
                        [
                          { id: 'filtering', label: 'Filter' },
                          { id: 'phase-shift', label: 'Hilbert' },
                        ] as { id: SsbGenerationMethod; label: string }[]
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => updateParam('method', m.id)}
                          className={`rounded py-1 text-xs font-semibold transition-colors ${
                            params.method === m.id
                              ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                  <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                    Carrier Oscillator &amp; Gain Staging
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
                    min={1000}
                    max={24000}
                    step={250}
                    unit="Hz"
                    decimals={0}
                    onChange={(v) => updateParam('carrierFrequency', v)}
                  />
                  <ControlSlider
                    label="Carrier Phase (φc)"
                    value={params.carrierPhaseDeg}
                    min={-180}
                    max={180}
                    step={15}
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
                  <ControlSlider
                    label="Modulator Gain (G_mod)"
                    value={params.productModulatorGain ?? 1.0}
                    min={0.2}
                    max={3.0}
                    step={0.05}
                    unit="×"
                    decimals={2}
                    onChange={(v) => updateParam('productModulatorGain', v)}
                  />
                  <ControlSlider
                    label="TX Output Gain (G_out)"
                    value={params.outputGain ?? 1.0}
                    min={0.2}
                    max={3.0}
                    step={0.05}
                    unit="×"
                    decimals={2}
                    onChange={(v) => updateParam('outputGain', v)}
                  />
                </div>

                {params.method === 'filtering' ? (
                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                        Sideband Bandpass Filter
                      </span>
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={params.autoAlignFilter}
                          onChange={(e) => {
                            const nextAuto = e.target.checked;
                            setParams((prev) => ({
                              ...prev,
                              autoAlignFilter: nextAuto,
                              ...(nextAuto
                                ? {}
                                : { bpfLowHz: alignedBpfLowHz, bpfHighHz: alignedBpfHighHz }),
                            }));
                          }}
                          className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                        />
                        <span>Auto-align fc</span>
                      </label>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          BPF Family
                        </label>
                        <select
                          value={params.bpfType ?? 'fir-blackman'}
                          onChange={(e) => updateParam('bpfType', e.target.value as SsbBpfType)}
                          className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                        >
                          <option value="fir-blackman">Windowed FIR</option>
                          <option value="butterworth">Butterworth IIR</option>
                          <option value="chebyshev">Chebyshev IIR</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Filter Order
                        </label>
                        <select
                          value={params.bpfOrder ?? 6}
                          onChange={(e) => updateParam('bpfOrder', Number(e.target.value))}
                          className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                        >
                          <option value={2}>2nd Order</option>
                          <option value={4}>4th Order</option>
                          <option value={6}>6th Order</option>
                          <option value={8}>8th Order</option>
                        </select>
                      </div>
                    </div>
                    {params.autoAlignFilter && (
                      <ControlSlider
                        label="Passband Width"
                        value={params.bpfBandwidthHz}
                        min={200}
                        max={5000}
                        step={50}
                        unit="Hz"
                        decimals={0}
                        onChange={(v) => updateParam('bpfBandwidthHz', v)}
                      />
                    )}
                    <ControlSlider
                      label="Lower Cutoff Frequency"
                      value={displayedBpfLowHz}
                      min={50}
                      max={Math.max(24000, Math.round(fc + 5000))}
                      step={50}
                      unit="Hz"
                      decimals={0}
                      helperText={params.autoAlignFilter ? 'Auto-aligned to fc (drag to customize)' : undefined}
                      onChange={(v) =>
                        setParams((prev) => ({
                          ...prev,
                          autoAlignFilter: false,
                          bpfLowHz: v,
                          bpfHighHz: prev.autoAlignFilter ? alignedBpfHighHz : Math.max(v + 50, prev.bpfHighHz),
                        }))
                      }
                    />
                    <ControlSlider
                      label="Upper Cutoff Frequency"
                      value={displayedBpfHighHz}
                      min={100}
                      max={Math.max(26000, Math.round(fc + 6000))}
                      step={50}
                      unit="Hz"
                      decimals={0}
                      helperText={params.autoAlignFilter ? 'Auto-aligned to fc (drag to customize)' : undefined}
                      onChange={(v) =>
                        setParams((prev) => ({
                          ...prev,
                          autoAlignFilter: false,
                          bpfLowHz: prev.autoAlignFilter ? alignedBpfLowHz : Math.min(prev.bpfLowHz, v - 50),
                          bpfHighHz: v,
                        }))
                      }
                    />
                    {(params.bpfType ?? 'fir-blackman') === 'fir-blackman' && (
                      <>
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                            FIR Window Function
                          </label>
                          <select
                            value={params.bpfWindowType ?? 'blackman'}
                            onChange={(e) =>
                              updateParam('bpfWindowType', e.target.value as SsbBpfWindowType)
                            }
                            className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                          >
                            <option value="blackman">Blackman (High Rejection)</option>
                            <option value="hamming">Hamming</option>
                            <option value="hann">Hann</option>
                          </select>
                        </div>
                        <ControlSlider
                          label="FIR Transition Width"
                          value={params.bpfTransitionHz}
                          min={50}
                          max={1200}
                          step={25}
                          unit="Hz"
                          decimals={0}
                          onChange={(v) => updateParam('bpfTransitionHz', v)}
                        />
                      </>
                    )}
                    {(params.bpfType ?? 'fir-blackman') === 'chebyshev' && (
                      <ControlSlider
                        label="Chebyshev Passband Ripple"
                        value={params.bpfRippleDb ?? 0.5}
                        min={0.05}
                        max={3.0}
                        step={0.05}
                        unit="dB"
                        decimals={2}
                        onChange={(v) => updateParam('bpfRippleDb', v)}
                      />
                    )}
                  </div>
                ) : (
                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-900 dark:text-slate-100">
                      Hilbert −90° Phase-Shift Controls
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Hilbert Method
                        </label>
                        <select
                          value={params.hilbertMode ?? 'analytic-fft'}
                          onChange={(e) =>
                            updateParam('hilbertMode', e.target.value as SsbHilbertMode)
                          }
                          className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                        >
                          <option value="analytic-fft">Analytic FFT</option>
                          <option value="fir-hilbert">FIR Hilbert</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          FIR Taps
                        </label>
                        <select
                          value={params.hilbertOrder ?? 255}
                          onChange={(e) => updateParam('hilbertOrder', Number(e.target.value))}
                          disabled={(params.hilbertMode ?? 'analytic-fft') === 'analytic-fft'}
                          className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs text-slate-900 dark:text-slate-100 disabled:opacity-50"
                        >
                          <option value={41}>41 taps</option>
                          <option value={65}>65 taps</option>
                          <option value={127}>127 taps</option>
                          <option value={255}>255 taps</option>
                          <option value={385}>385 taps</option>
                          <option value={511}>511 taps</option>
                        </select>
                      </div>
                    </div>
                    {(params.hilbertMode ?? 'analytic-fft') === 'fir-hilbert' && (
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Hilbert FIR Window
                        </label>
                        <select
                          value={params.hilbertWindowType ?? 'kaiser'}
                          onChange={(e) =>
                            updateParam('hilbertWindowType', e.target.value as SsbHilbertWindowType)
                          }
                          className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                        >
                          <option value="kaiser">Kaiser (β=5.5)</option>
                          <option value="blackman">Blackman</option>
                          <option value="hamming">Hamming</option>
                        </select>
                      </div>
                    )}
                    <ControlSlider
                      label="Quadrature Phase Error (δ)"
                      value={params.phaseShiftErrorDeg}
                      min={-45}
                      max={45}
                      step={1}
                      unit="deg"
                      decimals={0}
                      onChange={(v) => updateParam('phaseShiftErrorDeg', v)}
                    />
                  </div>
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
            </>
          )}

          {activeTab === 'channel' && (
            <div className="space-y-3">
              <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 flex items-center justify-between gap-2">
                <div className="text-[11px] text-slate-700 dark:text-slate-300">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">Connected TX Output</div>
                  <div className="font-mono text-slate-600 dark:text-slate-400">
                    SSB-{params.sideband} ({params.method === 'filtering' ? 'Filter' : 'Hilbert'}) · fc={fc} Hz
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('tx')}
                  className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Edit TX
                </button>
              </div>

              <ChannelControlsCard
                showMultiNoise
                showFreqOffset
                showGainDbControl
                freqOffsetMaxHz={80}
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
                noiseBandwidthHz={params.noiseBandwidthHz ?? 4000}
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
                narrowbandFreqHz={params.narrowbandFreqHz ?? fc + 400}
                onNarrowbandFreqHzChange={(v) => updateParam('narrowbandFreqHz', v)}
                narrowbandFreqMaxHz={Math.round(metrics.sampleRateHz * 0.45)}
                narrowbandAmplitude={params.narrowbandAmplitude ?? 0.35}
                onNarrowbandAmplitudeChange={(v) => updateParam('narrowbandAmplitude', v)}
                narrowbandPhaseDeg={params.narrowbandPhaseDeg ?? 0}
                onNarrowbandPhaseDegChange={(v) => updateParam('narrowbandPhaseDeg', v)}
                bandwidthLimitEnabled={Boolean(params.channelBandwidthEnabled)}
                onBandwidthLimitEnabledChange={(v) => updateParam('channelBandwidthEnabled', v)}
                channelBandwidthHz={params.channelBandwidthHz ?? 3000}
                onChannelBandwidthHzChange={(v) => updateParam('channelBandwidthHz', v)}
                bwMinHz={100}
                bwMaxHz={14000}
                bwStepHz={100}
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

              {params.channelMode !== 'ideal' && Boolean(params.thermalNoiseEnabled) && (
                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3">
                  <ControlSlider
                    label="Thermal Load Resistance (R_L)"
                    value={params.thermalLoadOhms ?? 50}
                    min={25}
                    max={300}
                    step={5}
                    unit="Ω"
                    decimals={0}
                    onChange={(v) => updateParam('thermalLoadOhms', v)}
                  />
                </div>
              )}
            </div>
          )}

          {activeTab === 'receiver' && (
            <div className="space-y-3">
              <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 flex items-center justify-between gap-2">
                <div className="text-[11px] text-slate-700 dark:text-slate-300">
                  <div className="font-semibold text-slate-900 dark:text-slate-100">Connected Channel Output r(t)</div>
                  <div className="font-mono text-slate-600 dark:text-slate-400">
                    SSB-{params.sideband} · SNR {Number.isFinite(metrics.channelSnrDb) ? `${metrics.channelSnrDb.toFixed(1)} dB` : 'Clean'} · Pure Suppressed Carrier
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('channel')}
                  className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  Edit Ch
                </button>
              </div>

              <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
                {(
                  [
                    { id: 'coherent', label: 'Coherent' },
                    { id: 'carrier-recovery', label: 'Recovery' },
                    { id: 'usb-lsb-compare', label: 'USB vs LSB' },
                  ] as { id: SsbReceiverMode; label: string }[]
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

              {(receiverMode === 'coherent' || receiverMode === 'usb-lsb-compare') && (
                <div className="space-y-3">
                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      Local Oscillator &amp; Coherent Detector
                    </div>
                    <ControlSlider
                      label="LO Center Frequency (f_LO)"
                      value={params.loFrequencyHz ?? fc}
                      min={Math.max(200, Math.round(fc * 0.6))}
                      max={Math.round(fc * 1.4)}
                      step={50}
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
                      label="Initial LO Phase (φ_LO)"
                      value={params.loPhaseDeg ?? 0}
                      min={-180}
                      max={180}
                      step={5}
                      unit="deg"
                      decimals={0}
                      helperText={`Total LO phase = ${((params.loPhaseDeg ?? 0) + params.loPhaseErrorDeg).toFixed(0)}°`}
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
                      onChange={(v) => updateParam('loPhaseErrorDeg', v)}
                    />
                    <ControlSlider
                      label="LO Frequency Offset (Δf)"
                      value={params.loFreqOffsetHz}
                      min={-150}
                      max={150}
                      step={5}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateParam('loFreqOffsetHz', v)}
                    />
                  </div>

                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      Mixer, Baseband LPF &amp; Output Gain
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
                          onChange={(e) => updateParam('lpfType', e.target.value as DsbFilterType)}
                          className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                        >
                          <option value="fir-blackman">Blackman FIR</option>
                          <option value="butterworth">Butterworth IIR</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          LPF Order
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
                      min={100}
                      max={6500}
                      step={50}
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

              {receiverMode === 'carrier-recovery' && (
                <div className="space-y-3">
                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      Blind Carrier Recovery Algorithm
                    </div>
                    <div className="grid grid-cols-2 gap-1 rounded bg-white dark:bg-[#131C2E] p-1 border border-slate-200 dark:border-slate-700/60">
                      {(
                        [
                          { id: 'blind-analytic-hos', label: 'Blind FLL + HOS PLL' },
                          { id: 'blind-spectral-fll', label: 'Blind Spectral FLL' },
                        ] as { id: SsbCarrierRecoveryMode; label: string }[]
                      ).map((cm) => (
                        <button
                          key={cm.id}
                          type="button"
                          onClick={() => updateParam('carrierRecoveryMode', cm.id)}
                          className={`rounded py-1 text-[11px] font-semibold ${
                            (params.carrierRecoveryMode ?? 'blind-analytic-hos') === cm.id
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                          }`}
                        >
                          {cm.label}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-400">
                      Pure suppressed-carrier recovery without any pilot reference. Harmonic spacing + 4th-order kurtosis (HOS) tracks frequency and phase on structured signals; pure single-tone sinusoids remain fundamentally ambiguous (UNLOCKED).
                    </p>
                  </div>

                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      NCO Initial State &amp; Pull-In Range
                    </div>
                    <ControlSlider
                      label="Initial Phase Offset"
                      value={params.crInitPhaseDeg ?? 30}
                      min={-180}
                      max={180}
                      step={5}
                      unit="deg"
                      decimals={0}
                      onChange={(v) => updateParam('crInitPhaseDeg', v)}
                    />
                    <ControlSlider
                      label="Initial Frequency Offset"
                      value={params.crInitFreqOffsetHz ?? 0}
                      min={-80}
                      max={80}
                      step={2}
                      unit="Hz"
                      decimals={0}
                      helperText={`Init f_NCO = ${(fc + (params.crInitFreqOffsetHz ?? 0)).toFixed(1)} Hz`}
                      onChange={(v) => updateParam('crInitFreqOffsetHz', v)}
                    />
                    <ControlSlider
                      label="NCO Freq Range (±Δf_max)"
                      value={params.crFreqRangeHz ?? 400}
                      min={40}
                      max={1500}
                      step={20}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateParam('crFreqRangeHz', v)}
                    />
                    <ControlSlider
                      label="Phase Detector Gain (K_d)"
                      value={params.crPhaseDetectorGain ?? 1.0}
                      min={0.2}
                      max={3.0}
                      step={0.1}
                      unit="×"
                      decimals={1}
                      onChange={(v) => updateParam('crPhaseDetectorGain', v)}
                    />
                  </div>

                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                        Loop Filter Tuning
                      </span>
                      <div className="inline-flex rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-0.5 text-[10px]">
                        {(
                          [
                            { id: 'bw-damping', label: 'fn / ζ' },
                            { id: 'manual-pi', label: 'Kp / Ki' },
                          ] as { id: SsbCarrierRecoveryParamMode; label: string }[]
                        ).map((pm) => (
                          <button
                            key={pm.id}
                            type="button"
                            onClick={() => updateParam('crParamMode', pm.id)}
                            className={`rounded px-1.5 py-0.5 font-medium ${
                              (params.crParamMode ?? 'bw-damping') === pm.id
                                ? 'bg-blue-600 text-white'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {pm.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {(params.crParamMode ?? 'bw-damping') === 'bw-damping' ? (
                      <>
                        <ControlSlider
                          label="Loop Bandwidth (fn)"
                          value={params.crLoopBandwidthHz ?? 18}
                          min={2}
                          max={60}
                          step={1}
                          unit="Hz"
                          decimals={0}
                          onChange={(v) => updateParam('crLoopBandwidthHz', v)}
                        />
                        <ControlSlider
                          label="Damping Factor (ζ)"
                          value={params.crDampingFactor ?? 0.85}
                          min={0.2}
                          max={2.0}
                          step={0.05}
                          unit="—"
                          decimals={2}
                          onChange={(v) => updateParam('crDampingFactor', v)}
                        />
                      </>
                    ) : (
                      <>
                        <ControlSlider
                          label="Proportional Gain (Kp)"
                          value={params.crKp ?? 192}
                          min={10}
                          max={600}
                          step={10}
                          unit="rad/s"
                          decimals={0}
                          onChange={(v) => updateParam('crKp', v)}
                        />
                        <ControlSlider
                          label="Integral Gain (Ki)"
                          value={params.crKi ?? 12790}
                          min={0}
                          max={40000}
                          step={500}
                          unit="rad/s²"
                          decimals={0}
                          onChange={(v) => updateParam('crKi', v)}
                        />
                      </>
                    )}

                    <ControlSlider
                      label="Demod Output LPF Cutoff"
                      value={params.crOutputCutoffHz ?? params.lpfCutoffHz}
                      min={100}
                      max={6500}
                      step={50}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateParam('crOutputCutoffHz', v)}
                    />
                    {inputSource === 'math' ? (
                      <ControlSlider
                        label="PLL Simulation Duration"
                        value={params.crSimulationDurationSec ?? params.durationSec}
                        min={0.03}
                        max={0.3}
                        step={0.01}
                        unit="s"
                        decimals={2}
                        onChange={(v) => updateParam('crSimulationDurationSec', v)}
                      />
                    ) : (
                      <div className="text-[11px] text-slate-600 dark:text-slate-400 font-mono">
                        Acquisition Window = {(effectiveParams.crSimulationDurationSec ?? effectiveParams.durationSec).toFixed(2)} s ({inputSource} frame)
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'tests' && (
            <div className="space-y-3 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              <div className="font-semibold text-slate-900 dark:text-slate-100">Verification Console</div>
              <p>
                Executes deterministic SSB-SC mathematical, filtering, Hilbert quadrature, channel impairment, coherent detector, carrier recovery, and multimedia tests directly against{' '}
                <span className="font-mono text-slate-800 dark:text-slate-200">simulateSsbSc()</span>.
              </p>
              <button
                type="button"
                onClick={() => setTestReport(runSsbScTestSuite())}
                className="w-full rounded-md bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Re-Run All {testReport.length} Verification Tests
              </button>
            </div>
          )}
        </aside>

        <div className="space-y-5 lg:col-span-8">
          {activeTab === 'tx' && (
            <SsbTransmitterStagePanel
              params={effectiveParams}
              sim={sim}
              inputSource={inputSource}
              audioChannel={audioChannel}
              extractionMode={extractionMode}
              videoComponent={videoComponent}
            />
          )}

          {activeTab === 'channel' && (
            <SsbChannelStagePanel params={effectiveParams} sim={sim} />
          )}

          {activeTab === 'receiver' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-4 py-2.5 shadow-[var(--card-shadow)]">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  SSB-SC Receiver Architecture View
                </div>
                <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-0.5">
                  {(
                    [
                      { id: 'coherent', label: 'Coherent Detector' },
                      { id: 'carrier-recovery', label: 'Carrier Recovery Loop' },
                      { id: 'usb-lsb-compare', label: 'USB vs. LSB Comparison' },
                    ] as { id: SsbReceiverMode; label: string }[]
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
                <SsbCoherentReceiverPanel
                  params={effectiveParams}
                  sim={sim}
                  inputSource={inputSource}
                  audioData={audioData}
                  audioOrigUrl={origAudioUrl}
                  audioRecUrl={recAudioUrl}
                  fullAudioResult={fullAudioResult}
                  fullAudioProgress={fullAudioProgress}
                  fullAudioError={audioError}
                  videoFrames={videoFrames}
                  fullVideoResult={fullVideoResult}
                  fullVideoProgress={fullVideoProgress}
                  fullVideoError={videoError}
                  selectedFrameIdx={selectedFrameIdx}
                  onFrameIdxChange={setSelectedFrameIdx}
                  extractionMode={extractionMode}
                  scanPosition={clampedScanPos}
                  roiX={roiX}
                  roiY={roiY}
                  roiRadius={roiRadius}
                  videoComponent={videoComponent}
                  videoRecAudioUrl={videoRecAudioUrl}
                />
              )}

              {receiverMode === 'carrier-recovery' && (
                <SsbCarrierRecoveryPanel params={effectiveParams} sim={sim} />
              )}

              {receiverMode === 'usb-lsb-compare' && (
                <SsbUsbLsbComparisonPanel params={effectiveParams} sim={sim} />
              )}
            </div>
          )}

          {activeTab === 'tests' && (
            <TestReportPanel
              title="Automated SSB-SC DSP Verification Suite"
              subtitle="Validates TX generation (Filter & Phase-Shift), Hilbert orthogonality, bandwidth & power savings, 7 channel impairments, Coherent Detector, Carrier Recovery Loop, USB vs. LSB parity, and media pipelines."
              rows={testReport}
              onExecute={() => setTestReport(runSsbScTestSuite())}
              onReset={() => setTestReport(createNotTestedSsbReport())}
            />
          )}
        </div>
      </div>
      )}

      <section
        ref={bottomSectionRef}
        className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] shadow-[var(--card-shadow)]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700/60 px-5 py-3">
          <div className="flex items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
            {(
              [
                { id: 'experiments', label: 'Guided Lab Experiments', Icon: FlaskConical },
                { id: 'tests', label: 'Verification Suite', Icon: ClipboardCheck },
                { id: 'theory', label: 'Block Diagrams & Equations', Icon: BookOpen },
              ] as const
            ).map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setBottomTab(id)}
                className={`flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-medium transition-colors ${
                  bottomTab === id
                    ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>
              </button>
            ))}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            B_SSB = {W.toFixed(0)} Hz (50% vs DSB) · Supp = {metrics.sidebandSuppressionDb.toFixed(1)} dB
          </div>
        </div>

        <div className="p-5">
          {bottomTab === 'experiments' && (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {guidedExperiments.map((exp) => (
                <div
                  key={exp.id}
                  className="flex flex-col justify-between rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-4 space-y-3"
                >
                  <div className="space-y-1.5">
                    <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{exp.title}</h3>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">Objective:</span>{' '}
                      {exp.objective}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">Observe:</span>{' '}
                      {exp.expectedObservation}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{exp.explanation}</p>
                  </div>
                  <button
                    type="button"
                    onClick={exp.apply}
                    className="w-full rounded border border-blue-600 dark:border-sky-400 bg-white dark:bg-[#131C2E] px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-sky-300 hover:bg-blue-50 dark:hover:bg-sky-500/15"
                  >
                    Load Preset &amp; Open Stage
                  </button>
                </div>
              ))}
            </div>
          )}

          {bottomTab === 'tests' && (
            <TestReportPanel
              title="Automated SSB-SC DSP Verification Suite"
              subtitle="Verifies TX sideband suppression, Hilbert phase-shift accuracy, bandwidth/power savings, channel impairments, coherent demodulation, carrier recovery, and audio/video playback."
              rows={testReport}
              onExecute={() => setTestReport(runSsbScTestSuite())}
              onReset={() => setTestReport(createNotTestedSsbReport())}
            />
          )}

          {bottomTab === 'theory' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-4">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-3 flex items-center gap-1.5">
                    <Radio className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
                    1. Filter Method Transmitter
                  </div>
                  <svg viewBox="0 0 420 130" className="w-full h-auto diagram-svg" role="img" aria-label="SSB Filtering Transmitter">
                    <rect x="8" y="25" width="76" height="40" rx="5" fill="#fff" stroke="#cbd5e1" />
                    <text x="46" y="49" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="11">m(t)</text>
                    <line x1="84" y1="45" x2="118" y2="45" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="118,41 125,45 118,49" fill="#475569" />
                    <circle cx="145" cy="45" r="18" fill="#eff6ff" stroke="#2563eb" strokeWidth="1.7" />
                    <text x="145" y="50" textAnchor="middle" fill="#1d4ed8" fontWeight="700" fontSize="14">×</text>
                    <rect x="102" y="84" width="86" height="28" rx="5" fill="#fff" stroke="#cbd5e1" />
                    <text x="145" y="102" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="9.5">Ac cos(2πfct)</text>
                    <line x1="145" y1="84" x2="145" y2="66" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="141,69 145,63 149,69" fill="#475569" />
                    <line x1="163" y1="45" x2="195" y2="45" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="195,41 202,45 195,49" fill="#475569" />
                    <rect x="204" y="23" width="102" height="44" rx="5" fill="#fffbeb" stroke="#d97706" strokeWidth="1.5" />
                    <text x="255" y="42" textAnchor="middle" fill="#92400e" fontWeight="600" fontSize="10.5">Sideband BPF</text>
                    <text x="255" y="57" textAnchor="middle" fill="#b45309" fontSize="9">FIR / Butter / Cheb</text>
                    <line x1="306" y1="45" x2="335" y2="45" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="335,41 342,45 335,49" fill="#475569" />
                    <rect x="344" y="23" width="68" height="44" rx="5" fill="#fff" stroke="#2563eb" />
                    <text x="378" y="42" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10.5">s_SSB(t)</text>
                    <text x="378" y="57" textAnchor="middle" fill="#0e7490" fontSize="9">BW = W</text>
                  </svg>
                </div>

                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-4">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-3 flex items-center gap-1.5">
                    <Waves className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
                    2. Phase-Shift (Hilbert) Transmitter
                  </div>
                  <svg viewBox="0 0 420 155" className="w-full h-auto diagram-svg" role="img" aria-label="SSB Phase-Shift Transmitter">
                    <rect x="8" y="55" width="55" height="36" rx="5" fill="#fff" stroke="#cbd5e1" />
                    <text x="35" y="77" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="11">m(t)</text>
                    <line x1="63" y1="73" x2="88" y2="73" stroke="#475569" strokeWidth="1.5" />
                    <line x1="88" y1="30" x2="88" y2="116" stroke="#475569" strokeWidth="1.5" />
                    <line x1="88" y1="30" x2="210" y2="30" stroke="#475569" strokeWidth="1.5" />
                    <circle cx="228" cy="30" r="15" fill="#eff6ff" stroke="#2563eb" strokeWidth="1.5" />
                    <text x="228" y="34" textAnchor="middle" fill="#1d4ed8" fontWeight="700" fontSize="13">×</text>
                    <text x="228" y="10" textAnchor="middle" fill="#475569" fontSize="9">(Ac/2)cos(ωct)</text>
                    <line x1="88" y1="116" x2="112" y2="116" stroke="#475569" strokeWidth="1.5" />
                    <rect x="114" y="98" width="76" height="36" rx="5" fill="#fff" stroke="#d97706" />
                    <text x="152" y="114" textAnchor="middle" fill="#92400e" fontWeight="600" fontSize="9.5">Hilbert −90°</text>
                    <text x="152" y="127" textAnchor="middle" fill="#b45309" fontSize="9">m̂_H(t)</text>
                    <line x1="190" y1="116" x2="213" y2="116" stroke="#475569" strokeWidth="1.5" />
                    <circle cx="228" cy="116" r="15" fill="#eff6ff" stroke="#2563eb" strokeWidth="1.5" />
                    <text x="228" y="120" textAnchor="middle" fill="#1d4ed8" fontWeight="700" fontSize="13">×</text>
                    <text x="228" y="146" textAnchor="middle" fill="#475569" fontSize="9">(Ac/2)sin(ωct)</text>
                    <line x1="243" y1="30" x2="295" y2="30" stroke="#475569" strokeWidth="1.5" />
                    <line x1="295" y1="30" x2="295" y2="55" stroke="#475569" strokeWidth="1.5" />
                    <line x1="243" y1="116" x2="295" y2="116" stroke="#475569" strokeWidth="1.5" />
                    <line x1="295" y1="116" x2="295" y2="91" stroke="#475569" strokeWidth="1.5" />
                    <circle cx="295" cy="73" r="17" fill="#ecfdf5" stroke="#059669" strokeWidth="1.7" />
                    <text x="295" y="77" textAnchor="middle" fill="#047857" fontWeight="700" fontSize="12">∓</text>
                    <line x1="312" y1="73" x2="340" y2="73" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="340,69 347,73 340,77" fill="#475569" />
                    <rect x="349" y="51" width="65" height="44" rx="5" fill="#fff" stroke="#2563eb" />
                    <text x="381" y="70" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10.5">s_SSB(t)</text>
                    <text x="381" y="84" textAnchor="middle" fill="#0e7490" fontSize="8.5">−USB / +LSB</text>
                  </svg>
                </div>

                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-4">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-3 flex items-center gap-1.5">
                    <Activity className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    3. Blind Suppressed-Carrier Coherent RX
                  </div>
                  <svg viewBox="0 0 420 145" className="w-full h-auto diagram-svg" role="img" aria-label="SSB Coherent Receiver">
                    <rect x="8" y="20" width="76" height="40" rx="5" fill="#fff" stroke="#cbd5e1" />
                    <text x="46" y="38" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10.5">Rx r(t)</text>
                    <text x="46" y="52" textAnchor="middle" fill="#64748b" fontSize="8.5">g·s_SSB+n</text>
                    <line x1="84" y1="40" x2="112" y2="40" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="112,36 119,40 112,44" fill="#475569" />
                    <line x1="96" y1="40" x2="96" y2="104" stroke="#475569" strokeWidth="1.4" />
                    <line x1="96" y1="104" x2="116" y2="104" stroke="#475569" strokeWidth="1.4" />
                    <circle cx="139" cy="40" r="18" fill="#ecfdf5" stroke="#059669" strokeWidth="1.7" />
                    <text x="139" y="45" textAnchor="middle" fill="#047857" fontWeight="700" fontSize="14">×</text>
                    <rect x="118" y="88" width="160" height="32" rx="5" fill="#f0fdfa" stroke="#0d9488" />
                    <text x="198" y="102" textAnchor="middle" fill="#115e59" fontWeight="600" fontSize="8.8">Hilbert → Blind FLL/HOS → NCO</text>
                    <text x="198" y="114" textAnchor="middle" fill="#0f766e" fontSize="8">Closed-Loop Carrier Sync</text>
                    <path d="M 139 88 L 139 61" stroke="#0d9488" strokeWidth="1.5" />
                    <polygon points="135,64 139,58 143,64" fill="#0d9488" />
                    <line x1="157" y1="40" x2="195" y2="40" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="195,36 202,40 195,44" fill="#475569" />
                    <rect x="204" y="18" width="90" height="44" rx="5" fill="#fff" stroke="#cbd5e1" />
                    <text x="249" y="37" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10.5">Low-Pass Filter</text>
                    <text x="249" y="52" textAnchor="middle" fill="#64748b" fontSize="8.5">Removes 2fc</text>
                    <line x1="294" y1="40" x2="322" y2="40" stroke="#475569" strokeWidth="1.5" />
                    <polygon points="322,36 329,40 322,44" fill="#475569" />
                    <rect x="331" y="18" width="82" height="44" rx="5" fill="#fff" stroke="#059669" />
                    <text x="372" y="37" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10">m̂(t)</text>
                    <text x="372" y="52" textAnchor="middle" fill="#047857" fontSize="8.5">Recovered</text>
                  </svg>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 text-xs leading-relaxed">
                <div className="space-y-3 lg:col-span-7">
                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-4 space-y-2">
                    <h3 className="font-semibold text-slate-900 dark:text-slate-100">
                      Core SSB-SC Equations &amp; Carrier Recovery Considerations
                    </h3>
                    <div className="font-mono text-slate-900 dark:text-slate-100 space-y-1">
                      <div>USB Time Signal: s_USB(t) = (Ac/2) [m(t)cos(2πfct) − m̂_H(t)sin(2πfct)]</div>
                      <div>LSB Time Signal: s_LSB(t) = (Ac/2) [m(t)cos(2πfct) + m̂_H(t)sin(2πfct)]</div>
                      <div>Bandwidth &amp; Power: B_SSB = W (vs. 2W DSB),  P_SSB = (Ac²/4) P_m</div>
                      <div>Coherent Phase Error: m̂_lpf(t) = (Ac/2) [m(t)cosφ ± m̂_H(t)sinφ]</div>
                      <div>Frequency Offset Δf: USB → |f_i − Δf|,  LSB → |f_i + Δf|</div>
                    </div>
                  </div>
                </div>
                <div className="lg:col-span-5 space-y-2 divide-y divide-slate-200 dark:divide-slate-700/60 rounded-md border border-slate-200 dark:border-slate-700/60 p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    SSB Engineering Summary
                  </h3>
                  <div className="pt-2">
                    <strong className="text-slate-900 dark:text-slate-100">50% Spectral Efficiency:</strong> Doubles channel capacity over DSB-SC by transmitting only one sideband with complete carrier suppression.
                  </div>
                  <div className="pt-2">
                    <strong className="text-slate-900 dark:text-slate-100">Pure Suppressed-Carrier Blind Sync &amp; Limitations:</strong> Standard Costas loops fail on asymmetric SSB spectra. Blind harmonic spacing (FLL) + 4th-order kurtosis (HOS) recover frequency and phase on structured signals, while pure single-tone or Gaussian waveforms remain fundamentally ambiguous (UNLOCKED / TRACKING).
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
