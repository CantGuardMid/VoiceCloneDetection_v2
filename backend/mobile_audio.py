"""Decode phone recordings and transcribe speech with the cached PC model."""

import io
import os
from functools import lru_cache
from threading import Lock

import numpy as np

from audio_features import SR_TARGET, prepare_recording, validate_recording

RECORDER_DEMUXERS = "mov,matroska,ogg,caf"
MODEL_LOAD_LOCK = Lock()


def prepare_uploaded_recording(raw: bytes, *, anti_alias=False):
    if not raw:
        raise ValueError("The uploaded recording is empty.")
    if raw[:4] in (b"RIFF", b"RIFX", b"RF64") and raw[8:12] == b"WAVE":
        return prepare_recording(raw, anti_alias=anti_alias)

    try:
        import av
    except ImportError as error:
        raise RuntimeError("Install the PC project dependencies to read microphone recordings.") from error

    resampler = av.AudioResampler(format="fltp", layout="mono", rate=SR_TARGET)
    frames = []
    try:
        # MP4 recordings can start with a padding box before the media boxes.
        with av.open(io.BytesIO(raw), mode="r", options={"format_whitelist": RECORDER_DEMUXERS}) as recording:
            if not recording.streams.audio:
                raise ValueError("The recording has no audio track.")
            for frame in recording.decode(audio=0):
                frames.extend(output.to_ndarray().ravel() for output in resampler.resample(frame))
            if frames:
                frames.extend(output.to_ndarray().ravel() for output in resampler.resample(None))
    except av.FFmpegError as error:
        raise ValueError("Could not read the microphone recording.") from error
    if not frames:
        raise ValueError("The recording contains no audio.")

    samples = np.concatenate(frames).astype(np.float32, copy=False)
    np.nan_to_num(samples, copy=False, nan=0.0, posinf=0.0, neginf=0.0)
    validate_recording(samples, SR_TARGET, kind="recording")
    return samples


@lru_cache(maxsize=1)
def load_transcriber():
    try:
        from faster_whisper import WhisperModel

        return WhisperModel(
            "base.en",
            device="cpu",
            compute_type="int8",
            cpu_threads=min(4, os.cpu_count() or 1),
            local_files_only=True,
        )
    except Exception as error:
        raise RuntimeError("The PC needs the cached Whisper base.en model to transcribe speech.") from error


def transcribe_recording(samples):
    with MODEL_LOAD_LOCK:
        model = load_transcriber()
    segments, _ = model.transcribe(
        samples, language="en", beam_size=3, vad_filter=True, condition_on_previous_text=False
    )
    text = " ".join(segment.text.strip() for segment in segments).strip()
    if not text:
        raise ValueError("No speech was recognized. Try another recording.")
    return text
