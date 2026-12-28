"""Real acoustic DSP feature extraction for voice stress, shakiness, tone change & ambient noise."""

from __future__ import annotations

import math
from dataclasses import asdict, dataclass
from typing import Dict, List, Optional, Tuple

try:
    import numpy as np
except ImportError:  # pragma: no cover - optional fallback for ultra-minimal envs
    np = None  # type: ignore[assignment]


@dataclass
class AcousticFeatures:
    duration_seconds: float
    pitch_mean_hz: float
    pitch_std_hz: float
    pitch_variance: float  # normalized 0..1
    jitter_local: float  # pitch perturbation / voice shakiness (ratio)
    shimmer_local: float  # amplitude perturbation / voice tremor (ratio)
    speech_rate_wpm: float  # estimated words/min proxy from syllable peaks
    pause_frequency: float  # pauses per second (normalized ratio)
    pause_ratio: float  # fraction of frames below VAD threshold
    volume_mean_rms: float
    volume_variance: float  # normalized 0..1
    ambient_noise_floor_db: float
    snr_db: float  # signal-to-noise ratio in dB
    spectral_flatness: float  # noise-like (1) vs tonal (0)
    tone_change_delta: float  # deviation from speaker baseline (0..1+)
    shakiness_score: float  # combined jitter + shimmer + tremor proxy (0..100)
    ambient_noise_level: str  # low | moderate | high
    feature_vector: List[float]

    def to_dict(self) -> Dict[str, object]:
        return asdict(self)


def _frame_signal(samples: "np.ndarray", frame_size: int, hop_size: int) -> "np.ndarray":
    if len(samples) < frame_size:
        pad = np.zeros(frame_size - len(samples), dtype=np.float32)
        samples = np.concatenate([samples, pad])
    num_frames = 1 + (len(samples) - frame_size) // hop_size
    strides = (samples.strides[0] * hop_size, samples.strides[0])
    return np.lib.stride_tricks.as_strided(samples, shape=(num_frames, frame_size), strides=strides).copy()


def _estimate_f0_autocorr(frame: "np.ndarray", sr: int, fmin: float = 70.0, fmax: float = 420.0) -> Tuple[float, float]:
    """Estimate fundamental frequency (F0) and voicing periodicity via normalized autocorrelation."""
    frame = frame - np.mean(frame)
    energy = float(np.dot(frame, frame))
    if energy < 1e-7:
        return 0.0, 0.0
    window = np.hanning(len(frame)).astype(np.float32)
    x = frame * window
    n_fft = 1 << (len(x) * 2 - 1).bit_length()
    spec = np.fft.rfft(x, n=n_fft)
    ac = np.fft.irfft(spec * np.conj(spec), n=n_fft)[: len(x)]
    if ac[0] <= 1e-9:
        return 0.0, 0.0
    ac = ac / ac[0]
    min_lag = max(1, int(sr / fmax))
    max_lag = min(len(ac) - 1, int(sr / fmin))
    if min_lag >= max_lag:
        return 0.0, 0.0
    segment = ac[min_lag:max_lag]
    peak_idx = int(np.argmax(segment))
    peak_val = float(segment[peak_idx])
    if peak_val < 0.30:  # unvoiced / noisy frame
        return 0.0, peak_val
    lag = min_lag + peak_idx
    # Parabolic interpolation for sub-sample pitch precision (critical for jitter).
    if 0 < peak_idx < len(segment) - 1:
        y0, y1, y2 = float(segment[peak_idx - 1]), peak_val, float(segment[peak_idx + 1])
        denom = y0 - 2.0 * y1 + y2
        if abs(denom) > 1e-9:
            lag += 0.5 * (y0 - y2) / denom
    return float(sr / max(lag, 1.0)), peak_val


def _spectral_flatness(frame: "np.ndarray") -> float:
    mag = np.abs(np.fft.rfft(frame * np.hanning(len(frame)))) + 1e-10
    power = mag ** 2
    geom_mean = float(np.exp(np.mean(np.log(power))))
    arith_mean = float(np.mean(power))
    return float(np.clip(geom_mean / max(arith_mean, 1e-12), 0.0, 1.0))


