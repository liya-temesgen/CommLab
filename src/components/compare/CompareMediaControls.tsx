import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Film,
  Mic,
  Pause,
  Play,
  RotateCcw,
  Square,
  Upload,
  Volume2,
} from 'lucide-react';
import { ControlSlider } from '../ControlSlider';
import {
  buildAudioSegmentWavBlob,
  decodeCompareAudioFile,
  type CompareAudioChannelMode,
} from '../../dsp/compareMedia';
import {
  extractCompareFullColorVideoFrames,
  generateFullColorTestVideo,
  type FullColorVideoMetadata,
  type VideoFpsOption,
  type VideoQualityPreset,
} from '../../dsp/compareVideo';
import {
  generateSyntheticStereoTestAudio,
  type ExtractedVideoFrameData,
  type MultiChannelAudioData,
} from '../../dsp/mediaInputs';
import { createWavBlobFromMono, createWavBlobFromStereo } from '../../dsp/webAudio';

export type CompareInputSource = 'math' | 'audio' | 'video';

export interface AudioTransportSyncEvent {
  trackId: string;
  isPlaying: boolean;
  timeSec: number;
}

export interface AudioTransportSeekRequest {
  trackId: string | null;
  timeSec: number;
  action?: 'seek' | 'toggle-play' | 'restart';
  nonce: number;
}

interface MicDraftCapture {
  data: MultiChannelAudioData;
  wavUrl: string;
  applied: boolean;
}

type MicPermissionUiState = 'idle' | 'requesting' | 'recording' | 'ready' | 'denied' | 'error';

interface CompareAudioControlsProps {
  audioData: MultiChannelAudioData | null;
  audioChannel: CompareAudioChannelMode;
  audioStartSec: number;
  audioDurationSec: number;
  audioBandwidthHz: number;
  audioSourceUrl: string | null;
  activeTrackId: string | null;
  isAnyAudioPlaying: boolean;
  seekRequest: AudioTransportSeekRequest | null;
  onAudioLoaded: (data: MultiChannelAudioData, sourceUrl: string) => void;
  onChannelChange: (ch: CompareAudioChannelMode) => void;
  onStartChange: (sec: number) => void;
  onDurationChange: (sec: number) => void;
  onBandwidthChange: (hz: number) => void;
  onTransportEvent: (ev: AudioTransportSyncEvent) => void;
}

