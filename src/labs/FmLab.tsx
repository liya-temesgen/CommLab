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
  FmAnalysisStagePanel,
  FmChannelStagePanel,
  FmDiscReceiverPanel,
  FmPllReceiverPanel,
  FmReceiverComparisonPanel,
  FmTransmitterStagePanel,
} from '../components/FmPipelineStagePanels';
import {
  AudioSourceControls,
  InputSourceSelector,
  VideoSourceControls,
  type LabInputSource,
} from '../components/MediaInputPanel';
import { TestReportPanel } from '../components/TestReportPanel';
import { KNOWN_J0_NULL_BETAS } from '../dsp/angleMod';
import { generateCtMessageSamples } from '../dsp/ctMessageAdapter';
import type { LabTestReportRow } from '../dsp/dsbScTests';
import type { FmParams } from '../dsp/fm';
import {
  createDefaultFmEndToEndConfig,
  runFmEndToEndPipeline,
  type FmClassicWaveform,
  type FmDiscType,
  type FmEndToEndConfig,
  type FmFilterType,
  type FmPllParamMode,
  type FmRxMode,
  type FmTxMethod,
} from '../dsp/fmEndToEnd';
import {
  processFullAudioFm,
  processFullVideoFm,
  type FullAudioFmResult,
  type FullVideoFmResult,
} from '../dsp/fmMedia';
import { createNotTestedFmReport, runFmTestSuite } from '../dsp/fmTests';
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
import type { WindowType } from '../dsp/types';
import { createWavBlobFromMono, createWavBlobFromStereo } from '../dsp/webAudio';

export const DEFAULT_FM_PARAMS: FmParams = {
  messageWaveform: 'cosine',
  messageAmplitude: 1.5,
  messageFrequency: 25,
  messagePhaseDeg: 0,
  comp2Amplitude: 0.75,
  comp2Frequency: 60,
  comp2PhaseDeg: 0,
  durationSec: 0.16,
  rawMessageSamples: null,
  carrierAmplitude: 2.0,
  carrierFrequency: 800,
  carrierPhaseDeg: 0,
  kf: 60,
  txMethod: 'direct-vco',
  vcoDriftHz: 0,
  armstrongMultiplier: 6,
  channelMode: 'impaired',
  channelGain: 1.0,
  noiseEnabled: false,
  channelSnrDb: 28,
  channelFreqOffsetHz: 0,
  channelPhaseDisturbanceDeg: 0,
  channelBandwidthEnabled: false,
  channelBandwidthHz: 1200,
  channelFreqSelectiveEnabled: false,
  channelFreqSelectiveTiltDb: 0,
  channelFreqSelectiveNotchDepthDb: 0,
  noiseSeed: 42,
  limiterEnabled: true,
  activeDetector: 'pll',
  pllBandwidthHz: 220,
  pllLoopGain: 1.3,
  pllTrackingRangeHz: 350,
  lpfCutoffHz: 140,
  windowType: 'hann',
};

type FmPipelineStageTab = 'analysis' | 'tx' | 'channel' | 'receiver' | 'tests';

function buildAudioModePreset(
  prev: FmEndToEndConfig,
  durationSec: number
): FmEndToEndConfig {
  const fcSafe = Math.max(8000, prev.tx.carrierFrequencyHz);
  return {
    ...prev,
    message: {
      ...prev.message,
      durationSec,
    },
    tx: {
      ...prev.tx,
      carrierFrequencyHz: fcSafe,
      kfHzPerV: Math.max(800, prev.tx.kfHzPerV < 250 ? 1200 : prev.tx.kfHzPerV),
      vcoCenterFreqHz: prev.tx.linkVcoCenterToFc ? fcSafe : prev.tx.vcoCenterFreqHz,
      vcoFreqRangeHz: Math.max(4000, prev.tx.vcoFreqRangeHz),
      armstrongFinalCarrierHz: prev.tx.armstrongLinkFinalToFc
        ? fcSafe
        : prev.tx.armstrongFinalCarrierHz,
    },
    channel: {
      ...prev.channel,
      noiseBandwidthHz: Math.max(4000, prev.channel.noiseBandwidthHz ?? 800),
      bandwidthHz: Math.max(8000, prev.channel.bandwidthHz ?? 1600),
      narrowbandFreqHz: fcSafe + 450,
    },
    pll: {
      ...prev.pll,
      initialFreqHz: fcSafe,
      loopBandwidthHz: Math.max(2800, prev.pll.loopBandwidthHz),
      ncoRangeHz: Math.max(4500, prev.pll.ncoRangeHz),
      pdLpfCutoffHz: Math.max(5000, prev.pll.pdLpfCutoffHz),
      outputLpfCutoffHz: Math.max(2600, prev.pll.outputLpfCutoffHz),
    },
    discriminator: {
      ...prev.discriminator,
      bandpassBandwidthHz: Math.max(12000, prev.discriminator.bandpassBandwidthHz),
      outputLpfCutoffHz: Math.max(2600, prev.discriminator.outputLpfCutoffHz),
    },
  };
}

function buildVideoModePreset(prev: FmEndToEndConfig): FmEndToEndConfig {
  return {
    ...prev,
    message: {
      ...prev.message,
      durationSec: 0.25,
    },
    tx: {
      ...prev.tx,
      carrierFrequencyHz: 1000,
      kfHzPerV: 140,
      vcoCenterFreqHz: 1000,
      vcoFreqRangeHz: 500,
      armstrongFinalCarrierHz: 1000,
    },
    channel: {
      ...prev.channel,
      narrowbandFreqHz: 1080,
      bandwidthHz: 1800,
    },
    pll: {
      ...prev.pll,
      initialFreqHz: 1000,
      loopBandwidthHz: 220,
      ncoRangeHz: 450,
      pdLpfCutoffHz: 550,
      outputLpfCutoffHz: 240,
    },
    discriminator: {
      ...prev.discriminator,
      bandpassBandwidthHz: 1400,
      outputLpfCutoffHz: 240,
    },
  };
}

