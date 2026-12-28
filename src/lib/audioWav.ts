/**
 * In-browser 16 kHz mono 16-bit PCM WAV encoder, real-time microphone recorder
 * with live RMS level callback, WAV decoder, and real-time Web Speech API live transcriber.
 */

export function encodeMonoPcmWav(samples: Float32Array, inputSampleRate: number, targetSampleRate = 16000): Blob {
  let pcm = samples;
  if (inputSampleRate !== targetSampleRate && samples.length > 0) {
    const ratio = inputSampleRate / targetSampleRate;
    const outLen = Math.max(1, Math.floor(samples.length / ratio));
    const resampled = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const idx = i * ratio;
      const i0 = Math.floor(idx);
      const i1 = Math.min(samples.length - 1, i0 + 1);
      const frac = idx - i0;
      resampled[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
    }
    pcm = resampled;
  }

  const buffer = new ArrayBuffer(44 + pcm.length * 2);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + pcm.length * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, targetSampleRate, true);
  view.setUint32(28, targetSampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, pcm.length * 2, true);

  let offset = 44;
  for (let i = 0; i < pcm.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export async function decodeAudioFileToMonoPcm(file: File | Blob): Promise<{ samples: Float32Array; sampleRate: number }> {
  const arr = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(arr.slice(0));
    const sr = decoded.sampleRate;
    const len = decoded.length;
    const mono = new Float32Array(len);
    const chCount = decoded.numberOfChannels;
    for (let c = 0; c < chCount; c++) {
      const chData = decoded.getChannelData(c);
      for (let i = 0; i < len; i++) mono[i] += chData[i] / chCount;
    }
    return { samples: mono, sampleRate: sr };
  } finally {
    await ctx.close();
  }
}

export interface BrowserAcousticFeatures {
  duration_seconds: number;
  pitch_mean_hz: number;
  pitch_std_hz: number;
  pitch_variance: number;
  jitter_local: number;
  shimmer_local: number;
  speech_rate_wpm: number;
  pause_frequency: number;
  pause_ratio: number;
  volume_mean_rms: number;
  volume_variance: number;
  ambient_noise_floor_db: number;
  snr_db: number;
  spectral_flatness: number;
  tone_change_delta: number;
  shakiness_score: number;
  ambient_noise_level: "low" | "moderate" | "high";
}

export interface SpeakerBaseline {
  pitch_mean_hz: number;
  speech_rate_wpm: number;
  volume_mean_rms: number;
}

function estimateF0Autocorr(frame: Float32Array, sr: number, fmin = 70, fmax = 420): number {
  let mean = 0;
  for (let i = 0; i < frame.length; i++) mean += frame[i];
  mean /= frame.length;

  // Downsample by 2 for smooth, fast browser autocorrelation.
  const dsLen = Math.floor(frame.length / 2);
  const ds = new Float32Array(dsLen);
  let e0 = 0;
  for (let i = 0; i < dsLen; i++) {
    const v = frame[i * 2] - mean;
    ds[i] = v;
    e0 += v * v;
  }
  if (e0 < 1e-6) return 0;

  const dsSr = sr / 2;
  const minLag = Math.max(2, Math.floor(dsSr / fmax));
  const maxLag = Math.min(dsLen - 2, Math.floor(dsSr / fmin));
  let bestR = 0;
  let bestLag = 0;
  for (let lag = minLag; lag < maxLag; lag++) {
    let s = 0;
    for (let j = 0; j < dsLen - lag; j++) s += ds[j] * ds[j + lag];
    const r = s / e0;
    if (r > bestR) {
      bestR = r;
      bestLag = lag;
    }
  }
  return bestR >= 0.30 && bestLag > 0 ? dsSr / bestLag : 0;
}

