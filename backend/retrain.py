"""Fit the detector on labeled WAVs and evaluate it on whole recordings.

Run from the project root with your own WAVs in data/real and data/fake.
    python backend/retrain.py

Use KaggleHub for FoR's published training and testing splits.
    python backend/retrain.py --kaggle

Use an extracted copy of those splits.
    python backend/retrain.py --for-2sec
"""

import argparse
import os
from datetime import datetime, timezone
from hashlib import sha256
from math import ceil
from pathlib import Path

import numpy as np
from sklearn.metrics import classification_report, confusion_matrix

from audio_features import SR_TARGET, chunk_windows, extract_feature_vector, prepare_recording
from model import MODEL_PATH, SyntheticSpeechDetector


DATA_DIR = Path(__file__).resolve().parents[1] / "data"
FOR_2SEC_DIR = DATA_DIR / "for-2sec"
KAGGLE_DATASET = "mohammedabdeldayem/the-fake-or-real-dataset/versions/2"
KAGGLE_FOR_2SEC = "for-2sec/for-2seconds"


def download_kaggle_splits():
    os.environ.setdefault("KAGGLEHUB_CACHE", str(DATA_DIR / "kagglehub"))
    try:
        import kagglehub
        from kagglehub.exceptions import KaggleApiHTTPError
    except ImportError as error:
        raise ValueError("Install the project dependencies from requirements.txt before using --kaggle.") from error

    print("Downloading the FoR two-second training and testing folders with KaggleHub.", flush=True)
    try:
        training = Path(kagglehub.dataset_download(KAGGLE_DATASET, path=f"{KAGGLE_FOR_2SEC}/training"))
        testing = Path(kagglehub.dataset_download(KAGGLE_DATASET, path=f"{KAGGLE_FOR_2SEC}/testing"))
    except KaggleApiHTTPError as error:
        if error.response is not None and error.response.status_code == 429:
            raise ValueError(
                "Kaggle rate-limited the download (HTTP 429). "
                "Use --for-2sec with the extracted FoR splits or try --kaggle again later."
            ) from error
        raise
    return training, testing


def collect_recordings(folder):
    recordings = {}
    for path in sorted(folder.rglob("*")):
        if path.suffix.lower() != ".wav" or not path.is_file():
            continue
        try:
            samples = prepare_recording(path.read_bytes())
        except (OSError, ValueError) as error:
            print(f"  Skipping {path.relative_to(folder)} ({error})")
            continue

        fingerprint = sha256(samples.tobytes()).digest()
        if fingerprint in recordings:
            print(f"  Skipping duplicate {path.relative_to(folder)}")
            continue

        features = [
            extract_feature_vector(chunk, SR_TARGET)[0]
            for _, _, chunk in chunk_windows(samples, SR_TARGET)
        ]
        recordings[fingerprint] = np.stack(features)
        if len(recordings) % 1000 == 0:
            print(f"  Processed {len(recordings):,} WAVs in {folder}", flush=True)
    return recordings


def read_labeled_folders(real_folder, fake_folder):
    if not real_folder.is_dir() or not fake_folder.is_dir():
        raise ValueError(f"Expected genuine WAVs in {real_folder} and synthetic WAVs in {fake_folder}.")
    print(f"Scanning genuine recordings in {real_folder}", flush=True)
    real = collect_recordings(real_folder)
    print(f"Scanning synthetic recordings in {fake_folder}", flush=True)
    fake = collect_recordings(fake_folder)
    if not real or not fake:
        raise ValueError(f"Add at least one usable WAV to each folder ({real_folder} and {fake_folder}).")
    if real.keys() & fake.keys():
        raise ValueError("Identical audio appears under both labels. Keep each recording in one class.")
    return real, fake


def split_recordings(recordings, test_size, rng):
    """Keep every window from a given recording in the same split."""
    test_count = min(len(recordings) - 1, max(1, ceil(len(recordings) * test_size)))
    order = rng.permutation(len(recordings))
    test = [recordings[index] for index in order[:test_count]]
    train = [recordings[index] for index in order[test_count:]]
    return train, test


def fit_detector(real, fake):
    features = np.concatenate(real + fake)
    real_windows = sum(map(len, real))
    labels = np.zeros(len(features), dtype=np.int8)
    labels[real_windows:] = 1

    detector = SyntheticSpeechDetector()
    detector.fit(features, labels)
    return detector


def evaluate_recordings(real, fake, test_size):
    rng = np.random.default_rng(42)
    real_train, real_test = split_recordings(real, test_size, rng)
    fake_train, fake_test = split_recordings(fake, test_size, rng)
    detector = fit_detector(real_train, fake_train)
    return score_recordings(detector, real_test, fake_test, "Held-out recordings")