function clampNum(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function formatSecClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.00s';
  if (sec < 60) return `${sec.toFixed(2)}s`;
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

export function CompareAudioControls({
  audioData,
  audioChannel,
  audioStartSec,
  audioDurationSec,
  audioBandwidthHz,
  audioSourceUrl,
  activeTrackId,
  seekRequest,
  onAudioLoaded,
  onChannelChange,
  onStartChange,
  onDurationChange,
  onBandwidthChange,
  onTransportEvent,
}: CompareAudioControlsProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const micDraftAudioRef = useRef<HTMLAudioElement | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const meterCtxRef = useRef<AudioContext | null>(null);
  const meterRafRef = useRef<number | null>(null);
  const recTimerRef = useRef<number | null>(null);
  const playbackRafRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const micDraftUrlRef = useRef<string | null>(null);

  const [micState, setMicState] = useState<MicPermissionUiState>('idle');
  const [recSeconds, setRecSeconds] = useState(0);
  const [micLevel, setMicLevel] = useState(0);
  const [micDraft, setMicDraft] = useState<MicDraftCapture | null>(null);
  const [isMicDraftPlaying, setIsMicDraftPlaying] = useState(false);
  const [micDraftTimeSec, setMicDraftTimeSec] = useState(0);

  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [previewElapsedSec, setPreviewElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [permissionNotice, setPermissionNotice] = useState<string | null>(null);
  const [browserPermState, setBrowserPermState] = useState<string | null>(null);
  const [isDecoding, setIsDecoding] = useState(false);

  // Passive environment inspection (never calls getUserMedia on mount)
  const envCaps = useMemo(() => {
    const isSecure = typeof window === 'undefined' ? true : window.isSecureContext;
    const inIframe =
      typeof window !== 'undefined'
        ? (() => {
            try {
              return window.self !== window.top;
            } catch {
              return true;
            }
          })()
        : false;
    const hasMedia =
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) &&
      typeof MediaRecorder !== 'undefined';
    let policyBlocked = false;
    if (typeof document !== 'undefined') {
      const docAny = document as unknown as {
        permissionsPolicy?: { allowsFeature?: (f: string) => boolean };
        featurePolicy?: { allowsFeature?: (f: string) => boolean };
      };
      const allows =
        docAny.permissionsPolicy?.allowsFeature?.('microphone') ??
        docAny.featurePolicy?.allowsFeature?.('microphone');
      if (allows === false) policyBlocked = true;
    }
    return {
      isSecure,
      inIframe,
      hasMedia,
      policyBlocked,
      standaloneUrl: typeof window !== 'undefined' ? window.location.href : '',
    };
  }, []);

  // Passively observe navigator.permissions microphone status (does not trigger prompt)
  useEffect(() => {
    let cancelled = false;
    let statusObj: PermissionStatus | null = null;
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      navigator.permissions
        .query({ name: 'microphone' as PermissionName })
        .then((status) => {
          if (cancelled) return;
          statusObj = status;
          setBrowserPermState(status.state);
          status.onchange = () => {
            if (!cancelled) setBrowserPermState(status.state);
          };
        })
        .catch(() => {
          // Permissions query for microphone is not supported in all browsers (e.g. Safari)
        });
    }
    return () => {
      cancelled = true;
      if (statusObj) statusObj.onchange = null;
    };
  }, []);

  const totalDur = audioData?.durationSec ?? 0;
  const maxStart = audioData ? Math.max(0, Number((totalDur - 0.05).toFixed(3))) : 0;
  const safeStart = audioData ? clampNum(audioStartSec, 0, maxStart) : 0;
  const maxDur = audioData ? Math.max(0.05, Number((totalDur - safeStart).toFixed(3))) : 0.5;
  const safeDur = audioData ? clampNum(audioDurationSec, 0.05, maxDur) : 0.5;
  const selectedEnd = audioData ? Math.min(totalDur, safeStart + safeDur) : 0;

  // Build exact channel-aware WAV URL for the selected segment so Stereo/Mono/Left/Right
  // plays cleanly with accurate seeking across WAV, MP3, AAC/M4A, OGG, FLAC, and WebM.
  const segmentPreviewWavUrl = useMemo(() => {
    if (!audioData) return null;
    const blob = buildAudioSegmentWavBlob(audioData, audioChannel, safeStart, safeDur);
    return URL.createObjectURL(blob);
  }, [audioData, audioChannel, safeStart, safeDur]);

  useEffect(() => {
    return () => {
      if (segmentPreviewWavUrl) URL.revokeObjectURL(segmentPreviewWavUrl);
    };
  }, [segmentPreviewWavUrl]);

  useEffect(() => {
    micDraftUrlRef.current = micDraft?.wavUrl ?? null;
  }, [micDraft]);

  // Clean up microphone stream, AudioContext meter, timers, and draft URLs on unmount
  useEffect(() => {
    return () => {
      if (recTimerRef.current !== null) window.clearInterval(recTimerRef.current);
      if (meterRafRef.current !== null) cancelAnimationFrame(meterRafRef.current);
      if (playbackRafRef.current !== null) cancelAnimationFrame(playbackRafRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      if (mediaStreamRef.current) {
        mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      }
      if (meterCtxRef.current) {
        void meterCtxRef.current.close().catch(() => {
          // ignore
        });
      }
      if (micDraftUrlRef.current) {
        URL.revokeObjectURL(micDraftUrlRef.current);
      }
    };
  }, []);

  // Reset segment preview when WAV preview changes
  useEffect(() => {
    setIsPreviewPlaying(false);
    setPreviewElapsedSec(0);
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.currentTime = 0;
    }
  }, [segmentPreviewWavUrl, audioSourceUrl]);

  // Pause preview if another track (e.g., Original Reference or Recovered FM) starts playing
  useEffect(() => {
    if (activeTrackId && activeTrackId !== 'preview' && isPreviewPlaying) {
      previewAudioRef.current?.pause();
      setIsPreviewPlaying(false);
    }
  }, [activeTrackId, isPreviewPlaying]);

  // Respond to external seek/play requests from the synchronized waveform cursor bar
  useEffect(() => {
    if (!seekRequest || seekRequest.trackId !== 'preview') return;
    const el = previewAudioRef.current;
    if (!el || !segmentPreviewWavUrl) return;
    const clampedT = clampNum(seekRequest.timeSec, 0, safeDur);
    if (seekRequest.action === 'seek') {
      el.currentTime = clampedT;
      setPreviewElapsedSec(clampedT);
      onTransportEvent({ trackId: 'preview', isPlaying: !el.paused, timeSec: clampedT });
    } else if (seekRequest.action === 'toggle-play') {
      if (!el.paused) {
        el.pause();
        setIsPreviewPlaying(false);
        onTransportEvent({ trackId: 'preview', isPlaying: false, timeSec: el.currentTime });
      } else {
        if (el.currentTime >= safeDur - 0.02) el.currentTime = 0;
        void el
          .play()
          .then(() => {
            setIsPreviewPlaying(true);
            onTransportEvent({ trackId: 'preview', isPlaying: true, timeSec: el.currentTime });
          })
          .catch(() => setIsPreviewPlaying(false));
      }
    } else if (seekRequest.action === 'restart') {
      el.currentTime = 0;
      setPreviewElapsedSec(0);
      void el
        .play()
        .then(() => {
          setIsPreviewPlaying(true);
          onTransportEvent({ trackId: 'preview', isPlaying: true, timeSec: 0 });
        })
        .catch(() => setIsPreviewPlaying(false));
    }
  }, [seekRequest, segmentPreviewWavUrl, safeDur, onTransportEvent]);

  // Smooth RAF cursor tracking while segment preview plays
  useEffect(() => {
    if (!isPreviewPlaying) {
      if (playbackRafRef.current !== null) {
        cancelAnimationFrame(playbackRafRef.current);
        playbackRafRef.current = null;
      }
      return;
    }
    let lastEmit = 0;
    const tick = (now: number) => {
      const el = previewAudioRef.current;
      if (el && !el.paused) {
        const cur = el.currentTime;
        if (now - lastEmit >= 36) {
          lastEmit = now;
          setPreviewElapsedSec(cur);
          onTransportEvent({ trackId: 'preview', isPlaying: true, timeSec: cur });
        }
        playbackRafRef.current = requestAnimationFrame(tick);
      }
    };
    playbackRafRef.current = requestAnimationFrame(tick);
    return () => {
      if (playbackRafRef.current !== null) {
        cancelAnimationFrame(playbackRafRef.current);
        playbackRafRef.current = null;
      }
    };
  }, [isPreviewPlaying, onTransportEvent]);

  const handleFileUpload = async (file: File) => {
    setErrorMsg(null);
    setPermissionNotice(null);
    setIsDecoding(true);
    try {
      const decoded = await decodeCompareAudioFile(file);
      const url = URL.createObjectURL(file);
      onAudioLoaded(decoded, url);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to decode audio file.');
    } finally {
      setIsDecoding(false);
    }
  };

  const handleLoadSampleAudio = () => {
    setErrorMsg(null);
    setPermissionNotice(null);
    const sample = generateSyntheticStereoTestAudio(44100, 2.0);
    const blob = createWavBlobFromStereo(sample.left, sample.right, sample.sampleRate);
    const url = URL.createObjectURL(blob);
    onAudioLoaded(sample, url);
  };

  const cleanupMicRecordingHardware = () => {
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (meterRafRef.current !== null) {
      cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = null;
    }
    if (meterCtxRef.current) {
      void meterCtxRef.current.close().catch(() => {
        // ignore
      });
      meterCtxRef.current = null;
    }
    setMicLevel(0);
  };

  const stopRecordingInternal = () => {
    cleanupMicRecordingHardware();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
  };

  const handleToggleRecording = async () => {
    setErrorMsg(null);
    setPermissionNotice(null);

    if (micState === 'recording') {
      stopRecordingInternal();
      return;
    }

    if (!envCaps.isSecure) {
      setMicState('error');
      setErrorMsg(
        'Microphone recording requires a secure HTTPS or localhost origin. Open this app over HTTPS or upload a WAV/MP3/M4A file below.'
      );
      return;
    }

    if (envCaps.policyBlocked) {
      setMicState('denied');
      setPermissionNotice(
        envCaps.inIframe
          ? 'The embedded preview frame blocks microphone access via Permissions-Policy. Open the app in a dedicated browser tab or upload an audio file instead.'
          : 'Microphone access is disabled by browser Permissions-Policy. Use Upload Audio or Load Stereo Sample below.'
      );
      return;
    }

    if (!envCaps.hasMedia) {
      setMicState('error');
      setErrorMsg(
        'Live microphone recording (getUserMedia / MediaRecorder) is unavailable in this browser. Upload an audio file instead.'
      );
      return;
    }

    // Pause any active playback before opening the microphone
    previewAudioRef.current?.pause();
    micDraftAudioRef.current?.pause();
    setIsPreviewPlaying(false);
    setIsMicDraftPlaying(false);

    setMicState('requesting');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      mediaStreamRef.current = stream;
      chunksRef.current = [];

      // Real-time microphone level meter (runs only while actively recording)
      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          const meterCtx = new AudioCtx();
          meterCtxRef.current = meterCtx;
          const srcNode = meterCtx.createMediaStreamSource(stream);
          const analyser = meterCtx.createAnalyser();
          analyser.fftSize = 256;
          srcNode.connect(analyser);
          const buf = new Uint8Array(analyser.fftSize);
          const updateMeter = () => {
            analyser.getByteTimeDomainData(buf);
            let sumSq = 0;
            for (let i = 0; i < buf.length; i++) {
              const v = (buf[i] - 128) / 128;
              sumSq += v * v;
            }
            const rms = Math.sqrt(sumSq / buf.length);
            setMicLevel(Math.min(1, rms * 3.8));
            meterRafRef.current = requestAnimationFrame(updateMeter);
          };
          meterRafRef.current = requestAnimationFrame(updateMeter);
        }
      } catch {
        // Non-critical if level meter cannot attach
      }

      const candidateMimes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const mimeType = candidateMimes.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        cleanupMicRecordingHardware();
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;

        const actualMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: actualMime });
        if (blob.size < 64) {
          setMicState('error');
          setErrorMsg('Recorded audio was empty. Speak closer to the microphone and retry.');
          return;
        }

        setIsDecoding(true);
        try {
          const ext = actualMime.includes('mp4')
            ? 'm4a'
            : actualMime.includes('ogg')
              ? 'ogg'
              : 'webm';
          const recFile = new File([blob], `mic-recording.${ext}`, { type: actualMime });
          const decoded = await decodeCompareAudioFile(recFile);
          const wavBlob =
            decoded.channels > 1
              ? createWavBlobFromStereo(decoded.left, decoded.right, decoded.sampleRate)
              : createWavBlobFromMono(decoded.mono, decoded.sampleRate);
          const wavUrl = URL.createObjectURL(wavBlob);

          setMicDraft((prev) => {
            if (prev?.wavUrl) URL.revokeObjectURL(prev.wavUrl);
            return { data: decoded, wavUrl, applied: true };
          });
          setMicDraftTimeSec(0);
          setIsMicDraftPlaying(false);
          setMicState('ready');
          setBrowserPermState('granted');

          // Immediately pass decoded mic recording into the communication system pipeline
          // while preserving dedicated Play / Replay / Use Recording controls below.
          const dspUrl = URL.createObjectURL(wavBlob);
          onAudioLoaded(decoded, dspUrl);
        } catch (err) {
          setMicState('error');
          setErrorMsg(
            err instanceof Error ? err.message : 'Unable to decode captured microphone audio.'
          );
        } finally {
          setIsDecoding(false);
        }
      };

      setRecSeconds(0);
      setMicState('recording');
      recorder.start(150);
      const startedAt = Date.now();
      recTimerRef.current = window.setInterval(() => {
        const elapsed = (Date.now() - startedAt) / 1000;
        setRecSeconds(elapsed);
        if (elapsed >= 60.0) {
          stopRecordingInternal();
        }
      }, 100);
    } catch (err) {
      cleanupMicRecordingHardware();
      const errName = err instanceof DOMException ? err.name : '';
      const rawMsg = err instanceof Error ? err.message : '';

      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setMicState('denied');
        setBrowserPermState('denied');
        setPermissionNotice(
          envCaps.inIframe
            ? 'Microphone access was denied by browser settings or blocked by the preview iframe. Click the address-bar lock/microphone icon to allow microphone access, open this app in a standalone tab, or upload an audio file instead.'
            : 'Microphone permission was denied. Click the lock/site-settings icon in your browser address bar, set Microphone to "Allow", and click Record Mic again (or upload an audio file).'
        );
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setMicState('error');
        setErrorMsg(
          'No microphone input device was found. Connect a microphone and try again, or upload an audio file.'
        );
      } else if (errName === 'NotReadableError' || errName === 'TrackStartError') {
        setMicState('error');
        setErrorMsg(
          'Your microphone is currently busy or locked by another application. Close other audio apps and retry.'
        );
      } else if (errName === 'SecurityError') {
        setMicState('denied');
        setPermissionNotice(
          'Microphone access blocked by browser security context or iframe permissions. Open the app in a standalone HTTPS tab or upload an audio file.'
        );
      } else {
        setMicState('error');
        setErrorMsg(
          rawMsg ? `Microphone access failed: ${rawMsg}` : 'Unable to access the microphone.'
        );
      }
    }
  };

  const handleUseMicDraftAsMessage = () => {
    if (!micDraft) return;
    setErrorMsg(null);
    const wavBlob =
      micDraft.data.channels > 1
        ? createWavBlobFromStereo(
            micDraft.data.left,
            micDraft.data.right,
            micDraft.data.sampleRate
          )
        : createWavBlobFromMono(micDraft.data.mono, micDraft.data.sampleRate);
    const url = URL.createObjectURL(wavBlob);
    onAudioLoaded(micDraft.data, url);
    setMicDraft((prev) => (prev ? { ...prev, applied: true } : prev));
  };

  const handleToggleMicDraftPlay = () => {
    const el = micDraftAudioRef.current;
    if (!el || !micDraft) return;
    if (isMicDraftPlaying) {
      el.pause();
      setIsMicDraftPlaying(false);
      return;
    }
    if (el.ended || el.currentTime >= micDraft.data.durationSec - 0.02) {
      el.currentTime = 0;
      setMicDraftTimeSec(0);
    }
    void el
      .play()
      .then(() => setIsMicDraftPlaying(true))
      .catch(() => setIsMicDraftPlaying(false));
  };

  const handleReplayMicDraft = () => {
    const el = micDraftAudioRef.current;
    if (!el || !micDraft) return;
    el.currentTime = 0;
    setMicDraftTimeSec(0);
    void el
      .play()
      .then(() => setIsMicDraftPlaying(true))
      .catch(() => setIsMicDraftPlaying(false));
  };

  const handlePlayPauseSegment = () => {
    const el = previewAudioRef.current;
    if (!el || !segmentPreviewWavUrl) return;
    if (isPreviewPlaying) {
      el.pause();
      setIsPreviewPlaying(false);
      onTransportEvent({ trackId: 'preview', isPlaying: false, timeSec: el.currentTime });
      return;
    }
    if (el.ended || el.currentTime >= safeDur - 0.02) {
      el.currentTime = 0;
      setPreviewElapsedSec(0);
    }
    void el
      .play()
      .then(() => {
        setIsPreviewPlaying(true);
        onTransportEvent({ trackId: 'preview', isPlaying: true, timeSec: el.currentTime });
      })
      .catch(() => setIsPreviewPlaying(false));
  };

  const handleRestartSegment = () => {
    const el = previewAudioRef.current;
    if (!el || !segmentPreviewWavUrl) return;
    el.currentTime = 0;
    setPreviewElapsedSec(0);
    void el
      .play()
      .then(() => {
        setIsPreviewPlaying(true);
        onTransportEvent({ trackId: 'preview', isPlaying: true, timeSec: 0 });
      })
      .catch(() => setIsPreviewPlaying(false));
  };

  const channelOptions: { id: CompareAudioChannelMode; label: string; disabled?: boolean }[] = [
    { id: 'stereo', label: 'Stereo' },
    { id: 'mono', label: 'Mono' },
    { id: 'left', label: 'Left' },
    { id: 'right', label: 'Right', disabled: audioData ? audioData.channels === 1 : false },
  ];

  return (
    <div className="space-y-3 rounded border border-slate-200 bg-slate-50/80 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <Volume2 className="h-3.5 w-3.5 text-blue-600" />
          Audio Input (WAV / MP3 / AAC / Live Mic)
        </span>
        <button
          type="button"
          onClick={handleLoadSampleAudio}
          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
        >
          Load Stereo Sample
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={isDecoding || micState === 'recording' || micState === 'requesting'}
          className="inline-flex items-center justify-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
        >
          <Upload className="h-3.5 w-3.5 text-blue-600" />
          {isDecoding ? 'Decoding...' : 'Upload Audio'}
        </button>

        <button
          type="button"
          onClick={handleToggleRecording}
          disabled={isDecoding || micState === 'requesting'}
          className={`inline-flex items-center justify-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
            micState === 'recording'
              ? 'border-rose-600 bg-rose-600 text-white hover:bg-rose-700'
              : micState === 'requesting'
                ? 'border-amber-500 bg-amber-50 text-amber-900'
                : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
          }`}
        >
          {micState === 'recording' ? (
            <>
              <Square className="h-3 w-3 fill-current" />
              Stop ({recSeconds.toFixed(1)}s)
            </>
          ) : micState === 'requesting' ? (
            <>
              <Mic className="h-3.5 w-3.5 animate-pulse text-amber-600" />
              Allow Mic...
            </>
          ) : (
            <>
              <Mic className="h-3.5 w-3.5 text-rose-600" />
              Record Mic
            </>
          )}
        </button>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".wav,.mp3,.ogg,.flac,.m4a,.aac,.mp4,.webm,audio/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFileUpload(f);
          e.target.value = '';
        }}
      />

      {/* Active Microphone Recording Status & Live Level Meter */}
      {micState === 'recording' && (
        <div className="rounded border border-rose-300 bg-rose-50/90 p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-semibold text-rose-900">
            <span className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-rose-600 animate-pulse" />
              Recording Live Audio...
            </span>
            <span className="font-mono tabular-nums">{recSeconds.toFixed(1)}s / 60.0s</span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded bg-rose-200/70">
            <div
              className="h-full bg-rose-600 transition-all duration-75"
              style={{ width: `${Math.max(4, Math.round(micLevel * 100))}%` }}
            />
          </div>
          <div className="text-[10px] text-rose-800">
            Click <strong>Stop</strong> above when finished to decode, preview, and process your recording.
          </div>
        </div>
      )}

      {/* Passive Permission & iframe Environment Warning */}
      {(permissionNotice ||
        (!envCaps.isSecure || envCaps.policyBlocked || browserPermState === 'denied')) && (
        <div className="rounded border border-amber-300 bg-amber-50 p-2.5 text-[11px] text-amber-950 space-y-1.5">
          <div className="flex items-start gap-1.5 font-semibold">
            <AlertTriangle className="h-3.5 w-3.5 text-amber-700 shrink-0 mt-0.5" />
            <span>
              {permissionNotice ??
                (!envCaps.isSecure
                  ? 'Microphone requires HTTPS or localhost.'
                  : envCaps.policyBlocked
                    ? 'Embedded preview frame restricts microphone permission.'
                    : 'Microphone permission is currently blocked in browser settings.')}
            </span>
          </div>
          <div className="text-[10px] text-amber-900 leading-relaxed">
            How to fix: Click the lock/mic icon in your browser address bar → set{' '}
            <strong>Microphone</strong> to <strong>Allow</strong> → retry{' '}
            <strong>Record Mic</strong>. Or upload any WAV/MP3/M4A file directly above.
          </div>
          {envCaps.inIframe && envCaps.standaloneUrl && (
            <a
              href={envCaps.standaloneUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 rounded border border-amber-400 bg-white px-2 py-0.5 text-[10px] font-semibold text-amber-900 hover:bg-amber-100"
            >
              <ExternalLink className="h-3 w-3" />
              Open Standalone Tab for Mic Access
            </a>
          )}
        </div>
      )}

      {errorMsg && (
        <div className="rounded border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800">
          {errorMsg}
        </div>
      )}

      {/* Recorded Microphone Clip Review & Apply Card */}
      {micDraft && micState !== 'recording' && (
        <div className="rounded border border-emerald-200 bg-emerald-50/70 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="flex items-center gap-1 font-semibold text-emerald-950">
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-700" />
              Recorded Mic Clip ({micDraft.data.durationSec.toFixed(2)}s)
            </span>
            <span className="font-mono text-[10px] text-emerald-800">
              {(micDraft.data.sampleRate / 1000).toFixed(1)} kHz
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={handleToggleMicDraftPlay}
              className="inline-flex items-center gap-1 rounded bg-emerald-900 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-800"
            >
              {isMicDraftPlaying ? (
                <>
                  <Pause className="h-3 w-3" /> Pause
                </>
              ) : (
                <>
                  <Play className="h-3 w-3" /> Listen
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleReplayMicDraft}
              className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100"
            >
              <RotateCcw className="h-3 w-3" /> Replay
            </button>
            <button
              type="button"
              onClick={handleUseMicDraftAsMessage}
              className="inline-flex items-center gap-1 rounded border border-blue-600 bg-blue-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-blue-700"
            >
              Use Recording as Message
            </button>
            <span className="ml-auto font-mono text-[10px] text-emerald-900 tabular-nums">
              {formatSecClock(micDraftTimeSec)} / {formatSecClock(micDraft.data.durationSec)}
            </span>
          </div>

          <audio
            ref={micDraftAudioRef}
            src={micDraft.wavUrl}
            onTimeUpdate={(e) => setMicDraftTimeSec(e.currentTarget.currentTime)}
            onPlay={() => setIsMicDraftPlaying(true)}
            onPause={() => setIsMicDraftPlaying(false)}
            onEnded={() => {
              setIsMicDraftPlaying(false);
              setMicDraftTimeSec(micDraft.data.durationSec);
            }}
            className="hidden"
          />
        </div>
      )}

      {audioData && (
        <div className="space-y-3 border-t border-slate-200/80 pt-2.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
            <span className="font-medium text-slate-800 truncate">{audioData.fileName}</span>
            <span className="font-mono shrink-0">
              {(audioData.sampleRate / 1000).toFixed(1)} kHz · {totalDur.toFixed(2)} s ·{' '}
              {audioData.channels}ch
            </span>
          </div>

          {/* Segment Telemetry Summary & Full Selection */}
          <div className="rounded border border-slate-200 bg-white p-2 space-y-2">
            <div className="grid grid-cols-4 gap-1 text-center font-mono text-[10px]">
              <div className="rounded bg-slate-50 px-1 py-1">
                <div className="text-slate-500">Total</div>
                <div className="font-semibold text-slate-900">{totalDur.toFixed(2)}s</div>
              </div>
              <div className="rounded bg-slate-50 px-1 py-1">
                <div className="text-slate-500">Start t₀</div>
                <div className="font-semibold text-slate-900">{safeStart.toFixed(2)}s</div>
              </div>
              <div className="rounded bg-slate-50 px-1 py-1">
                <div className="text-slate-500">End t₁</div>
                <div className="font-semibold text-slate-900">{selectedEnd.toFixed(2)}s</div>
              </div>
              <div className="rounded bg-blue-50 px-1 py-1">
                <div className="text-blue-700">Selected ΔT</div>
                <div className="font-semibold text-blue-900">{safeDur.toFixed(2)}s</div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-slate-500">
                Full file duration selectable (0.05 s – {totalDur.toFixed(2)} s)
              </span>
              <button
                type="button"
                onClick={() => {
                  onStartChange(0);
                  onDurationChange(Number(totalDur.toFixed(2)));
                }}
                className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700 hover:bg-blue-100 shrink-0"
              >
                Use Entire Audio
              </button>
            </div>
          </div>

          {/* Selected Segment Channel-Aware Audio Preview Player */}
          {segmentPreviewWavUrl && (
            <div className="rounded border border-slate-200 bg-white p-2 space-y-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handlePlayPauseSegment}
                    className="inline-flex items-center gap-1 rounded bg-slate-900 px-2 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                  >
                    {isPreviewPlaying ? (
                      <>
                        <Pause className="h-3 w-3" /> Pause
                      </>
                    ) : previewElapsedSec > 0.02 && previewElapsedSec < safeDur - 0.02 ? (
                      <>
                        <Play className="h-3 w-3" /> Resume
                      </>
                    ) : (
                      <>
                        <Play className="h-3 w-3" /> Play Segment
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={handleRestartSegment}
                    title="Restart selected segment"
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <RotateCcw className="h-3 w-3" /> Restart
                  </button>
                </div>
                <span className="font-mono text-[10px] text-slate-600 tabular-nums">
                  {formatSecClock(previewElapsedSec)} / {formatSecClock(safeDur)}
                </span>
              </div>

              <input
                type="range"
                min={0}
                max={safeDur}
                step={0.01}
                value={Math.min(safeDur, previewElapsedSec)}
                onChange={(e) => {
                  const offset = Number(e.target.value);
                  setPreviewElapsedSec(offset);
                  if (previewAudioRef.current) {
                    previewAudioRef.current.currentTime = offset;
                  }
                  onTransportEvent({
                    trackId: 'preview',
                    isPlaying: isPreviewPlaying,
                    timeSec: offset,
                  });
                }}
                aria-label="Audio segment preview progress"
                className="w-full accent-blue-600 h-1.5 cursor-pointer"
              />

              <audio
                ref={previewAudioRef}
                src={segmentPreviewWavUrl}
                onTimeUpdate={(e) => {
                  const t = e.currentTarget.currentTime;
                  setPreviewElapsedSec(t);
                  onTransportEvent({
                    trackId: 'preview',
                    isPlaying: !e.currentTarget.paused,
                    timeSec: t,
                  });
                }}
                onPause={(e) => {
                  setIsPreviewPlaying(false);
                  onTransportEvent({
                    trackId: 'preview',
                    isPlaying: false,
                    timeSec: e.currentTarget.currentTime,
                  });
                }}
                onPlay={(e) => {
                  setIsPreviewPlaying(true);
                  onTransportEvent({
                    trackId: 'preview',
                    isPlaying: true,
                    timeSec: e.currentTarget.currentTime,
                  });
                }}
                onEnded={() => {
                  setIsPreviewPlaying(false);
                  setPreviewElapsedSec(safeDur);
                  onTransportEvent({ trackId: 'preview', isPlaying: false, timeSec: safeDur });
                }}
                className="hidden"
              />
            </div>
          )}

          {/* Channel selection: Stereo / Mono / Left / Right */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-600">Audio Channel</span>
            <div className="flex gap-1">
              {channelOptions.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => onChannelChange(ch.id)}
                  disabled={ch.disabled}
                  className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                    audioChannel === ch.id
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40'
                  }`}
                >
                  {ch.label}
                </button>
              ))}
            </div>
          </div>

          {/* Start Time Slider + Exact Numeric Entry */}
          <div className="space-y-1">
            <ControlSlider
              label="Segment Start t₀"
              value={safeStart}
              min={0}
              max={Number(maxStart.toFixed(2))}
              step={totalDur > 10 ? 0.1 : 0.02}
              unit="s"
              decimals={2}
              onChange={(v) => {
                const nextStart = clampNum(v, 0, maxStart);
                onStartChange(nextStart);
                const avail = Math.max(0.05, Number((totalDur - nextStart).toFixed(2)));
                if (audioDurationSec > avail) {
                  onDurationChange(avail);
                }
              }}
            />
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <label htmlFor="audio-start-num" className="text-slate-600">
                Exact Start t₀ (s)
              </label>
              <input
                id="audio-start-num"
                type="number"
                min={0}
                max={Number(maxStart.toFixed(2))}
                step={0.01}
                value={Number(safeStart.toFixed(2))}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (!Number.isFinite(val)) return;
                  const nextStart = clampNum(val, 0, maxStart);
                  onStartChange(nextStart);
                  const avail = Math.max(0.05, Number((totalDur - nextStart).toFixed(2)));
                  if (audioDurationSec > avail) {
                    onDurationChange(avail);
                  }
                }}
                className="w-24 rounded border border-slate-300 bg-white px-2 py-0.5 text-right font-mono text-[11px] text-slate-800"
              />
            </div>
          </div>

          {/* Duration Slider + Exact Numeric Entry */}
          <div className="space-y-1">
            <ControlSlider
              label="Segment Duration ΔT"
              value={safeDur}
              min={0.05}
              max={Number(maxDur.toFixed(2))}
              step={maxDur > 10 ? 0.1 : 0.02}
              unit="s"
              decimals={2}
              onChange={(v) => onDurationChange(clampNum(v, 0.05, maxDur))}
            />
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <label htmlFor="audio-dur-num" className="text-slate-600">
                Exact Duration ΔT (s)
              </label>
              <input
                id="audio-dur-num"
                type="number"
                min={0.05}
                max={Number(maxDur.toFixed(2))}
                step={0.01}
                value={Number(safeDur.toFixed(2))}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  if (!Number.isFinite(val)) return;
                  onDurationChange(clampNum(val, 0.05, maxDur));
                }}
                className="w-24 rounded border border-slate-300 bg-white px-2 py-0.5 text-right font-mono text-[11px] text-slate-800"
              />
            </div>
          </div>

          <ControlSlider
            label="Baseband Bandwidth W"
            value={audioBandwidthHz}
            min={500}
            max={3400}
            step={100}
            unit="Hz"
            decimals={0}
            onChange={onBandwidthChange}
          />
        </div>
      )}
    </div>
  );
}

interface CompareVideoControlsProps {
  metadata: FullColorVideoMetadata | null;
  frames: ExtractedVideoFrameData[];
  totalExtractedFrames: number;
  selectedFrameIdx: number;
  videoObjectUrl: string | null;
  videoStartSec: number;
  videoDurationSec: number;
  qualityPreset: VideoQualityPreset;
  fpsOption: VideoFpsOption;
  scanRow: number;
  scanBandwidthHz: number;
  onVideoLoaded: (
    meta: FullColorVideoMetadata,
    frames: ExtractedVideoFrameData[],
    objectUrl: string | null
  ) => void;
  onQualityPresetChange: (preset: VideoQualityPreset) => void;
  onFpsOptionChange: (fps: VideoFpsOption) => void;
  onFrameIndexChange: (idx: number) => void;
  onVideoStartChange: (sec: number) => void;
  onVideoDurationChange: (sec: number) => void;
  onScanRowChange: (row: number) => void;
  onScanBandwidthChange: (hz: number) => void;
}

const QUALITY_OPTIONS: { id: VideoQualityPreset; label: string; hint: string }[] = [
  { id: 'fast', label: '64p Fast', hint: 'Fastest DSP' },
  { id: 'balanced', label: '96p Bal.', hint: 'Recommended' },
  { id: 'high', label: '128p High', hint: 'Sharper' },
  { id: 'ultra', label: '160p Crisp', hint: 'Max Detail' },
];

const FPS_OPTIONS: { id: VideoFpsOption; label: string }[] = [
  { id: 'original', label: 'Original FPS' },
  { id: '24', label: '24 fps' },
  { id: '15', label: '15 fps' },
  { id: '10', label: '10 fps' },
];

export function CompareVideoControls({
  metadata,
  frames,
  totalExtractedFrames,
  selectedFrameIdx,
  videoObjectUrl,
  videoStartSec,
  videoDurationSec,
  qualityPreset,
  fpsOption,
  scanRow,
  scanBandwidthHz,
  onVideoLoaded,
  onQualityPresetChange,
  onFpsOptionChange,
  onFrameIndexChange,
  onVideoStartChange,
  onVideoDurationChange,
  onScanRowChange,
  onScanBandwidthChange,
}: CompareVideoControlsProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const extractAbortRef = useRef<AbortController | null>(null);
  const [extractPct, setExtractPct] = useState<number | null>(null);
  const [extractDetail, setExtractDetail] = useState<string>('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showScanlineOpts, setShowScanlineOpts] = useState<boolean>(false);

  const runExtractionFromUrl = async (
    url: string,
    fileName: string,
    preset: VideoQualityPreset,
    fpsOpt: VideoFpsOption,
    revokeOnError: boolean,
    fileSizeBytes?: number,
    mimeType?: string
  ) => {
    extractAbortRef.current?.abort();
    const ac = new AbortController();
    extractAbortRef.current = ac;

    setErrorMsg(null);
    setExtractPct(0);
    setExtractDetail('Probing video...');

    try {
      const { metadata: meta, frames: extracted } = await extractCompareFullColorVideoFrames(
        url,
        fileName,
        {
          qualityPreset: preset,
          fpsOption: fpsOpt,
          fileSizeBytes,
          mimeType,
          abortSignal: ac.signal,
          onProgress: (pct, detail) => {
            setExtractPct(pct);
            setExtractDetail(detail);
          },
        }
      );
      onVideoLoaded(meta, extracted, url);
    } catch (err) {
      if (revokeOnError) URL.revokeObjectURL(url);
      if (err instanceof Error && err.message.includes('cancelled')) return;
      setErrorMsg(err instanceof Error ? err.message : 'Unable to extract video frames.');
    } finally {
      if (extractAbortRef.current === ac) {
        setExtractPct(null);
        setExtractDetail('');
      }
    }
  };

  const handleVideoFile = async (file: File) => {
    const url = URL.createObjectURL(file);
    await runExtractionFromUrl(
      url,
      file.name,
      qualityPreset,
      fpsOption,
      true,
      file.size,
      file.type || undefined
    );
  };

  const handleLoadSyntheticVideo = (
    preset = qualityPreset,
    fpsOpt = fpsOption
  ) => {
    extractAbortRef.current?.abort();
    setErrorMsg(null);
    const { metadata: meta, frames: synthFrames } = generateFullColorTestVideo(
      preset,
      fpsOpt,
      3.0
    );
    onVideoLoaded(meta, synthFrames, null);
  };

  const handleChangeQuality = (nextPreset: VideoQualityPreset) => {
    onQualityPresetChange(nextPreset);
    if (!metadata) return;
    if (videoObjectUrl && !metadata.isSynthetic) {
      void runExtractionFromUrl(
        videoObjectUrl,
        metadata.fileName,
        nextPreset,
        fpsOption,
        false,
        metadata.fileSizeBytes,
        metadata.mimeType
      );
    } else {
      handleLoadSyntheticVideo(nextPreset, fpsOption);
    }
  };

  const handleChangeFps = (nextFps: VideoFpsOption) => {
    onFpsOptionChange(nextFps);
    if (!metadata) return;
    if (videoObjectUrl && !metadata.isSynthetic) {
      void runExtractionFromUrl(
        videoObjectUrl,
        metadata.fileName,
        qualityPreset,
        nextFps,
        false,
        metadata.fileSizeBytes,
        metadata.mimeType
      );
    } else {
      handleLoadSyntheticVideo(qualityPreset, nextFps);
    }
  };

  const activeFrame = frames[selectedFrameIdx] ?? frames[0] ?? null;
  const totalDur = metadata?.durationSec ?? 0;
  const maxStart = metadata ? Math.max(0, Number((totalDur - 0.1).toFixed(2))) : 0;
  const safeVStart = metadata ? clampNum(videoStartSec, 0, maxStart) : 0;
  const maxVDur = metadata ? Math.max(0.1, Number((totalDur - safeVStart).toFixed(2))) : 1;
  const safeVDur = metadata ? clampNum(videoDurationSec, 0.1, maxVDur) : 1;
  const safeVEnd = metadata ? Math.min(totalDur, safeVStart + safeVDur) : 0;

  return (
    <div className="space-y-3 rounded border border-slate-200 bg-slate-50/80 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <Film className="h-3.5 w-3.5 text-blue-600" />
          Full-Color Video Input
        </span>
        <button
          type="button"
          onClick={() => handleLoadSyntheticVideo()}
          disabled={extractPct !== null}
          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
        >
          Load Test Video
        </button>
      </div>

      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        disabled={extractPct !== null}
        className="flex w-full items-center justify-center gap-1.5 rounded border border-blue-600 bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
      >
        <Upload className="h-3.5 w-3.5" />
        {extractPct !== null
          ? `Extracting (${extractPct}%${extractDetail ? ` · ${extractDetail}` : ''})...`
          : 'Upload My Video (MP4 / WebM / MOV)'}
      </button>

      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/webm,video/quicktime,video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleVideoFile(f);
          e.target.value = '';
        }}
      />

      {extractPct !== null && (
        <div className="space-y-1">
          <div className="h-1.5 w-full overflow-hidden rounded bg-slate-200">
            <div
              className="h-full bg-blue-600 transition-all"
              style={{ width: `${extractPct}%` }}
            />
          </div>
          {extractDetail && <div className="text-[10px] text-slate-600">{extractDetail}</div>}
        </div>
      )}

      {/* Processing Resolution & Frame Rate Controls */}
      <div className="space-y-2 rounded border border-slate-200 bg-white p-2.5">
        <div className="space-y-1">
          <div className="text-[11px] font-medium text-slate-700">
            Processing Resolution (Preserves Aspect Ratio)
          </div>
          <div className="grid grid-cols-4 gap-1">
            {QUALITY_OPTIONS.map((q) => (
              <button
                key={q.id}
                type="button"
                disabled={extractPct !== null}
                onClick={() => handleChangeQuality(q.id)}
                title={q.hint}
                className={`rounded border px-1.5 py-1 text-[10px] font-semibold transition-colors ${
                  qualityPreset === q.id
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {q.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1">
          <div className="text-[11px] font-medium text-slate-700">Transmission Frame Rate</div>
          <div className="grid grid-cols-4 gap-1">
            {FPS_OPTIONS.map((fOpt) => (
              <button
                key={fOpt.id}
                type="button"
                disabled={extractPct !== null}
                onClick={() => handleChangeFps(fOpt.id)}
                className={`rounded border px-1.5 py-1 text-[10px] font-semibold transition-colors ${
                  fpsOption === fOpt.id
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {fOpt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="rounded border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800">
          {errorMsg}
        </div>
      )}

      {metadata && activeFrame && (
        <div className="space-y-3 border-t border-slate-200/80 pt-2.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
            <span className="font-medium text-slate-800 truncate">{metadata.fileName}</span>
            <span className="font-mono shrink-0">
              {metadata.extractWidth}×{metadata.extractHeight} · {metadata.extractedFps.toFixed(1)}fps
            </span>
          </div>

          <div className="rounded border border-slate-200 bg-white p-2 space-y-2">
            <div className="grid grid-cols-4 gap-1 text-center font-mono text-[10px]">
              <div className="rounded bg-slate-50 px-1 py-1">
                <div className="text-slate-500">Duration</div>
                <div className="font-semibold text-slate-900">{totalDur.toFixed(2)}s</div>
              </div>
              <div className="rounded bg-slate-50 px-1 py-1">
                <div className="text-slate-500">Native</div>
                <div className="font-semibold text-slate-900">
                  {metadata.nativeWidth}×{metadata.nativeHeight}
                </div>
              </div>
              <div className="rounded bg-slate-50 px-1 py-1">
                <div className="text-slate-500">FPS</div>
                <div className="font-semibold text-slate-900">
                  {metadata.extractedFps.toFixed(1)}
                </div>
              </div>
              <div className="rounded bg-blue-50 px-1 py-1">
                <div className="text-blue-700">Frames</div>
                <div className="font-semibold text-blue-900">
                  {frames.length}/{totalExtractedFrames}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-slate-500">
                Window: {safeVStart.toFixed(2)}–{safeVEnd.toFixed(2)}s (ΔT={safeVDur.toFixed(2)}s)
              </span>
              <button
                type="button"
                onClick={() => {
                  onVideoStartChange(0);
                  onVideoDurationChange(Number(totalDur.toFixed(2)));
                }}
                className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-semibold text-blue-700 hover:bg-blue-100 shrink-0"
              >
                Use Entire Video
              </button>
            </div>
          </div>

          {/* Video Segment Start t0 */}
          <div className="space-y-1">
            <ControlSlider
              label="Video Segment Start t₀"
              value={safeVStart}
              min={0}
              max={Number(maxStart.toFixed(2))}
              step={totalDur > 10 ? 0.1 : 0.05}
              unit="s"
              decimals={2}
              onChange={(v) => {
                const nextStart = clampNum(v, 0, maxStart);
                onVideoStartChange(nextStart);
                const avail = Math.max(0.1, Number((totalDur - nextStart).toFixed(2)));
                if (videoDurationSec > avail) {
                  onVideoDurationChange(avail);
                }
              }}
            />
          </div>

          {/* Video Segment Duration ΔT */}
          <div className="space-y-1">
            <ControlSlider
              label="Video Segment Duration ΔT"
              value={safeVDur}
              min={0.1}
              max={Number(maxVDur.toFixed(2))}
              step={maxVDur > 10 ? 0.1 : 0.05}
              unit="s"
              decimals={2}
              onChange={(v) => onVideoDurationChange(clampNum(v, 0.1, maxVDur))}
            />
          </div>

          <ControlSlider
            label="Inspected Frame"
            value={Math.min(frames.length, selectedFrameIdx + 1)}
            min={1}
            max={Math.max(1, frames.length)}
            step={1}
            unit={`/ ${frames.length}`}
            decimals={0}
            onChange={(v) => onFrameIndexChange(Math.max(0, Math.min(frames.length - 1, v - 1)))}
          />

          {/* Optional Scanline Controls */}
          <div className="border-t border-slate-200/80 pt-2">
            <button
              type="button"
              onClick={() => setShowScanlineOpts((s) => !s)}
              className="text-[11px] font-medium text-blue-700 hover:underline"
            >
              {showScanlineOpts
                ? 'Hide Optional 1D Scanline Settings'
                : 'Optional: 1D Scanline Signal Settings'}
            </button>
            {showScanlineOpts && (
              <div className="mt-2 space-y-2">
                <ControlSlider
                  label="Scanline Row y"
                  value={Math.min(activeFrame.height - 1, scanRow)}
                  min={0}
                  max={Math.max(1, activeFrame.height - 1)}
                  step={1}
                  unit="px"
                  decimals={0}
                  onChange={onScanRowChange}
                />

                <ControlSlider
                  label="Scanline LPF Bandwidth W"
                  value={scanBandwidthHz}
                  min={35}
                  max={180}
                  step={5}
                  unit="Hz"
                  decimals={0}
                  onChange={onScanBandwidthChange}
                />
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