export function FmLab() {
  const [inputSource, setInputSource] = useState<LabInputSource>('math');
  const [config, setConfig] = useState<FmEndToEndConfig>(() =>
    createDefaultFmEndToEndConfig()
  );
  const [activeStage, setActiveStage] = useState<FmPipelineStageTab>('analysis');
  const [receiverMode, setReceiverMode] = useState<FmRxMode>('pll');
  const [bottomTab, setBottomTab] = useState<'experiments' | 'tests' | 'theory'>('experiments');
  const [testReport, setTestReport] = useState<LabTestReportRow[]>(() =>
    createNotTestedFmReport()
  );
  const [activeExpId, setActiveExpId] = useState<string | null>(null);

  // Audio Input State (Full-duration non-blocking pipeline)
  const [audioData, setAudioData] = useState<MultiChannelAudioData>(() =>
    generateSyntheticStereoTestAudio(44100, 1.5)
  );
  const [audioChannel, setAudioChannel] = useState<AudioChannelChoice>('mono');
  const [preserveStereo, setPreserveStereo] = useState(true);
  const [audioStartSec, setAudioStartSec] = useState(0.05);
  const [audioIntervalSec, setAudioIntervalSec] = useState(0.04);
  const [audioBandwidthHz, setAudioBandwidthHz] = useState(2400);
  const [audioGain, setAudioGain] = useState(1.0);
  const [audioNormalize, setAudioNormalize] = useState(true);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [origAudioUrl, setOrigAudioUrl] = useState<string | null>(null);
  const [recPllAudioUrl, setRecPllAudioUrl] = useState<string | null>(null);
  const [recDiscAudioUrl, setRecDiscAudioUrl] = useState<string | null>(null);
  const [fullAudioResult, setFullAudioResult] = useState<FullAudioFmResult | null>(null);
  const [fullAudioProgress, setFullAudioProgress] = useState<{
    pct: number;
    detail: string;
  } | null>(null);
  const audioRunIdRef = useRef(0);

  // Video Input State (Full-sequence non-blocking pipeline)
  const [videoFrames, setVideoFrames] = useState<ExtractedVideoFrameData[]>(
    () => generateSyntheticVideoFrames(160, 120, 12, 2.0).frames
  );
  const [videoMeta, setVideoMeta] = useState<ExtractedVideoMetadata>(
    () => generateSyntheticVideoFrames(160, 120, 12, 2.0).metadata
  );
  const [videoAudioTrack, setVideoAudioTrack] = useState<MultiChannelAudioData | null>(null);
  const [videoObjectUrl, setVideoObjectUrl] = useState<string | null>(null);
  const [targetVideoFps, setTargetVideoFps] = useState(12);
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
  const [fullVideoResult, setFullVideoResult] = useState<FullVideoFmResult | null>(null);
  const [fullVideoProgress, setFullVideoProgress] = useState<{
    pct: number;
    detail: string;
  } | null>(null);
  const [videoRecAudioUrl, setVideoRecAudioUrl] = useState<string | null>(null);
  const videoRunIdRef = useRef(0);

  useEffect(() => {
    setTestReport(runFmTestSuite());
  }, []);

  useEffect(() => {
    return () => {
      if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
    };
  }, [videoObjectUrl]);

  // Config helpers
  const updateMessage = <K extends keyof FmEndToEndConfig['message']>(
    key: K,
    val: FmEndToEndConfig['message'][K]
  ) => {
    setConfig((prev) => ({
      ...prev,
      message: { ...prev.message, [key]: val },
    }));
  };

  const updateTx = <K extends keyof FmEndToEndConfig['tx']>(
    key: K,
    val: FmEndToEndConfig['tx'][K]
  ) => {
    setConfig((prev) => ({
      ...prev,
      tx: { ...prev.tx, [key]: val },
    }));
  };

  const updateChannel = <K extends keyof FmEndToEndConfig['channel']>(
    key: K,
    val: FmEndToEndConfig['channel'][K]
  ) => {
    setConfig((prev) => ({
      ...prev,
      channel: { ...prev.channel, [key]: val },
    }));
  };

  const updatePll = <K extends keyof FmEndToEndConfig['pll']>(
    key: K,
    val: FmEndToEndConfig['pll'][K]
  ) => {
    setConfig((prev) => ({
      ...prev,
      pll: { ...prev.pll, [key]: val },
    }));
  };

  const updateDisc = <K extends keyof FmEndToEndConfig['discriminator']>(
    key: K,
    val: FmEndToEndConfig['discriminator'][K]
  ) => {
    setConfig((prev) => ({
      ...prev,
      discriminator: { ...prev.discriminator, [key]: val },
    }));
  };

  const handleSelectInputSource = (next: LabInputSource) => {
    setInputSource(next);
    setActiveExpId(null);
    if (next === 'math') {
      const def = createDefaultFmEndToEndConfig();
      setConfig((prev) => ({
        ...def,
        channel: {
          ...prev.channel,
          narrowbandFreqHz: def.tx.carrierFrequencyHz + 60,
          bandwidthHz: def.channel.bandwidthHz,
        },
      }));
    } else if (next === 'audio') {
      setConfig((prev) => buildAudioModePreset(prev, audioIntervalSec));
    } else {
      setConfig((prev) => buildVideoModePreset(prev));
    }
  };

  const handleUploadAudio = async (file: File) => {
    setAudioError(null);
    try {
      const decoded = await decodeMultiChannelAudioFile(file);
      const nextInterval = Math.min(0.04, Math.max(0.015, decoded.durationSec * 0.2));
      setAudioData(decoded);
      setAudioStartSec(0);
      setAudioIntervalSec(nextInterval);
      if (decoded.channels < 2 && audioChannel === 'right') {
        setAudioChannel('mono');
      }
      setInputSource('audio');
      setConfig((prev) => buildAudioModePreset(prev, nextInterval));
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
        extractVideoFramesFromFile(url, file.name, 160, targetVideoFps * 6, setVideoProgress),
        extractAudioTrackFromVideoFile(file),
      ]);
      if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
      setVideoObjectUrl(url);
      setVideoMeta({
        ...extracted.metadata,
        targetFps: targetVideoFps,
        hasAudioTrack: Boolean(embeddedAudio),
      });
      setVideoFrames(extracted.frames);
      setVideoAudioTrack(embeddedAudio);
      setSelectedFrameIdx(0);
      setScanPosition(Math.floor(extracted.metadata.extractHeight / 2));
      setRoiX(Math.floor(extracted.metadata.extractWidth / 2));
      setRoiY(Math.floor(extracted.metadata.extractHeight / 2));
      setInputSource('video');
      setConfig((prev) => buildVideoModePreset(prev));
    } catch (err) {
      URL.revokeObjectURL(url);
      setVideoError(err instanceof Error ? err.message : 'Unable to process uploaded video.');
    } finally {
      setVideoProgress(null);
    }
  };

  const handleLoadSampleVideo = () => {
    setVideoError(null);
    if (videoObjectUrl) {
      URL.revokeObjectURL(videoObjectUrl);
      setVideoObjectUrl(null);
    }
    const synth = generateSyntheticVideoFrames(160, 120, targetVideoFps, 2.0);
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

  const effectiveConfig = useMemo<FmEndToEndConfig>(() => {
    if (inputSource === 'audio' && audioInterval) {
      const dur = Math.max(0.01, audioInterval.actualEndSec - audioInterval.actualStartSec);
      const fcSafe = Math.max(8000, config.tx.carrierFrequencyHz);
      return {
        ...config,
        message: {
          ...config.message,
          durationSec: dur,
          rawSamples: audioInterval.rawSamples,
          rawSampleRateHz: audioData.sampleRate,
          messageBandwidthHz: audioBandwidthHz,
          audioGain,
          audioNormalize,
        },
        tx: {
          ...config.tx,
          carrierFrequencyHz: fcSafe,
          vcoCenterFreqHz: config.tx.linkVcoCenterToFc ? fcSafe : config.tx.vcoCenterFreqHz,
          armstrongFinalCarrierHz: config.tx.armstrongLinkFinalToFc
            ? fcSafe
            : config.tx.armstrongFinalCarrierHz,
        },
      };
    }

    if (inputSource === 'video' && videoExtracted) {
      const fcSafe = Math.max(500, config.tx.carrierFrequencyHz);
      return {
        ...config,
        message: {
          ...config.message,
          durationSec: 0.25,
          rawSamples: Float64Array.from(videoExtracted.samples),
          messageBandwidthHz: videoBandwidthHz,
          audioNormalize: false,
          audioGain: 1.0,
        },
        tx: {
          ...config.tx,
          carrierFrequencyHz: fcSafe,
          vcoCenterFreqHz: config.tx.linkVcoCenterToFc ? fcSafe : config.tx.vcoCenterFreqHz,
          armstrongFinalCarrierHz: config.tx.armstrongLinkFinalToFc
            ? fcSafe
            : config.tx.armstrongFinalCarrierHz,
        },
      };
    }

    if (inputSource === 'math' && config.message.sourceMode === 'ct') {
      const fsCt =
        config.message.samplingMode === 'custom'
          ? Math.max(2000, config.message.customSampleRateHz)
          : Math.max(16000, Math.ceil(config.tx.carrierFrequencyHz * 18));
      const ctGen = generateCtMessageSamples(
        config.message.ctConfig,
        fsCt,
        config.message.durationSec
      );
      return {
        ...config,
        message: {
          ...config.message,
          amplitudeV: config.message.ctConfig.amplitude,
          frequencyHz: config.message.ctConfig.frequencyHz,
          messageBandwidthHz: ctGen.bandwidthHz,
          rawSamples: ctGen.samples,
          rawSampleRateHz: fsCt,
          audioNormalize: false,
          audioGain: 1.0,
        },
      };
    }

    return {
      ...config,
      message: {
        ...config.message,
        rawSamples: null,
      },
    };
  }, [
    inputSource,
    config,
    audioInterval,
    audioData.sampleRate,
    audioBandwidthHz,
    audioGain,
    audioNormalize,
    videoExtracted,
    videoBandwidthHz,
  ]);

  // Execute full 4-stage FM DSP pipeline
  const pipeline = useMemo(() => runFmEndToEndPipeline(effectiveConfig), [effectiveConfig]);
  const { analysis, tx, channel, pll, disc } = pipeline;

  // Original audio playback URL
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

  // Async full-duration Audio FM Transmission & Parallel Demodulation
  useEffect(() => {
    if (inputSource !== 'audio') return;
    const runId = ++audioRunIdRef.current;
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      try {
        setFullAudioProgress({
          pct: 2,
          detail: 'Initializing full-duration FM audio transmission…',
        });
        const res = await processFullAudioFm(
          audioData,
          audioChannel,
          preserveStereo,
          effectiveConfig,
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
          err instanceof Error ? err.message : 'Full-duration FM audio simulation failed.'
        );
      }
    }, 160);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [inputSource, audioData, audioChannel, preserveStereo, effectiveConfig]);

  useEffect(() => {
    if (!fullAudioResult) {
      setRecPllAudioUrl(null);
      setRecDiscAudioUrl(null);
      return;
    }
    const urlPll = URL.createObjectURL(fullAudioResult.pllWavBlob);
    const urlDisc = URL.createObjectURL(fullAudioResult.discWavBlob);
    setRecPllAudioUrl(urlPll);
    setRecDiscAudioUrl(urlDisc);
    return () => {
      URL.revokeObjectURL(urlPll);
      URL.revokeObjectURL(urlDisc);
    };
  }, [fullAudioResult]);

  // Async full-sequence Video FM Reconstruction
  useEffect(() => {
    if (inputSource !== 'video' || videoFrames.length === 0) return;
    const runId = ++videoRunIdRef.current;
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      try {
        setFullVideoProgress({
          pct: 2,
          detail: `Modulating ${videoFrames.length} frames through FM link…`,
        });
        const res = await processFullVideoFm(videoFrames, videoMeta, effectiveConfig, {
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
        });
        if (videoRunIdRef.current !== runId || controller.signal.aborted) return;
        setFullVideoResult(res);
        setFullVideoProgress(null);
        setVideoError(null);
      } catch (err) {
        if (controller.signal.aborted || videoRunIdRef.current !== runId) return;
        setFullVideoProgress(null);
        setVideoError(
          err instanceof Error ? err.message : 'Full-sequence FM video reconstruction failed.'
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
    effectiveConfig,
    extractionMode,
    videoComponent,
    clampedScanPos,
  ]);

  useEffect(() => {
    const audioRes = fullVideoResult?.pllVideoCompat.audioResult;
    if (!audioRes) {
      setVideoRecAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(audioRes.recoveredWavBlob);
    setVideoRecAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [fullVideoResult]);

  const guidedExperiments = [
    {
      id: 'fm-exp-1',
      title: '1. Direct VCO vs. Indirect Armstrong Equivalence',
      objective:
        'Verify that Direct VCO frequency modulation and Indirect Armstrong (Integrator → NBFM → Multiplier → Mixer) synthesize the same FM passband waveform.',
      instructions:
        'Open Stage 2 FM Transmitter in Armstrong mode and inspect the Direct vs. Indirect comparison card and correlation metric.',
      expectedObservation:
        'Direct VCO and Armstrong outputs align closely (ρ > 0.98) with constant carrier amplitude Ac and identical Δf = kf·Am.',
      explanation:
        'Multiplying a narrowband FM signal (β0 = β/M) by M = N1·N2 scales both carrier frequency and phase/frequency deviation by M, then the mixer translates fc cleanly without altering Δf.',
      apply: () => {
        setActiveExpId('fm-exp-1');
        setInputSource('math');
        const def = createDefaultFmEndToEndConfig();
        def.tx.method = 'armstrong';
        def.tx.armstrongNumStages = 2;
        def.tx.armstrongStage1Factor = 4;
        def.tx.armstrongStage2Factor = 5;
        setConfig(def);
        setActiveStage('tx');
      },
    },
    {
      id: 'fm-exp-2',
      title: '2. NBFM vs. WBFM & J0(2.4048) Carrier Null',
      objective:
        'Observe the Jacobi–Anger Bessel spectrum at the first carrier null βf = 2.4048 and compare NBFM against WBFM.',
      instructions:
        'Open Stage 2 FM Transmitter and view the Passband Spectrum and Bessel Jn(β) bar chart.',
      expectedObservation:
        'At βf = 2.4048 (kf = 120.24 Hz/V, Am = 1 V, fm = 50 Hz), the carrier line at fc = 800 Hz vanishes while J1..J5 sidebands carry 100% of power.',
      explanation:
        'FM sideband amplitudes follow Ac|Jn(βf)|. At roots of J0(βf)=0 (2.4048, 5.5201, …), carrier line amplitude drops to zero.',
      apply: () => {
        setActiveExpId('fm-exp-2');
        setInputSource('math');
        const def = createDefaultFmEndToEndConfig();
        def.message.waveform = 'cosine';
        def.message.amplitudeV = 1.0;
        def.message.frequencyHz = 50;
        def.message.durationSec = 0.2;
        def.tx.kfHzPerV = Number((KNOWN_J0_NULL_BETAS[0] * 50).toFixed(2));
        setConfig(def);
        setActiveStage('tx');
      },
    },
    {
      id: 'fm-exp-3',
      title: '3. Type-2 PLL Autonomous Carrier Drift Tracking',
      objective:
        'Demonstrate PLL recovery of m(t) under +20 Hz channel frequency drift and +35° phase shift.',
      instructions:
        'Open Stage 4 FM Receiver → Comparison Mode and compare the PLL NCO frequency trace against the Discriminator output.',
      expectedObservation:
        'PLL NCO shifts from 800 Hz to 820 Hz autonomously, keeps Δf̂(t) centered on kf·m(t), and maintains steady-state ρ > 0.995.',
      explanation:
        'A Type-2 PI loop filter includes a pure frequency integrator, allowing zero steady-state phase tracking error even with constant carrier frequency drift.',
      apply: () => {
        setActiveExpId('fm-exp-3');
        setInputSource('math');
        const def = createDefaultFmEndToEndConfig();
        def.message.durationSec = 0.24;
        def.channel.mode = 'impaired';
        def.channel.freqOffsetHz = 20;
        def.channel.phaseDistortionDeg = 35;
        def.pll.loopBandwidthHz = 220;
        setConfig(def);
        setActiveStage('receiver');
        setReceiverMode('comparison');
      },
    },
    {
      id: 'fm-exp-4',
      title: '4. Discriminator Architecture Comparison (3 Methods)',
      objective:
        'Compare Phase-Difference, Differentiator + Envelope Detector, and Quadrature Delay-Line FM discriminators on the same channel signal r(t).',
      instructions:
        'Open Stage 4 FM Receiver → FM Discriminator and cycle through the three Discriminator Types while observing the internal blocks.',
      expectedObservation:
        'All three architectures achieve ρ > 0.998 on clean FM, with distinct internal waveforms (differentiated AM envelope vs. quadrature multiplier product vs. unwrapped dθ/dt).',
      explanation:
        'Each analog/DSP discriminator maps instantaneous frequency variations fc + kf·m(t) to baseband amplitude using a distinct physical principle.',
      apply: () => {
        setActiveExpId('fm-exp-4');
        setInputSource('math');
        const def = createDefaultFmEndToEndConfig();
        def.discriminator.type = 'diff-envelope';
        setConfig(def);
        setActiveStage('receiver');
        setReceiverMode('discriminator');
      },
    },
    {
      id: 'fm-exp-5',
      title: '5. Hard Limiter Rejection of AWGN & Impulse Noise',
      objective:
        'Observe how constant-envelope FM suppresses additive amplitude ripple and impulses once passed through a hard amplitude limiter.',
      instructions:
        'Inspect Stage 3 Channel impairments (AWGN + impulse noise), then examine the Stage 4 limiter-clipped waveform and recovered SNR.',
      expectedObservation:
        'Amplitude envelope spikes from AWGN and impulses are clipped flat by the limiter while preserving frequency zero-crossings.',
      explanation:
        'Information in FM resides solely in zero-crossing spacing (instantaneous frequency), allowing hard limiting to eliminate amplitude noise.',
      apply: () => {
        setActiveExpId('fm-exp-5');
        setInputSource('math');
        const def = createDefaultFmEndToEndConfig();
        def.channel.mode = 'impaired';
        def.channel.gain = 0.65;
        def.channel.noiseEnabled = true;
        def.channel.snrDb = 16;
        def.channel.impulseNoiseEnabled = true;
        def.channel.impulseAmplitude = 0.9;
        def.pll.limiterEnabled = true;
        def.discriminator.limiterEnabled = true;
        setConfig(def);
        setActiveStage('channel');
      },
    },
    {
      id: 'fm-exp-6',
      title: '6. Multi-Stage Armstrong Frequency Multiplication Scaling',
      objective:
        'Trace how a 3-stage Armstrong multiplier chain (×2 → ×3 → ×5 = 30×) transforms NBFM (β0 = 0.12) into WBFM (β = 3.60).',
      instructions:
        'Open Stage 2 FM Transmitter and inspect the Stage-by-Stage Progression Table & intermediate stage spectra.',
      expectedObservation:
        'After Stage 1 (×2), β = 0.24; after Stage 2 (×3), β = 0.72; after Stage 3 (×5), β = 3.60 and Δf = 90 Hz, followed by Mixer down-conversion to fc = 800 Hz.',
      explanation:
        'Non-linear frequency multipliers scale instantaneous frequency and phase deviations proportionally while keeping modulating message frequency fm unchanged.',
      apply: () => {
        setActiveExpId('fm-exp-6');
        setInputSource('math');
        const def = createDefaultFmEndToEndConfig();
        def.tx.method = 'armstrong';
        def.tx.armstrongInitialCarrierHz = 300;
        def.tx.armstrongNumStages = 3;
        def.tx.armstrongStage1Factor = 2;
        def.tx.armstrongStage2Factor = 3;
        def.tx.armstrongStage3Factor = 5;
        setConfig(def);
        setActiveStage('tx');
      },
    },
    {
      id: 'fm-exp-7',
      title: '7. Carson Bandwidth & Message Frequency Invariance of Δf',
      objective:
        'Verify that doubling fm from 25 Hz to 75 Hz keeps Δf = kf·Am = 90 Hz constant while reducing βf = Δf/fm from 3.60 to 1.20.',
      instructions:
        'Inspect Stage 1 Analysis KPIs (Δf_max, βf, Carson BW) at fm = 75 Hz vs. default 25 Hz.',
      expectedObservation:
        'Δf_max remains 90.0 Hz, βf drops 3× to 1.200, and Carson BW shifts from 230 Hz to 2(90+75) = 330 Hz.',
      explanation:
        'Unlike PM where Δf grows with fm, FM peak deviation depends only on kf and peak message amplitude Am.',
      apply: () => {
        setActiveExpId('fm-exp-7');
        setInputSource('math');
        const def = createDefaultFmEndToEndConfig();
        def.message.frequencyHz = 75;
        setConfig(def);
        setActiveStage('analysis');
      },
    },
    {
      id: 'fm-exp-8',
      title: '8. Multi-Tone Deviation Ratio D & Complex Modulation',
      objective:
        'Analyze FM modulation of a multi-tone composite signal using deviation ratio D = Δf / W and Carson bandwidth 2(Δf + W).',
      instructions:
        'Open Stage 1 Analysis to observe ∫m(τ)dτ, Δθ(t), and Δf(t) for the 25 Hz + 75 Hz composite waveform.',
      expectedObservation:
        'Analysis uses W = 75 Hz and peak amplitude to compute deviation ratio D instead of single-tone β, while Δf(t) faithfully tracks the composite envelope.',
      explanation:
        'For non-sinusoidal signals, Carson’s rule replaces β with the deviation ratio D = Δf / W where W is highest baseband bandwidth.',
      apply: () => {
        setActiveExpId('fm-exp-8');
        setInputSource('math');
        const def = createDefaultFmEndToEndConfig();
        def.message.waveform = 'composite';
        def.message.amplitudeV = 1.2;
        def.message.frequencyHz = 25;
        def.message.comp2AmplitudeV = 0.6;
        def.message.comp2FrequencyHz = 75;
        def.tx.kfHzPerV = 75;
        setConfig(def);
        setActiveStage('analysis');
      },
    },
  ];

  const isAudio = inputSource === 'audio';
  const fc = effectiveConfig.tx.carrierFrequencyHz;
  const AmEff = Math.max(0.05, analysis.messageAmplitudeV);
  const fmEff = Math.max(1, analysis.messageFrequencyHz);
  const channelGainDb = 20 * Math.log10(Math.max(0.05, config.channel.gain));
  const betaTargetDisplayed = Number(
    ((config.tx.kfHzPerV * AmEff) / fmEff).toFixed(3)
  );
  const deltaFTargetDisplayed = Number((config.tx.kfHzPerV * AmEff).toFixed(1));
  const armstrongCumulativeM =
    config.tx.armstrongStage1Factor *
    (config.tx.armstrongNumStages >= 2 ? config.tx.armstrongStage2Factor : 1) *
    (config.tx.armstrongNumStages >= 3 ? config.tx.armstrongStage3Factor : 1);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-5 py-4 shadow-[var(--card-shadow)]">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700 dark:text-sky-300">
            <Radio className="h-3.5 w-3.5" />
            <span>Frequency Modulation (FM) Laboratory</span>
          </div>
          <h1 className="mt-0.5 text-xl font-bold text-slate-900 dark:text-slate-100">
            End-to-End FM Simulator: Direct VCO / Armstrong Indirect TX, Impaired Channel &amp;
            Parallel PLL / FM Discriminator RX
          </h1>
          <p className="mt-0.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
            1. Message Input &amp; Analysis → 2. FM Transmitter [Direct VCO ∥ Armstrong Indirect] →
            3. Communication Channel r(t) → 4. FM Receiver [PLL ∥ FM Discriminator].
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className="rounded-md border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 px-3 py-1.5 font-mono text-xs font-medium text-emerald-800 dark:text-emerald-300 tabular-nums">
            {analysis.isSingleTone
              ? `βf = ${tx.betaF.toFixed(2)}`
              : `D = ${tx.deviationRatioD.toFixed(2)}`}{' '}
            ({tx.regime}) · PLL: {pll.telemetry.lockStatusLabel} · ρ_PLL ={' '}
            {pll.metrics.correlation.toFixed(3)} · ρ_Disc = {disc.metrics.correlation.toFixed(3)}
          </span>
          <button
            type="button"
            onClick={() => {
              setInputSource('math');
              setConfig(createDefaultFmEndToEndConfig());
              setActiveExpId(null);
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
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-5 py-3 ${
          activeStage === 'analysis' || activeStage === 'tx'
            ? 'stage-panel-tx'
            : activeStage === 'channel'
              ? 'stage-panel-channel'
              : activeStage === 'tests'
                ? 'stage-panel-display'
                : 'stage-panel-receiver'
        }`}
      >
        <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
          {activeStage === 'analysis' &&
            'Stage 1: Message Input Selection & Instantaneous Frequency / Integral Phase Analysis'}
          {activeStage === 'tx' &&
            'Stage 2: FM Transmitter (Direct VCO & Armstrong Indirect FM — Fed by Stage 1)'}
          {activeStage === 'channel' &&
            'Stage 3: Communication Channel (Fed by Stage 2 Transmitted FM Signal)'}
          {activeStage === 'receiver' &&
            'Stage 4: FM Receiver (Parallel PLL FM Demodulator & FM Discriminator)'}
          {activeStage === 'tests' && 'Automated FM Verification Suite'}
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
          {(
            [
              { id: 'analysis', label: '1. Message & Analysis' },
              { id: 'tx', label: '2. FM Transmitter' },
              { id: 'channel', label: '3. Channel' },
              { id: 'receiver', label: '4. FM Receiver' },
              { id: 'tests', label: `Test Suite (${testReport.length})` },
            ] as { id: FmPipelineStageTab; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveStage(tab.id)}
              className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                activeStage === tab.id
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
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Controls Sidebar — Strictly Stage-Scoped (Source Selected ONLY in Stage 1) */}
        <aside
          className={`space-y-5 rounded-xl border p-5 lg:col-span-4 ${
            activeStage === 'analysis' || activeStage === 'tx'
              ? 'stage-panel-tx'
              : activeStage === 'channel'
                ? 'stage-panel-channel'
                : activeStage === 'tests'
                  ? 'stage-panel-display'
                  : 'stage-panel-receiver'
          }`}
        >
          {/* STAGE 1 ONLY: Message Source Selection & Analysis Parameters */}
          {activeStage === 'analysis' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  1. Message Source
                </span>
                <span className="stage-badge-tx rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold">
                  Stage 1 Only
                </span>
              </div>

              <InputSourceSelector value={inputSource} onChange={handleSelectInputSource} compact />

              {inputSource === 'math' && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Waveform Set</span>
                    <div className="flex items-center gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
                      <button
                        type="button"
                        onClick={() => updateMessage('sourceMode', 'classic')}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          config.message.sourceMode === 'classic'
                            ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        Classic (6)
                      </button>
                      <button
                        type="button"
                        onClick={() => updateMessage('sourceMode', 'ct')}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                          config.message.sourceMode === 'ct'
                            ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        All 11 CT
                      </button>
                    </div>
                  </div>

                  {config.message.sourceMode === 'classic' ? (
                    <>
                      <div className="grid grid-cols-3 gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
                        {(
                          [
                            { id: 'cosine', label: 'Cosine' },
                            { id: 'sine', label: 'Sine' },
                            { id: 'composite', label: 'Composite' },
                            { id: 'square', label: 'Square' },
                            { id: 'triangle', label: 'Triangle' },
                            { id: 'sawtooth', label: 'Sawtooth' },
                          ] as { id: FmClassicWaveform; label: string }[]
                        ).map((w) => (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => updateMessage('waveform', w.id)}
                            className={`rounded py-1 text-[11px] font-medium ${
                              config.message.waveform === w.id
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
                        value={config.message.amplitudeV}
                        min={0.2}
                        max={4.0}
                        step={0.1}
                        unit="V"
                        decimals={2}
                        onChange={(v) => updateMessage('amplitudeV', v)}
                      />
                      <ControlSlider
                        label="Message Frequency (fm)"
                        value={config.message.frequencyHz}
                        min={5}
                        max={120}
                        step={5}
                        unit="Hz"
                        decimals={0}
                        onChange={(v) => updateMessage('frequencyHz', v)}
                      />
                      <ControlSlider
                        label="Message Phase (φm)"
                        value={config.message.phaseDeg}
                        min={-180}
                        max={180}
                        step={15}
                        unit="deg"
                        decimals={0}
                        onChange={(v) => updateMessage('phaseDeg', v)}
                      />
                      <ControlSlider
                        label="DC Offset (m_dc)"
                        value={config.message.dcOffsetV}
                        min={-1.5}
                        max={1.5}
                        step={0.1}
                        unit="V"
                        decimals={2}
                        onChange={(v) => updateMessage('dcOffsetV', v)}
                      />

                      {config.message.waveform === 'square' && (
                        <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={config.message.smoothSquare}
                            onChange={(e) => updateMessage('smoothSquare', e.target.checked)}
                            className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                          />
                          <span>Band-limit square edges (finite slope)</span>
                        </label>
                      )}

                      {config.message.waveform === 'composite' && (
                        <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                          <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                            2nd Composite Tone
                          </div>
                          <ControlSlider
                            label="Tone 2 Amplitude"
                            value={config.message.comp2AmplitudeV}
                            min={0.1}
                            max={3.0}
                            step={0.05}
                            unit="V"
                            decimals={2}
                            onChange={(v) => updateMessage('comp2AmplitudeV', v)}
                          />
                          <ControlSlider
                            label="Tone 2 Frequency"
                            value={config.message.comp2FrequencyHz}
                            min={10}
                            max={180}
                            step={5}
                            unit="Hz"
                            decimals={0}
                            onChange={(v) => updateMessage('comp2FrequencyHz', v)}
                          />
                          <ControlSlider
                            label="Tone 2 Phase"
                            value={config.message.comp2PhaseDeg}
                            min={-180}
                            max={180}
                            step={15}
                            unit="deg"
                            decimals={0}
                            onChange={(v) => updateMessage('comp2PhaseDeg', v)}
                          />
                        </div>
                      )}
                    </>
                  ) : (
                    <CtSignalControls
                      config={config.message.ctConfig}
                      onChange={(next) =>
                        setConfig((prev) => ({
                          ...prev,
                          message: {
                            ...prev.message,
                            ctConfig: next,
                            amplitudeV: next.amplitude,
                            frequencyHz: next.frequencyHz,
                          },
                        }))
                      }
                      freqRange={{ min: 5, max: 120, step: 5 }}
                      amplitudeRange={{ min: 0.2, max: 4.0, step: 0.1 }}
                      allowDcOffset
                      showSamplingControl={false}
                      label="Continuous-Time / Expression m(t)"
                    />
                  )}

                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      Time Window &amp; Sampling Grid
                    </div>
                    <ControlSlider
                      label="Signal Duration (T)"
                      value={config.message.durationSec}
                      min={0.04}
                      max={0.4}
                      step={0.02}
                      unit="s"
                      decimals={2}
                      onChange={(v) => updateMessage('durationSec', v)}
                    />
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium text-slate-700 dark:text-slate-300">Sampling Frequency (fs)</span>
                      <div className="flex items-center gap-1 rounded bg-white dark:bg-[#131C2E] border border-slate-200 dark:border-slate-700/60 p-0.5">
                        {(['auto', 'custom'] as const).map((sm) => (
                          <button
                            key={sm}
                            type="button"
                            onClick={() => updateMessage('samplingMode', sm)}
                            className={`rounded px-2 py-0.5 font-medium capitalize ${
                              config.message.samplingMode === sm
                                ? 'bg-blue-600 text-white'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {sm}
                          </button>
                        ))}
                      </div>
                    </div>
                    {config.message.samplingMode === 'custom' ? (
                      <ControlSlider
                        label="Custom Sample Rate (fs)"
                        value={config.message.customSampleRateHz}
                        min={4000}
                        max={48000}
                        step={1000}
                        unit="Hz"
                        decimals={0}
                        onChange={(v) => updateMessage('customSampleRateHz', v)}
                      />
                    ) : (
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        Auto oversampling: fs = {analysis.fs.toLocaleString()} Hz (N ={' '}
                        {analysis.t.length})
                      </div>
                    )}
                  </div>
                </div>
              )}

              {inputSource === 'audio' && (
                <div className="space-y-3">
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
                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2">
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={audioNormalize}
                        onChange={(e) => setAudioNormalize(e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                      />
                      <span>Normalize peak audio amplitude before FM</span>
                    </label>
                    <ControlSlider
                      label="Audio Conditioning Gain"
                      value={audioGain}
                      min={0.2}
                      max={2.5}
                      step={0.05}
                      unit="×"
                      decimals={2}
                      onChange={setAudioGain}
                    />
                  </div>
                </div>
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
                  targetVideoFps={targetVideoFps}
                  onTargetVideoFpsChange={setTargetVideoFps}
                  messageBandwidthHz={videoBandwidthHz}
                  onMessageBandwidthChange={setVideoBandwidthHz}
                />
              )}

              {/* Read-only TX Coupling Context in Stage 1 */}
              <div className="rounded-md border border-blue-200 dark:border-sky-400/30 bg-blue-50/60 dark:bg-sky-500/12 p-3 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-blue-950 dark:text-sky-100">
                    Active Stage 2 TX Parameters
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveStage('tx')}
                    className="text-[11px] font-semibold text-blue-700 dark:text-sky-300 hover:underline"
                  >
                    Configure TX →
                  </button>
                </div>
                <div className="font-mono text-[11px] text-blue-900 dark:text-sky-200 tabular-nums">
                  fc = {fc} Hz · φc = {config.tx.carrierPhaseDeg}° · kf ={' '}
                  {config.tx.kfHzPerV.toFixed(1)} Hz/V ·{' '}
                  {analysis.isSingleTone
                    ? `βf = ${analysis.modulationIndexBeta.toFixed(2)}`
                    : `D = ${analysis.deviationRatioD.toFixed(2)}`}
                </div>
              </div>
            </div>
          )}

          {/* STAGE 2: FM Transmitter (Fed Automatically by Stage 1) */}
          {activeStage === 'tx' && (
            <div className="space-y-4">
              <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                    Connected Input: Stage 1 Message m(t)
                  </span>
                  <button
                    type="button"
                    onClick={() => setActiveStage('analysis')}
                    className="text-[11px] font-semibold text-blue-700 dark:text-sky-300 hover:underline"
                  >
                    Edit Source
                  </button>
                </div>
                <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                  Source: {inputSource.toUpperCase()} · Am_peak ={' '}
                  {analysis.messageAmplitudeV.toFixed(2)} V · W ={' '}
                  {analysis.messageBandwidthHz.toFixed(0)} Hz · fs ={' '}
                  {analysis.fs.toLocaleString()} Hz
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  2. FM Transmitter Method
                </span>
                <span className="rounded bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-sky-300">
                  Stage 2
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
                {(
                  [
                    { id: 'direct-vco', label: 'Direct FM (VCO)' },
                    { id: 'armstrong', label: 'Indirect (Armstrong)' },
                  ] as { id: FmTxMethod; label: string }[]
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => updateTx('method', m.id)}
                    className={`rounded px-2 py-1.5 text-xs font-semibold transition-colors ${
                      config.tx.method === m.id
                        ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                  Carrier &amp; Frequency Sensitivity
                </div>
                <ControlSlider
                  label="Carrier Amplitude (Ac)"
                  value={config.tx.carrierAmplitudeV}
                  min={0.5}
                  max={5.0}
                  step={0.1}
                  unit="V"
                  decimals={2}
                  onChange={(v) => updateTx('carrierAmplitudeV', v)}
                />
                <ControlSlider
                  label="Carrier Frequency (fc)"
                  value={config.tx.carrierFrequencyHz}
                  min={isAudio ? 6000 : 250}
                  max={isAudio ? 18000 : 2400}
                  step={isAudio ? 250 : 25}
                  unit="Hz"
                  decimals={0}
                  onChange={(v) => updateTx('carrierFrequencyHz', v)}
                />
                <ControlSlider
                  label="Carrier Phase (φc)"
                  value={config.tx.carrierPhaseDeg}
                  min={-180}
                  max={180}
                  step={5}
                  unit="deg"
                  decimals={0}
                  onChange={(v) => updateTx('carrierPhaseDeg', v)}
                />
                <ControlSlider
                  label="Frequency Sensitivity (kf)"
                  value={config.tx.kfHzPerV}
                  min={isAudio ? 100 : 2}
                  max={isAudio ? 3500 : 350}
                  step={isAudio ? 50 : 2}
                  unit="Hz/V"
                  decimals={1}
                  helperText={`Δf = kf·Am = ${tx.peakFreqDevHz.toFixed(1)} Hz · βf = ${tx.betaF.toFixed(3)} (${tx.regime})`}
                  onChange={(v) => updateTx('kfHzPerV', v)}
                />
                <ControlSlider
                  label="Target Modulation Index (βf)"
                  value={Math.min(12, Math.max(0.05, betaTargetDisplayed))}
                  min={0.05}
                  max={12.0}
                  step={0.05}
                  unit="—"
                  decimals={2}
                  helperText={`Sets kf = βf·fm / Am = ${((betaTargetDisplayed * fmEff) / AmEff).toFixed(1)} Hz/V`}
                  onChange={(beta) =>
                    updateTx('kfHzPerV', Number(((beta * fmEff) / AmEff).toFixed(2)))
                  }
                />
                <ControlSlider
                  label="Target Peak Freq Deviation (Δf)"
                  value={Math.min(isAudio ? 4500 : 500, Math.max(2, deltaFTargetDisplayed))}
                  min={2}
                  max={isAudio ? 4500 : 500}
                  step={isAudio ? 50 : 2}
                  unit="Hz"
                  decimals={1}
                  helperText={`Sets kf = Δf / Am = ${(deltaFTargetDisplayed / AmEff).toFixed(1)} Hz/V`}
                  onChange={(df) => updateTx('kfHzPerV', Number((df / AmEff).toFixed(2)))}
                />
              </div>

              {config.tx.method === 'direct-vco' ? (
                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                  <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                    Direct VCO-Based FM Parameters
                  </div>
                  <ControlSlider
                    label="Message Pre-Gain"
                    value={config.tx.directMessageGain}
                    min={0.2}
                    max={2.5}
                    step={0.05}
                    unit="×"
                    decimals={2}
                    onChange={(v) => updateTx('directMessageGain', v)}
                  />
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.tx.linkVcoCenterToFc}
                      onChange={(e) => updateTx('linkVcoCenterToFc', e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                    />
                    <span>Link VCO center freq to fc ({fc} Hz)</span>
                  </label>
                  {!config.tx.linkVcoCenterToFc && (
                    <ControlSlider
                      label="VCO Center Frequency"
                      value={config.tx.vcoCenterFreqHz}
                      min={isAudio ? 4000 : 200}
                      max={isAudio ? 18000 : 2400}
                      step={isAudio ? 250 : 25}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateTx('vcoCenterFreqHz', v)}
                    />
                  )}
                  <ControlSlider
                    label="VCO Sensitivity Scale (kf_eff)"
                    value={config.tx.vcoSensitivityScale}
                    min={0.2}
                    max={2.5}
                    step={0.05}
                    unit="×"
                    decimals={2}
                    onChange={(v) => updateTx('vcoSensitivityScale', v)}
                  />
                  <ControlSlider
                    label="VCO Deviation Clamp (±Range)"
                    value={config.tx.vcoFreqRangeHz}
                    min={50}
                    max={isAudio ? 8000 : 1200}
                    step={isAudio ? 100 : 20}
                    unit="Hz"
                    decimals={0}
                    onChange={(v) => updateTx('vcoFreqRangeHz', v)}
                  />
                  <ControlSlider
                    label="Direct RF Output Gain"
                    value={config.tx.directOutputGain}
                    min={0.2}
                    max={2.5}
                    step={0.05}
                    unit="×"
                    decimals={2}
                    onChange={(v) => updateTx('directOutputGain', v)}
                  />
                </div>
              ) : (
                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                  <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                    Indirect Armstrong FM Chain (Integrator → Quad NBFM → Multipliers → Mixer)
                  </div>
                  <ControlSlider
                    label="Initial NBFM Carrier (fc0)"
                    value={config.tx.armstrongInitialCarrierHz}
                    min={100}
                    max={isAudio ? 6000 : 1200}
                    step={25}
                    unit="Hz"
                    decimals={0}
                    onChange={(v) => updateTx('armstrongInitialCarrierHz', v)}
                  />
                  <ControlSlider
                    label="Initial NBFM Amplitude (Ac0)"
                    value={config.tx.armstrongInitialAmpV}
                    min={0.4}
                    max={3.0}
                    step={0.1}
                    unit="V"
                    decimals={2}
                    onChange={(v) => updateTx('armstrongInitialAmpV', v)}
                  />
                  <ControlSlider
                    label="Message Pre-Gain"
                    value={config.tx.armstrongMessageGain}
                    min={0.2}
                    max={2.5}
                    step={0.05}
                    unit="×"
                    decimals={2}
                    onChange={(v) => updateTx('armstrongMessageGain', v)}
                  />
                  <ControlSlider
                    label="Integrator Gain"
                    value={config.tx.armstrongIntegratorGain}
                    min={0.2}
                    max={2.5}
                    step={0.05}
                    unit="×"
                    decimals={2}
                    onChange={(v) => updateTx('armstrongIntegratorGain', v)}
                  />
                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-0.5">
                    <input
                      type="checkbox"
                      checked={config.tx.armstrongLinkToKf}
                      onChange={(e) => updateTx('armstrongLinkToKf', e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                    />
                    <span>
                      Auto-scale NBFM β0 = β/M ({(tx.betaF / Math.max(1, armstrongCumulativeM)).toFixed(3)})
                    </span>
                  </label>
                  {!config.tx.armstrongLinkToKf && (
                    <ControlSlider
                      label="Manual Initial NBFM β0"
                      value={config.tx.armstrongInitialBeta}
                      min={0.02}
                      max={0.6}
                      step={0.01}
                      unit="rad"
                      decimals={2}
                      onChange={(v) => updateTx('armstrongInitialBeta', v)}
                    />
                  )}

                  <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-2.5 space-y-2">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700 dark:text-slate-300">
                        Frequency Multiplier Stages (M = {armstrongCumulativeM}×)
                      </span>
                      <div className="inline-flex rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-0.5">
                        {([1, 2, 3] as const).map((n) => (
                          <button
                            key={n}
                            type="button"
                            onClick={() => updateTx('armstrongNumStages', n)}
                            className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                              config.tx.armstrongNumStages === n
                                ? 'bg-blue-600 text-white'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {n} Stage{n > 1 ? 's' : ''}
                          </button>
                        ))}
                      </div>
                    </div>
                    <ControlSlider
                      label="Stage 1 Multiplier (×N1)"
                      value={config.tx.armstrongStage1Factor}
                      min={2}
                      max={10}
                      step={1}
                      unit="×"
                      decimals={0}
                      onChange={(v) => updateTx('armstrongStage1Factor', v)}
                    />
                    {config.tx.armstrongNumStages >= 2 && (
                      <ControlSlider
                        label="Stage 2 Multiplier (×N2)"
                        value={config.tx.armstrongStage2Factor}
                        min={2}
                        max={10}
                        step={1}
                        unit="×"
                        decimals={0}
                        onChange={(v) => updateTx('armstrongStage2Factor', v)}
                      />
                    )}
                    {config.tx.armstrongNumStages >= 3 && (
                      <ControlSlider
                        label="Stage 3 Multiplier (×N3)"
                        value={config.tx.armstrongStage3Factor}
                        min={2}
                        max={10}
                        step={1}
                        unit="×"
                        decimals={0}
                        onChange={(v) => updateTx('armstrongStage3Factor', v)}
                      />
                    )}
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.tx.armstrongLinkFinalToFc}
                      onChange={(e) => updateTx('armstrongLinkFinalToFc', e.target.checked)}
                      className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                    />
                    <span>Link Mixer output carrier to fc ({fc} Hz)</span>
                  </label>
                  {!config.tx.armstrongLinkFinalToFc && (
                    <ControlSlider
                      label="Manual Mixer Final Carrier"
                      value={config.tx.armstrongFinalCarrierHz}
                      min={isAudio ? 4000 : 250}
                      max={isAudio ? 18000 : 2400}
                      step={isAudio ? 250 : 25}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateTx('armstrongFinalCarrierHz', v)}
                    />
                  )}
                  <ControlSlider
                    label="Armstrong Final Output Gain"
                    value={config.tx.armstrongOutputGain}
                    min={0.2}
                    max={2.5}
                    step={0.05}
                    unit="×"
                    decimals={2}
                    onChange={(v) => updateTx('armstrongOutputGain', v)}
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                  Spectrum Window
                </label>
                <select
                  value={config.tx.windowType}
                  onChange={(e) => updateTx('windowType', e.target.value as WindowType)}
                  className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                >
                  <option value="hann">Hann</option>
                  <option value="rectangular">Rectangular</option>
                </select>
              </div>
            </div>
          )}

          {/* STAGE 3: Communication Channel (Fed Automatically by Stage 2) */}
          {activeStage === 'channel' && (
            <div className="space-y-4">
              <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Connected Input: Stage 2 Transmitted Signal s_FM(t)
                </div>
                <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                  Method: {tx.method === 'direct-vco' ? 'Direct VCO FM' : 'Indirect Armstrong FM'} ·
                  fc = {fc} Hz · P_tx = {tx.stats.transmitted.meanPowerW.toFixed(4)} W · B_Carson ={' '}
                  {tx.carsonBandwidthHz.toFixed(1)} Hz
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  3. Communication Channel
                </span>
                <span className="rounded bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-sky-300">
                  Stage 3
                </span>
              </div>

              {config.channel.mode !== 'ideal' && (
                <ControlSlider
                  label="Path Gain / Attenuation (dB)"
                  value={Number(channelGainDb.toFixed(1))}
                  min={-26}
                  max={6}
                  step={0.5}
                  unit="dB"
                  decimals={1}
                  helperText={`Linear g = ${config.channel.gain.toFixed(2)}×`}
                  onChange={(db) =>
                    updateChannel(
                      'gain',
                      Number(Math.max(0.05, Math.min(2.0, Math.pow(10, db / 20))).toFixed(3))
                    )
                  }
                />
              )}

              <ChannelControlsCard
                showMultiNoise
                showFreqOffset
                freqOffsetMaxHz={isAudio ? 250 : 120}
                channelMode={config.channel.mode}
                onChannelModeChange={(m) => updateChannel('mode', m)}
                channelGain={config.channel.gain}
                onChannelGainChange={(g) => updateChannel('gain', g)}
                noiseEnabled={config.channel.noiseEnabled}
                onNoiseEnabledChange={(v) => updateChannel('noiseEnabled', v)}
                awgnMode={config.channel.awgnMode ?? 'snr'}
                onAwgnModeChange={(m) => updateChannel('awgnMode', m)}
                channelSnrDb={config.channel.snrDb}
                onChannelSnrDbChange={(v) => updateChannel('snrDb', v)}
                awgnPowerW={config.channel.awgnPowerW ?? 0.01}
                onAwgnPowerWChange={(v) => updateChannel('awgnPowerW', v)}
                thermalNoiseEnabled={Boolean(config.channel.thermalNoiseEnabled)}
                onThermalNoiseEnabledChange={(v) => updateChannel('thermalNoiseEnabled', v)}
                temperatureK={config.channel.temperatureK ?? 290}
                onTemperatureKChange={(v) => updateChannel('temperatureK', v)}
                noiseBandwidthHz={config.channel.noiseBandwidthHz ?? 800}
                onNoiseBandwidthHzChange={(v) => updateChannel('noiseBandwidthHz', v)}
                thermalPreampGainDb={config.channel.thermalPreampGainDb ?? 110}
                onThermalPreampGainDbChange={(v) => updateChannel('thermalPreampGainDb', v)}
                impulseNoiseEnabled={Boolean(config.channel.impulseNoiseEnabled)}
                onImpulseNoiseEnabledChange={(v) => updateChannel('impulseNoiseEnabled', v)}
                impulseAmplitude={config.channel.impulseAmplitude ?? 1.2}
                onImpulseAmplitudeChange={(v) => updateChannel('impulseAmplitude', v)}
                impulseRatePerSec={config.channel.impulseRatePerSec ?? 15}
                onImpulseRatePerSecChange={(v) => updateChannel('impulseRatePerSec', v)}
                impulseDurationMs={config.channel.impulseDurationMs ?? 1.5}
                onImpulseDurationMsChange={(v) => updateChannel('impulseDurationMs', v)}
                narrowbandInterfererEnabled={Boolean(config.channel.narrowbandInterfererEnabled)}
                onNarrowbandInterfererEnabledChange={(v) =>
                  updateChannel('narrowbandInterfererEnabled', v)
                }
                narrowbandFreqHz={config.channel.narrowbandFreqHz}
                onNarrowbandFreqHzChange={(v) => updateChannel('narrowbandFreqHz', v)}
                narrowbandFreqMaxHz={Math.round(channel.fs * 0.45)}
                narrowbandAmplitude={config.channel.narrowbandAmplitude}
                onNarrowbandAmplitudeChange={(v) => updateChannel('narrowbandAmplitude', v)}
                narrowbandPhaseDeg={config.channel.narrowbandPhaseDeg}
                onNarrowbandPhaseDegChange={(v) => updateChannel('narrowbandPhaseDeg', v)}
                bandwidthLimitEnabled={Boolean(config.channel.bandwidthLimitEnabled)}
                onBandwidthLimitEnabledChange={(v) => updateChannel('bandwidthLimitEnabled', v)}
                channelBandwidthHz={config.channel.bandwidthHz ?? 1600}
                onChannelBandwidthHzChange={(v) => updateChannel('bandwidthHz', v)}
                bwMinHz={isAudio ? 800 : 80}
                bwMaxHz={isAudio ? 18000 : 3000}
                bwStepHz={isAudio ? 200 : 25}
                phaseDistortionDeg={config.channel.phaseDistortionDeg ?? 0}
                onPhaseDistortionDegChange={(v) => updateChannel('phaseDistortionDeg', v)}
                freqOffsetHz={config.channel.freqOffsetHz ?? 0}
                onFreqOffsetHzChange={(v) => updateChannel('freqOffsetHz', v)}
                freqSelectiveEnabled={Boolean(config.channel.freqSelectiveEnabled)}
                onFreqSelectiveEnabledChange={(v) => updateChannel('freqSelectiveEnabled', v)}
                freqSelectiveTiltDb={config.channel.freqSelectiveTiltDb ?? 0}
                onFreqSelectiveTiltDbChange={(v) => updateChannel('freqSelectiveTiltDb', v)}
                freqSelectiveNotchDepthDb={config.channel.freqSelectiveNotchDepthDb ?? 0}
                onFreqSelectiveNotchDepthDbChange={(v) =>
                  updateChannel('freqSelectiveNotchDepthDb', v)
                }
              />
            </div>
          )}

          {/* STAGE 4: FM Receiver (Fed Automatically by Shared Channel Output r(t)) */}
          {activeStage === 'receiver' && (
            <div className="space-y-4">
              <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  Connected Input: Shared Channel Output r(t)
                </div>
                <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                  Channel → Parallel [PLL ∥ FM Disc] · P_rx ={' '}
                  {channel.stats.finalOutput.meanPowerW.toFixed(4)} W · SNR ={' '}
                  {Number.isFinite(channel.rawChannel.measuredSnrDb)
                    ? `${channel.rawChannel.measuredSnrDb.toFixed(1)} dB`
                    : '∞'}
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  4. FM Receiver Branch
                </span>
                <span className="rounded bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-sky-300">
                  Stage 4
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
                {(
                  [
                    { id: 'pll', label: 'PLL' },
                    { id: 'discriminator', label: 'Discriminator' },
                    { id: 'comparison', label: 'Compare' },
                  ] as { id: FmRxMode; label: string }[]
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

              {receiverMode === 'pll' && (
                <div className="space-y-3">
                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      Front-End Limiter &amp; VCO Initialization
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.pll.limiterEnabled}
                        onChange={(e) => updatePll('limiterEnabled', e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                      />
                      <span>Hard Amplitude Limiter (strip AM/noise)</span>
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.pll.linkInitFreqToFc}
                        onChange={(e) => updatePll('linkInitFreqToFc', e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                      />
                      <span>Link initial NCO freq to TX fc ({fc} Hz)</span>
                    </label>
                    {!config.pll.linkInitFreqToFc && (
                      <ControlSlider
                        label="Initial NCO Frequency"
                        value={config.pll.initialFreqHz}
                        min={Math.max(50, Math.round(fc * 0.5))}
                        max={Math.round(fc * 1.5)}
                        step={isAudio ? 50 : 5}
                        unit="Hz"
                        decimals={0}
                        onChange={(v) => updatePll('initialFreqHz', v)}
                      />
                    )}
                    <ControlSlider
                      label="Initial VCO Phase Offset"
                      value={config.pll.initialPhaseDeg}
                      min={-180}
                      max={180}
                      step={5}
                      unit="deg"
                      decimals={0}
                      onChange={(v) => updatePll('initialPhaseDeg', v)}
                    />
                    <ControlSlider
                      label="NCO Tracking Range (±Δf_max)"
                      value={config.pll.ncoRangeHz}
                      min={40}
                      max={isAudio ? 7000 : 800}
                      step={isAudio ? 100 : 10}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updatePll('ncoRangeHz', v)}
                    />
                  </div>

                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                        Type-2 Loop Filter Dynamics
                      </span>
                      <div className="inline-flex rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-0.5 text-[10px]">
                        {(
                          [
                            { id: 'bw-damping', label: 'fn / ζ' },
                            { id: 'pi-gains', label: 'Kp / Ki' },
                          ] as { id: FmPllParamMode; label: string }[]
                        ).map((pm) => (
                          <button
                            key={pm.id}
                            type="button"
                            onClick={() => updatePll('paramMode', pm.id)}
                            className={`rounded px-1.5 py-0.5 font-medium ${
                              config.pll.paramMode === pm.id
                                ? 'bg-blue-600 text-white'
                                : 'text-slate-600 dark:text-slate-400'
                            }`}
                          >
                            {pm.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    {config.pll.paramMode === 'bw-damping' ? (
                      <>
                        <ControlSlider
                          label="Loop Natural Bandwidth (fn)"
                          value={config.pll.loopBandwidthHz}
                          min={20}
                          max={isAudio ? 6000 : 600}
                          step={isAudio ? 50 : 10}
                          unit="Hz"
                          decimals={0}
                          onChange={(v) => updatePll('loopBandwidthHz', v)}
                        />
                        <ControlSlider
                          label="Damping Factor (ζ)"
                          value={config.pll.dampingFactor}
                          min={0.25}
                          max={2.0}
                          step={0.05}
                          unit="—"
                          decimals={2}
                          onChange={(v) => updatePll('dampingFactor', v)}
                        />
                      </>
                    ) : (
                      <>
                        <ControlSlider
                          label="Proportional Gain (Kp)"
                          value={config.pll.kpGain}
                          min={50}
                          max={15000}
                          step={50}
                          unit="Hz/rad"
                          decimals={0}
                          onChange={(v) => updatePll('kpGain', v)}
                        />
                        <ControlSlider
                          label="Integral Gain (Ki)"
                          value={config.pll.kiGain}
                          min={0}
                          max={600000}
                          step={2000}
                          unit="Hz/rad·s"
                          decimals={0}
                          onChange={(v) => updatePll('kiGain', v)}
                        />
                      </>
                    )}

                    <ControlSlider
                      label="Phase Detector Gain (Kd)"
                      value={config.pll.phaseDetectorGain}
                      min={0.2}
                      max={2.5}
                      step={0.05}
                      unit="×"
                      decimals={2}
                      onChange={(v) => updatePll('phaseDetectorGain', v)}
                    />
                    <ControlSlider
                      label="Acquisition Window (Steady Metrics)"
                      value={config.pll.acquisitionWindowMs}
                      min={5}
                      max={100}
                      step={5}
                      unit="ms"
                      decimals={0}
                      onChange={(v) => updatePll('acquisitionWindowMs', v)}
                    />
                  </div>

                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      Baseband Filters, DC Restoration &amp; Gain
                    </div>
                    <ControlSlider
                      label="Phase Detector LPF Cutoff"
                      value={config.pll.pdLpfCutoffHz}
                      min={50}
                      max={isAudio ? 8000 : 1200}
                      step={isAudio ? 100 : 15}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updatePll('pdLpfCutoffHz', v)}
                    />
                    <ControlSlider
                      label="Output Baseband LPF Cutoff"
                      value={config.pll.outputLpfCutoffHz}
                      min={30}
                      max={isAudio ? 5000 : 500}
                      step={isAudio ? 100 : 10}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updatePll('outputLpfCutoffHz', v)}
                    />
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.pll.dcRestorationEnabled}
                        onChange={(e) => updatePll('dcRestorationEnabled', e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                      />
                      <span>Center Frequency Drift Removal (DC Restore)</span>
                    </label>
                    {config.pll.dcRestorationEnabled && (
                      <ControlSlider
                        label="DC Block HPF Cutoff"
                        value={config.pll.dcCutoffHz}
                        min={0.2}
                        max={12.0}
                        step={0.2}
                        unit="Hz"
                        decimals={1}
                        onChange={(v) => updatePll('dcCutoffHz', v)}
                      />
                    )}
                    <ControlSlider
                      label="PLL Output Gain"
                      value={config.pll.outputGain}
                      min={0.2}
                      max={2.5}
                      step={0.05}
                      unit="×"
                      decimals={2}
                      onChange={(v) => updatePll('outputGain', v)}
                    />
                  </div>
                </div>
              )}

              {receiverMode === 'discriminator' && (
                <div className="space-y-3">
                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      Discriminator Architecture &amp; RF Front-End
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Discriminator Type
                      </label>
                      <select
                        value={config.discriminator.type}
                        onChange={(e) => updateDisc('type', e.target.value as FmDiscType)}
                        className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                      >
                        <option value="phase-diff">Phase-Difference (Analytic dθ/dt)</option>
                        <option value="diff-envelope">
                          RF Differentiator + Envelope Detector
                        </option>
                        <option value="quadrature">Quadrature Delay-Line Detector</option>
                      </select>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.discriminator.limiterEnabled}
                        onChange={(e) => updateDisc('limiterEnabled', e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                      />
                      <span>Hard Amplitude Limiter + Zonal Filter</span>
                    </label>
                    <ControlSlider
                      label="Pre-Disc Bandpass Width"
                      value={config.discriminator.bandpassBandwidthHz}
                      min={150}
                      max={isAudio ? 18000 : 2400}
                      step={isAudio ? 250 : 25}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateDisc('bandpassBandwidthHz', v)}
                    />
                    {config.discriminator.type === 'diff-envelope' && (
                      <ControlSlider
                        label="Differentiator Gain"
                        value={config.discriminator.differentiatorGain}
                        min={0.2}
                        max={2.5}
                        step={0.05}
                        unit="×"
                        decimals={2}
                        onChange={(v) => updateDisc('differentiatorGain', v)}
                      />
                    )}
                    <ControlSlider
                      label="Discriminator Sensitivity"
                      value={config.discriminator.discriminatorSensitivity}
                      min={0.2}
                      max={2.5}
                      step={0.05}
                      unit="×"
                      decimals={2}
                      onChange={(v) => updateDisc('discriminatorSensitivity', v)}
                    />
                  </div>

                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      Baseband LPF &amp; DC Drift Removal
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          LPF Architecture
                        </label>
                        <select
                          value={config.discriminator.lpfType}
                          onChange={(e) => updateDisc('lpfType', e.target.value as FmFilterType)}
                          className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                        >
                          <option value="fir-blackman">Zero-Phase FIR</option>
                          <option value="butterworth">Butterworth IIR</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                          Filter Order
                        </label>
                        <select
                          value={config.discriminator.lpfOrder}
                          onChange={(e) => updateDisc('lpfOrder', Number(e.target.value))}
                          className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                        >
                          {[2, 4, 6, 8].map((ord) => (
                            <option key={ord} value={ord}>
                              Order {ord}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <ControlSlider
                      label="Output Baseband LPF Cutoff"
                      value={config.discriminator.outputLpfCutoffHz}
                      min={30}
                      max={isAudio ? 5000 : 500}
                      step={isAudio ? 100 : 10}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateDisc('outputLpfCutoffHz', v)}
                    />
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.discriminator.dcRestorationEnabled}
                        onChange={(e) => updateDisc('dcRestorationEnabled', e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                      />
                      <span>Enable Center Frequency / DC Restoration</span>
                    </label>
                    {config.discriminator.dcRestorationEnabled && (
                      <ControlSlider
                        label="DC Restoration HPF Cutoff"
                        value={config.discriminator.dcCutoffHz}
                        min={0.2}
                        max={12.0}
                        step={0.2}
                        unit="Hz"
                        decimals={1}
                        onChange={(v) => updateDisc('dcCutoffHz', v)}
                      />
                    )}
                    <ControlSlider
                      label="Discriminator Output Gain"
                      value={config.discriminator.outputGain}
                      min={0.2}
                      max={2.5}
                      step={0.05}
                      unit="×"
                      decimals={2}
                      onChange={(v) => updateDisc('outputGain', v)}
                    />
                  </div>
                </div>
              )}

              {receiverMode === 'comparison' && (
                <div className="space-y-3">
                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                      PLL vs. Discriminator Quick Stress Controls
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.pll.limiterEnabled}
                        onChange={(e) => {
                          const v = e.target.checked;
                          setConfig((prev) => ({
                            ...prev,
                            pll: { ...prev.pll, limiterEnabled: v },
                            discriminator: { ...prev.discriminator, limiterEnabled: v },
                          }));
                        }}
                        className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                      />
                      <span>Shared Hard Amplitude Limiter</span>
                    </label>
                    <ControlSlider
                      label="PLL Loop Bandwidth (fn)"
                      value={config.pll.loopBandwidthHz}
                      min={20}
                      max={isAudio ? 6000 : 600}
                      step={isAudio ? 50 : 10}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updatePll('loopBandwidthHz', v)}
                    />
                    <ControlSlider
                      label="PLL Initial Phase Error"
                      value={config.pll.initialPhaseDeg}
                      min={-180}
                      max={180}
                      step={5}
                      unit="deg"
                      decimals={0}
                      onChange={(v) => updatePll('initialPhaseDeg', v)}
                    />
                    <div>
                      <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1">
                        Discriminator Architecture
                      </label>
                      <select
                        value={config.discriminator.type}
                        onChange={(e) => updateDisc('type', e.target.value as FmDiscType)}
                        className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs text-slate-900 dark:text-slate-100"
                      >
                        <option value="phase-diff">Phase-Difference (Analytic dθ/dt)</option>
                        <option value="diff-envelope">
                          RF Differentiator + Envelope Detector
                        </option>
                        <option value="quadrature">Quadrature Delay-Line Detector</option>
                      </select>
                    </div>
                    <ControlSlider
                      label="Discriminator Bandpass Width"
                      value={config.discriminator.bandpassBandwidthHz}
                      min={150}
                      max={isAudio ? 18000 : 2400}
                      step={isAudio ? 250 : 25}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => updateDisc('bandpassBandwidthHz', v)}
                    />
                    <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={config.discriminator.dcRestorationEnabled}
                        onChange={(e) => updateDisc('dcRestorationEnabled', e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                      />
                      <span>Discriminator DC Restoration</span>
                    </label>
                    <ControlSlider
                      label="Shared Output LPF Cutoff"
                      value={config.pll.outputLpfCutoffHz}
                      min={30}
                      max={isAudio ? 5000 : 500}
                      step={isAudio ? 100 : 10}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => {
                        setConfig((prev) => ({
                          ...prev,
                          pll: { ...prev.pll, outputLpfCutoffHz: v },
                          discriminator: { ...prev.discriminator, outputLpfCutoffHz: v },
                        }));
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Test Suite Sidebar */}
          {activeStage === 'tests' && (
            <div className="space-y-3 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              <div className="font-semibold text-slate-900 dark:text-slate-100">FM Verification Console</div>
              <p>
                Executes deterministic FM law, Stage 1 integral/frequency analysis, Direct VCO vs.
                Armstrong Indirect TX equivalence, multi-stage multiplier scaling, channel
                impairments, Type-2 PLL tracking, 3-mode FM Discriminator recovery, and full
                audio/video tests.
              </p>
              <button
                type="button"
                onClick={() => setTestReport(runFmTestSuite())}
                className="w-full rounded-md bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"
              >
                Re-Run All {testReport.length} Verification Tests
              </button>
            </div>
          )}
        </aside>

        {/* Right Interactive Visualization Stage */}
        <div className="space-y-5 lg:col-span-8">
          {activeStage === 'analysis' && (
            <FmAnalysisStagePanel
              config={effectiveConfig}
              analysis={analysis}
              inputSource={inputSource}
              audioChannel={audioChannel}
              extractionMode={extractionMode}
              videoComponent={videoComponent}
            />
          )}

          {activeStage === 'tx' && (
            <FmTransmitterStagePanel
              config={effectiveConfig}
              analysis={analysis}
              tx={tx}
              inputSource={inputSource}
              onSelectPresetBeta={(beta) => {
                updateTx('kfHzPerV', Number(((beta * fmEff) / AmEff).toFixed(2)));
              }}
            />
          )}

          {activeStage === 'channel' && (
            <FmChannelStagePanel config={effectiveConfig} channel={channel} />
          )}

          {activeStage === 'receiver' && (
            <div className="space-y-4">
              {/* Sub-mode switcher bar on main panel for rapid switching */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-4 py-2.5 shadow-[var(--card-shadow)]">
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Parallel FM Receiver Architecture View (Shared r(t) Input)
                </div>
                <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-0.5">
                  {(
                    [
                      { id: 'pll', label: 'PLL FM Demodulator' },
                      { id: 'discriminator', label: 'FM Discriminator' },
                      { id: 'comparison', label: 'Receiver Comparison Mode' },
                    ] as { id: FmRxMode; label: string }[]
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

              {receiverMode === 'pll' && (
                <FmPllReceiverPanel
                  config={effectiveConfig}
                  analysis={analysis}
                  pll={pll}
                  inputSource={inputSource}
                  audioData={audioData}
                  origAudioUrl={origAudioUrl}
                  recPllAudioUrl={recPllAudioUrl}
                  fullAudioResult={fullAudioResult}
                  fullAudioProgress={fullAudioProgress}
                  fullAudioError={audioError}
                  fullVideoResult={fullVideoResult}
                  fullVideoProgress={fullVideoProgress}
                  fullVideoError={videoError}
                  videoFrames={videoFrames}
                  selectedFrameIdx={selectedFrameIdx}
                  onSelectFrameIdx={setSelectedFrameIdx}
                  extractionMode={extractionMode}
                  videoComponent={videoComponent}
                  scanPosition={clampedScanPos}
                  roiX={roiX}
                  roiY={roiY}
                  roiRadius={roiRadius}
                  videoRecAudioUrl={videoRecAudioUrl}
                />
              )}

              {receiverMode === 'discriminator' && (
                <FmDiscReceiverPanel
                  config={effectiveConfig}
                  analysis={analysis}
                  disc={disc}
                  inputSource={inputSource}
                  audioData={audioData}
                  origAudioUrl={origAudioUrl}
                  recDiscAudioUrl={recDiscAudioUrl}
                  fullAudioResult={fullAudioResult}
                  fullAudioProgress={fullAudioProgress}
                  fullAudioError={audioError}
                  fullVideoResult={fullVideoResult}
                  fullVideoProgress={fullVideoProgress}
                  fullVideoError={videoError}
                  videoFrames={videoFrames}
                  selectedFrameIdx={selectedFrameIdx}
                  onSelectFrameIdx={setSelectedFrameIdx}
                  extractionMode={extractionMode}
                  videoComponent={videoComponent}
                  scanPosition={clampedScanPos}
                  roiX={roiX}
                  roiY={roiY}
                  roiRadius={roiRadius}
                  videoRecAudioUrl={videoRecAudioUrl}
                />
              )}

              {receiverMode === 'comparison' && (
                <FmReceiverComparisonPanel
                  analysis={analysis}
                  pll={pll}
                  disc={disc}
                  inputSource={inputSource}
                  audioData={audioData}
                  origAudioUrl={origAudioUrl}
                  recPllAudioUrl={recPllAudioUrl}
                  recDiscAudioUrl={recDiscAudioUrl}
                  fullAudioResult={fullAudioResult}
                  fullAudioProgress={fullAudioProgress}
                  fullAudioError={audioError}
                  fullVideoResult={fullVideoResult}
                  fullVideoProgress={fullVideoProgress}
                  fullVideoError={videoError}
                  selectedFrameIdx={selectedFrameIdx}
                />
              )}
            </div>
          )}

          {activeStage === 'tests' && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-5 shadow-[var(--card-shadow)]">
              <TestReportPanel
                title={`Frequency Modulation (FM) Verification Suite (${testReport.length} Test Cases)`}
                subtitle="Executed directly against Stage 1 integral/frequency analysis, Direct VCO / Armstrong Indirect transmitters, channel impairments, Type-2 PLL, 3 FM discriminators, and full audio/video pipelines."
                rows={testReport}
                onExecute={() => setTestReport(runFmTestSuite())}
                onReset={() => setTestReport(createNotTestedFmReport())}
              />
            </div>
          )}
        </div>
      </div>

      {/* Bottom Guided Experiments, Test Suite & Theory */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 dark:border-slate-700/60 px-5 py-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            FM Guided Experiments, Verification Suite &amp; Theory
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
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
              {guidedExperiments.map((exp) => (
                <div
                  key={exp.id}
                  className={`flex flex-col justify-between rounded-md border p-4 transition-colors ${
                    activeExpId === exp.id
                      ? 'border-blue-600 dark:border-sky-400 bg-blue-50/40 dark:bg-sky-500/10'
                      : 'border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80'
                  }`}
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
              title={`Frequency Modulation (FM) Verification Suite (${testReport.length} Test Cases)`}
              subtitle="Executed directly against Stage 1 integral/frequency analysis, Direct VCO / Armstrong Indirect transmitters, channel impairments, Type-2 PLL, 3 FM discriminators, and full audio/video pipelines."
              rows={testReport}
              onExecute={() => setTestReport(runFmTestSuite())}
              onReset={() => setTestReport(createNotTestedFmReport())}
            />
          )}

          {bottomTab === 'theory' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-4">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-3 flex items-center gap-1.5">
                    <Radio className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
                    Stage 2: Direct VCO FM vs. Indirect Armstrong FM Transmitter
                  </div>
                  <svg
                    viewBox="0 0 540 120"
                    className="w-full h-auto text-xs diagram-svg"
                    role="img"
                    aria-label="Direct VCO and Indirect Armstrong FM Transmitter Block Diagram"
                  >
                    <rect x="8" y="38" width="84" height="44" rx="6" fill="#ffffff" stroke="#cbd5e1" />
                    <text x="50" y="58" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="11">
                      m(t)
                    </text>
                    <text x="50" y="73" textAnchor="middle" fill="#64748b" fontSize="9">
                      Stage 1 Input
                    </text>

                    <path d="M 92 60 L 138 30" stroke="#475569" strokeWidth="1.5" fill="none" />
                    <path d="M 92 60 L 138 90" stroke="#475569" strokeWidth="1.5" fill="none" />

                    <rect x="142" y="10" width="225" height="38" rx="6" fill="#eff6ff" stroke="#2563eb" />
                    <text x="254" y="27" textAnchor="middle" fill="#1e3a8a" fontWeight="600" fontSize="10.5">
                      Direct VCO: fi(t) = fc + kf·m(t)
                    </text>
                    <text x="254" y="41" textAnchor="middle" fill="#3b82f6" fontSize="9">
                      θ(t) = 2π∫fi(τ)dτ → Ac cos(θ(t))
                    </text>

                    <rect x="142" y="72" width="225" height="38" rx="6" fill="#ecfeff" stroke="#0891b2" />
                    <text x="254" y="89" textAnchor="middle" fill="#155e75" fontWeight="600" fontSize="10.5">
                      Armstrong: ∫dt → Quad NBFM → ×N1×N2 → Mixer
                    </text>
                    <text x="254" y="103" textAnchor="middle" fill="#0e7490" fontSize="9">
                      Scales (fc0, Δf0, β0) × M, then translates fc
                    </text>

                    <line x1="367" y1="29" x2="412" y2="54" stroke="#475569" strokeWidth="1.5" />
                    <line x1="367" y1="91" x2="412" y2="66" stroke="#475569" strokeWidth="1.5" />

                    <rect x="415" y="34" width="117" height="52" rx="6" fill="#ffffff" stroke="#0f172a" />
                    <text x="473" y="55" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10.5">
                      s_FM(t) → Channel
                    </text>
                    <text x="473" y="71" textAnchor="middle" fill="#64748b" fontSize="9">
                      Constant Envelope Ac
                    </text>
                  </svg>
                </div>

                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-4">
                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 mb-3 flex items-center gap-1.5">
                    <Waves className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                    Stage 4: Parallel PLL &amp; FM Discriminator Receivers
                  </div>
                  <svg
                    viewBox="0 0 540 120"
                    className="w-full h-auto text-xs diagram-svg"
                    role="img"
                    aria-label="Parallel FM Receiver Block Diagram"
                  >
                    <rect x="8" y="38" width="84" height="44" rx="6" fill="#ffffff" stroke="#cbd5e1" />
                    <text x="50" y="58" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="11">
                      Channel r(t)
                    </text>
                    <text x="50" y="73" textAnchor="middle" fill="#64748b" fontSize="9">
                      Shared RX Input
                    </text>

                    <path d="M 92 60 L 138 30" stroke="#475569" strokeWidth="1.5" fill="none" />
                    <path d="M 92 60 L 138 90" stroke="#475569" strokeWidth="1.5" fill="none" />

                    <rect x="142" y="10" width="225" height="38" rx="6" fill="#ecfdf5" stroke="#059669" />
                    <text x="254" y="27" textAnchor="middle" fill="#065f46" fontWeight="600" fontSize="10.5">
                      PLL: Limiter → PD → PI Filter → NCO
                    </text>
                    <text x="254" y="41" textAnchor="middle" fill="#047857" fontSize="9">
                      Loop Control Δf̂_NCO(t) / kf → m̂_PLL(t)
                    </text>

                    <rect x="142" y="72" width="225" height="38" rx="6" fill="#fdf2f8" stroke="#db2777" />
                    <text x="254" y="89" textAnchor="middle" fill="#831843" fontWeight="600" fontSize="10.5">
                      Disc: BPF → Limiter → dθ/dt | Diff+Env | Quad
                    </text>
                    <text x="254" y="103" textAnchor="middle" fill="#be185d" fontSize="9">
                      LPF + Center Freq/DC Restore → m̂_Disc(t)
                    </text>

                    <line x1="367" y1="29" x2="412" y2="54" stroke="#475569" strokeWidth="1.5" />
                    <line x1="367" y1="91" x2="412" y2="66" stroke="#475569" strokeWidth="1.5" />

                    <rect x="415" y="34" width="117" height="52" rx="6" fill="#ffffff" stroke="#0f172a" />
                    <text x="473" y="55" textAnchor="middle" fill="#0f172a" fontWeight="600" fontSize="10.5">
                      m̂_PLL ∥ m̂_Disc
                    </text>
                    <text x="473" y="71" textAnchor="middle" fill="#64748b" fontSize="9">
                      MSE · RMSE · ρ · SNR
                    </text>
                  </svg>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 text-xs leading-relaxed">
                <div className="space-y-3 lg:col-span-7">
                  <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-4 space-y-2">
                    <h3 className="font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-1.5">
                      <Activity className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
                      FM Signal Equations &amp; Bandwidth Rules
                    </h3>
                    <div className="font-mono text-slate-900 dark:text-slate-100 space-y-1">
                      <div>fi(t) = fc + kf m(t) · Δf(t) = kf m(t)</div>
                      <div>Δθ(t) = 2πkf ∫m(τ)dτ · θ_i(t) = 2πfct + φc + Δθ(t)</div>
                      <div>Sinusoid: βf = kf Am / fm = Δf / fm · Non-sinusoidal: D = Δf_max / W</div>
                      <div>Carson Bandwidth: B_FM ≈ 2(Δf_max + W) = 2(βf + 1)fm</div>
                    </div>
                  </div>
                </div>

                <div className="lg:col-span-5 space-y-2 divide-y divide-slate-200 dark:divide-slate-700/60 rounded-md border border-slate-200 dark:border-slate-700/60 p-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Receiver Architecture Contrast
                  </h3>
                  <div className="pt-2">
                    <strong className="text-slate-900 dark:text-slate-100">PLL FM Demodulator:</strong> Tracks
                    instantaneous carrier phase coherently; loop filter control voltage directly
                    recovers kf·m(t) while automatically rejecting static carrier frequency drift.
                  </div>
                  <div className="pt-2">
                    <strong className="text-slate-900 dark:text-slate-100">FM Discriminator:</strong> Non-coherent
                    frequency-to-voltage conversion via Phase-Difference dθ/dt, RF Differentiator +
                    Envelope Detector, or Quadrature Delay-Line multiplication.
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