def score_recordings(detector, real_test, fake_test, title):
    expected = [0] * len(real_test) + [1] * len(fake_test)
    predicted = [
        int(np.mean([detector.predict_proba(window) for window in recording]) > 0.5)
        for recording in real_test + fake_test
    ]
    genuine_correct, false_alarms, missed_clones, synthetic_correct = confusion_matrix(
        expected, predicted, labels=[0, 1],
    ).ravel()
    accuracy = float((genuine_correct + synthetic_correct) / len(expected))
    print(f"\n{title} ({len(real_test):,} genuine and {len(fake_test):,} synthetic)")
    print(classification_report(expected, predicted, labels=[0, 1], target_names=["genuine", "synthetic"], zero_division=0))
    print(f"Accuracy at a 0.50 score cutoff is {accuracy:.2%}.")
    print(f"Genuine recordings flagged: {false_alarms}/{len(real_test)}")
    print(f"Synthetic recordings missed: {missed_clones}/{len(fake_test)}")
    return {
        "real_recordings": len(real_test),
        "fake_recordings": len(fake_test),
        "false_alarms": int(false_alarms),
        "missed_clones": int(missed_clones),
        "accuracy": accuracy,
        "cutoff": 0.5,
    }


def main():
    parser = argparse.ArgumentParser(description="Train the detector on genuine and AI-cloned speech.")
    parser.add_argument("--real", type=Path, help="Genuine speech WAV folder (defaults to data/real)")
    parser.add_argument("--fake", type=Path, help="Synthetic speech WAV folder (defaults to data/fake)")
    parser.add_argument("--test-size", type=float, help="Local holdout fraction per class (defaults to 0.25, use 0 to skip)")
    source = parser.add_mutually_exclusive_group()
    source.add_argument("--kaggle", action="store_true", help="Download FoR for-2sec and use its training and testing splits")
    source.add_argument(
        "--for-2sec", type=Path, nargs="?", const=FOR_2SEC_DIR, metavar="PATH",
        help="Use FoR training and testing folders already on disk (defaults to data/for-2sec)",
    )
    parser.add_argument("--out", type=Path, default=MODEL_PATH, help="Where to save the model")
    args = parser.parse_args()

    published_splits = args.kaggle or args.for_2sec is not None
    if published_splits and any(value is not None for value in (args.real, args.fake, args.test_size)):
        parser.error("Use --real, --fake and --test-size when training on your own recordings.")
    test_size = 0.25 if args.test_size is None else args.test_size
    if not 0 <= test_size < 1:
        parser.error("--test-size must be at least 0 and less than 1")

    official_test = None
    try:
        if published_splits:
            if args.kaggle:
                training, testing = download_kaggle_splits()
            else:
                training = args.for_2sec / "training"
                testing = args.for_2sec / "testing"
            real_recordings, fake_recordings = read_labeled_folders(training / "real", training / "fake")
            test_real, test_fake = read_labeled_folders(testing / "real", testing / "fake")
            overlap = (test_real.keys() | test_fake.keys()) & (real_recordings.keys() | fake_recordings.keys())
            for fingerprint in overlap:
                real_recordings.pop(fingerprint, None)
                fake_recordings.pop(fingerprint, None)
            if overlap:
                print(f"Removed {len(overlap):,} exact test matches from training.")
            if not real_recordings or not fake_recordings:
                raise ValueError("Each training class needs a recording distinct from the test split.")
            official_test = (list(test_real.values()), list(test_fake.values()))
        else:
            real_recordings, fake_recordings = read_labeled_folders(
                args.real or DATA_DIR / "real", args.fake or DATA_DIR / "fake",
            )
    except ValueError as error:
        parser.error(str(error))

    real = list(real_recordings.values())
    fake = list(fake_recordings.values())
    evaluation = None
    if official_test is None:
        if test_size == 0:
            print("\nEvaluation disabled by --test-size 0.")
        elif min(len(real), len(fake)) < 2:
            print("\nHeld-out evaluation needs at least two distinct recordings per class.")
        else:
            evaluation = evaluate_recordings(real, fake, test_size)

    print(f"Fitting the model on {len(real):,} genuine and {len(fake):,} synthetic recordings.", flush=True)
    detector = fit_detector(real, fake)
    if official_test is not None:
        evaluation = score_recordings(detector, *official_test, "FoR official testing split")
        evaluation["split"] = "testing"

    detector.info = {
        "source": "labeled",
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "real_recordings": len(real),
        "fake_recordings": len(fake),
        "real_windows": sum(map(len, real)),
        "fake_windows": sum(map(len, fake)),
        "evaluation": evaluation,
    }
    if published_splits:
        detector.info.update(dataset="FoR for-2sec", training_split="training")
    if args.kaggle:
        detector.info["kaggle_dataset"] = KAGGLE_DATASET
    detector.save(args.out)
    print(f"\nSaved model trained on {len(real)} genuine and {len(fake)} cloned recordings to {args.out}")
    if args.out.resolve() == MODEL_PATH:
        print("Restart the Flask server to load the updated model.")


if __name__ == "__main__":
    main()
