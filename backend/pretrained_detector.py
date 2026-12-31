"""Run the local Tropa Voice Mini ONNX checkpoint on mono 16 kHz audio."""

import json
import os

import numpy as np
from scipy.special import expit

from model import MODEL_DIR

MODEL_FILE = MODEL_DIR / "tropa-voice-mini.onnx"
METRICS_FILE = MODEL_DIR / "tropa-voice-mini.metrics.json"


class PretrainedSpeechDetector:
    WINDOW_SECONDS = 6.0
    HOP_SECONDS = 3.0
    REVIEW_CUTOFF = 0.5
    HIGH_CUTOFF = 0.819

    def __init__(self):
        import onnxruntime as ort

        options = ort.SessionOptions()
        options.intra_op_num_threads = min(4, os.cpu_count() or 1)
        options.inter_op_num_threads = 1
        self.session = ort.InferenceSession(
            str(MODEL_FILE), sess_options=options, providers=["CPUExecutionProvider"]
        )
        self.info = {"source": "pretrained", "name": "Tropa Voice Mini"}
        if METRICS_FILE.is_file():
            self.info["evaluation"] = json.loads(METRICS_FILE.read_text(encoding="utf-8-sig"))

    def predict_proba(self, samples):
        signal = np.ascontiguousarray(samples[None, :], dtype=np.float32)
        logit = float(self.session.run(["logit"], {"wav": signal})[0][0])
        # The checkpoint's published output calibration.
        return float(expit(1.4467909565475723 * logit + 1.3162840910986644))


def load_pretrained(local_info):
    custom_model = local_info.get("source") == "labeled" and local_info.get("dataset") != "FoR for-2sec"
    if custom_model or os.environ.get("VOICE_DETECTOR") == "local" or not MODEL_FILE.is_file():
        return None
    return PretrainedSpeechDetector()