export function extractBrowserAcousticFeatures(
  samples: Float32Array,
  sampleRate: number,
  transcriptWordCount?: number,
  baseline?: SpeakerBaseline | null
): BrowserAcousticFeatures {
  const duration = samples.length / Math.max(sampleRate, 1);
  if (samples.length < 256 || duration < 0.05) {
    return {
      duration_seconds: Number(duration.toFixed(2)),
      pitch_mean_hz: 0,
      pitch_std_hz: 0,
      pitch_variance: 0,
      jitter_local: 0,
      shimmer_local: 0,
      speech_rate_wpm: 0,
      pause_frequency: 0,
      pause_ratio: 1,
      volume_mean_rms: 0,
      volume_variance: 0,
      ambient_noise_floor_db: -90,
      snr_db: 0,
      spectral_flatness: 0,
      tone_change_delta: 0,
      shakiness_score: 0,
      ambient_noise_level: "low",
    };
  }

  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i]);
    if (a > peak) peak = a;
  }
  const scale = peak > 1 ? 1 / peak : 1;

  const frameSize = Math.max(128, Math.floor(sampleRate * 0.032));
  const hopSize = Math.max(64, Math.floor(sampleRate * 0.016));
  const numFrames = Math.max(1, 1 + Math.floor((samples.length - frameSize) / hopSize));
  const rmsFrames: number[] = [];
  const f0Stride = Math.max(1, Math.floor(numFrames / 140));

  for (let f = 0; f < numFrames; f++) {
    const start = f * hopSize;
    let sumSq = 0;
    for (let i = 0; i < frameSize && start + i < samples.length; i++) {
      const v = samples[start + i] * scale;
      sumSq += v * v;
    }
    rmsFrames.push(Math.sqrt(sumSq / frameSize));
  }

  const sorted = [...rmsFrames].sort((a, b) => a - b);
  const noiseRms = sorted[Math.min(sorted.length - 1, Math.floor(0.15 * sorted.length))];
  const speechRms = sorted[Math.min(sorted.length - 1, Math.floor(0.85 * sorted.length))];
  const noiseFloorDb = 20 * Math.log10(Math.max(noiseRms, 1e-6));
  const snrDb = Math.max(-5, Math.min(55, 20 * Math.log10(Math.max(speechRms, 1e-5) / Math.max(noiseRms, 1e-6))));

  const meanRms = rmsFrames.reduce((a, b) => a + b, 0) / rmsFrames.length;
  const stdRms = Math.sqrt(rmsFrames.reduce((a, b) => a + (b - meanRms) ** 2, 0) / rmsFrames.length);
  const vadThresh = Math.max(noiseRms * 2.2, meanRms * 0.35, 0.002);
  const voiced = rmsFrames.map(r => r >= vadThresh);
  const pauseRatio = 1 - voiced.filter(Boolean).length / voiced.length;

  let transitions = 0;
  for (let i = 1; i < voiced.length; i++) {
    if (!voiced[i] && voiced[i - 1]) transitions++;
  }
  const pauseFreq = transitions / Math.max(duration, 0.01);

  const f0Vals: number[] = [];
  const ampVals: number[] = [];
  const frameBuf = new Float32Array(frameSize);
  for (let f = 0; f < numFrames; f += f0Stride) {
    if (!voiced[f]) continue;
    const start = f * hopSize;
    for (let i = 0; i < frameSize && start + i < samples.length; i++) {
      frameBuf[i] = samples[start + i] * scale;
    }
    const f0 = estimateF0Autocorr(frameBuf, sampleRate);
    if (f0 > 0) {
      f0Vals.push(f0);
      ampVals.push(rmsFrames[f]);
    }
  }

  let pitchMean = 0;
  let pitchStd = 0;
  let jitter = 0;
  let shimmer = 0;
  if (f0Vals.length >= 2) {
    pitchMean = f0Vals.reduce((a, b) => a + b, 0) / f0Vals.length;
    pitchStd = Math.sqrt(f0Vals.reduce((a, b) => a + (b - pitchMean) ** 2, 0) / f0Vals.length);
    const periods = f0Vals.map(p => 1 / Math.max(p, 1));
    const meanP = periods.reduce((a, b) => a + b, 0) / periods.length;
    let pDiff = 0;
    let aDiff = 0;
    for (let i = 1; i < periods.length; i++) {
      pDiff += Math.abs(periods[i] - periods[i - 1]);
      aDiff += Math.abs(ampVals[i] - ampVals[i - 1]);
    }
    jitter = (pDiff / (periods.length - 1)) / Math.max(meanP, 1e-6);
    const meanA = ampVals.reduce((a, b) => a + b, 0) / ampVals.length;
    shimmer = (aDiff / (ampVals.length - 1)) / Math.max(meanA, 1e-6);
  }

  const pitchVariance = pitchMean > 0 ? Math.min(1, Math.max(0, pitchStd / Math.max(pitchMean * 0.45, 45))) : 0;
  const volumeVariance = Math.min(1, Math.max(0, (stdRms / Math.max(meanRms, 1e-3)) * 0.7));

  let speechRateWpm = 0;
  if (transcriptWordCount && duration > 0.2) {
    speechRateWpm = Math.min(280, Math.max(40, transcriptWordCount / (duration / 60)));
  } else {
    // Syllable-peak proxy from voiced RMS envelope.
    let peaks = 0;
    for (let i = 2; i < rmsFrames.length - 2; i++) {
      const e = rmsFrames[i];
      if (voiced[i] && e > rmsFrames[i - 1] && e >= rmsFrames[i + 1] && e > vadThresh * 1.2) {
        peaks++;
        i += 3;
      }
    }
    speechRateWpm = Math.min(260, Math.max(0, (peaks / 1.45) / Math.max(duration / 60, 0.01)));
  }

  let toneDelta = 0;
  if (baseline) {
    const dp = pitchMean > 0 && baseline.pitch_mean_hz > 0 ? Math.abs(pitchMean - baseline.pitch_mean_hz) / baseline.pitch_mean_hz : 0;
    const dr = Math.abs(speechRateWpm - baseline.speech_rate_wpm) / Math.max(baseline.speech_rate_wpm, 40);
    const dv = Math.abs(meanRms - baseline.volume_mean_rms) / Math.max(baseline.volume_mean_rms, 1e-3);
    toneDelta = Math.min(2, 0.45 * dp + 0.30 * dr + 0.25 * dv);
  }

  const jitterNorm = Math.min(1, jitter / 0.04);
  const shimmerNorm = Math.min(1, shimmer / 0.18);
  const shakinessScore = Math.min(100, (0.50 * jitterNorm + 0.35 * shimmerNorm + 0.15 * pitchVariance) * 100);
  const spectralFlatness = Math.max(0, Math.min(1, 0.65 - snrDb / 50));
  const noiseLevel: "low" | "moderate" | "high" = snrDb >= 20 ? "low" : snrDb >= 10 ? "moderate" : "high";

  return {
    duration_seconds: Number(duration.toFixed(2)),
    pitch_mean_hz: Number(pitchMean.toFixed(1)),
    pitch_std_hz: Number(pitchStd.toFixed(1)),
    pitch_variance: Number(pitchVariance.toFixed(3)),
    jitter_local: Number(jitter.toFixed(5)),
    shimmer_local: Number(shimmer.toFixed(5)),
    speech_rate_wpm: Number(speechRateWpm.toFixed(0)),
    pause_frequency: Number(pauseFreq.toFixed(2)),
    pause_ratio: Number(pauseRatio.toFixed(3)),
    volume_mean_rms: Number(meanRms.toFixed(4)),
    volume_variance: Number(volumeVariance.toFixed(3)),
    ambient_noise_floor_db: Number(noiseFloorDb.toFixed(1)),
    snr_db: Number(snrDb.toFixed(1)),
    spectral_flatness: Number(spectralFlatness.toFixed(3)),
    tone_change_delta: Number(toneDelta.toFixed(3)),
    shakiness_score: Number(shakinessScore.toFixed(1)),
    ambient_noise_level: noiseLevel,
  };
}

