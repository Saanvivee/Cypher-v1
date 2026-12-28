/**
 * In-browser 16 kHz mono 16-bit PCM WAV encoder & microphone recorder.
 * Produces uncompressed PCM WAV directly consumable by FastAPI /api/v1/analyze-audio
 * (decoded cleanly by Python's stdlib wave module without ffmpeg).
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
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // audio format = PCM
  view.setUint16(22, 1, true); // channels = mono
  view.setUint32(24, targetSampleRate, true);
  view.setUint32(28, targetSampleRate * 2, true); // byte rate
  view.setUint16(32, 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, "data");
  view.setUint32(40, pcm.length * 2, true);

  let offset = 44;
  for (let i = 0; i < pcm.length; i++, offset += 2) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Blob([buffer], { type: "audio/wav" });
}

export class MicWavRecorder {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private processor: ScriptProcessorNode | null = null;
  private chunks: Float32Array[] = [];
  private sampleRate = 16000;

  async start(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("Microphone recording is not supported in this browser.");
    }
    this.chunks = [];
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    this.ctx = new AudioContext();
    this.sampleRate = this.ctx.sampleRate;
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.processor = this.ctx.createScriptProcessor(4096, 1, 1);
    this.processor.onaudioprocess = (ev) => {
      const ch = ev.inputBuffer.getChannelData(0);
      this.chunks.push(new Float32Array(ch));
    };
    this.source.connect(this.processor);
    this.processor.connect(this.ctx.destination);
  }

  async stop(): Promise<File> {
    this.processor?.disconnect();
    this.source?.disconnect();
    this.stream?.getTracks().forEach((t) => t.stop());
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
    return new File([blob], `mic_${Date.now()}.wav`, { type: "audio/wav" });
  }
}
