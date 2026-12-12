import { useEffect, useRef, useState } from 'react';
import { Film, Mic, Pause, Play, Square, Upload, Volume2 } from 'lucide-react';
import { ControlSlider } from '../ControlSlider';
import {
  decodeMultiChannelAudioFile,
  extractVideoFramesFromFile,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
  type AudioChannelChoice,
  type ExtractedVideoFrameData,
  type ExtractedVideoMetadata,
  type MultiChannelAudioData,
} from '../../dsp/mediaInputs';
import { createWavBlobFromMono, createWavBlobFromStereo } from '../../dsp/webAudio';

export type CompareInputSource = 'math' | 'audio' | 'video';

interface CompareAudioControlsProps {
  audioData: MultiChannelAudioData | null;
  audioChannel: AudioChannelChoice;
  audioStartSec: number;
  audioDurationSec: number;
  audioBandwidthHz: number;
  audioSourceUrl: string | null;
  onAudioLoaded: (data: MultiChannelAudioData, sourceUrl: string) => void;
  onChannelChange: (ch: AudioChannelChoice) => void;
  onStartChange: (sec: number) => void;
  onDurationChange: (sec: number) => void;
  onBandwidthChange: (hz: number) => void;
}

export function CompareAudioControls({
  audioData,
  audioChannel,
  audioStartSec,
  audioDurationSec,
  audioBandwidthHz,
  audioSourceUrl,
  onAudioLoaded,
  onChannelChange,
  onStartChange,
  onDurationChange,
  onBandwidthChange,
}: CompareAudioControlsProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recTimerRef = useRef<number | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const [isRecording, setIsRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);
  const [isPreviewPlaying, setIsPreviewPlaying] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDecoding, setIsDecoding] = useState(false);

  // Clean up microphone stream & timers on unmount
  useEffect(() => {
    return () => {
      if (recTimerRef.current !== null) {
        window.clearInterval(recTimerRef.current);
      }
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
    };
  }, []);

  // Reset playing state when source URL changes
  useEffect(() => {
    setIsPreviewPlaying(false);
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.currentTime = 0;
    }
  }, [audioSourceUrl]);

  const handleFileUpload = async (file: File) => {
    setErrorMsg(null);
    setIsDecoding(true);
    try {
      const decoded = await decodeMultiChannelAudioFile(file);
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
    const sample = generateSyntheticStereoTestAudio(44100, 1.5);
    const blob = createWavBlobFromStereo(sample.left, sample.right, sample.sampleRate);
    const url = URL.createObjectURL(blob);
    onAudioLoaded(sample, url);
  };

  const stopRecordingInternal = () => {
    if (recTimerRef.current !== null) {
      window.clearInterval(recTimerRef.current);
      recTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const handleToggleRecording = async () => {
    setErrorMsg(null);
    if (isRecording) {
      stopRecordingInternal();
      return;
    }

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getUserMedia
    ) {
      setErrorMsg('Live microphone recording is not supported in this browser environment.');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      setErrorMsg('MediaRecorder API is unavailable in this browser.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;
      chunksRef.current = [];
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (blob.size < 64) {
          setErrorMsg('Recorded audio was empty. Speak closer to the microphone and retry.');
          return;
        }
        setIsDecoding(true);
        try {
          const recFile = new File([blob], 'microphone-capture.webm', {
            type: blob.type || 'audio/webm',
          });
          const decoded = await decodeMultiChannelAudioFile(recFile);
          // Also build clean WAV URL so <audio> playback seeks consistently across browsers
          const wavBlob = createWavBlobFromMono(decoded.mono, decoded.sampleRate);
          const url = URL.createObjectURL(wavBlob);
          onAudioLoaded(decoded, url);
        } catch (err) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Unable to decode captured microphone audio.'
          );
        } finally {
          setIsDecoding(false);
        }
      };

      setRecSeconds(0);
      setIsRecording(true);
      recorder.start(150);
      const startedAt = Date.now();
      recTimerRef.current = window.setInterval(() => {
        const elapsed = (Date.now() - startedAt) / 1000;
        setRecSeconds(elapsed);
        if (elapsed >= 8.0) {
          stopRecordingInternal();
        }
      }, 100);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `Microphone access failed: ${err.message}`
          : 'Microphone permission was denied.'
      );
    }
  };

  const toggleSourcePreview = () => {
    const el = previewAudioRef.current;
    if (!el || !audioSourceUrl) return;
    if (isPreviewPlaying) {
      el.pause();
      setIsPreviewPlaying(false);
    } else {
      void el
        .play()
        .then(() => setIsPreviewPlaying(true))
        .catch(() => setIsPreviewPlaying(false));
    }
  };

  const maxStart = audioData ? Math.max(0.02, audioData.durationSec - audioDurationSec) : 0.8;

  return (
    <div className="space-y-3 rounded border border-slate-200 bg-slate-50/80 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <Volume2 className="h-3.5 w-3.5 text-blue-600" />
          Audio Input (WAV / MP3 / Live Mic)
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
          disabled={isDecoding || isRecording}
          className="inline-flex items-center justify-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
        >
          <Upload className="h-3.5 w-3.5 text-blue-600" />
          {isDecoding ? 'Decoding...' : 'Upload Audio'}
        </button>

        <button
          type="button"
          onClick={handleToggleRecording}
          disabled={isDecoding}
          className={`inline-flex items-center justify-center gap-1.5 rounded border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
            isRecording
              ? 'border-rose-600 bg-rose-600 text-white hover:bg-rose-700'
              : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
          }`}
        >
          {isRecording ? (
            <>
              <Square className="h-3 w-3 fill-current" />
              Stop ({recSeconds.toFixed(1)}s)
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
        accept=".wav,.mp3,.ogg,.flac,.m4a,.aac,.webm,audio/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleFileUpload(f);
          e.target.value = '';
        }}
      />

      {errorMsg && (
        <div className="rounded border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800">
          {errorMsg}
        </div>
      )}

      {audioData && (
        <div className="space-y-3 border-t border-slate-200/80 pt-2.5">
          <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
            <span className="font-medium text-slate-800 truncate">{audioData.fileName}</span>
            <span className="font-mono shrink-0">
              {(audioData.sampleRate / 1000).toFixed(1)} kHz · {audioData.durationSec.toFixed(2)} s ·{' '}
              {audioData.channels}ch
            </span>
          </div>

          {audioSourceUrl && (
            <div className="flex items-center gap-2 rounded border border-slate-200 bg-white px-2.5 py-1.5">
              <button
                type="button"
                onClick={toggleSourcePreview}
                className="inline-flex items-center gap-1 rounded bg-slate-900 px-2 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 shrink-0"
              >
                {isPreviewPlaying ? (
                  <>
                    <Pause className="h-3 w-3" /> Pause
                  </>
                ) : (
                  <>
                    <Play className="h-3 w-3" /> Play Full
                  </>
                )}
              </button>
              <audio
                ref={previewAudioRef}
                src={audioSourceUrl}
                controls
                onEnded={() => setIsPreviewPlaying(false)}
                onPause={() => setIsPreviewPlaying(false)}
                onPlay={() => setIsPreviewPlaying(true)}
                className="h-7 w-full"
              />
            </div>
          )}

          {/* Channel selection */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium text-slate-600">Audio Channel</span>
            <div className="flex gap-1">
              {(['mono', 'left', 'right'] as AudioChannelChoice[]).map((ch) => (
                <button
                  key={ch}
                  type="button"
                  onClick={() => onChannelChange(ch)}
                  disabled={audioData.channels === 1 && ch === 'right'}
                  className={`rounded border px-2.5 py-0.5 text-[11px] font-medium capitalize ${
                    audioChannel === ch
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100 disabled:opacity-40'
                  }`}
                >
                  {ch}
                </button>
              ))}
            </div>
          </div>

          <ControlSlider
            label="Segment Start t₀"
            value={Math.min(maxStart, audioStartSec)}
            min={0}
            max={Number(maxStart.toFixed(2))}
            step={0.02}
            unit="s"
            decimals={2}
            onChange={onStartChange}
          />

          <ControlSlider
            label="Segment Length ΔT"
            value={audioDurationSec}
            min={0.1}
            max={0.4}
            step={0.02}
            unit="s"
            decimals={2}
            onChange={onDurationChange}
          />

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
  metadata: ExtractedVideoMetadata | null;
  frames: ExtractedVideoFrameData[];
  selectedFrameIdx: number;
  scanRow: number;
  scanBandwidthHz: number;
  onVideoLoaded: (
    meta: ExtractedVideoMetadata,
    frames: ExtractedVideoFrameData[],
    objectUrl: string | null
  ) => void;
  onFrameIndexChange: (idx: number) => void;
  onScanRowChange: (row: number) => void;
  onScanBandwidthChange: (hz: number) => void;
}

export function CompareVideoControls({
  metadata,
  frames,
  selectedFrameIdx,
  scanRow,
  scanBandwidthHz,
  onVideoLoaded,
  onFrameIndexChange,
  onScanRowChange,
  onScanBandwidthChange,
}: CompareVideoControlsProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [extractPct, setExtractPct] = useState<number | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleVideoFile = async (file: File) => {
    setErrorMsg(null);
    setExtractPct(0);
    const url = URL.createObjectURL(file);
    try {
      const { metadata: meta, frames: extracted } = await extractVideoFramesFromFile(
        url,
        file.name,
        96,
        24,
        (pct) => setExtractPct(pct)
      );
      onVideoLoaded(meta, extracted, url);
    } catch (err) {
      URL.revokeObjectURL(url);
      setErrorMsg(err instanceof Error ? err.message : 'Unable to extract video frames.');
    } finally {
      setExtractPct(null);
    }
  };

  const handleLoadSyntheticVideo = () => {
    setErrorMsg(null);
    const { metadata: meta, frames: synthFrames } = generateSyntheticVideoFrames(96, 72, 16, 2.0);
    onVideoLoaded(meta, synthFrames, null);
  };

  const activeFrame = frames[selectedFrameIdx] ?? frames[0] ?? null;

  return (
    <div className="space-y-3 rounded border border-slate-200 bg-slate-50/80 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
          <Film className="h-3.5 w-3.5 text-blue-600" />
          Video Input (Frame-to-Signal)
        </span>
        <button
          type="button"
          onClick={handleLoadSyntheticVideo}
          className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
        >
          Load Test Video
        </button>
      </div>

      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        disabled={extractPct !== null}
        className="flex w-full items-center justify-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
      >
        <Upload className="h-3.5 w-3.5 text-blue-600" />
        {extractPct !== null ? `Extracting Frames (${extractPct}%)...` : 'Upload Video (MP4 / WebM)'}
      </button>

      <input
        ref={fileInputRef}
        type="file"
        accept="video/mp4,video/webm,video/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void handleVideoFile(f);
          e.target.value = '';
        }}
      />

      {extractPct !== null && (
        <div className="h-1.5 w-full overflow-hidden rounded bg-slate-200">
          <div
            className="h-full bg-blue-600 transition-all"
            style={{ width: `${extractPct}%` }}
          />
        </div>
      )}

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
              {metadata.extractWidth}×{metadata.extractHeight} · {frames.length}f
            </span>
          </div>

          <ControlSlider
            label="Active Frame Index"
            value={selectedFrameIdx + 1}
            min={1}
            max={Math.max(1, frames.length)}
            step={1}
            unit={`/ ${frames.length}`}
            decimals={0}
            onChange={(v) => onFrameIndexChange(Math.max(0, Math.min(frames.length - 1, v - 1)))}
          />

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
  );
}