export class MicWavRecorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private sampleRate = 16000;
  private flushPending: (() => void) | null = null;

  flushSegment() { this.flushPending?.(); }

  async start(
    onLevel?: (level01: number) => void,
    onSegment?: (samples: Float32Array, sampleRate: number) => void,
    onWindow?: (samples: Float32Array, sampleRate: number) => void
  ): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone recording is not supported in this browser.");
    }
    this.chunks = [];
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: false, // preserve ambient noise for SNR measurement
        autoGainControl: false,
      },
    });
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    try {
      this.ctx = new AudioCtx();
    if (this.ctx.state === "suspended") await this.ctx.resume();
    this.sampleRate = this.ctx.sampleRate;
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.processor = this.ctx.createScriptProcessor(4096, 1, 1);
    let segmentChunks: Float32Array[] = [];
    let segmentLength = 0;
    let quietLength = 0;
    let hasSpeech = false;
    let noiseFloor = 0.0015;
    let windowChunks: Float32Array[] = [];
    let windowLength = 0;
    const combine = (parts: Float32Array[], length: number) => {
      const result = new Float32Array(length);
      let offset = 0;
      for (const part of parts) { result.set(part, offset); offset += part.length; }
      return result;
    };
    this.flushPending = () => {
      if (hasSpeech && segmentLength >= this.sampleRate * 0.35) {
        onSegment?.(combine(segmentChunks, segmentLength), this.sampleRate);
      }
      segmentChunks = []; segmentLength = 0; quietLength = 0; hasSpeech = false;
    };
    this.processor.onaudioprocess = ev => {
      const ch = ev.inputBuffer.getChannelData(0);
      const copy = new Float32Array(ch);
      this.chunks.push(copy);
      let sumSq = 0;
      for (let i = 0; i < ch.length; i++) sumSq += ch[i] * ch[i];
      const rms = Math.sqrt(sumSq / ch.length);
      if (onSegment) {
        const voiced = rms > Math.max(0.004, noiseFloor * 2.6);
        if (!hasSpeech && !voiced) noiseFloor = 0.96 * noiseFloor + 0.04 * Math.min(rms, 0.015);
        segmentChunks.push(copy);
        segmentLength += copy.length;
        if (voiced) { hasSpeech = true; quietLength = 0; } else quietLength += copy.length;
        if (!hasSpeech && segmentLength > this.sampleRate * 0.4) {
          const first = segmentChunks.shift();
          segmentLength -= first?.length ?? 0;
        }
        if ((hasSpeech && segmentLength >= this.sampleRate * 1.5 && quietLength >= this.sampleRate * 0.7) || segmentLength >= this.sampleRate * 12) this.flushPending?.();
      }
      if (onWindow) {
        windowChunks.push(copy); windowLength += copy.length;
        if (windowLength >= this.sampleRate * 3) {
          onWindow(combine(windowChunks, windowLength), this.sampleRate);
          windowChunks = []; windowLength = 0;
        }
      }
      if (onLevel) {
        onLevel(Math.min(1, rms * 4.5));
      }
    };
    this.source.connect(this.processor);
    // Route through zero-gain node so ScriptProcessor fires without mic feedback echo!
    const mute = this.ctx.createGain();
    mute.gain.value = 0;
    this.processor.connect(mute);
      mute.connect(this.ctx.destination);
    } catch (error) {
      this.stream?.getTracks().forEach(track => track.stop());
      await this.ctx?.close().catch(() => {});
      this.stream = null;
      this.ctx = null;
      throw error;
    }
  }

  async stop(): Promise<{ file: File; samples: Float32Array; sampleRate: number }> {
    this.flushSegment();
    this.flushPending = null;
    this.processor?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach(t => t.stop());
    const sr = this.sampleRate;
    await this.ctx?.close();

    this.processor = null;
    this.source = null;
    this.stream = null;
    this.ctx = null;

    const total = this.chunks.reduce((acc, c) => acc + c.length, 0);
    const merged = new Float32Array(total);
    let off = 0;
    for (const c of this.chunks) {
      merged.set(c, off);
      off += c.length;
    }
    this.chunks = [];
    const blob = encodeMonoPcmWav(merged, sr, 16000);
    const file = new File([blob], `mic_${Date.now()}.wav`, { type: "audio/wav" });
    return { file, samples: merged, sampleRate: sr };
  }
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