def _pure_python_fallback(samples: List[float], sr: int, transcript_word_count: Optional[int], baseline: Optional[Dict[str, float]]) -> AcousticFeatures:
    n = len(samples)
    duration = n / max(sr, 1)
    if n == 0 or duration < 0.05:
        return AcousticFeatures(
            duration_seconds=round(duration, 3), pitch_mean_hz=0.0, pitch_std_hz=0.0, pitch_variance=0.0,
            jitter_local=0.0, shimmer_local=0.0, speech_rate_wpm=0.0, pause_frequency=0.0, pause_ratio=1.0,
            volume_mean_rms=0.0, volume_variance=0.0, ambient_noise_floor_db=-120.0, snr_db=0.0,
            spectral_flatness=0.0, tone_change_delta=0.0, shakiness_score=0.0, ambient_noise_level="low",
            feature_vector=[0.0] * 12,
        )

    peak = max(abs(x) for x in samples)
    if peak > 1.0:
        samples = [x / peak for x in samples]

    frame_size = max(1, int(sr * 0.032))
    hop_size = max(1, int(sr * 0.016))
    rms_frames: List[float] = []
    f0_vals: List[float] = []
    amp_vals: List[float] = []
    min_lag = max(1, int(sr / 420.0))
    max_lag = max(min_lag + 1, int(sr / 70.0))
    # Cap frame sampling for very long audio when running pure Python without numpy.
    total_frames = max(1, 1 + max(0, n - frame_size) // hop_size)
    stride = max(1, total_frames // 160)

    raw_frames: List[Tuple[int, float]] = []
    for idx in range(0, max(1, n - frame_size + 1), hop_size):
        seg = samples[idx : idx + frame_size]
        rms = math.sqrt(sum(v * v for v in seg) / len(seg))
        rms_frames.append(rms)
        raw_frames.append((idx, rms))

    sorted_rms = sorted(rms_frames)
    noise_rms = sorted_rms[min(len(sorted_rms) - 1, int(0.15 * len(sorted_rms)))]
    speech_rms = sorted_rms[min(len(sorted_rms) - 1, int(0.85 * len(sorted_rms)))]
    noise_db = 20.0 * math.log10(max(noise_rms, 1e-6))
    snr_db = max(-5.0, min(55.0, 20.0 * math.log10(max(speech_rms, 1e-5) / max(noise_rms, 1e-6))))
    mean_rms = sum(rms_frames) / len(rms_frames)
    rms_std = math.sqrt(sum((r - mean_rms) ** 2 for r in rms_frames) / len(rms_frames))
    vad_thresh = max(noise_rms * 2.2, mean_rms * 0.35, 1e-4)
    voiced_flags = [r >= vad_thresh for r in rms_frames]
    pause_ratio = 1.0 - (sum(1 for v in voiced_flags if v) / len(voiced_flags))
    transitions = sum(1 for i in range(1, len(voiced_flags)) if (not voiced_flags[i]) and voiced_flags[i - 1])
    pause_freq = transitions / max(duration, 1e-3)

    # Pure-Python time-domain autocorrelation on strided voiced frames for real F0/jitter/shimmer.
    for fi in range(0, len(raw_frames), stride):
        if not voiced_flags[fi]:
            continue
        start, rms = raw_frames[fi]
        seg = samples[start : start + frame_size]
        m = sum(seg) / len(seg)
        centered = [v - m for v in seg]
        # Downsample by 2 for faster pure-Python lag search (still ~8kHz, plenty for 70-420Hz F0).
        ds = centered[::2]
        e0 = sum(v * v for v in ds)
        if e0 < 1e-7:
            continue
        lo = max(1, min_lag // 2)
        hi = min(len(ds) - 1, max_lag // 2)
        best_r, best_lag = 0.0, 0
        for lag in range(lo, hi):
            s = 0.0
            for j in range(len(ds) - lag):
                s += ds[j] * ds[j + lag]
            r = s / e0
            if r > best_r:
                best_r, best_lag = r, lag
        if best_r >= 0.30 and best_lag > 0:
            f0_vals.append((sr / 2.0) / best_lag)
            amp_vals.append(rms)

    if len(f0_vals) >= 2:
        pitch_mean = sum(f0_vals) / len(f0_vals)
        pitch_std = math.sqrt(sum((p - pitch_mean) ** 2 for p in f0_vals) / len(f0_vals))
        periods = [1.0 / max(p, 1.0) for p in f0_vals]
        jitter = (sum(abs(periods[i] - periods[i - 1]) for i in range(1, len(periods))) / (len(periods) - 1)) / max(sum(periods) / len(periods), 1e-6)
        shimmer = (sum(abs(amp_vals[i] - amp_vals[i - 1]) for i in range(1, len(amp_vals))) / (len(amp_vals) - 1)) / max(sum(amp_vals) / len(amp_vals), 1e-6)
    else:
        pitch_mean, pitch_std, jitter, shimmer = 0.0, 0.0, 0.0, 0.0

    pitch_var = min(1.0, max(0.0, pitch_std / max(pitch_mean * 0.45, 45.0))) if pitch_mean > 0 else 0.0
    vol_var = min(1.0, max(0.0, (rms_std / max(mean_rms, 1e-3)) * 0.7))
    wpm = (transcript_word_count / max(duration / 60.0, 1e-3)) if transcript_word_count else 135.0
    tone_delta = 0.0
    if baseline:
        bp = float(baseline.get("pitch_mean_hz", pitch_mean or 1.0))
        br = float(baseline.get("speech_rate_wpm", wpm or 130.0))
        bv = float(baseline.get("volume_mean_rms", mean_rms or 0.05))
        dp = abs(pitch_mean - bp) / max(bp, 1.0) if (pitch_mean > 0 and bp > 0) else 0.0
        dr = abs(wpm - br) / max(br, 40.0)
        dv = abs(mean_rms - bv) / max(bv, 1e-3)
        tone_delta = min(2.0, 0.45 * dp + 0.30 * dr + 0.25 * dv)

    shakiness = min(100.0, (0.50 * min(1.0, jitter / 0.04) + 0.35 * min(1.0, shimmer / 0.18) + 0.15 * pitch_var) * 100.0)
    spec_flat = max(0.0, min(1.0, 0.65 - snr_db / 50.0))
    noise_level = "low" if snr_db >= 20.0 else ("moderate" if snr_db >= 10.0 else "high")
    vec = [
        round(pitch_mean / 300.0, 4), round(pitch_var, 4), round(min(jitter * 10.0, 1.0), 4),
        round(min(shimmer * 4.0, 1.0), 4), round(wpm / 240.0, 4), round(min(pause_freq, 2.0) / 2.0, 4),
        round(pause_ratio, 4), round(min(mean_rms * 5.0, 1.0), 4), round(vol_var, 4),
        round((snr_db + 5.0) / 60.0, 4), round(spec_flat, 4), round(min(tone_delta, 1.5) / 1.5, 4),
    ]
    return AcousticFeatures(
        duration_seconds=round(duration, 3), pitch_mean_hz=round(pitch_mean, 2), pitch_std_hz=round(pitch_std, 2),
        pitch_variance=round(pitch_var, 3), jitter_local=round(jitter, 5), shimmer_local=round(shimmer, 5),
        speech_rate_wpm=round(wpm, 1), pause_frequency=round(pause_freq, 3), pause_ratio=round(pause_ratio, 3),
        volume_mean_rms=round(mean_rms, 4), volume_variance=round(vol_var, 3), ambient_noise_floor_db=round(noise_db, 2),
        snr_db=round(snr_db, 2), spectral_flatness=round(spec_flat, 4), tone_change_delta=round(tone_delta, 3),
        shakiness_score=round(shakiness, 1), ambient_noise_level=noise_level, feature_vector=vec,
    )


def extract_acoustic_features(
    waveform,
    sample_rate: int = 16000,
    transcript_word_count: Optional[int] = None,
    speaker_baseline: Optional[Dict[str, float]] = None,
) -> AcousticFeatures:
    """
    Extract acoustic stress indicators directly from mono PCM waveform in [-1, 1].

    Computes pitch/F0 statistics, local jitter & shimmer (voice shakiness),
    estimated speech rate, pause frequency/ratio, RMS volume variance,
    spectral flatness, SNR/ambient noise floor, and tone change vs speaker baseline.
    """
    if np is None:
        return _pure_python_fallback(list(waveform), sample_rate, transcript_word_count, speaker_baseline)

    x = np.asarray(waveform, dtype=np.float32).reshape(-1)
    duration = float(len(x)) / max(sample_rate, 1)
    if len(x) == 0 or duration < 0.05:
        return _pure_python_fallback([], sample_rate, transcript_word_count, speaker_baseline)

    peak = float(np.max(np.abs(x)))
    if peak > 1.0:
        x = x / peak

    frame_size = int(sample_rate * 0.032)  # 32 ms
    hop_size = int(sample_rate * 0.016)  # 16 ms
    frames = _frame_signal(x, frame_size, hop_size)
    rms_per_frame = np.sqrt(np.mean(frames ** 2, axis=1) + 1e-12)

    # Adaptive noise floor (15th percentile RMS) and SNR estimation.
    noise_rms = float(np.percentile(rms_per_frame, 15))
    speech_rms = float(np.percentile(rms_per_frame, 85))
    noise_floor_db = 20.0 * math.log10(max(noise_rms, 1e-6))
    snr_db = float(np.clip(20.0 * math.log10(max(speech_rms, 1e-5) / max(noise_rms, 1e-6)), -5.0, 55.0))

    # Simple adaptive energy VAD for pause detection.
    vad_thresh = max(noise_rms * 2.2, float(np.mean(rms_per_frame)) * 0.35, 1e-4)
    voiced_energy = rms_per_frame >= vad_thresh
    pause_ratio = float(1.0 - np.mean(voiced_energy))

    # Count pause transitions (speech -> silence).
    transitions = int(np.sum((~voiced_energy[1:]) & voiced_energy[:-1])) if len(voiced_energy) > 1 else 0
    pause_frequency = float(transitions / max(duration, 1e-3))

    # Pitch (F0), jitter, shimmer, spectral flatness on voiced frames.
    f0_vals: List[float] = []
    amp_vals: List[float] = []
    flatness_vals: List[float] = []
    for i, frame in enumerate(frames):
        flatness_vals.append(_spectral_flatness(frame))
        if not voiced_energy[i]:
            continue
        f0, _ = _estimate_f0_autocorr(frame, sample_rate)
        if f0 > 0.0:
            f0_vals.append(f0)
            amp_vals.append(float(rms_per_frame[i]))

    if len(f0_vals) >= 2:
        f0_arr = np.asarray(f0_vals, dtype=np.float32)
        amp_arr = np.asarray(amp_vals, dtype=np.float32)
        pitch_mean = float(np.mean(f0_arr))
        pitch_std = float(np.std(f0_arr))
        periods = 1.0 / np.maximum(f0_arr, 1.0)
        jitter_local = float(np.mean(np.abs(np.diff(periods))) / max(float(np.mean(periods)), 1e-6))
        shimmer_local = float(np.mean(np.abs(np.diff(amp_arr))) / max(float(np.mean(amp_arr)), 1e-6))
    else:
        pitch_mean, pitch_std, jitter_local, shimmer_local = 0.0, 0.0, 0.0, 0.0

    # Normalized variance metrics (0..1) aligned with frontend StressMetric schema.
    pitch_variance = float(np.clip(pitch_std / max(pitch_mean * 0.45, 45.0), 0.0, 1.0)) if pitch_mean > 0 else 0.0
    vol_mean = float(np.mean(rms_per_frame))
    vol_std = float(np.std(rms_per_frame))
    volume_variance = float(np.clip(vol_std / max(vol_mean, 1e-3) * 0.7, 0.0, 1.0))
    spec_flat = float(np.mean(flatness_vals)) if flatness_vals else 0.0

    # Speech rate: prefer exact transcript word count when available, else syllable-peak proxy.
    if transcript_word_count is not None and duration > 0.2:
        speech_rate_wpm = float(np.clip(transcript_word_count / (duration / 60.0), 40.0, 280.0))
    else:
        # Count local RMS envelope peaks in voiced regions as syllable proxy (~1.4 syllables/word).
        smooth_k = max(3, int(0.08 / 0.016))
        kernel = np.ones(smooth_k, dtype=np.float32) / smooth_k
        env = np.convolve(rms_per_frame, kernel, mode="same")
        peaks = 0
        for i in range(1, len(env) - 1):
            if voiced_energy[i] and env[i] > env[i - 1] and env[i] >= env[i + 1] and env[i] > vad_thresh * 1.15:
                peaks += 1
        words_est = peaks / 1.4
        speech_rate_wpm = float(np.clip(words_est / max(duration / 60.0, 1e-3), 0.0, 260.0))

    # Tone change delta relative to speaker's rolling baseline (if available).
    tone_change_delta = 0.0
    if speaker_baseline:
        base_pitch = float(speaker_baseline.get("pitch_mean_hz", pitch_mean or 1.0))
        base_rate = float(speaker_baseline.get("speech_rate_wpm", speech_rate_wpm or 130.0))
        base_rms = float(speaker_baseline.get("volume_mean_rms", vol_mean or 0.05))
        dp = abs(pitch_mean - base_pitch) / max(base_pitch, 1.0) if (pitch_mean > 0 and base_pitch > 0) else 0.0
        dr = abs(speech_rate_wpm - base_rate) / max(base_rate, 40.0)
        dv = abs(vol_mean - base_rms) / max(base_rms, 1e-3)
        tone_change_delta = float(np.clip(0.45 * dp + 0.30 * dr + 0.25 * dv, 0.0, 2.0))

    # Voice shakiness composite (jitter > 0.0104 and shimmer > 0.0381 are Praat pathology/tremor refs).
    jitter_norm = float(np.clip(jitter_local / 0.04, 0.0, 1.0))
    shimmer_norm = float(np.clip(shimmer_local / 0.18, 0.0, 1.0))
    shakiness_score = float(np.clip((0.50 * jitter_norm + 0.35 * shimmer_norm + 0.15 * pitch_variance) * 100.0, 0.0, 100.0))

    if snr_db >= 20.0 and spec_flat < 0.35:
        noise_level = "low"
    elif snr_db >= 10.0 and spec_flat < 0.55:
        noise_level = "moderate"
    else:
        noise_level = "high"

    feature_vector = [
        round(pitch_mean / 300.0, 4),
        round(pitch_variance, 4),
        round(min(jitter_local * 10.0, 1.0), 4),
        round(min(shimmer_local * 4.0, 1.0), 4),
        round(speech_rate_wpm / 240.0, 4),
        round(min(pause_frequency, 2.0) / 2.0, 4),
        round(pause_ratio, 4),
        round(min(vol_mean * 5.0, 1.0), 4),
        round(volume_variance, 4),
        round((snr_db + 5.0) / 60.0, 4),
        round(spec_flat, 4),
        round(min(tone_change_delta, 1.5) / 1.5, 4),
    ]

    return AcousticFeatures(
        duration_seconds=round(duration, 3),
        pitch_mean_hz=round(pitch_mean, 2),
        pitch_std_hz=round(pitch_std, 2),
        pitch_variance=round(pitch_variance, 3),
        jitter_local=round(jitter_local, 5),
        shimmer_local=round(shimmer_local, 5),
        speech_rate_wpm=round(speech_rate_wpm, 1),
        pause_frequency=round(pause_frequency, 3),
        pause_ratio=round(pause_ratio, 3),
        volume_mean_rms=round(vol_mean, 4),
        volume_variance=round(volume_variance, 3),
        ambient_noise_floor_db=round(noise_floor_db, 2),
        snr_db=round(snr_db, 2),
        spectral_flatness=round(spec_flat, 4),
        tone_change_delta=round(tone_change_delta, 3),
        shakiness_score=round(shakiness_score, 1),
        ambient_noise_level=noise_level,
        feature_vector=feature_vector,
    )


def update_speaker_baseline(
    baseline: Optional[Dict[str, float]],
    features: AcousticFeatures,
    alpha: float = 0.25,
) -> Dict[str, float]:
    """Exponential moving average update of per-caller baseline for tone-change detection."""
    if baseline is None:
        return {
            "pitch_mean_hz": features.pitch_mean_hz or 160.0,
            "speech_rate_wpm": features.speech_rate_wpm or 130.0,
            "volume_mean_rms": features.volume_mean_rms or 0.05,
        }
    return {
        "pitch_mean_hz": (1 - alpha) * baseline["pitch_mean_hz"] + alpha * (features.pitch_mean_hz or baseline["pitch_mean_hz"]),
        "speech_rate_wpm": (1 - alpha) * baseline["speech_rate_wpm"] + alpha * (features.speech_rate_wpm or baseline["speech_rate_wpm"]),
        "volume_mean_rms": (1 - alpha) * baseline["volume_mean_rms"] + alpha * (features.volume_mean_rms or baseline["volume_mean_rms"]),
    }


def decode_wav_bytes(data: bytes) -> Tuple[List[float], int]:
    """Decode uncompressed PCM 16-bit WAV bytes to mono float samples in [-1, 1] without external deps."""
    import io
    import struct
    import wave

    with wave.open(io.BytesIO(data), "rb") as wf:
        sr = wf.getframerate()
        channels = wf.getnchannels()
        sampwidth = wf.getsampwidth()
        raw = wf.readframes(wf.getnframes())
    if sampwidth == 2:
        ints = struct.unpack(f"<{len(raw) // 2}h", raw)
        floats = [v / 32768.0 for v in ints]
    elif sampwidth == 1:
        floats = [(b - 128) / 128.0 for b in raw]
    else:
        raise ValueError(f"Unsupported WAV sample width: {sampwidth} bytes (use 8-bit or 16-bit PCM)")
    if channels > 1:
        mono = [sum(floats[i : i + channels]) / channels for i in range(0, len(floats), channels)]
        return mono, sr
    return floats, sr
