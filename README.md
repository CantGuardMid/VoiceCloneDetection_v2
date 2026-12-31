# Voice Clone Detection — Working Prototype

A runnable prototype for SIH26104. It estimates synthetic speech signals
in short sections of a recording and can compare those sections with an
enrolled reference voice.

## Quick start

Open the project folder in VS Code and run these commands from its terminal.

```powershell
py -m pip install -r requirements.txt
cd backend
py -m flask --app app:app run --host 127.0.0.1 --port 5050
```

Open [the app](http://127.0.0.1:5050/) in your browser and keep the terminal
running. The banner shows which model is active.

1. **Enroll a Reference Voice** — optionally record or upload 2–5 seconds
   of genuine speech for a speaker comparison.
2. **Analyze a Call** — record or upload a WAV. The results show a timeline,
   window scores, and a mel-spectrogram. Flagged coverage counts each
   part of the recording once, including where windows overlap.
3. **Check Transcript Phrasing** — paste a transcript or use browser speech
   recognition to see wording patterns.

Audio analysis and manual transcript scoring run locally on CPU. Automatic
speech recognition depends on what your browser supports.

## What's actually real here

Everything in the pipeline genuinely executes — nothing is hardcoded or
faked for the demo:

- **Feature extraction** (`backend/audio_features.py`): mel-spectrogram,
  MFCCs, pitch/F0 (autocorrelation), jitter, shimmer, spectral flatness,
  centroid, rolloff, and high-frequency energy ratio — all implemented from
  first principles in NumPy and SciPy.
- **Speaker verification**: an MFCC-statistics embedding compared via
  cosine similarity between the enrolled reference and each analysis
  window — the same principle as ECAPA-TDNN/x-vector systems, implemented
  as a lightweight classical version instead of a trained deep embedding.
- **Synthetic speech detection** runs the local ONNX model or the
  scikit-learn classifier trained on your WAVs. The audio score comes from
  this detector. The reference comparison reports speaker consistency.

## Pretrained detector

The app uses Tropa Voice Mini when `model_store/tropa-voice-mini.onnx` is
present. It runs on CPU with ONNX Runtime and evaluates six-second windows
with three-second overlap. High signal starts at 81.9/100. The FoR benchmark
metrics ship next to the weights. Accuracy can vary with speakers, voice
generators, and recording conditions.

The checkpoint was trained by WasItAIGenerated and converted to ONNX by
ali-kuba. The Apache 2.0 license is included in the model directory.
[Original model](https://huggingface.co/wasitaigeneratedcom/ai-voice-detector-small)
[ONNX conversion](https://huggingface.co/ali-kuba/tropa-voice-mini-onnx/tree/25f5b204da15e552c35e4a35cbdc2667b3d7f8eb)

Training on your own WAVs in `data/real` and `data/fake` makes that model
active the next time Flask starts. To select the local FoR classifier,
run `$env:VOICE_DETECTOR = "local"` in the same terminal before starting Flask.
The demo classifier in `backend/model.py` uses generated practice audio.

## Project structure

```
prototype/
├── backend/
│   ├── app.py                Flask API + serves the frontend
│   ├── audio_features.py     Mel-spectrogram, pitch, MFCC, spectral features, WAV parsing
│   ├── augment.py            Vocoder-artifact simulation for bootstrap training data
│   ├── model.py               Bootstrap dataset + MLP classifier train/infer
│   ├── text_authenticity.py  QuillBot/GPTZero-style AI-phrasing heuristic scorer
│   └── retrain.py            Retrain the classifier on real labeled real/fake audio
├── frontend/
│   ├── index.html
│   └── static/
│       ├── styles.css      Green interface palette and background styles
│       ├── dither.png      Ordered-dither background tile
│       ├── recorder.js     In-browser mic capture -> 16-bit WAV (no libs)
│       └── app.js          UI logic, calls the API, renders results
├── model_store/            Demo cache and labeled model weights
└── requirements.txt
```

## Text authenticity check (transcript AI-phrasing detector)

`backend/text_authenticity.py` scores a pasted call transcript for how much
it "reads like AI-generated/scripted text" — the same idea as QuillBot's or
GPTZero's AI-content detectors, applied to what a caller said. This exists
because voice-cloning scams are often scripted with an LLM first, then
either read aloud or spoken by a cloned voice — so scripted phrasing next
to the caller's actual voice is itself a signal worth surfacing.

It scores five things and combines them into a 0–100 "AI-likelihood":
- **Sentence-length uniformity** — spontaneous speech varies sentence
  length a lot; polished/scripted text tends to be more uniform.
- **Lexical diversity** — repeated/narrow vocabulary vs. varied word choice.
- **Stock phrase density** — hits against a small list of stock AI/scam
  transition phrases ("furthermore", "it is important to note", "verify
  your identity", "failure to comply", etc).
- **Lack of disfluency** — natural speech has "um", "like", "you know",
  false starts; scripted text usually doesn't.
- **Repeated sentence openers** — AI text often reuses the same
  transitional openers sentence to sentence.

**Honesty note:** real AI-text detectors (GPTZero, QuillBot, Originality.ai)
run the text through a language model and measure *perplexity* and
*burstiness* — how statistically "surprised" the model is by the text. That
needs a trained LM, and this sandbox has no internet access to download one
(e.g. GPT-2 weights). So this module uses transparent, rule-based
stylistic heuristics instead, which is a reasonable proxy for the same
signal. The weights are hand-tuned. The score describes wording patterns.
You can paste a transcript for an uploaded WAV, or use browser speech
recognition while recording.

## Retraining on real voice data

Put genuine speech WAVs in `data/real` and cloned speech WAVs in `data/fake`.
Use clips with at least 0.6 seconds of audio. From the project root, run
the trainer to read those two folders automatically.

```powershell
py .\backend\retrain.py
```

- Use `--real` and `--fake` to point the trainer at other folders.
- The trainer accepts nested folders and skips duplicate audio within
  each class. It reports an error if identical audio appears under both
  labels.
- With at least two distinct recordings per class, it holds out whole
  recordings and evaluates one prediction per recording. It averages each
  recording's synthetic-speech scores and uses a cutoff of 0.5. The terminal
  reports how many genuine recordings were flagged and how many clones
  were missed. Use `--test-size 0` to skip this evaluation.
- The final model uses all supplied recordings. The training counts and
  evaluation results are stored with the weights in
  `model_store/synthetic_detector.pkl`. Restart Flask to load that file.

### Train on Kaggle’s FoR two-second dataset

From the project root, install the dependencies and run Kaggle mode.

```powershell
py -m pip install -r requirements.txt
py .\backend\retrain.py --kaggle
```

KaggleHub downloads the published `training` and `testing` folders of
[FoR for-2sec](https://www.kaggle.com/datasets/mohammedabdeldayem/the-fake-or-real-dataset),
version 2. Downloads go into `data/kagglehub` by default and can be reused
on later runs. The trainer fits on `training`, reports accuracy on the
separate `testing` split, then saves the tested weights.

### Train on extracted FoR files

If Kaggle returns HTTP 429, use the local FoR copy. Keep the real and fake
WAVs in `data/for-2sec/training/{real,fake}` and
`data/for-2sec/testing/{real,fake}`. Run the trainer from the project root.

```powershell
py .\backend\retrain.py --for-2sec
```

Pass the path after `--for-2sec` if your extracted `training` and `testing`
folders are stored elsewhere.

## Only WAV is supported

The frontend records audio directly via the Web Audio API and encodes it
to 16-bit PCM WAV in-browser (`recorder.js`), so the backend never has to
decode compressed formats (mp3/webm) — there's no ffmpeg dependency. If you
upload your own file instead of recording, make sure it's a `.wav` file.

## Regenerating the bootstrap model

```powershell
python backend/model.py
```

This regenerates `model_store/synthetic_detector.demo.pkl` from generated
audio. The app builds this cache automatically if needed and loads
`model_store/synthetic_detector.pkl` first when it exists.
#   V o i c e C l o n e D e t e c t i o n _ v 2  
 