export function isSpeechRecognitionSupported(): boolean {
  return Boolean(
    (window as unknown as { SpeechRecognition?: unknown }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition
  );
}

export class LiveSpeechTranscriber {
  private recognition: SpeechRecognitionLike | null = null;
  private active = false;

  start(params: {
    lang: string;
    onInterim: (text: string) => void;
    onFinal: (text: string) => void;
    onError?: (msg: string) => void;
  }): boolean {
    const Ctor =
      (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionLike }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionLike }).webkitSpeechRecognition;
    if (!Ctor) return false;

    const rec = new Ctor();
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = params.lang;
    this.active = true;

    rec.onresult = ev => {
      let interim = "";
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        const transcript = res[0]?.transcript?.trim() ?? "";
        if (!transcript) continue;
        if (res.isFinal) {
          params.onInterim("");
          params.onFinal(transcript);
        } else {
          interim += (interim ? " " : "") + transcript;
        }
      }
      if (interim) params.onInterim(interim);
    };

    rec.onerror = ev => {
      if (ev.error === "no-speech" || ev.error === "aborted") return;
      if (["not-allowed", "service-not-allowed", "audio-capture", "network"].includes(ev.error)) this.active = false;
      params.onError?.(`Speech recognition error: ${ev.error}. Check microphone permissions or try the ML API.`);
    };

    rec.onend = () => {
      if (this.active) {
        try {
          rec.start();
        } catch {
          /* ignore rapid restart race */
        }
      }
    };

    this.recognition = rec;
    try {
      rec.start();
      return true;
    } catch {
      this.active = false;
      params.onError?.("Could not start browser speech recognition.");
      return false;
    }
  }

  async stop(): Promise<void> {
    this.active = false;
    const rec = this.recognition;
    this.recognition = null;
    if (!rec) return;
    await new Promise<void>(resolve => {
      const timeout = window.setTimeout(resolve, 1200);
      rec.onend = () => { window.clearTimeout(timeout); resolve(); };
      try { rec.stop(); }
      catch { window.clearTimeout(timeout); resolve(); }
    });
  }
}
