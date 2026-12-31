"""
app.py
------
Flask backend for the Voice Clone Detection prototype.

Endpoints:
  GET  /                    -> frontend
  POST /api/enroll          -> upload a reference clip of the speaker
  POST /api/analyze         -> upload a "call" clip; chunked analysis
  POST /api/transcribe      -> transcribe a phone recording on the PC
  POST /api/text-check      -> paste a transcript; AI-phrasing heuristic score
  POST /api/reset           -> clear enrolled speaker (demo convenience)
  GET  /api/health          -> status

The desktop recorder sends PCM WAV. The mobile recorder can also send
compressed audio in the phone recorder's native format.
"""

import io
import os
import base64
import numpy as np
from flask import Flask, request, jsonify, send_from_directory

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.colors import LinearSegmentedColormap
from matplotlib.font_manager import FontProperties

from audio_features import (
    SR_TARGET, chunk_windows, cosine_similarity, extract_feature_vector, mel_spectrogram,
)
from mobile_audio import prepare_uploaded_recording, transcribe_recording
from model import SyntheticSpeechDetector
from pretrained_detector import load_pretrained
from text_authenticity import analyze_text

FRONTEND_DIR = os.path.join(os.path.dirname(__file__), "..", "frontend")
STATIC_DIR = os.path.join(FRONTEND_DIR, "static")

app = Flask(
    __name__,
    static_folder=STATIC_DIR,
    static_url_path="/static",
)

DETECTOR = SyntheticSpeechDetector.load_or_train()
try:
    PRETRAINED = load_pretrained(DETECTOR.info)
except Exception:
    app.logger.warning("Could not load the pretrained detector. Using the local classifier.", exc_info=True)
    PRETRAINED = None

SPECTROGRAM_COLORS = LinearSegmentedColormap.from_list(
    "voice_green", ["#edf5ea", "#b9d9bb", "#246641", "#183c29"],
)
PARKINSANS_PATH = os.path.join(STATIC_DIR, "fonts", "Parkinsans.ttf")
CHART_LABEL_FONT = FontProperties(fname=PARKINSANS_PATH, size=8)
CHART_TICK_FONT = FontProperties(fname=PARKINSANS_PATH, size=7)

# in-memory "enrollment store" -- fine for a single-user demo.
STATE = {"reference": None}


def model_status():
    info = PRETRAINED.info if PRETRAINED is not None else DETECTOR.info
    return {
        "source": info.get("source", "unknown"),
        "name": info.get("name"),
        "real_recordings": info.get("real_recordings"),
        "fake_recordings": info.get("fake_recordings"),
        "evaluation": info.get("evaluation"),
    }


def make_melspec_png_b64(log_mel: np.ndarray) -> str:
    fig, ax = plt.subplots(figsize=(6, 2.4), dpi=110, facecolor="#fbfdf9")
    ax.imshow(log_mel.T, aspect="auto", origin="lower", cmap=SPECTROGRAM_COLORS)
    ax.set_xlabel("Frame", fontproperties=CHART_LABEL_FONT, color="#192e21")
    ax.set_ylabel("Mel bin", fontproperties=CHART_LABEL_FONT, color="#192e21")
    ax.tick_params(colors="#48604e")
    for axis in (ax.xaxis, ax.yaxis):
        for tick in axis.get_ticklabels():
            tick.set_fontproperties(CHART_TICK_FONT)
        axis.get_offset_text().set_fontproperties(CHART_TICK_FONT)
    for spine in ax.spines.values():
        spine.set_color("#c6d7c5")
    fig.tight_layout(pad=0.4)
    buf = io.BytesIO()
    fig.savefig(buf, format="png")
    plt.close(fig)
    buf.seek(0)
    return base64.b64encode(buf.read()).decode("ascii")


def speaker_match_from_features(similarity, test_pitch, reference_pitch):
    """Lightweight demo speaker check.

    This is intentionally conservative. MFCC cosine similarity alone is not
    a speaker-ID model, so pitch consistency is also required.
    """
    if similarity is None or reference_pitch is None or test_pitch is None:
        return None
    if not np.isfinite(test_pitch) or not np.isfinite(reference_pitch):
        return None
    if test_pitch <= 0 or reference_pitch <= 0:
        return None
    pitch_ratio = min(test_pitch, reference_pitch) / max(test_pitch, reference_pitch)
    return bool(similarity >= 0.995 and pitch_ratio >= 0.82)


def risk_label(risk: float) -> str:
    review_cutoff = PRETRAINED.REVIEW_CUTOFF if PRETRAINED is not None else 0.35
    high_cutoff = PRETRAINED.HIGH_CUTOFF if PRETRAINED is not None else 0.65
    if risk < review_cutoff:
        return "SAFE"
    elif risk < high_cutoff:
        return "SUSPICIOUS"
    return "ALERT"


def summarize_risk(segments, duration_sec):
    """Average concurrent scores and measure the union of flagged intervals."""
    events = []
    for start, end, score in segments:
        flagged = int(risk_label(score) != "SAFE")
        events.append((start, 1, score, flagged))
        events.append((end, -1, -score, -flagged))

    previous = active_windows = active_score = active_flags = 0
    analyzed_time = weighted_score = flagged_time = 0.0
    for time, window_change, score_change, flag_change in sorted(events):
        elapsed = time - previous
        if active_windows:
            analyzed_time += elapsed
            weighted_score += elapsed * (active_score / active_windows)
        if active_flags:
            flagged_time += elapsed
        active_windows += window_change
        active_score += score_change
        active_flags += flag_change
        previous = time

    overall_score = weighted_score / analyzed_time if analyzed_time else 0.0
    return overall_score, 100 * flagged_time / duration_sec


