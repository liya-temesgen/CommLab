import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Sliders,
} from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { AdvancedSpectrumPanel } from '../components/compare/AdvancedSpectrumPanel';
import { BlockDiagramExplorer } from '../components/compare/BlockDiagramExplorer';
import {
  CompareAudioControls,
  CompareVideoControls,
  type AudioTransportSeekRequest,
  type AudioTransportSyncEvent,
  type CompareInputSource,
} from '../components/compare/CompareMediaControls';
import { FmEmphasisPanel } from '../components/compare/FmEmphasisPanel';
import { FullColorVideoLabPanel } from '../components/compare/FullColorVideoLabPanel';
import { AudioComparisonPlaybackPanel } from '../components/compare/MediaCompareViews';
import { PracticalExperimentsPanel } from '../components/compare/PracticalExperimentsPanel';
import { ReceiverStageInspector } from '../components/compare/ReceiverStageInspector';
import { ReportExportPanel } from '../components/compare/ReportExportPanel';
import { ControlSlider } from '../components/ControlSlider';
import { PlotlyChart } from '../components/PlotlyChart';
import {
  filterFramesInInterval,
  prepareAudioSegmentForComparison,
  prepareVideoScanlineSignal,
  reconstructVideoFrameAcrossSchemes,
  type CompareAudioChannelMode,
} from '../dsp/compareMedia';
import {
  computeSuperhetFrequencyPlan,
  createDefaultCompareSuperhetConfig,
  type CompareSuperhetConfig,
  type ReceiverArchitectureMode,
  type SuperhetTuningMode,
} from '../dsp/compareSuperhet';
import { exportComparisonCsv, generateComparisonPdfReport } from '../dsp/comparisonReport';
import type { FmDetectorType } from '../dsp/fm';
import {
  generateFullColorTestVideo,
  processFullColorVideoAcrossSchemes,
  type FullColorVideoMetadata,
  type FullColorVideoTransmissionResult,
  type VideoFpsOption,
  type VideoProcessingProgress,
  type VideoQualityPreset,
} from '../dsp/compareVideo';
import {
  generateSyntheticStereoTestAudio,
  type ExtractedVideoFrameData,
  type MultiChannelAudioData,
} from '../dsp/mediaInputs';
import {
  CUSTOM_MATH_PRESETS,
  runModulationComparison,
  SCHEME_META,
  type ComparisonCarrierConfig,
  type ComparisonChannelConfig,
  type ComparisonSchemeParams,
  type ExternalSharedMessageInput,
  type ModulationSchemeId,
  type SharedMessageConfig,
  type SharedMessageType,
} from '../dsp/modulationComparison';
import type { SsbGenerationMethod, SsbSideband } from '../dsp/ssbSc';
import { createWavBlobFromStereo } from '../dsp/webAudio';

const ALL_SCHEMES: ModulationSchemeId[] = ['am', 'dsb', 'ssb', 'fm', 'pm'];