# ------------------------------------------------------------------ routes
@app.route("/")
def index():
    return send_from_directory(FRONTEND_DIR, "index.html")


@app.route("/api/health")
def health():
    return jsonify({
        "status": "ok",
        "enrolled": STATE["reference"] is not None,
        "model": model_status(),
        "accepts_phone_recordings": True,
    })


def request_recording(*, anti_alias=False):
    audio = request.files.get("audio")
    if audio is None:
        raise ValueError("no audio file uploaded (field name 'audio')")
    return prepare_uploaded_recording(audio.read(), anti_alias=anti_alias)


@app.route("/api/enroll", methods=["POST"])
def enroll():
    try:
        samples = request_recording(anti_alias=PRETRAINED is not None)
    except ValueError as error:
        return jsonify({"error": str(error)}), 400
    except RuntimeError as error:
        return jsonify({"error": str(error)}), 503

    _, embedding, extras = extract_feature_vector(samples, SR_TARGET)
    STATE["reference"] = (embedding, extras["f0_mean"])

    return jsonify({
        "status": "enrolled",
        "duration_sec": round(len(samples) / SR_TARGET, 2),
        "pitch_hz": round(extras["f0_mean"], 1),
    })


@app.route("/api/reset", methods=["POST"])
def reset():
    STATE["reference"] = None
    return jsonify({"status": "reset"})


@app.route("/api/analyze", methods=["POST"])
def analyze():
    try:
        samples = request_recording(anti_alias=PRETRAINED is not None)
    except ValueError as error:
        return jsonify({"error": str(error)}), 400
    except RuntimeError as error:
        return jsonify({"error": str(error)}), 503

    duration_sec = len(samples) / SR_TARGET
    reference = STATE["reference"]
    enrolled, enrolled_pitch = reference if reference is not None else (None, None)

    windows = []
    segments = []
    window_options = (
        {"window_sec": PRETRAINED.WINDOW_SECONDS, "hop_sec": PRETRAINED.HOP_SECONDS}
        if PRETRAINED is not None else {}
    )
    for start_sec, end_sec, chunk in chunk_windows(samples, SR_TARGET, **window_options):
        if np.ptp(chunk) == 0:
            continue
        fv, emb, extras = extract_feature_vector(chunk, SR_TARGET)
        synthetic_prob = PRETRAINED.predict_proba(chunk) if PRETRAINED is not None else DETECTOR.predict_proba(fv)
        similarity = cosine_similarity(emb, enrolled) if enrolled is not None else None
        speaker_match = speaker_match_from_features(similarity, extras["f0_mean"], enrolled_pitch)
        segments.append((start_sec, end_sec, synthetic_prob))

        windows.append({
            "index": len(windows),
            "start_sec": round(start_sec, 2),
            "end_sec": round(end_sec, 2),
            "synthetic_prob": round(synthetic_prob, 4),
            "speaker_similarity": round(similarity, 4) if similarity is not None else None,
            "speaker_match": speaker_match,
            "risk_score": round(synthetic_prob, 4),
            "risk_label": risk_label(synthetic_prob),
            "pitch_hz": round(extras["f0_mean"], 1),
            "jitter": round(extras["jitter"], 5),
            "shimmer": round(extras["shimmer"], 5),
        })

    if not windows:
        return jsonify({"error": "Choose a WAV containing audible speech"}), 400
    overall_score, flagged_duration_percent = summarize_risk(segments, duration_sec)
    speaker_checks = [window["speaker_match"] for window in windows]
    speaker_match_overall = None
    if False in speaker_checks:
        speaker_match_overall = False
    elif speaker_checks and None not in speaker_checks:
        speaker_match_overall = True

    log_mel, _, _ = mel_spectrogram(samples, SR_TARGET)

    return jsonify({
        "duration_sec": round(duration_sec, 2),
        "speaker_enrolled": reference is not None,
        "model": model_status(),
        "windows": windows,
        "overall_risk_label": risk_label(overall_score),
        "overall_risk_score": round(overall_score, 4),
        "flagged_duration_percent": round(flagged_duration_percent, 1),
        "speaker_match": speaker_match_overall,
        "melspec_png_base64": make_melspec_png_b64(log_mel),
    })


@app.route("/api/transcribe", methods=["POST"])
def transcribe():
    try:
        samples = request_recording(anti_alias=True)
        return jsonify({"text": transcribe_recording(samples)})
    except ValueError as error:
        return jsonify({"error": str(error)}), 400
    except RuntimeError:
        app.logger.warning("Local speech transcription failed.", exc_info=True)
        return jsonify({"error": "Could not transcribe on the PC. Check its Whisper setup."}), 503


@app.route("/api/text-check", methods=["POST"])
def text_check():
    data = request.get_json(silent=True)
    if not isinstance(data, dict) or not isinstance(data.get("text"), str):
        return jsonify({"error": "Provide a transcript as text"}), 400
    result = analyze_text(data["text"])
    if "error" in result:
        return jsonify(result), 400
    return jsonify(result)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5050, debug=True)