const DEFAULT_MESSAGE_CONFIG: SharedMessageConfig = {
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

const DEFAULT_CARRIER: ComparisonCarrierConfig = {
  carrierAmplitude: 1.0,
  carrierFrequencyHz: 1000,
};

const DEFAULT_SCHEME_PARAMS: ComparisonSchemeParams = {
  am: { modulationIndex: 0.7, demodulator: 'auto' },
  dsb: { loPhaseErrorDeg: 0 },
  ssb: { sideband: 'USB', method: 'phase-shift' },
  fm: { kf: 120, detector: 'pll' },
  pm: { kp: 1.5, demodulator: 'pll' },
};

const DEFAULT_CHANNEL: ComparisonChannelConfig = {
  noiseEnabled: true,
  snrDb: 15,
  channelGain: 1.0,
  noiseSeed: 1337,
};

const MESSAGE_TYPE_OPTIONS: { id: SharedMessageType; label: string }[] = [
  { id: 'sinusoid', label: 'Sinusoidal' },
  { id: 'square', label: 'Square' },
  { id: 'triangle', label: 'Triangular' },
  { id: 'composite', label: 'Composite' },
  { id: 'custom', label: 'Custom Math' },
];

type ComparisonViewMode = 'side-by-side' | 'overlay';
type SpectrumScaleMode = 'linear' | 'db';
type WorkspaceTab =
  | 'overview'
  | 'block-diagram'
  | 'superhet-rx'
  | 'experiments'
  | 'spectrum'
  | 'emphasis'
  | 'report';

const WORKSPACE_TABS: { id: WorkspaceTab; label: string }[] = [
  { id: 'overview', label: 'Waveforms Overview' },
  { id: 'block-diagram', label: 'Block Diagram' },
  { id: 'superhet-rx', label: 'Receiver & Superhet' },
  { id: 'experiments', label: 'Experiments' },
  { id: 'spectrum', label: 'Spectrum & Bessel' },
  { id: 'emphasis', label: 'FM Pre/De-Emphasis' },
  { id: 'report', label: 'Report & Export' },
];

export function ExperimentComparisonLab() {
  const [messageConfig, setMessageConfig] = useState<SharedMessageConfig>(DEFAULT_MESSAGE_CONFIG);
  const [selectedSchemes, setSelectedSchemes] = useState<ModulationSchemeId[]>([
    'am',
    'dsb',
    'ssb',
    'fm',
    'pm',
  ]);
  const [carrier, setCarrier] = useState<ComparisonCarrierConfig>(DEFAULT_CARRIER);
  const [schemeParams, setSchemeParams] = useState<ComparisonSchemeParams>(DEFAULT_SCHEME_PARAMS);
  const [channel, setChannel] = useState<ComparisonChannelConfig>(DEFAULT_CHANNEL);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('overview');
  const [showRxImperfections, setShowRxImperfections] = useState<boolean>(false);
  const [viewMode, setViewMode] = useState<ComparisonViewMode>('side-by-side');
  const [rfZoomMs, setRfZoomMs] = useState<number>(45);
  const [spectrumScale, setSpectrumScale] = useState<SpectrumScaleMode>('linear');

  // --- Integrated Audio / Video Input Source State ---
  const [inputSource, setInputSource] = useState<CompareInputSource>('math');
  const [audioData, setAudioData] = useState<MultiChannelAudioData | null>(null);
  const [audioChannel, setAudioChannel] = useState<CompareAudioChannelMode>('stereo');
  const [audioStartSec, setAudioStartSec] = useState<number>(0.04);
  const [audioDurationSec, setAudioDurationSec] = useState<number>(0.3);
  const [audioBandwidthHz, setAudioBandwidthHz] = useState<number>(2200);
  const [audioSourceUrl, setAudioSourceUrl] = useState<string | null>(null);
  const [audioCarrierHz, setAudioCarrierHz] = useState<number>(10000);
  const [audioFmKf, setAudioFmKf] = useState<number>(1200);

  // --- Synchronized Audio Playback & Live Waveform Cursor ---
  const [audioActiveTrackId, setAudioActiveTrackId] = useState<string | null>(null);
  const [isAudioPlaying, setIsAudioPlaying] = useState<boolean>(false);
  const [audioCursorSec, setAudioCursorSec] = useState<number>(0);
  const [audioSeekRequest, setAudioSeekRequest] = useState<AudioTransportSeekRequest | null>(null);
  const seekNonceRef = useRef<number>(1);

  const [videoMeta, setVideoMeta] = useState<FullColorVideoMetadata | null>(null);
  const [videoFrames, setVideoFrames] = useState<ExtractedVideoFrameData[]>([]);
  const [videoObjectUrl, setVideoObjectUrl] = useState<string | null>(null);
  const [videoStartSec, setVideoStartSec] = useState<number>(0);
  const [videoDurationSec, setVideoDurationSec] = useState<number>(3.0);
  const [videoQualityPreset, setVideoQualityPreset] = useState<VideoQualityPreset>('balanced');
  const [videoFpsOption, setVideoFpsOption] = useState<VideoFpsOption>('original');
  const [selectedFrameIdx, setSelectedFrameIdx] = useState<number>(0);
  const [videoScanRow, setVideoScanRow] = useState<number>(27);
  const [videoScanBandwidthHz, setVideoScanBandwidthHz] = useState<number>(70);
  const [fullColorVideoResult, setFullColorVideoResult] =
    useState<FullColorVideoTransmissionResult | null>(null);
  const [videoTxProgress, setVideoTxProgress] = useState<VideoProcessingProgress | null>(null);
  const [videoTxError, setVideoTxError] = useState<string | null>(null);

  // --- Selectable Receiver Architecture (Direct vs Superheterodyne Front-End) ---
  const [receiverArchitecture, setReceiverArchitecture] =
    useState<ReceiverArchitectureMode>('direct');
  const [superhetConfig, setSuperhetConfig] = useState<CompareSuperhetConfig>(() =>
    createDefaultCompareSuperhetConfig(DEFAULT_CARRIER.carrierFrequencyHz, false)
  );

  const audioUrlRef = useRef<string | null>(null);
  const videoUrlRef = useRef<string | null>(null);

  useEffect(() => {
    audioUrlRef.current = audioSourceUrl;
  }, [audioSourceUrl]);

  useEffect(() => {
    videoUrlRef.current = videoObjectUrl;
  }, [videoObjectUrl]);

  useEffect(() => {
    return () => {
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current);
      if (videoUrlRef.current) URL.revokeObjectURL(videoUrlRef.current);
    };
  }, []);

  const handleAudioLoaded = (data: MultiChannelAudioData, url: string) => {
    if (audioUrlRef.current && audioUrlRef.current !== url) {
      URL.revokeObjectURL(audioUrlRef.current);
    }
    setAudioData(data);
    setAudioSourceUrl(url);
    setAudioStartSec(0);
    setAudioDurationSec(Math.max(0.05, Number(data.durationSec.toFixed(2))));
    setAudioChannel(data.channels > 1 ? 'stereo' : 'mono');
    setAudioActiveTrackId(null);
    setIsAudioPlaying(false);
    setAudioCursorSec(0);
  };

  const handleVideoLoaded = (
    meta: FullColorVideoMetadata,
    frames: ExtractedVideoFrameData[],
    objectUrl: string | null
  ) => {
    if (videoUrlRef.current && videoUrlRef.current !== objectUrl) {
      URL.revokeObjectURL(videoUrlRef.current);
    }
    setVideoMeta(meta);
    setVideoFrames(frames);
    setVideoObjectUrl(objectUrl);
    setVideoStartSec(0);
    setVideoDurationSec(Math.max(0.1, Number(meta.durationSec.toFixed(2))));
    setSelectedFrameIdx(0);
    setVideoScanRow(Math.floor(meta.extractHeight / 2));
  };

  const handleSwitchInputSource = (next: CompareInputSource) => {
    const prevWasAudio = inputSource === 'audio';
    const nextIsAudio = next === 'audio';
    setInputSource(next);
    if (prevWasAudio !== nextIsAudio) {
      setSuperhetConfig(
        createDefaultCompareSuperhetConfig(
          nextIsAudio ? audioCarrierHz : carrier.carrierFrequencyHz,
          nextIsAudio
        )
      );
    }
    if (next === 'audio' && !audioData) {
      const sample = generateSyntheticStereoTestAudio(44100, 2.0);
      const blob = createWavBlobFromStereo(sample.left, sample.right, sample.sampleRate);
      handleAudioLoaded(sample, URL.createObjectURL(blob));
    } else if (next === 'video' && videoFrames.length === 0) {
      const { metadata, frames } = generateFullColorTestVideo(
        videoQualityPreset,
        videoFpsOption,
        3.0
      );
      handleVideoLoaded(metadata, frames, null);
    }
  };

  const preparedAudioSegment = useMemo(() => {
    if (inputSource !== 'audio' || !audioData) return null;
    return prepareAudioSegmentForComparison(
      audioData,
      audioChannel,
      audioStartSec,
      audioDurationSec,
      audioBandwidthHz,
      12000
    );
  }, [inputSource, audioData, audioChannel, audioStartSec, audioDurationSec, audioBandwidthHz]);

  useEffect(() => {
    setAudioActiveTrackId(null);
    setIsAudioPlaying(false);
    setAudioCursorSec(0);
  }, [preparedAudioSegment, inputSource]);

  const handleAudioTransportEvent = useCallback((ev: AudioTransportSyncEvent) => {
    setAudioActiveTrackId(ev.trackId);
    setIsAudioPlaying(ev.isPlaying);
    setAudioCursorSec(ev.timeSec);
  }, []);

  const dispatchAudioCursorAction = useCallback(
    (action: 'seek' | 'toggle-play' | 'restart', timeSec: number) => {
      const targetId = audioActiveTrackId ?? 'orig';
      seekNonceRef.current += 1;
      setAudioActiveTrackId(targetId);
      setAudioSeekRequest({
        trackId: targetId,
        timeSec,
        action,
        nonce: seekNonceRef.current,
      });
    },
    [audioActiveTrackId]
  );

  const videoFramesInSegment = useMemo(() => {
    return filterFramesInInterval(videoFrames, videoStartSec, videoDurationSec);
  }, [videoFrames, videoStartSec, videoDurationSec]);

  useEffect(() => {
    if (videoFramesInSegment.length > 0 && selectedFrameIdx >= videoFramesInSegment.length) {
      setSelectedFrameIdx(0);
    }
  }, [videoFramesInSegment.length, selectedFrameIdx]);

  const activeVideoFrame = useMemo(() => {
    if (inputSource !== 'video' || videoFramesInSegment.length === 0) return null;
    return (
      videoFramesInSegment[
        Math.max(0, Math.min(videoFramesInSegment.length - 1, selectedFrameIdx))
      ] ?? null
    );
  }, [inputSource, videoFramesInSegment, selectedFrameIdx]);

  const externalMessage = useMemo<ExternalSharedMessageInput | null>(() => {
    if (inputSource === 'audio' && preparedAudioSegment) {
      return preparedAudioSegment;
    }
    if (inputSource === 'video' && activeVideoFrame) {
      return prepareVideoScanlineSignal(activeVideoFrame, videoScanRow, videoScanBandwidthHz);
    }
    return null;
  }, [inputSource, preparedAudioSegment, activeVideoFrame, videoScanRow, videoScanBandwidthHz]);

  const effectiveCarrier = useMemo<ComparisonCarrierConfig>(
    () =>
      inputSource === 'audio'
        ? { ...carrier, carrierFrequencyHz: audioCarrierHz }
        : carrier,
    [inputSource, carrier, audioCarrierHz]
  );

  const effectiveSchemeParams = useMemo<ComparisonSchemeParams>(
    () =>
      inputSource === 'audio'
        ? { ...schemeParams, fm: { ...schemeParams.fm, kf: audioFmKf } }
        : schemeParams,
    [inputSource, schemeParams, audioFmKf]
  );

  const liveSuperhetPlan = useMemo(
    () => computeSuperhetFrequencyPlan(effectiveCarrier.carrierFrequencyHz, superhetConfig),
    [effectiveCarrier.carrierFrequencyHz, superhetConfig]
  );

  const experiment = useMemo(
    () =>
      runModulationComparison({
        messageConfig,
        selectedSchemes,
        carrier: effectiveCarrier,
        schemeParams: effectiveSchemeParams,
        channel,
        externalMessage,
        longAudioData: inputSource === 'audio' ? preparedAudioSegment : null,
        includeFullRecovered: inputSource === 'audio',
        receiverArchitecture,
        superhetConfig,
      }),
    [
      messageConfig,
      selectedSchemes,
      effectiveCarrier,
      effectiveSchemeParams,
      channel,
      externalMessage,
      inputSource,
      preparedAudioSegment,
      receiverArchitecture,
      superhetConfig,
    ]
  );

  const videoFrameBundle = useMemo(() => {
    if (inputSource !== 'video' || !activeVideoFrame) return null;
    return reconstructVideoFrameAcrossSchemes(
      activeVideoFrame,
      videoScanRow,
      selectedSchemes,
      effectiveSchemeParams,
      channel
    );
  }, [inputSource, activeVideoFrame, videoScanRow, selectedSchemes, effectiveSchemeParams, channel]);

  // Full-color RGB transmission across ALL frames and ALL 5 modulation schemes (non-blocking chunked pipeline)
  useEffect(() => {
    if (inputSource !== 'video' || !videoMeta || videoFramesInSegment.length === 0) {
      setFullColorVideoResult(null);
      setVideoTxProgress(null);
      setVideoTxError(null);
      return;
    }

    const abortController = new AbortController();
    const totalDur = videoMeta.durationSec;
    const clampedEnd = Math.min(totalDur, videoStartSec + videoDurationSec);
    const spanSec = Math.max(0.05, clampedEnd - videoStartSec);
    const fps = videoMeta.extractedFps || videoFramesInSegment.length / spanSec;

    setVideoTxError(null);
    setVideoTxProgress({
      phase: 'transmitting',
      pct: 0,
      currentFrame: 0,
      totalFrames: videoFramesInSegment.length,
      detail: `Queued ${videoFramesInSegment.length} RGB frames across AM, DSB-SC, SSB-SC, FM & PM...`,
    });

    const timer = window.setTimeout(() => {
      void processFullColorVideoAcrossSchemes(
        videoFramesInSegment,
        fps,
        spanSec,
        effectiveSchemeParams,
        channel,
        {
          abortSignal: abortController.signal,
          onProgress: (prog) => {
            if (!abortController.signal.aborted) {
              setVideoTxProgress(prog);
            }
          },
        }
      )
        .then((res) => {
          if (abortController.signal.aborted) return;
          setFullColorVideoResult(res);
          setVideoTxProgress(null);
        })
        .catch((err) => {
          if (abortController.signal.aborted) return;
          if (err instanceof Error && err.message.includes('cancelled')) return;
          setVideoTxError(err instanceof Error ? err.message : 'Failed to process video frames.');
          setVideoTxProgress(null);
        });
    }, 120);

    return () => {
      window.clearTimeout(timer);
      abortController.abort();
    };
  }, [
    inputSource,
    videoMeta,
    videoFramesInSegment,
    videoStartSec,
    videoDurationSec,
    effectiveSchemeParams,
    channel,
  ]);

  const { sharedMessage, results, nyquistWarning } = experiment;
  const effectiveDurationSec = externalMessage ? externalMessage.durationSec : messageConfig.durationSec;
  const maxDurationMs = Math.max(20, Math.round(effectiveDurationSec * 1000));
  const effectiveZoomMs = Math.min(maxDurationMs, Math.max(4, rfZoomMs));

  const toggleScheme = (id: ModulationSchemeId) => {
    setSelectedSchemes((prev) => {
      if (prev.includes(id)) {
        if (prev.length === 1) return prev; // keep at least one scheme active
        return prev.filter((item) => item !== id);
      }
      return ALL_SCHEMES.filter((item) => item === id || prev.includes(item));
    });
  };

  const handleResetAll = () => {
    setInputSource('math');
    setMessageConfig(DEFAULT_MESSAGE_CONFIG);
    setSelectedSchemes(['am', 'dsb', 'ssb', 'fm', 'pm']);
    setCarrier(DEFAULT_CARRIER);
    setSchemeParams(DEFAULT_SCHEME_PARAMS);
    setChannel(DEFAULT_CHANNEL);
    setReceiverArchitecture('direct');
    setSuperhetConfig(createDefaultCompareSuperhetConfig(DEFAULT_CARRIER.carrierFrequencyHz, false));
    setRfZoomMs(45);
    setSpectrumScale('linear');
  };

  const applyPreset = (
    presetId: 'all5' | 'fm-gain' | 'am-overmod' | 'ssb-bw' | 'custom-math'
  ) => {
    setInputSource('math');
    if (presetId === 'all5') {
      handleResetAll();
    } else if (presetId === 'fm-gain') {
      setMessageConfig({ ...DEFAULT_MESSAGE_CONFIG, type: 'sinusoid', frequencyHz: 25 });
      setSelectedSchemes(['am', 'dsb', 'fm', 'pm']);
      setCarrier({ carrierAmplitude: 1.0, carrierFrequencyHz: 1000 });
      setSchemeParams({
        ...DEFAULT_SCHEME_PARAMS,
        am: { modulationIndex: 0.75, demodulator: 'auto' },
        fm: { kf: 180, detector: 'pll' },
        pm: { kp: 2.0, demodulator: 'pll' },
      });
      setChannel({ noiseEnabled: true, snrDb: 8, channelGain: 1.0, noiseSeed: 2025 });
    } else if (presetId === 'am-overmod') {
      setMessageConfig({ ...DEFAULT_MESSAGE_CONFIG, type: 'sinusoid', frequencyHz: 25 });
      setSelectedSchemes(['am', 'dsb']);
      setCarrier({ carrierAmplitude: 1.0, carrierFrequencyHz: 1000 });
      setSchemeParams({
        ...DEFAULT_SCHEME_PARAMS,
        am: { modulationIndex: 1.35, demodulator: 'auto' },
      });
      setChannel({ noiseEnabled: false, snrDb: 25, channelGain: 1.0, noiseSeed: 1337 });
    } else if (presetId === 'ssb-bw') {
      setMessageConfig({
        ...DEFAULT_MESSAGE_CONFIG,
        type: 'composite',
        amplitude: 1.0,
        frequencyHz: 25,
        comp2Amplitude: 0.65,
        comp2FrequencyHz: 70,
      });
      setSelectedSchemes(['dsb', 'ssb']);
      setCarrier({ carrierAmplitude: 1.0, carrierFrequencyHz: 1000 });
      setSchemeParams({
        ...DEFAULT_SCHEME_PARAMS,
        ssb: { sideband: 'USB', method: 'phase-shift' },
      });
      setChannel({ noiseEnabled: true, snrDb: 18, channelGain: 1.0, noiseSeed: 404 });
    } else if (presetId === 'custom-math') {
      setMessageConfig({
        ...DEFAULT_MESSAGE_CONFIG,
        type: 'custom',
        customExpression: CUSTOM_MATH_PRESETS[1].expression,
        customBandwidthHz: CUSTOM_MATH_PRESETS[1].bandwidthHz,
      });
      setSelectedSchemes(['am', 'dsb', 'ssb', 'fm', 'pm']);
      setCarrier({ carrierAmplitude: 1.0, carrierFrequencyHz: 1100 });
      setSchemeParams({
        ...DEFAULT_SCHEME_PARAMS,
        fm: { kf: 120, detector: 'pll' },
      });
      setChannel({ noiseEnabled: true, snrDb: 16, channelGain: 1.0, noiseSeed: 777 });
    }
  };

  // --- Original Message Charts ---
  const messageTimeData = useMemo<Data[]>(() => {
    const vals = sharedMessage.tMs.map((_, idx) => {
      const n = Math.min(
        sharedMessage.samples.length - 1,
        Math.round((idx / Math.max(1, sharedMessage.tMs.length - 1)) * (sharedMessage.samples.length - 1))
      );
      return sharedMessage.samples[n];
    });
    return [
      {
        x: sharedMessage.tMs,
        y: vals,
        type: 'scatter',
        mode: 'lines',
        name: 'm(t)',
        line: { color: '#0f172a', width: 2 },
      },
    ];
  }, [sharedMessage]);

  const messageSpecData = useMemo<Data[]>(() => {
    const maxFreq = Math.max(160, sharedMessage.bandwidthHz * 2.5);
    const x: number[] = [];
    const y: number[] = [];
    for (let i = 0; i < sharedMessage.spectrum.freqsSingle.length; i++) {
      const f = sharedMessage.spectrum.freqsSingle[i];
      if (f > maxFreq) break;
      x.push(f);
      y.push(
        spectrumScale === 'db'
          ? sharedMessage.spectrum.dbSingle[i]
          : sharedMessage.spectrum.ampSingle[i]
      );
    }
    return [
      {
        x,
        y,
        type: 'scatter',
        mode: 'lines',
        name: '|M(f)|',
        fill: spectrumScale === 'linear' ? 'tozeroy' : 'none',
        fillcolor: 'rgba(37, 99, 235, 0.08)',
        line: { color: '#2563eb', width: 1.8 },
      },
    ];
  }, [sharedMessage, spectrumScale]);

  // --- Overlay Charts (when viewMode === 'overlay') ---
  const overlayModData = useMemo<Data[]>(() => {
    return results.map((res) => {
      const endIdx = res.tMs.findIndex((ms) => ms > effectiveZoomMs);
      const sliceEnd = endIdx === -1 ? res.tMs.length : endIdx;
      return {
        x: res.tMs.slice(0, sliceEnd),
        y: res.modulated.slice(0, sliceEnd),
        type: 'scatter',
        mode: 'lines',
        name: res.shortName,
        line: { color: res.color, width: 1.4 },
      };
    });
  }, [results, effectiveZoomMs]);

  const overlayRxData = useMemo<Data[]>(() => {
    return results.map((res) => {
      const endIdx = res.tMs.findIndex((ms) => ms > effectiveZoomMs);
      const sliceEnd = endIdx === -1 ? res.tMs.length : endIdx;
      return {
        x: res.tMs.slice(0, sliceEnd),
        y: res.received.slice(0, sliceEnd),
        type: 'scatter',
        mode: 'lines',
        name: `${res.shortName} r(t)`,
        line: { color: res.color, width: 1.25 },
      };
    });
  }, [results, effectiveZoomMs]);

  const overlayRecData = useMemo<Data[]>(() => {
    const traces: Data[] = [];
    if (results.length > 0) {
      const first = results[0];
      traces.push({
        x: first.fullTMs ?? first.tMs,
        y: first.fullReference ?? first.referenceMessage,
        type: 'scatter',
        mode: 'lines',
        name: 'Original m(t)',
        line: { color: '#0f172a', width: 2.2, dash: 'dash' },
      });
    }
    for (const res of results) {
      traces.push({
        x: res.fullTMs ?? res.tMs,
        y: res.fullRecovered ?? res.recovered,
        type: 'scatter',
        mode: 'lines',
        name: `${res.shortName} m̂(t)`,
        line: { color: res.color, width: 1.6 },
      });
    }
    return traces;
  }, [results]);

  const overlayErrorData = useMemo<Data[]>(() => {
    return results.map((res) => ({
      x: res.fullTMs ?? res.tMs,
      y: res.fullError ?? res.error,
      type: 'scatter',
      mode: 'lines',
      name: `${res.shortName} e(t)`,
      line: { color: res.color, width: 1.3 },
    }));
  }, [results]);

  const overlaySpectrumData = useMemo<Data[]>(() => {
    const maxSpan = Math.max(
      260,
      ...results.map((r) => Math.max(r.metrics.theoreticalBandwidthHz * 0.9, 200))
    );
    const fMin = Math.max(0, effectiveCarrier.carrierFrequencyHz - maxSpan);
    const fMax = effectiveCarrier.carrierFrequencyHz + maxSpan;

    return results.map((res) => {
      const x: number[] = [];
      const y: number[] = [];
      const spec = res.spectrumMod;
      for (let i = 0; i < spec.freqsSingle.length; i++) {
        const f = spec.freqsSingle[i];
        if (f < fMin) continue;
        if (f > fMax) break;
        x.push(f);
        y.push(spectrumScale === 'db' ? spec.dbSingle[i] : spec.ampSingle[i]);
      }
      return {
        x,
        y,
        type: 'scatter',
        mode: 'lines',
        name: res.shortName,
        line: { color: res.color, width: 1.6 },
      };
    });
  }, [results, effectiveCarrier.carrierFrequencyHz, spectrumScale]);

  // --- Summary Highlights & Comparison Bar Charts ---
  const summaryStats = useMemo(() => {
    if (results.length === 0) return null;
    const bestSnr = results.reduce((a, b) =>
      b.metrics.outputSnrDb > a.metrics.outputSnrDb ? b : a
    );
    const bestCorr = results.reduce((a, b) =>
      b.metrics.correlation > a.metrics.correlation ? b : a
    );
    const minBw = results.reduce((a, b) =>
      b.metrics.theoreticalBandwidthHz < a.metrics.theoreticalBandwidthHz ? b : a
    );
    const minPower = results.reduce((a, b) =>
      b.metrics.transmittedPowerW < a.metrics.transmittedPowerW ? b : a
    );
    return { bestSnr, bestCorr, minBw, minPower };
  }, [results]);

  const snrRmseBarData = useMemo<Data[]>(() => {
    const names = results.map((r) => r.shortName);
    return [
      {
        x: names,
        y: results.map((r) => Number(r.metrics.outputSnrDb.toFixed(2))),
        name: 'Output SNR (dB)',
        type: 'bar',
        marker: { color: results.map((r) => r.color) },
        yaxis: 'y',
      },
      {
        x: names,
        y: results.map((r) => Number(r.metrics.rmse.toFixed(4))),
        name: 'RMSE (V)',
        type: 'scatter',
        mode: 'lines+markers',
        marker: { color: '#0f172a', size: 8 },
        line: { color: '#0f172a', width: 1.8, dash: 'dot' },
        yaxis: 'y2',
      },
    ];
  }, [results]);

  const bwPowerBarData = useMemo<Data[]>(() => {
    const names = results.map((r) => r.shortName);
    return [
      {
        x: names,
        y: results.map((r) => Number(r.metrics.theoreticalBandwidthHz.toFixed(1))),
        name: 'Theory BW (Hz)',
        type: 'bar',
        marker: { color: results.map((r) => r.color), opacity: 0.85 },
        yaxis: 'y',
      },
      {
        x: names,
        y: results.map((r) => Number(r.metrics.transmittedPowerW.toFixed(3))),
        name: 'TX Power (W)',
        type: 'scatter',
        mode: 'lines+markers',
        marker: { color: '#334155', size: 8 },
        line: { color: '#334155', width: 1.8 },
        yaxis: 'y2',
      },
    ];
  }, [results]);

  const audioSegmentDurationSec = preparedAudioSegment?.durationSec ?? effectiveDurationSec;
  const audioCursorMs =
    inputSource === 'audio' && preparedAudioSegment
      ? Math.max(0, Math.min(audioSegmentDurationSec * 1000, audioCursorSec * 1000))
      : null;

  const audioCursorShapes = useMemo(() => {
    if (audioCursorMs === null) return undefined;
    return [
      {
        type: 'line' as const,
        x0: audioCursorMs,
        x1: audioCursorMs,
        y0: 0,
        y1: 1,
        yref: 'paper' as const,
        line: { color: '#e11d48', width: 2, dash: 'dot' as const },
      },
    ];
  }, [audioCursorMs]);

  const baseMessageLayout: Partial<Layout> = {
    title: { text: 'Original Message m(t) — Time Domain' },
    xaxis: { title: { text: 'Time (ms)' } },
    yaxis: { title: { text: 'Amplitude (V)' } },
    shapes: audioCursorShapes,
    uirevision: 'compare-audio-cursor',
    margin: { l: 56, r: 18, t: 40, b: 44 },
  };

  const baseSpecLayout: Partial<Layout> = {
    title: { text: `Message Spectrum |M(f)| (${spectrumScale === 'db' ? 'dB' : 'V'})` },
    xaxis: { title: { text: 'Frequency (Hz)' } },
    yaxis: { title: { text: spectrumScale === 'db' ? 'Magnitude (dB)' : 'Magnitude (V)' } },
    margin: { l: 56, r: 18, t: 40, b: 44 },
  };

  return (
    <div className="space-y-6">
      {/* Lab Header & Presets */}
      <section className="rounded-lg border border-slate-200 bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="text-xs font-medium text-slate-500">
              End-to-End Analog Communication Systems Experiment · Single Continuous Workspace
            </div>
            <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              End-to-End Modulation &amp; Performance Comparison Lab
            </h1>
            <p className="max-w-3xl text-xs leading-relaxed text-slate-600">
              Configure one shared message signal, modulate it simultaneously across Conventional AM,
              DSB-SC, SSB-SC, FM, and PM, pass all waveforms through identical AWGN channel conditions,
              demodulate automatically at each receiver, and compare quantitative fidelity, bandwidth,
              and power side by side.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => applyPreset('all5')}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              All 5 at 15 dB
            </button>
            <button
              type="button"
              onClick={() => applyPreset('fm-gain')}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              FM Wideband Gain
            </button>
            <button
              type="button"
              onClick={() => applyPreset('am-overmod')}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              AM Over-Modulation
            </button>
            <button
              type="button"
              onClick={() => applyPreset('ssb-bw')}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              SSB vs DSB BW
            </button>
            <button
              type="button"
              onClick={() => applyPreset('custom-math')}
              className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              Custom Math Signal
            </button>
            <button
              type="button"
              onClick={() =>
                exportComparisonCsv(experiment, {
                  messageConfig,
                  carrier: effectiveCarrier,
                  schemeParams: effectiveSchemeParams,
                  channel,
                })
              }
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
              CSV
            </button>
            <button
              type="button"
              onClick={() =>
                generateComparisonPdfReport(experiment, {
                  messageConfig,
                  carrier: effectiveCarrier,
                  schemeParams: effectiveSchemeParams,
                  channel,
                })
              }
              className="inline-flex items-center gap-1 rounded border border-blue-600 bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              PDF Report
            </button>
            <button
              type="button"
              onClick={handleResetAll}
              className="inline-flex items-center gap-1.5 rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>
        </div>

        {/* Continuous 5-Stage Experiment Pipeline Strip */}
        <div className="mt-4 grid grid-cols-1 gap-2 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded border border-slate-200 bg-slate-50/70 px-3 py-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              1. Message m(t)
            </div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums truncate">
              {inputSource === 'audio'
                ? 'Audio Input'
                : inputSource === 'video'
                  ? 'Video Frame'
                  : MESSAGE_TYPE_OPTIONS.find((o) => o.id === messageConfig.type)?.label}{' '}
              · W = {sharedMessage.bandwidthHz.toFixed(0)} Hz
            </div>
          </div>

          <div className="rounded border border-slate-200 bg-slate-50/70 px-3 py-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              2. Modulators
            </div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums truncate">
              {results.map((r) => r.id.toUpperCase()).join(' · ')} ({results.length})
            </div>
          </div>

          <div className="rounded border border-slate-200 bg-slate-50/70 px-3 py-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              3. AWGN Channel
            </div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums truncate">
              {channel.noiseEnabled ? `SNR ${channel.snrDb.toFixed(1)} dB` : 'Noise Off (Clean)'} · g ={' '}
              {channel.channelGain.toFixed(2)}
            </div>
          </div>

          <div className="rounded border border-slate-200 bg-slate-50/70 px-3 py-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              4. Receiver Architecture
            </div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums truncate">
              {receiverArchitecture === 'superheterodyne'
                ? `Superhet (f_IF=${liveSuperhetPlan.ifActualFreqHz.toFixed(0)} Hz)`
                : `Direct (${results.length} Matched Demod)`}
            </div>
          </div>

          <div className="rounded border border-slate-200 bg-slate-50/70 px-3 py-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              5. Best Output SNR
            </div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-emerald-700 tabular-nums truncate">
              {summaryStats
                ? `${summaryStats.bestSnr.shortName}: ${summaryStats.bestSnr.metrics.outputSnrDb.toFixed(1)} dB`
                : '—'}
            </div>
          </div>
        </div>
      </section>

      {/* Main Two-Column Continuous Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
        {/* LEFT: Unified Control Deck */}
        <aside className="space-y-4 lg:col-span-4">
          {/* Control Block 1: Message Signal */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <div className="flex items-center gap-2">
                <Sliders className="h-4 w-4 text-blue-600" />
                <h2 className="text-sm font-semibold text-slate-900">1. Message Signal m(t)</h2>
              </div>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                fs = {(sharedMessage.fs / 1000).toFixed(0)} kHz
              </span>
            </div>

            {/* Message Input Source Selector */}
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'math', label: 'Math Signals' },
                  { id: 'audio', label: 'Audio Input' },
                  { id: 'video', label: 'Video Input' },
                ] as { id: CompareInputSource; label: string }[]
              ).map((srcOpt) => {
                const active = inputSource === srcOpt.id;
                return (
                  <button
                    key={srcOpt.id}
                    type="button"
                    onClick={() => handleSwitchInputSource(srcOpt.id)}
                    className={`rounded border px-2 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      active
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {srcOpt.label}
                  </button>
                );
              })}
            </div>

            {inputSource === 'audio' && (
              <CompareAudioControls
                audioData={audioData}
                audioChannel={audioChannel}
                audioStartSec={audioStartSec}
                audioDurationSec={audioDurationSec}
                audioBandwidthHz={audioBandwidthHz}
                audioSourceUrl={audioSourceUrl}
                activeTrackId={audioActiveTrackId}
                isAnyAudioPlaying={isAudioPlaying}
                seekRequest={audioSeekRequest}
                onAudioLoaded={handleAudioLoaded}
                onChannelChange={setAudioChannel}
                onStartChange={setAudioStartSec}
                onDurationChange={setAudioDurationSec}
                onBandwidthChange={setAudioBandwidthHz}
                onTransportEvent={handleAudioTransportEvent}
              />
            )}

            {inputSource === 'video' && (
              <CompareVideoControls
                metadata={videoMeta}
                frames={videoFramesInSegment}
                totalExtractedFrames={videoFrames.length}
                selectedFrameIdx={selectedFrameIdx}
                videoObjectUrl={videoObjectUrl}
                videoStartSec={videoStartSec}
                videoDurationSec={videoDurationSec}
                qualityPreset={videoQualityPreset}
                fpsOption={videoFpsOption}
                scanRow={videoScanRow}
                scanBandwidthHz={videoScanBandwidthHz}
                onVideoLoaded={handleVideoLoaded}
                onQualityPresetChange={setVideoQualityPreset}
                onFpsOptionChange={setVideoFpsOption}
                onFrameIndexChange={setSelectedFrameIdx}
                onVideoStartChange={setVideoStartSec}
                onVideoDurationChange={setVideoDurationSec}
                onScanRowChange={setVideoScanRow}
                onScanBandwidthChange={setVideoScanBandwidthHz}
              />
            )}

            {inputSource === 'math' && (
              <>
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-5 lg:grid-cols-3">
                  {MESSAGE_TYPE_OPTIONS.map((opt) => {
                    const active = messageConfig.type === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setMessageConfig((prev) => ({ ...prev, type: opt.id }))}
                        className={`rounded border px-2 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                          active
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </>
            )}

            <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-800 break-all">
              {sharedMessage.equationText}
            </div>

            {inputSource === 'math' && (
              <>

            {messageConfig.type === 'custom' && (
              <div className="space-y-3 rounded border border-slate-200 bg-slate-50/70 p-3">
                <div className="space-y-1">
                  <label
                    htmlFor="custom-math-expr"
                    className="block text-xs font-medium text-slate-700"
                  >
                    Mathematical Formula m(t)
                  </label>
                  <input
                    id="custom-math-expr"
                    type="text"
                    value={messageConfig.customExpression}
                    onChange={(e) =>
                      setMessageConfig((prev) => ({ ...prev, customExpression: e.target.value }))
                    }
                    placeholder="Am * cos(2 * pi * fm * t)"
                    className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                  <div className="text-[11px] text-slate-500">
                    Variables: <span className="font-mono">t, Am, fm, pi, e</span> · Functions:{' '}
                    <span className="font-mono">sin, cos, exp, sinc, tri, saw, rect, step, abs</span>
                  </div>
                </div>

                {sharedMessage.parseError && (
                  <div className="rounded border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-xs text-rose-800">
                    Formula error: {sharedMessage.parseError} (falling back to cosine)
                  </div>
                )}

                <div className="space-y-1">
                  <div className="text-[11px] font-medium text-slate-600">Formula Presets</div>
                  <div className="flex flex-wrap gap-1.5">
                    {CUSTOM_MATH_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          setMessageConfig((prev) => ({
                            ...prev,
                            customExpression: preset.expression,
                            customBandwidthHz: preset.bandwidthHz,
                          }))
                        }
                        className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <ControlSlider
                  label="Assumed Signal Bandwidth W"
                  value={messageConfig.customBandwidthHz}
                  min={15}
                  max={160}
                  step={5}
                  unit="Hz"
                  decimals={0}
                  onChange={(v) =>
                    setMessageConfig((prev) => ({ ...prev, customBandwidthHz: v }))
                  }
                />
              </div>
            )}

            <ControlSlider
              label="Message Amplitude Am"
              value={messageConfig.amplitude}
              min={0.2}
              max={2.5}
              step={0.05}
              unit="V"
              decimals={2}
              onChange={(v) => setMessageConfig((prev) => ({ ...prev, amplitude: v }))}
            />

            <ControlSlider
              label="Baseband Frequency fm"
              value={messageConfig.frequencyHz}
              min={10}
              max={80}
              step={1}
              unit="Hz"
              decimals={0}
              onChange={(v) => setMessageConfig((prev) => ({ ...prev, frequencyHz: v }))}
            />

            {messageConfig.type !== 'custom' && (
              <ControlSlider
                label="Message Phase φm"
                value={messageConfig.phaseDeg}
                min={-180}
                max={180}
                step={5}
                unit="°"
                decimals={0}
                onChange={(v) => setMessageConfig((prev) => ({ ...prev, phaseDeg: v }))}
              />
            )}

            {messageConfig.type === 'composite' && (
              <div className="space-y-3 border-t border-slate-100 pt-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Second Composite Tone
                </div>
                <ControlSlider
                  label="Tone 2 Amplitude"
                  value={messageConfig.comp2Amplitude}
                  min={0.1}
                  max={2.0}
                  step={0.05}
                  unit="V"
                  decimals={2}
                  onChange={(v) =>
                    setMessageConfig((prev) => ({ ...prev, comp2Amplitude: v }))
                  }
                />
                <ControlSlider
                  label="Tone 2 Frequency"
                  value={messageConfig.comp2FrequencyHz}
                  min={15}
                  max={120}
                  step={1}
                  unit="Hz"
                  decimals={0}
                  onChange={(v) =>
                    setMessageConfig((prev) => ({ ...prev, comp2FrequencyHz: v }))
                  }
                />
                <ControlSlider
                  label="Tone 2 Phase"
                  value={messageConfig.comp2PhaseDeg}
                  min={-180}
                  max={180}
                  step={5}
                  unit="°"
                  decimals={0}
                  onChange={(v) => setMessageConfig((prev) => ({ ...prev, comp2PhaseDeg: v }))}
                />
              </div>
            )}

            <ControlSlider
              label="Observation Window T"
              value={messageConfig.durationSec}
              min={0.08}
              max={0.24}
              step={0.02}
              unit="s"
              decimals={2}
              onChange={(v) => setMessageConfig((prev) => ({ ...prev, durationSec: v }))}
            />
              </>
            )}

            {sharedMessage.dcRemovedV !== 0 && (
              <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-900">
                DC offset ({sharedMessage.dcRemovedV.toFixed(3)} V) was removed for AC-coupled
                modulation comparison.
              </div>
            )}
          </div>

          {/* Control Block 2: Modulation Selection & Shared Carrier */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h2 className="text-sm font-semibold text-slate-900">2. Modulation &amp; Carrier</h2>
              <div className="flex items-center gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSelectedSchemes(ALL_SCHEMES)}
                  className="font-medium text-blue-700 hover:underline"
                >
                  All 5
                </button>
                <span className="text-slate-300">|</span>
                <button
                  type="button"
                  onClick={() => setSelectedSchemes(['am', 'ssb', 'fm'])}
                  className="font-medium text-blue-700 hover:underline"
                >
                  AM / SSB / FM
                </button>
              </div>
            </div>

            {inputSource === 'audio' ? (
              <ControlSlider
                label="Audio Carrier Frequency fc"
                value={audioCarrierHz}
                min={6000}
                max={20000}
                step={500}
                unit="Hz"
                decimals={0}
                onChange={setAudioCarrierHz}
              />
            ) : (
              <ControlSlider
                label="Carrier Frequency fc"
                value={carrier.carrierFrequencyHz}
                min={500}
                max={2000}
                step={50}
                unit="Hz"
                decimals={0}
                onChange={(v) => setCarrier((prev) => ({ ...prev, carrierFrequencyHz: v }))}
              />
            )}

            <ControlSlider
              label="Carrier Amplitude Ac"
              value={carrier.carrierAmplitude}
              min={0.5}
              max={3.0}
              step={0.1}
              unit="V"
              decimals={1}
              onChange={(v) => setCarrier((prev) => ({ ...prev, carrierAmplitude: v }))}
            />

            <div className="space-y-2 border-t border-slate-100 pt-3">
              <div className="text-xs font-medium text-slate-700">
                Select One or More Modulation Techniques
              </div>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 lg:grid-cols-1">
                {ALL_SCHEMES.map((id) => {
                  const meta = SCHEME_META[id];
                  const active = selectedSchemes.includes(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => toggleScheme(id)}
                      className={`flex items-center justify-between rounded border px-3 py-2 text-left text-xs transition-colors ${
                        active
                          ? 'border-slate-800 bg-slate-900 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      <span className="flex items-center gap-2 font-medium">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: meta.color }}
                        />
                        {meta.shortName}
                      </span>
                      <span className="font-mono text-[11px] opacity-80">
                        {active ? 'Active' : 'Off'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Per-selected scheme parameters */}
            <div className="space-y-3 border-t border-slate-100 pt-3">
              {selectedSchemes.includes('am') && (
                <div className="space-y-2 rounded border border-slate-200 bg-slate-50/70 p-3">
                  <div className="text-xs font-semibold text-slate-800">
                    Conventional AM Parameters
                  </div>
                  <ControlSlider
                    label="Modulation Index μ"
                    value={schemeParams.am.modulationIndex}
                    min={0.2}
                    max={1.5}
                    step={0.05}
                    unit=""
                    decimals={2}
                    onChange={(v) =>
                      setSchemeParams((prev) => ({
                        ...prev,
                        am: { ...prev.am, modulationIndex: v },
                      }))
                    }
                  />
                  <div className="flex items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] font-medium text-slate-600">AM Receiver</span>
                    <div className="flex gap-1">
                      {(['auto', 'coherent'] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          onClick={() =>
                            setSchemeParams((prev) => ({
                              ...prev,
                              am: { ...prev.am, demodulator: mode },
                            }))
                          }
                          className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                            schemeParams.am.demodulator === mode
                              ? 'border-blue-600 bg-blue-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          {mode === 'auto' ? 'Auto (Envelope)' : 'Coherent'}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {selectedSchemes.includes('dsb') && (
                <div className="space-y-2 rounded border border-slate-200 bg-slate-50/70 p-3">
                  <div className="text-xs font-semibold text-slate-800">DSB-SC Parameters</div>
                  <ControlSlider
                    label="Receiver LO Phase Error Δφ"
                    value={schemeParams.dsb.loPhaseErrorDeg}
                    min={-60}
                    max={60}
                    step={5}
                    unit="°"
                    decimals={0}
                    onChange={(v) =>
                      setSchemeParams((prev) => ({
                        ...prev,
                        dsb: { ...prev.dsb, loPhaseErrorDeg: v },
                      }))
                    }
                  />
                </div>
              )}

              {selectedSchemes.includes('ssb') && (
                <div className="space-y-2 rounded border border-slate-200 bg-slate-50/70 p-3">
                  <div className="text-xs font-semibold text-slate-800">SSB-SC Parameters</div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-600">Sideband</span>
                    <div className="flex gap-1">
                      {(['USB', 'LSB'] as SsbSideband[]).map((sb) => (
                        <button
                          key={sb}
                          type="button"
                          onClick={() =>
                            setSchemeParams((prev) => ({
                              ...prev,
                              ssb: { ...prev.ssb, sideband: sb },
                            }))
                          }
                          className={`rounded border px-2.5 py-0.5 text-[11px] font-medium ${
                            schemeParams.ssb.sideband === sb
                              ? 'border-teal-600 bg-teal-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          {sb}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-600">TX Method</span>
                    <div className="flex gap-1">
                      {(
                        [
                          { id: 'phase-shift', label: 'Hilbert' },
                          { id: 'filter', label: 'BPF Filter' },
                        ] as { id: SsbGenerationMethod; label: string }[]
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() =>
                            setSchemeParams((prev) => ({
                              ...prev,
                              ssb: { ...prev.ssb, method: m.id },
                            }))
                          }
                          className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                            schemeParams.ssb.method === m.id
                              ? 'border-teal-600 bg-teal-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {selectedSchemes.includes('fm') && (
                <div className="space-y-2 rounded border border-slate-200 bg-slate-50/70 p-3">
                  <div className="text-xs font-semibold text-slate-800">FM Parameters</div>
                  {inputSource === 'audio' ? (
                    <ControlSlider
                      label="Audio Freq Sensitivity kf"
                      value={audioFmKf}
                      min={200}
                      max={4000}
                      step={100}
                      unit="Hz/V"
                      decimals={0}
                      onChange={setAudioFmKf}
                    />
                  ) : (
                    <ControlSlider
                      label="Freq Sensitivity kf"
                      value={schemeParams.fm.kf}
                      min={20}
                      max={260}
                      step={10}
                      unit="Hz/V"
                      decimals={0}
                      onChange={(v) =>
                        setSchemeParams((prev) => ({ ...prev, fm: { ...prev.fm, kf: v } }))
                      }
                    />
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-600">FM Detector</span>
                    <select
                      aria-label="FM detector method"
                      value={schemeParams.fm.detector}
                      onChange={(e) =>
                        setSchemeParams((prev) => ({
                          ...prev,
                          fm: { ...prev.fm, detector: e.target.value as FmDetectorType },
                        }))
                      }
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800"
                    >
                      <option value="pll">PLL (Auto Recommended)</option>
                      <option value="balanced">Balanced Discriminator</option>
                      <option value="quadrature">Quadrature Detector</option>
                      <option value="slope">Slope Detector</option>
                    </select>
                  </div>
                </div>
              )}

              {selectedSchemes.includes('pm') && (
                <div className="space-y-2 rounded border border-slate-200 bg-slate-50/70 p-3">
                  <div className="text-xs font-semibold text-slate-800">PM Parameters</div>
                  <ControlSlider
                    label="Phase Sensitivity kp"
                    value={schemeParams.pm.kp}
                    min={0.2}
                    max={3.5}
                    step={0.1}
                    unit="rad/V"
                    decimals={1}
                    onChange={(v) =>
                      setSchemeParams((prev) => ({ ...prev, pm: { ...prev.pm, kp: v } }))
                    }
                  />
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-600">PM Receiver</span>
                    <div className="flex gap-1">
                      {(
                        [
                          { id: 'pll', label: 'Type-2 PLL' },
                          { id: 'freq-int', label: 'Freq + Int' },
                        ] as const
                      ).map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() =>
                            setSchemeParams((prev) => ({
                              ...prev,
                              pm: { ...prev.pm, demodulator: d.id },
                            }))
                          }
                          className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                            schemeParams.pm.demodulator === d.id
                              ? 'border-amber-600 bg-amber-600 text-white'
                              : 'border-slate-200 bg-white text-slate-700'
                          }`}
                        >
                          {d.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
              {/* Collapsible Receiver Imperfections & FM Emphasis Controls */}
              <div className="border-t border-slate-100 pt-2">
                <button
                  type="button"
                  onClick={() => setShowRxImperfections((s) => !s)}
                  className="flex w-full items-center justify-between rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                >
                  <span>Receiver Imperfections &amp; FM Emphasis</span>
                  {showRxImperfections ? (
                    <ChevronUp className="h-3.5 w-3.5 text-slate-500" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                  )}
                </button>

                {showRxImperfections && (
                  <div className="mt-2.5 space-y-3 rounded border border-slate-200 bg-slate-50/70 p-3">
                    {selectedSchemes.includes('am') && (
                      <div className="space-y-2 border-b border-slate-200/80 pb-2.5">
                        <div className="text-[11px] font-semibold text-blue-800">
                          AM Envelope RC &amp; Coherent Errors
                        </div>
                        <label className="flex items-center justify-between text-[11px] font-medium text-slate-700 cursor-pointer">
                          <span>Auto RC τ</span>
                          <input
                            type="checkbox"
                            checked={schemeParams.am.envelopeTauAuto !== false}
                            onChange={(e) =>
                              setSchemeParams((prev) => ({
                                ...prev,
                                am: {
                                  ...prev.am,
                                  envelopeTauAuto: e.target.checked,
                                  envelopeTauMs: prev.am.envelopeTauMs ?? 3.2,
                                },
                              }))
                            }
                            className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                          />
                        </label>
                        <ControlSlider
                          label="Manual Envelope RC τ"
                          value={schemeParams.am.envelopeTauMs ?? 3.2}
                          min={0.2}
                          max={25}
                          step={0.2}
                          unit="ms"
                          decimals={1}
                          disabled={schemeParams.am.envelopeTauAuto !== false}
                          onChange={(v) =>
                            setSchemeParams((prev) => ({
                              ...prev,
                              am: { ...prev.am, envelopeTauMs: v },
                            }))
                          }
                        />
                        {schemeParams.am.demodulator === 'coherent' && (
                          <ControlSlider
                            label="AM Coherent LO Δφ"
                            value={schemeParams.am.loPhaseErrorDeg ?? 0}
                            min={-90}
                            max={90}
                            step={5}
                            unit="°"
                            decimals={0}
                            onChange={(v) =>
                              setSchemeParams((prev) => ({
                                ...prev,
                                am: { ...prev.am, loPhaseErrorDeg: v },
                              }))
                            }
                          />
                        )}
                      </div>
                    )}

                    {selectedSchemes.includes('dsb') && (
                      <div className="space-y-2 border-b border-slate-200/80 pb-2.5">
                        <div className="text-[11px] font-semibold text-violet-800">
                          DSB-SC LO Frequency Drift
                        </div>
                        <ControlSlider
                          label="DSB LO Freq Offset Δf"
                          value={schemeParams.dsb.loFreqOffsetHz ?? 0}
                          min={-20}
                          max={20}
                          step={0.5}
                          unit="Hz"
                          decimals={1}
                          onChange={(v) =>
                            setSchemeParams((prev) => ({
                              ...prev,
                              dsb: { ...prev.dsb, loFreqOffsetHz: v },
                            }))
                          }
                        />
                      </div>
                    )}

                    {selectedSchemes.includes('ssb') && (
                      <div className="space-y-2 border-b border-slate-200/80 pb-2.5">
                        <div className="text-[11px] font-semibold text-teal-800">
                          SSB-SC LO Sync Errors
                        </div>
                        <ControlSlider
                          label="SSB LO Phase Error Δφ"
                          value={schemeParams.ssb.loPhaseErrorDeg ?? 0}
                          min={-90}
                          max={90}
                          step={5}
                          unit="°"
                          decimals={0}
                          onChange={(v) =>
                            setSchemeParams((prev) => ({
                              ...prev,
                              ssb: { ...prev.ssb, loPhaseErrorDeg: v },
                            }))
                          }
                        />
                        <ControlSlider
                          label="SSB LO Freq Offset Δf"
                          value={schemeParams.ssb.loFreqOffsetHz ?? 0}
                          min={-20}
                          max={20}
                          step={0.5}
                          unit="Hz"
                          decimals={1}
                          onChange={(v) =>
                            setSchemeParams((prev) => ({
                              ...prev,
                              ssb: { ...prev.ssb, loFreqOffsetHz: v },
                            }))
                          }
                        />
                      </div>
                    )}

                    {selectedSchemes.includes('fm') && (
                      <div className="space-y-2 border-b border-slate-200/80 pb-2.5">
                        <div className="text-[11px] font-semibold text-emerald-800">
                          FM PLL &amp; Emphasis
                        </div>
                        <label className="flex items-center justify-between text-[11px] font-medium text-slate-700 cursor-pointer">
                          <span>RF Amplitude Limiter</span>
                          <input
                            type="checkbox"
                            checked={schemeParams.fm.limiterEnabled !== false}
                            onChange={(e) =>
                              setSchemeParams((prev) => ({
                                ...prev,
                                fm: { ...prev.fm, limiterEnabled: e.target.checked },
                              }))
                            }
                            className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                          />
                        </label>
                        <label className="flex items-center justify-between text-[11px] font-medium text-slate-700 cursor-pointer">
                          <span>Auto PLL Loop BW</span>
                          <input
                            type="checkbox"
                            checked={schemeParams.fm.pllBandwidthAuto !== false}
                            onChange={(e) =>
                              setSchemeParams((prev) => ({
                                ...prev,
                                fm: {
                                  ...prev.fm,
                                  pllBandwidthAuto: e.target.checked,
                                  pllBandwidthHz: prev.fm.pllBandwidthHz ?? 180,
                                },
                              }))
                            }
                            className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                          />
                        </label>
                        <ControlSlider
                          label="FM PLL Loop BW"
                          value={schemeParams.fm.pllBandwidthHz ?? 180}
                          min={15}
                          max={450}
                          step={5}
                          unit="Hz"
                          decimals={0}
                          disabled={schemeParams.fm.pllBandwidthAuto !== false}
                          onChange={(v) =>
                            setSchemeParams((prev) => ({
                              ...prev,
                              fm: { ...prev.fm, pllBandwidthHz: v },
                            }))
                          }
                        />
                        <div className="grid grid-cols-2 gap-2 pt-0.5">
                          <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={schemeParams.fm.preEmphasisEnabled === true}
                              onChange={(e) =>
                                setSchemeParams((prev) => ({
                                  ...prev,
                                  fm: { ...prev.fm, preEmphasisEnabled: e.target.checked },
                                }))
                              }
                              className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                            />
                            Pre-Emp
                          </label>
                          <label className="flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={schemeParams.fm.deEmphasisEnabled === true}
                              onChange={(e) =>
                                setSchemeParams((prev) => ({
                                  ...prev,
                                  fm: { ...prev.fm, deEmphasisEnabled: e.target.checked },
                                }))
                              }
                              className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-600"
                            />
                            De-Emp
                          </label>
                        </div>
                      </div>
                    )}

                    {selectedSchemes.includes('pm') && (
                      <div className="space-y-2">
                        <div className="text-[11px] font-semibold text-amber-800">
                          PM Phase Estimation &amp; PLL
                        </div>
                        <ControlSlider
                          label="PM Phase Est. Error Δθ"
                          value={schemeParams.pm.phaseEstimationErrorDeg ?? 0}
                          min={-60}
                          max={60}
                          step={5}
                          unit="°"
                          decimals={0}
                          onChange={(v) =>
                            setSchemeParams((prev) => ({
                              ...prev,
                              pm: { ...prev.pm, phaseEstimationErrorDeg: v },
                            }))
                          }
                        />
                        <ControlSlider
                          label="PM Carrier Freq Offset"
                          value={schemeParams.pm.freqOffsetHz ?? 0}
                          min={-25}
                          max={25}
                          step={1}
                          unit="Hz"
                          decimals={0}
                          onChange={(v) =>
                            setSchemeParams((prev) => ({
                              ...prev,
                              pm: { ...prev.pm, freqOffsetHz: v },
                            }))
                          }
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Control Block 3: AWGN Channel */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3.5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h2 className="text-sm font-semibold text-slate-900">3. Noisy Channel (AWGN)</h2>
              <button
                type="button"
                onClick={() =>
                  setChannel((prev) => ({ ...prev, noiseSeed: prev.noiseSeed + 17 }))
                }
                className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                <RefreshCw className="h-3 w-3" />
                New Noise
              </button>
            </div>

            <label className="flex items-center justify-between rounded border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs font-medium text-slate-800 cursor-pointer">
              <span>Enable AWGN Noise</span>
              <input
                type="checkbox"
                checked={channel.noiseEnabled}
                onChange={(e) =>
                  setChannel((prev) => ({ ...prev, noiseEnabled: e.target.checked }))
                }
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
            </label>

            <ControlSlider
              label="Channel SNR"
              value={channel.snrDb}
              min={-5}
              max={40}
              step={1}
              unit="dB"
              decimals={0}
              disabled={!channel.noiseEnabled}
              onChange={(v) => setChannel((prev) => ({ ...prev, snrDb: v }))}
            />

            <ControlSlider
              label="Channel Gain g"
              value={channel.channelGain}
              min={0.2}
              max={1.5}
              step={0.05}
              unit="V/V"
              decimals={2}
              onChange={(v) => setChannel((prev) => ({ ...prev, channelGain: v }))}
            />
          </div>

          {/* Control Block 4: Receiver Architecture & Superheterodyne Front-End */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2">
              <h2 className="text-sm font-semibold text-slate-900">
                4. Receiver Architecture &amp; Demodulators
              </h2>
              <span
                className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                  receiverArchitecture === 'superheterodyne'
                    ? 'bg-blue-50 text-blue-800 border border-blue-200'
                    : 'bg-slate-100 text-slate-700 border border-slate-200'
                }`}
              >
                {receiverArchitecture === 'superheterodyne' ? 'SUPERHET + DEMOD' : 'DIRECT PATH'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'direct', label: 'Direct Demodulation' },
                  { id: 'superheterodyne', label: 'Superheterodyne Rx' },
                ] as { id: ReceiverArchitectureMode; label: string }[]
              ).map((modeOpt) => {
                const active = receiverArchitecture === modeOpt.id;
                return (
                  <button
                    key={modeOpt.id}
                    type="button"
                    onClick={() => setReceiverArchitecture(modeOpt.id)}
                    className={`rounded border px-2 py-1.5 text-[11px] font-semibold transition-colors ${
                      active
                        ? modeOpt.id === 'superheterodyne'
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {modeOpt.label}
                  </button>
                );
              })}
            </div>

            {receiverArchitecture === 'superheterodyne' && (
              <div className="space-y-3 rounded border border-blue-200 bg-blue-50/50 p-3">
                <div className="space-y-1">
                  <div className="text-[11px] font-semibold text-blue-950">
                    RF Amp → Mixer + LO → IF Filter → Existing Demodulator
                  </div>
                  <div className="rounded border border-blue-200/80 bg-white px-2 py-1.5 font-mono text-[11px] text-slate-800">
                    f_IF = |f_LO − fc| = |{liveSuperhetPlan.loFreqHz.toFixed(0)} −{' '}
                    {liveSuperhetPlan.rfCarrierHz.toFixed(0)}| ={' '}
                    <strong className="text-blue-700">
                      {liveSuperhetPlan.ifActualFreqHz.toFixed(0)} Hz
                    </strong>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                  <div className="rounded border border-slate-200 bg-white px-2 py-1">
                    <span className="text-slate-500">Sum f_LO+fc:</span>{' '}
                    <strong className="text-slate-900">
                      {liveSuperhetPlan.sumFreqHz.toFixed(0)} Hz
                    </strong>
                  </div>
                  <div className="rounded border border-slate-200 bg-white px-2 py-1">
                    <span className="text-slate-500">Image f_img:</span>{' '}
                    <strong className="text-slate-900">
                      {liveSuperhetPlan.imageFreqHz.toFixed(0)} Hz
                    </strong>
                  </div>
                </div>

                {/* LO Injection Tuning Mode */}
                <div className="space-y-1">
                  <span className="text-[11px] font-medium text-slate-700">LO Injection Mode</span>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'high-side', label: 'High-Side' },
                        { id: 'low-side', label: 'Low-Side' },
                        { id: 'manual', label: 'Manual LO' },
                      ] as { id: SuperhetTuningMode; label: string }[]
                    ).map((tOpt) => (
                      <button
                        key={tOpt.id}
                        type="button"
                        onClick={() =>
                          setSuperhetConfig((prev) => ({ ...prev, tuningMode: tOpt.id }))
                        }
                        className={`rounded border px-1.5 py-1 text-[10px] font-semibold ${
                          superhetConfig.tuningMode === tOpt.id
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        {tOpt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <ControlSlider
                  label="IF Center Frequency f_IF"
                  value={superhetConfig.ifTargetFreqHz}
                  min={inputSource === 'audio' ? 2200 : 180}
                  max={inputSource === 'audio' ? 6000 : 750}
                  step={inputSource === 'audio' ? 100 : 10}
                  unit="Hz"
                  decimals={0}
                  onChange={(v) =>
                    setSuperhetConfig((prev) => ({
                      ...prev,
                      ifTargetFreqHz: v,
                      loFreqHz:
                        prev.tuningMode === 'high-side'
                          ? effectiveCarrier.carrierFrequencyHz + v
                          : prev.tuningMode === 'low-side'
                            ? Math.max(50, effectiveCarrier.carrierFrequencyHz - v)
                            : prev.loFreqHz,
                    }))
                  }
                />

                <ControlSlider
                  label="Local Oscillator f_LO"
                  value={liveSuperhetPlan.loFreqHz}
                  min={inputSource === 'audio' ? 4000 : 100}
                  max={inputSource === 'audio' ? 26000 : 3000}
                  step={inputSource === 'audio' ? 100 : 10}
                  unit="Hz"
                  decimals={0}
                  disabled={superhetConfig.tuningMode !== 'manual'}
                  onChange={(v) => setSuperhetConfig((prev) => ({ ...prev, loFreqHz: v }))}
                />

                <ControlSlider
                  label="IF Filter Bandwidth B_IF"
                  value={superhetConfig.ifBandwidthHz}
                  min={inputSource === 'audio' ? 3000 : 140}
                  max={inputSource === 'audio' ? 10000 : 900}
                  step={inputSource === 'audio' ? 100 : 10}
                  unit="Hz"
                  decimals={0}
                  onChange={(v) =>
                    setSuperhetConfig((prev) => ({ ...prev, ifBandwidthHz: v }))
                  }
                />

                <div className="grid grid-cols-2 gap-2">
                  <ControlSlider
                    label="RF Gain"
                    value={superhetConfig.rfGainDb}
                    min={0}
                    max={24}
                    step={2}
                    unit="dB"
                    decimals={0}
                    onChange={(v) => setSuperhetConfig((prev) => ({ ...prev, rfGainDb: v }))}
                  />
                  <ControlSlider
                    label="IF Gain"
                    value={superhetConfig.ifGainDb}
                    min={0}
                    max={24}
                    step={2}
                    unit="dB"
                    decimals={0}
                    onChange={(v) => setSuperhetConfig((prev) => ({ ...prev, ifGainDb: v }))}
                  />
                </div>

                {liveSuperhetPlan.ifMistuneHz > superhetConfig.ifBandwidthHz * 0.45 && (
                  <div className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[10px] text-amber-900">
                    LO Mistuning: |f_LO − fc| = {liveSuperhetPlan.ifActualFreqHz.toFixed(0)} Hz is
                    offset by {liveSuperhetPlan.ifMistuneHz.toFixed(0)} Hz from the IF filter
                    center ({liveSuperhetPlan.ifTargetFreqHz.toFixed(0)} Hz).
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              {results.map((res) => (
                <div
                  key={res.id}
                  className="rounded border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 font-semibold text-slate-900">
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ backgroundColor: res.color }}
                      />
                      {res.shortName}
                    </span>
                    <span className="font-mono text-[11px] text-slate-600">
                      {res.modulationDetail}
                    </span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-700">{res.demodulatorUsed}</div>
                  <div className="mt-0.5 text-[11px] text-slate-500">{res.statusNote}</div>
                </div>
              ))}
            </div>
          </div>
        </aside>

        {/* RIGHT: Signal Visualization Stage */}
        <section className="space-y-5 lg:col-span-8">
          {nyquistWarning && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
              {nyquistWarning}
            </div>
          )}

          {/* Workspace Organization Tabs */}
          <div className="rounded-lg border border-slate-200 bg-white p-2">
            <div className="flex flex-wrap gap-1.5">
              {WORKSPACE_TABS.map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {activeTab === 'block-diagram' && (
            <BlockDiagramExplorer results={results} sharedMessage={sharedMessage} />
          )}

          {activeTab === 'superhet-rx' && (
            <ReceiverStageInspector
              results={results}
              sharedMessage={sharedMessage}
              receiverArchitecture={receiverArchitecture}
              superhetConfig={superhetConfig}
              superhetPlanSummary={experiment.superhetPlanSummary}
              directBaseline={experiment.directBaseline}
              carrier={effectiveCarrier}
              onArchitectureChange={setReceiverArchitecture}
            />
          )}

          {activeTab === 'experiments' && (
            <PracticalExperimentsPanel
              experiment={experiment}
              messageConfig={messageConfig}
              setMessageConfig={setMessageConfig}
              selectedSchemes={selectedSchemes}
              setSelectedSchemes={setSelectedSchemes}
              carrier={effectiveCarrier}
              schemeParams={effectiveSchemeParams}
              setSchemeParams={setSchemeParams}
              channel={channel}
              setChannel={setChannel}
            />
          )}

          {activeTab === 'spectrum' && (
            <AdvancedSpectrumPanel
              experiment={experiment}
              carrier={effectiveCarrier}
              messageConfig={messageConfig}
            />
          )}

          {activeTab === 'emphasis' && (
            <FmEmphasisPanel
              experiment={experiment}
              messageConfig={messageConfig}
              setMessageConfig={setMessageConfig}
              selectedSchemes={selectedSchemes}
              setSelectedSchemes={setSelectedSchemes}
              schemeParams={effectiveSchemeParams}
              setSchemeParams={setSchemeParams}
              channel={channel}
              setChannel={setChannel}
            />
          )}

          {activeTab === 'report' && (
            <ReportExportPanel
              experiment={experiment}
              config={{
                messageConfig,
                carrier: effectiveCarrier,
                schemeParams: effectiveSchemeParams,
                channel,
              }}
            />
          )}

          {activeTab === 'overview' && (
            <>
              {/* Audio A/B Playback Panel when Audio Input is active */}
              {inputSource === 'audio' && preparedAudioSegment && (
                <AudioComparisonPlaybackPanel
                  sharedMessage={sharedMessage}
                  preparedSegment={preparedAudioSegment}
                  results={results}
                  segmentLabel={preparedAudioSegment.label}
                  segmentStartSec={preparedAudioSegment.actualStartSec}
                  segmentEndSec={preparedAudioSegment.actualEndSec}
                  totalAudioDurationSec={audioData?.durationSec}
                  activeTrackId={audioActiveTrackId}
                  seekRequest={audioSeekRequest}
                  onTransportEvent={handleAudioTransportEvent}
                />
              )}

              {/* Full-Color RGB Video Transmission & Synchronized 6-Player Playback when Video Input is active */}
              {inputSource === 'video' && videoMeta && videoFramesInSegment.length > 0 && (
                <FullColorVideoLabPanel
                  metadata={videoMeta}
                  framesInSegment={videoFramesInSegment}
                  videoObjectUrl={videoObjectUrl}
                  segmentStartSec={videoStartSec}
                  segmentDurationSec={videoDurationSec}
                  totalDurationSec={videoMeta.durationSec}
                  transmissionResult={fullColorVideoResult}
                  processingProgress={videoTxProgress}
                  processingError={videoTxError}
                  channel={channel}
                  selectedSchemes={selectedSchemes}
                  inspectedFrameIdx={selectedFrameIdx}
                  onInspectedFrameIdxChange={setSelectedFrameIdx}
                  scanRow={videoScanRow}
                  legacyScanlineBundle={videoFrameBundle}
                  legacyResults={results}
                />
              )}

              {/* Stage 1 Always Visible: Original Message Signal & Spectrum */}
              <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                  <div>
                    <h2 className="text-sm font-semibold text-slate-900">
                      Original Shared Message Signal m(t) &amp; Baseband Spectrum
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Identical baseband waveform entering every selected modulator simultaneously
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-600 tabular-nums">
                    <span>Peak: {sharedMessage.peakAmplitudeV.toFixed(2)} V</span>
                    <span>·</span>
                    <span>RMS: {sharedMessage.rmsAmplitudeV.toFixed(3)} V</span>
                    <span>·</span>
                    <span>Power: {sharedMessage.powerW.toFixed(3)} W</span>
                    <span>·</span>
                    <span>BW: {sharedMessage.bandwidthHz.toFixed(0)} Hz</span>
                  </div>
                </div>

                {inputSource === 'audio' && preparedAudioSegment && (
                  <div className="flex flex-wrap items-center gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2">
                    <button
                      type="button"
                      onClick={() => dispatchAudioCursorAction('toggle-play', audioCursorSec)}
                      className="inline-flex items-center gap-1 rounded bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 shrink-0"
                    >
                      {isAudioPlaying ? (
                        <>
                          <Pause className="h-3 w-3" /> Pause
                        </>
                      ) : audioCursorSec > 0.02 && audioCursorSec < audioSegmentDurationSec - 0.02 ? (
                        <>
                          <Play className="h-3 w-3" /> Resume
                        </>
                      ) : (
                        <>
                          <Play className="h-3 w-3" /> Play Sync
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => dispatchAudioCursorAction('restart', 0)}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 shrink-0"
                    >
                      <RotateCcw className="h-3 w-3" /> Restart
                    </button>
                    <span className="font-mono text-[11px] font-semibold text-rose-700 shrink-0">
                      Cursor (
                      {audioActiveTrackId === 'preview'
                        ? 'Preview'
                        : audioActiveTrackId && audioActiveTrackId !== 'orig'
                          ? audioActiveTrackId.toUpperCase()
                          : 'Original'}
                      )
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={Math.max(0.05, audioSegmentDurationSec)}
                      step={0.01}
                      value={Math.min(audioSegmentDurationSec, audioCursorSec)}
                      onChange={(e) => dispatchAudioCursorAction('seek', Number(e.target.value))}
                      aria-label="Synchronized audio waveform cursor"
                      className="flex-1 min-w-[120px] accent-rose-600 h-1.5 cursor-pointer"
                    />
                    <span className="font-mono text-[11px] text-slate-700 tabular-nums shrink-0">
                      {audioCursorSec.toFixed(2)}s / {audioSegmentDurationSec.toFixed(2)}s (
                      {Math.round(audioCursorMs ?? 0)} ms)
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  <PlotlyChart data={messageTimeData} layout={baseMessageLayout} height={240} />
                  <PlotlyChart data={messageSpecData} layout={baseSpecLayout} height={240} />
                </div>
              </div>

              {/* Stages 2-4 Controls: Side-by-Side vs Unified Overlay + Zoom & Spectrum Scale */}
              <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setViewMode('side-by-side')}
                  className={`rounded border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    viewMode === 'side-by-side'
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Side-by-Side Comparison
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('overlay')}
                  className={`rounded border px-3 py-1.5 text-xs font-semibold transition-colors ${
                    viewMode === 'overlay'
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Unified Overlay Plots
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-medium text-slate-600 whitespace-nowrap">
                    RF Zoom:
                  </span>
                  <input
                    aria-label="RF waveform zoom window in milliseconds"
                    type="range"
                    min={4}
                    max={maxDurationMs}
                    step={2}
                    value={effectiveZoomMs}
                    onChange={(e) => setRfZoomMs(Number(e.target.value))}
                    className="w-24 cursor-pointer"
                  />
                  <span className="font-mono text-[11px] text-slate-700 tabular-nums w-12">
                    {effectiveZoomMs} ms
                  </span>
                </div>

                <div className="flex items-center gap-1">
                  {(['linear', 'db'] as SpectrumScaleMode[]).map((sc) => (
                    <button
                      key={sc}
                      type="button"
                      onClick={() => setSpectrumScale(sc)}
                      className={`rounded border px-2 py-1 text-[11px] font-medium ${
                        spectrumScale === sc
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    >
                      {sc === 'linear' ? 'Linear Mag' : 'dB Scale'}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {viewMode === 'side-by-side' ? (
              <div
                className={`grid grid-cols-1 gap-4 ${
                  results.length > 1 ? 'xl:grid-cols-2' : ''
                }`}
              >
                {results.map((res) => {
                  const endIdx = res.tMs.findIndex((ms) => ms > effectiveZoomMs);
                  const sliceEnd = endIdx === -1 ? res.tMs.length : endIdx;

                  const rfData: Data[] = [
                    {
                      x: res.tMs.slice(0, sliceEnd),
                      y: res.received.slice(0, sliceEnd),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Received r(t)',
                      line: { color: '#94a3b8', width: 1.1 },
                    },
                    {
                      x: res.tMs.slice(0, sliceEnd),
                      y: res.modulated.slice(0, sliceEnd),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Modulated s(t)',
                      line: { color: res.color, width: 1.6 },
                    },
                  ];

                  const recTMs = res.fullTMs ?? res.tMs;
                  const recRef = res.fullReference ?? res.referenceMessage;
                  const recWave = res.fullRecovered ?? res.recovered;

                  const recData: Data[] = [
                    {
                      x: recTMs,
                      y: recRef,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Original m(t)',
                      line: { color: '#0f172a', width: 1.5, dash: 'dash' },
                    },
                    {
                      x: recTMs,
                      y: recWave,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Recovered m̂(t)',
                      line: { color: res.color, width: 1.8 },
                    },
                  ];

                  return (
                    <div
                      key={res.id}
                      className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: res.color }}
                            />
                            <h3 className="text-sm font-semibold text-slate-900">{res.name}</h3>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {res.demodulatorUsed} · {res.modulationDetail}
                          </div>
                        </div>
                        <div className="text-right font-mono text-xs tabular-nums">
                          <div className="font-semibold text-slate-900">
                            Out SNR: {res.metrics.outputSnrDb.toFixed(1)} dB
                          </div>
                          <div className="text-[11px] text-slate-500">
                            ρ = {res.metrics.correlation.toFixed(3)} · RMSE ={' '}
                            {res.metrics.rmse.toFixed(3)} V
                          </div>
                        </div>
                      </div>

                      <PlotlyChart
                        data={rfData}
                        layout={{
                          title: {
                            text: `${res.shortName}: Modulated s(t) & Received r(t) (0–${effectiveZoomMs} ms)`,
                            font: { size: 12 },
                          },
                          xaxis: { title: { text: 'Time (ms)' } },
                          yaxis: { title: { text: 'Amplitude (V)' } },
                          margin: { l: 48, r: 14, t: 36, b: 40 },
                        }}
                        height={215}
                      />

                      <PlotlyChart
                        data={recData}
                        layout={{
                          title: {
                            text: `${res.shortName}: Recovered m̂(t) vs Original m(t)`,
                            font: { size: 12 },
                          },
                          xaxis: { title: { text: 'Time (ms)' } },
                          yaxis: { title: { text: 'Amplitude (V)' } },
                          shapes: audioCursorShapes,
                          uirevision: 'compare-audio-cursor',
                          margin: { l: 48, r: 14, t: 36, b: 40 },
                        }}
                        height={215}
                      />

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2 font-mono text-[11px] text-slate-600 tabular-nums">
                        <span>BW (Theory): {res.metrics.theoreticalBandwidthHz.toFixed(0)} Hz</span>
                        <span>·</span>
                        <span>P_tx: {res.metrics.transmittedPowerW.toFixed(3)} W</span>
                        <span>·</span>
                        <span className="font-sans text-slate-700">{res.statusNote}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                  <PlotlyChart
                    data={overlayModData}
                    layout={{
                      title: { text: `Modulated Signals s(t) Overlay (0–${effectiveZoomMs} ms)` },
                      xaxis: { title: { text: 'Time (ms)' } },
                      yaxis: { title: { text: 'Amplitude (V)' } },
                    }}
                    height={280}
                  />
                  <PlotlyChart
                    data={overlayRxData}
                    layout={{
                      title: {
                        text: `Noisy Channel Outputs r(t) Overlay (0–${effectiveZoomMs} ms)`,
                      },
                      xaxis: { title: { text: 'Time (ms)' } },
                      yaxis: { title: { text: 'Amplitude (V)' } },
                    }}
                    height={280}
                  />
                </div>

                <PlotlyChart
                  data={overlaySpectrumData}
                  layout={{
                    title: {
                      text: `RF Passband Spectra |S(f)| Around fc = ${carrier.carrierFrequencyHz} Hz`,
                    },
                    xaxis: { title: { text: 'Frequency (Hz)' } },
                    yaxis: {
                      title: { text: spectrumScale === 'db' ? 'Magnitude (dB)' : 'Magnitude (V)' },
                    },
                  }}
                  height={290}
                />

                <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                  <PlotlyChart
                    data={overlayRecData}
                    layout={{
                      title: { text: 'Recovered Messages m̂(t) vs Original m(t)' },
                      xaxis: { title: { text: 'Time (ms)' } },
                      yaxis: { title: { text: 'Amplitude (V)' } },
                      shapes: audioCursorShapes,
                      uirevision: 'compare-audio-cursor',
                    }}
                    height={290}
                  />
                  <PlotlyChart
                    data={overlayErrorData}
                    layout={{
                      title: { text: 'Recovery Error Waveform e(t) = m̂(t) − m(t)' },
                      xaxis: { title: { text: 'Time (ms)' } },
                      yaxis: { title: { text: 'Error (V)' } },
                      shapes: audioCursorShapes,
                      uirevision: 'compare-audio-cursor',
                    }}
                    height={290}
                  />
                </div>
              </div>
            )}
              </div>
            </>
          )}
        </section>
      </div>

      {/* BOTTOM FULL-WIDTH SECTION: Stage 5 Performance Comparison & Trade-Off Analysis */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              5. Quantitative Performance Comparison &amp; Trade-Off Analysis
            </h2>
            <p className="text-xs text-slate-500">
              Evaluated over the steady-state observation window under identical message m(t) and{' '}
              {channel.noiseEnabled
                ? `AWGN channel SNR = ${channel.snrDb.toFixed(0)} dB`
                : 'noise-free ideal channel'}
              .
            </p>
          </div>
        </div>

        {/* Highlight Summary Row */}
        {summaryStats && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Highest Output SNR
              </div>
              <div className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                {summaryStats.bestSnr.shortName} ·{' '}
                {summaryStats.bestSnr.metrics.outputSnrDb.toFixed(1)} dB
              </div>
              <div className="mt-0.5 text-[11px] text-slate-600">
                RMSE = {summaryStats.bestSnr.metrics.rmse.toFixed(4)} V
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Highest Waveform Correlation
              </div>
              <div className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                {summaryStats.bestCorr.shortName} · ρ ={' '}
                {summaryStats.bestCorr.metrics.correlation.toFixed(4)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-600">
                MSE = {summaryStats.bestCorr.metrics.mse.toExponential(2)} V²
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Narrowest Bandwidth
              </div>
              <div className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                {summaryStats.minBw.shortName} ·{' '}
                {summaryStats.minBw.metrics.theoreticalBandwidthHz.toFixed(0)} Hz
              </div>
              <div className="mt-0.5 text-[11px] text-slate-600">
                Measured: {summaryStats.minBw.metrics.measuredBandwidthHz.toFixed(0)} Hz
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Lowest TX Power
              </div>
              <div className="mt-1 font-mono text-base font-bold text-slate-900 tabular-nums">
                {summaryStats.minPower.shortName} ·{' '}
                {summaryStats.minPower.metrics.transmittedPowerW.toFixed(3)} W
              </div>
              <div className="mt-0.5 text-[11px] text-slate-600">
                {summaryStats.minPower.metrics.powerEfficiencyNote}
              </div>
            </div>
          </div>
        )}

        {/* Quantitative Metrics Table */}
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3 font-semibold">Modulation</th>
                <th className="px-3 py-3 font-semibold">Auto Demodulator</th>
                <th className="px-3 py-3 font-semibold text-right">Ch. SNR</th>
                <th className="px-3 py-3 font-semibold text-right">Output SNR</th>
                <th className="px-3 py-3 font-semibold text-right">SNR Gain</th>
                <th className="px-3 py-3 font-semibold text-right">MSE (V²)</th>
                <th className="px-3 py-3 font-semibold text-right">RMSE (V)</th>
                <th className="px-3 py-3 font-semibold text-right">Corr (ρ)</th>
                <th className="px-3 py-3 font-semibold text-right">BW Theory / Meas</th>
                <th className="px-4 py-3 font-semibold text-right">TX Power</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {results.map((res) => (
                <tr key={res.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">
                    <span className="inline-flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: res.color }}
                      />
                      {res.shortName}
                    </span>
                    <div className="pl-4.5 font-mono text-[11px] font-normal text-slate-500">
                      {res.metrics.modulationMetricLabel}
                    </div>
                  </td>
                  <td className="px-3 py-3 text-slate-700">{res.demodulatorUsed}</td>
                  <td className="px-3 py-3 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                    {channel.noiseEnabled && Number.isFinite(res.metrics.channelSnrDb)
                      ? `${res.metrics.channelSnrDb.toFixed(1)} dB`
                      : 'Clean'}
                  </td>
                  <td className="px-3 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                    {res.metrics.outputSnrDb.toFixed(1)} dB
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                    {res.metrics.snrGainDb !== null
                      ? `${res.metrics.snrGainDb >= 0 ? '+' : ''}${res.metrics.snrGainDb.toFixed(1)} dB`
                      : '—'}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                    {res.metrics.mse.toExponential(2)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                    {res.metrics.rmse.toFixed(4)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-slate-900 tabular-nums whitespace-nowrap">
                    {res.metrics.correlation.toFixed(4)}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-slate-700 tabular-nums whitespace-nowrap">
                    {res.metrics.theoreticalBandwidthHz.toFixed(0)} /{' '}
                    {res.metrics.measuredBandwidthHz.toFixed(0)} Hz
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-slate-900 tabular-nums whitespace-nowrap">
                    {res.metrics.transmittedPowerW.toFixed(3)} W
                    <div className="font-sans text-[10px] text-slate-500">
                      {res.metrics.powerEfficiencyNote}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Comparative Bar Charts */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <PlotlyChart
            data={snrRmseBarData}
            layout={{
              title: { text: 'Output SNR (dB) & Recovery Error RMSE (V) by Technique' },
              xaxis: { title: { text: 'Modulation Technique' } },
              yaxis: { title: { text: 'Output SNR (dB)' } },
              yaxis2: {
                title: { text: 'RMSE (V)' },
                overlaying: 'y',
                side: 'right',
                showgrid: false,
                tickfont: { family: 'IBM Plex Mono, monospace', size: 11, color: '#0f172a' },
              },
              margin: { l: 58, r: 58, t: 44, b: 48 },
            }}
            height={300}
          />

          <PlotlyChart
            data={bwPowerBarData}
            layout={{
              title: { text: 'Theoretical Bandwidth (Hz) & Transmitted Power (W) Comparison' },
              xaxis: { title: { text: 'Modulation Technique' } },
              yaxis: { title: { text: 'Bandwidth (Hz)' } },
              yaxis2: {
                title: { text: 'Transmitted Power (W)' },
                overlaying: 'y',
                side: 'right',
                showgrid: false,
                tickfont: { family: 'IBM Plex Mono, monospace', size: 11, color: '#334155' },
              },
              margin: { l: 58, r: 58, t: 44, b: 48 },
            }}
            height={300}
          />
        </div>

        {/* Educational Interpretation */}
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-700 space-y-1.5">
          <div className="font-semibold text-slate-900">Engineering Trade-Off Insights</div>
          <p>
            <strong className="text-slate-900">Bandwidth vs. Noise Immunity:</strong> SSB-SC occupies
            half the RF bandwidth of Conventional AM and DSB-SC (<span className="font-mono">B = W</span>{' '}
            vs. <span className="font-mono">2W</span>), while wideband FM trades expanded Carson
            bandwidth (<span className="font-mono">B = 2(Δf + W)</span>) for higher output SNR above
            threshold.
          </p>
          <p>
            <strong className="text-slate-900">Power Efficiency &amp; Receiver Complexity:</strong>{' '}
            Conventional AM transmits significant carrier power alongside the sidebands so an
            inexpensive diode + RC envelope detector can recover{' '}
            <span className="font-mono">m(t)</span> whenever <span className="font-mono">μ ≤ 1</span>;
            DSB-SC and SSB-SC place 100% of TX power in information-bearing sidebands at the cost
            of requiring coherent local oscillator synchronization.
          </p>
          <p>
            <strong className="text-slate-900">Theoretical vs. Measured Bandwidth:</strong>{' '}
            Theoretical expressions assume continuous-time ideal filtering, whereas measured RF
            occupied bandwidth depends on FFT bin spacing{' '}
            <span className="font-mono">
             results[0]?.diagnostics?.fftDfHz?.toFixed(2) ?? '—'
            </span>
            , Hann window main-lobe broadening (<span className="font-mono">~4·Δf</span>), and the{' '}
            <span className="font-mono">2.5% (−32 dB)</span> sideband detection threshold.
          </p>
        </div>
      </section>
    </div>
  );
}
