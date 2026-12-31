const byId = (id) => document.getElementById(id);

const modelName = byId("modelName");
const modelStatus = byId("modelStatus");
const statusPill = byId("statusPill");
const enrollRecordBtn = byId("enrollRecordBtn");
const enrollFile = byId("enrollFile");
const enrollTimer = byId("enrollTimer");
const enrollResult = byId("enrollResult");
const resetBtn = byId("resetBtn");
const analyzeRecordBtn = byId("analyzeRecordBtn");
const analyzeFile = byId("analyzeFile");
const analyzeTimer = byId("analyzeTimer");
const analyzeError = byId("analyzeError");
const audioDropZone = byId("audioDropZone");
const runAnalysisBtn = byId("runAnalysisBtn");
const analysisStatus = byId("analysisStatus");
const audioPreview = byId("audioPreview");
const clipAudio = byId("clipAudio");
const seekAudio = byId("seekAudio");
const playAudioBtn = byId("playAudioBtn");
const timelinePlayBtn = byId("timelinePlayBtn");
const removeAudioBtn = byId("removeAudioBtn");
const playbackMessage = byId("playbackMessage");
const resultsPanel = byId("resultsPanel");

let clip = null;
let pendingSeek = null;
let analyzeRecorder = null;
let enrollRecorder = null;
let analyzeTimerId = null;
let enrollTimerId = null;
let analysisBusy = false;
let analysisCaptions = false;
let enrollBusy = false;
let referenceChanged = false;

async function requestJson(url, options, errorMessage) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) throw new Error(data?.message || data?.error || errorMessage);
  return data;
}

function audioRequest(blob, filename) {
  const body = new FormData();
  body.append("audio", blob, filename);
  return { method: "POST", body };
}

function fmtTime(seconds) {
  const elapsed = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  const minutes = Math.floor(elapsed / 60).toString().padStart(2, "0");
  const remainder = (elapsed % 60).toString().padStart(2, "0");
  return `${minutes}:${remainder}`;
}

function startTimer(timer) {
  const started = Date.now();
  timer.textContent = "00:00";
  timer.hidden = false;
  return setInterval(() => {
    timer.textContent = fmtTime((Date.now() - started) / 1000);
  }, 200);
}

function renderModelStatus(model) {
  if (model?.source === "demo") {
    modelName.textContent = "Demo model";
    modelStatus.textContent = "Trained on generated practice audio";
  } else if (model?.source === "pretrained") {
    modelName.textContent = model.name || "Pretrained model";
    const evaluation = model.evaluation;
    modelStatus.textContent = evaluation
      ? String(evaluation.real_recordings + evaluation.fake_recordings) + " FoR benchmark clips"
      : "Pretrained speech detector";
  } else if (model?.source === "labeled") {
    modelName.textContent = "Labeled model";
    const samples = `${model.real_recordings} genuine · ${model.fake_recordings} cloned`;
    const evaluation = model.evaluation;
    modelStatus.textContent = evaluation
      ? `${samples} · ${evaluation.real_recordings + evaluation.fake_recordings} held out`
      : samples;
  } else {
    modelName.textContent = "Existing model";
    modelStatus.textContent = "Training source unknown";
  }
}

function updateSpeakerStatus(enrolled) {
  statusPill.textContent = enrolled ? "Enrolled" : "Optional";
  statusPill.classList.toggle("enrolled", enrolled);
  resetBtn.hidden = !enrolled;
}

function referenceUpdated(enrolled) {
  referenceChanged = true;
  updateSpeakerStatus(enrolled);
  if (!resultsPanel.hidden) {
    resultsPanel.hidden = true;
    analysisStatus.textContent = "Reference changed. Analyze the clip again.";
  }
}

async function loadDetectorStatus() {
  try {
    const health = await requestJson("/api/health", {}, "Could not reach the detector.");
    renderModelStatus(health.model);
    if (!referenceChanged) updateSpeakerStatus(health.enrolled);
  } catch {
    modelName.textContent = "Detector unavailable";
    modelStatus.textContent = "Start Flask and reload this page.";
  }
}

function syncControls() {
  const clipRecording = Boolean(analyzeRecorder?.recording);
  const enrolling = enrollBusy || Boolean(enrollRecorder?.recording);
  const clipLocked = analysisBusy || clipRecording;
  analyzeRecordBtn.disabled = analysisBusy || enrolling;
  analyzeFile.disabled = removeAudioBtn.disabled = clipLocked;
  runAnalysisBtn.disabled = !clip || clipLocked || enrolling;
  enrollFile.disabled = resetBtn.disabled = enrolling || clipLocked;
  enrollRecordBtn.disabled = enrollBusy || clipLocked;
  syncPlayer();
}

function referenceMessage(message, isError = false) {
  enrollResult.textContent = message;
  enrollResult.classList.toggle("feedback-error", isError);
}

// Reference voice
async function enroll(blob) {
  enrollBusy = true;
  syncControls();
  referenceMessage("Checking reference audio…");
  try {
    const data = await requestJson("/api/enroll", audioRequest(blob, "reference.wav"), "Reference enrollment failed.");
    referenceUpdated(true);
    const pitch = data.pitch_hz ? ` · Pitch ${data.pitch_hz} Hz` : "";
    referenceMessage(`${data.duration_sec}s enrolled${pitch}`);
  } catch (error) {
    referenceMessage(error.message, true);
  } finally {
    enrollBusy = false;
    syncControls();
  }
}

enrollRecordBtn.addEventListener("click", async () => {
  if (enrollRecorder?.recording) {
    const recording = enrollRecorder.stop();
    clearInterval(enrollTimerId);
    enrollTimer.hidden = true;
    enrollRecordBtn.textContent = "Record reference";
    await enroll(recording.blob);
    return;
  }

  enrollBusy = true;
  referenceMessage("");
  clipAudio.pause();
  syncControls();
  try {
    enrollRecorder = new WavRecorder();
    await enrollRecorder.start();
    clipAudio.pause();
    enrollRecordBtn.textContent = "Stop recording";
    enrollTimerId = startTimer(enrollTimer);
  } catch {
    referenceMessage("Microphone access is unavailable. You can upload a WAV instead.", true);
  } finally {
    enrollBusy = false;
    syncControls();
  }
});

enrollFile.addEventListener("change", () => {
  const file = enrollFile.files[0];
  enrollFile.value = "";
  if (file) void enroll(file);
});

resetBtn.addEventListener("click", async () => {
  enrollBusy = true;
  syncControls();
  try {
    await requestJson("/api/reset", { method: "POST" }, "Could not remove the reference voice.");
    referenceUpdated(false);
    referenceMessage("Reference removed.");
  } catch (error) {
    referenceMessage(error.message, true);
  } finally {
    enrollBusy = false;
    syncControls();
  }
});

// Clip selection, recording, and playback
function setClip(blob, label = "", autoTranscript = false) {
  clipAudio.pause();
  if (clip) URL.revokeObjectURL(clip.url);
  clip = blob ? { blob, url: URL.createObjectURL(blob), autoTranscript } : null;
  pendingSeek = null;
  if (clip) clipAudio.src = clip.url;
  else clipAudio.removeAttribute("src");
  clipAudio.load();

  audioPreview.hidden = !clip;
  byId("analyzeSelection").textContent = label;
  playbackMessage.textContent = "";
  analyzeError.textContent = "";
  analysisStatus.textContent = clip ? "Ready to analyze." : "Add a clip to continue.";
  resultsPanel.hidden = true;
  syncControls();
}

function chooseWav(file) {
  if (!file || analyzeFile.disabled) return;
  const wavTypes = ["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"];
  if (!/\.wav$/i.test(file.name) && !wavTypes.includes(file.type)) {
    analyzeError.textContent = "Choose a WAV file.";
    return;
  }
  setClip(file, file.name);
}

analyzeFile.addEventListener("change", () => {
  const file = analyzeFile.files[0];
  analyzeFile.value = "";
  chooseWav(file);
});

audioDropZone.addEventListener("dragover", (event) => {
  if (!Array.from(event.dataTransfer?.types || []).includes("Files")) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = analyzeFile.disabled ? "none" : "copy";
  audioDropZone.classList.toggle("is-dragging", !analyzeFile.disabled);
});

audioDropZone.addEventListener("dragleave", (event) => {
  if (!audioDropZone.contains(event.relatedTarget)) audioDropZone.classList.remove("is-dragging");
});

audioDropZone.addEventListener("drop", (event) => {
  event.preventDefault();
  audioDropZone.classList.remove("is-dragging");
  chooseWav(event.dataTransfer?.files[0]);
});

removeAudioBtn.addEventListener("click", () => {
  setClip(null);
  analyzeFile.focus();
});

analyzeRecordBtn.addEventListener("click", async () => {
  const label = byId("analyzeRecordLabel");
  if (analyzeRecorder?.recording) {
    const recording = analyzeRecorder.stop();
    clearInterval(analyzeTimerId);
    analyzeTimer.hidden = true;
    label.textContent = "Record audio";
    analyzeRecordBtn.classList.remove("recording");
    if (analysisCaptions) stopSpeechToText();
    const autoTranscript = analysisCaptions;
    analysisCaptions = false;
    if (recording.durationSec < 0.6) {
      analyzeError.textContent = "Record at least 0.6 seconds of speech.";
      analysisStatus.textContent = clip ? "Previous clip ready." : "Add a clip to continue.";
      syncControls();
      return;
    }
    setClip(recording.blob, "Microphone recording", autoTranscript);
    return;
  }

  analysisBusy = true;
  analyzeError.textContent = "";
  clipAudio.pause();
  syncControls();
  try {
    analyzeRecorder = new WavRecorder();
    await analyzeRecorder.start();
    clipAudio.pause();
    analysisCaptions = startSpeechToText();
    label.textContent = "Stop recording";
    analyzeRecordBtn.classList.add("recording");
    analysisStatus.textContent = "Recording audio…";
    analyzeTimerId = startTimer(analyzeTimer);
  } catch {
    analyzeError.textContent = "Microphone access is unavailable. You can upload a WAV instead.";
  } finally {
    analysisBusy = false;
    syncControls();
  }
});

function hasDuration() {
  return Boolean(clip) && Number.isFinite(clipAudio.duration) && clipAudio.duration > 0;
}

function syncPlayer() {
  const ready = hasDuration() && !clipAudio.error;
  const canPlay = ready && !analyzeRecorder?.recording && !enrollRecorder?.recording;
  const action = clipAudio.paused ? "Play" : "Pause";
  playAudioBtn.disabled = timelinePlayBtn.disabled = seekAudio.disabled = !canPlay;
  playAudioBtn.textContent = timelinePlayBtn.textContent = action;
  const duration = ready ? clipAudio.duration : 0;
  const elapsed = ready ? clipAudio.currentTime : 0;
  seekAudio.max = duration || 1;
  seekAudio.value = elapsed;
  seekAudio.setAttribute("aria-valuetext", `${fmtTime(elapsed)} of ${fmtTime(duration)}`);
  byId("clipClock").textContent = `${fmtTime(elapsed)} / ${fmtTime(duration)}`;
}

async function togglePlayback() {
  if (!hasDuration() || clipAudio.error) return;
  if (!clipAudio.paused) {
    clipAudio.pause();
    return;
  }
  try {
    await clipAudio.play();
  } catch {
    playbackMessage.textContent = "The browser could not play this clip.";
  }
}

function seekTo(seconds) {
  if (!clip || clipAudio.error) return;
  if (hasDuration()) clipAudio.currentTime = Math.min(seconds, clipAudio.duration);
  else pendingSeek = seconds;
}

seekAudio.addEventListener("input", () => seekTo(Number(seekAudio.value)));
playAudioBtn.addEventListener("click", togglePlayback);
timelinePlayBtn.addEventListener("click", togglePlayback);
for (const event of ["timeupdate", "durationchange", "play", "pause", "ended", "emptied"]) {
  clipAudio.addEventListener(event, syncPlayer);
}
clipAudio.addEventListener("loadedmetadata", () => {
  if (pendingSeek !== null) seekTo(pendingSeek);
  pendingSeek = null;
  syncPlayer();
});
clipAudio.addEventListener("error", () => {
  if (clip) playbackMessage.textContent = "Playback is unavailable for this clip. You can still analyze the WAV.";
  syncPlayer();
});

runAnalysisBtn.addEventListener("click", async () => {
  if (!clip || runAnalysisBtn.disabled) return;
  analysisBusy = true;
  syncControls();
  resultsPanel.hidden = true;
  audioDropZone.classList.remove("is-dragging");
  analyzeError.textContent = "";
  analysisStatus.textContent = "Analyzing clip…";
  analysisStatus.classList.add("is-busy");
  runAnalysisBtn.textContent = "Analyzing…";
  try {
    const data = await requestJson("/api/analyze", audioRequest(clip.blob, "clip.wav"), "Audio analysis failed.");
    renderResults(data);
    analysisStatus.textContent = "Analysis complete.";
    if (clip.autoTranscript) {
      await new Promise((resolve) => setTimeout(resolve, 900));
      if (transcriptInput.value.trim()) await checkTranscript();
    }
  } catch (error) {
    analyzeError.textContent = error.message;
    analysisStatus.textContent = "Clip ready to retry.";
  } finally {
    analysisBusy = false;
    analysisStatus.classList.remove("is-busy");
    runAnalysisBtn.textContent = "Analyze audio";
    syncControls();
  }
});

// Transcript and browser dictation
const transcriptInput = byId("transcriptInput");
const transcriptStatus = byId("transcriptStatus");
const textResult = byId("textResult");
const textError = byId("textError");
const checkTextBtn = byId("checkTextBtn");
const sttStartBtn = byId("sttStartBtn");
const sttStopBtn = byId("sttStopBtn");
const sttStatus = byId("sttStatus");
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
const speech = SpeechRecognition ? new SpeechRecognition() : null;
let dictating = false;
let finalTranscript = "";
let speechRestart = null;

function syncSpeechControls() {
  sttStartBtn.disabled = !speech;
  sttStartBtn.hidden = dictating;
  sttStopBtn.hidden = !dictating;
}

function clearTranscriptScore() {
  textError.textContent = "";
  textResult.hidden = true;
  transcriptStatus.hidden = true;
}

function startSpeechToText() {
  if (!speech || dictating) return false;
  try {
    speech.start();
  } catch {
    sttStatus.textContent = "The browser could not start dictation. You can paste a transcript.";
    return false;
  }
  dictating = true;
  finalTranscript = "";
  transcriptInput.value = "";
  clearTranscriptScore();
  sttStatus.textContent = "Starting dictation…";
  syncSpeechControls();
  return true;
}

function stopSpeechToText() {
  if (!speech || !dictating) return;
  dictating = false;
  clearTimeout(speechRestart);
  syncSpeechControls();
  try {
    speech.stop();
    sttStatus.textContent = "Finishing dictation…";
  } catch {
    sttStatus.textContent = "Dictation stopped.";
  }
}

if (speech) {
  speech.continuous = true;
  speech.interimResults = true;
  speech.lang = "en-IN";
  speech.maxAlternatives = 1;

  speech.onstart = () => {
    if (dictating) sttStatus.textContent = "Listening…";
  };
  speech.onresult = (event) => {
    let interim = "";
    for (let index = event.resultIndex; index < event.results.length; index++) {
      const result = event.results[index];
      if (result.isFinal) finalTranscript += result[0].transcript + " ";
      else interim += result[0].transcript;
    }
    transcriptInput.value = (finalTranscript + interim).trim();
    clearTranscriptScore();
  };
  speech.onerror = ({ error }) => {
    if (error === "aborted") return;
    if (error === "no-speech") {
      sttStatus.textContent = "Waiting for speech…";
      return;
    }
    const messages = {
      "not-allowed": "Allow microphone access to use dictation.",
      "service-not-allowed": "Dictation is unavailable in this browser.",
      "network": "Browser dictation needs an internet connection.",
      "audio-capture": "Connect a microphone to use dictation.",
    };
    dictating = false;
    clearTimeout(speechRestart);
    syncSpeechControls();
    sttStatus.textContent = messages[error] || "Dictation stopped. You can paste a transcript.";
  };
  speech.onend = () => {
    if (dictating) {
      speechRestart = setTimeout(() => {
        if (!dictating) return;
        try {
          speech.start();
        } catch {
          dictating = false;
          syncSpeechControls();
          sttStatus.textContent = "Dictation stopped.";
        }
      }, 400);
    } else if (sttStatus.textContent === "Finishing dictation…") {
      sttStatus.textContent = transcriptInput.value.trim() ? "Transcript ready." : "Dictation stopped.";
    }
  };
} else {
  sttStatus.textContent = "Browser dictation is unavailable. You can paste a transcript.";
}

sttStartBtn.addEventListener("click", startSpeechToText);
sttStopBtn.addEventListener("click", stopSpeechToText);
transcriptInput.addEventListener("input", clearTranscriptScore);
checkTextBtn.addEventListener("click", checkTranscript);

async function checkTranscript() {
  if (checkTextBtn.disabled) return;
  const text = transcriptInput.value.trim();
  if (!text) {
    textError.textContent = "Enter a transcript to check.";
    return;
  }
  textError.textContent = "";
  checkTextBtn.disabled = true;
  checkTextBtn.textContent = "Checking…";
  try {
    const response = await requestJson("/api/text-check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    }, "Could not check the transcript.");
    if (transcriptInput.value.trim() === text) renderTextResult(response);
  } catch (error) {
    if (transcriptInput.value.trim() === text) textError.textContent = error.message;
  } finally {
    checkTextBtn.disabled = false;
    checkTextBtn.textContent = "Check phrasing";
  }
}

function element(tag, className = "", text = "") {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
}

const BREAKDOWN_LABELS = {
  sentence_length_uniformity: "Sentence uniformity",
  low_lexical_diversity: "Vocabulary diversity",
  stock_phrase_density: "Stock phrases",
  lack_of_disfluency: "Lack of filler words",
  repeated_sentence_openers: "Repeated sentence openers",
};

function renderTextResult(data) {
  const short = data.confidence === "low";
  let tone = "safe";
  let description = "Few scripted patterns";
  if (data.ai_likelihood >= 65) {
    tone = "alert";
    description = "Many scripted patterns";
  } else if (data.ai_likelihood >= 35) {
    tone = "suspicious";
    description = "Some scripted patterns";
  }
  byId("textVerdictBanner").className = `text-verdict ${short ? "neutral" : tone}`;
  byId("textVerdictLabel").textContent = short ? "Short transcript" : description;
  byId("textVerdictScore").textContent = `${data.ai_likelihood}/100 · ${data.word_count} words`;
  transcriptStatus.textContent = short ? "Short transcript" : `${data.ai_likelihood}/100`;
  transcriptStatus.hidden = false;

  const bars = byId("breakdownBars");
  bars.replaceChildren();
  for (const [key, value] of Object.entries(data.breakdown)) {
    const row = element("div", "breakdown-row");
    const track = element("span", "bar-track");
    const fill = element("span", "bar-fill");
    fill.style.width = `${Math.min(100, Math.max(0, value))}%`;
    track.append(fill);
    row.append(element("span", "", BREAKDOWN_LABELS[key] || key), track, element("span", "breakdown-value", `${value}%`));
    bars.append(row);
  }
  byId("stockPhrasesLine").textContent = data.matched_stock_phrases.length
    ? `Matched phrases · ${data.matched_stock_phrases.join(", ")}`
    : "";
  textResult.hidden = false;
}

// Results and timeline
const SIGNAL_LEVELS = {
  SAFE: { tone: "safe", label: "Low", title: "Low signal" },
  SUSPICIOUS: { tone: "suspicious", label: "Review", title: "Review suggested" },
  ALERT: { tone: "alert", label: "High", title: "High signal" },
};
const UNSCORED = { tone: "neutral", label: "Unscored", title: "Audio score" };

function renderResults(data) {
  renderModelStatus(data.model);
  const modelSource = data.model?.source;
  const trainedModel = modelSource === "labeled" || modelSource === "pretrained";
  const level = SIGNAL_LEVELS[data.overall_risk_label] || UNSCORED;
  byId("verdictBanner").className = `metric metric-score ${trainedModel ? level.tone : "neutral"}`;
  byId("verdictLabel").textContent = trainedModel ? level.title : (modelSource === "demo" ? "Demo score" : "Audio score");
  byId("verdictScore").textContent = (data.overall_risk_score * 100).toFixed(1);
  byId("analyzedDuration").textContent = `${data.duration_sec}s analyzed`;
  byId("flaggedCoverage").textContent = `${data.flagged_duration_percent}%`;
  const comparison = data.speaker_match === true ? "Consistent" : (data.speaker_match === false ? "Differs" : "Inconclusive");
  byId("referenceComparison").textContent = data.speaker_enrolled ? comparison : "Skipped";

  const timeline = byId("timeline");
  const table = byId("detailTableBody");
  timeline.replaceChildren();
  table.replaceChildren();
  let selectedSegment = null;
  let selectedRow = null;

  for (const audioWindow of data.windows) {
    const { tone, label } = SIGNAL_LEVELS[audioWindow.risk_label] || UNSCORED;
    const segment = element("button", `segment ${tone}`);
    segment.type = "button";
    segment.setAttribute("aria-pressed", "false");
    segment.setAttribute("aria-label", `Jump to ${fmtTime(audioWindow.start_sec)}, ${label.toLowerCase()} signal`);
    segment.append(element("span", "segment-time", fmtTime(audioWindow.start_sec)), element("span", "segment-level", label));

    const row = table.insertRow();
    const values = [
      `${audioWindow.start_sec}s – ${audioWindow.end_sec}s`,
      `${(audioWindow.synthetic_prob * 100).toFixed(1)}/100`,
      audioWindow.speaker_similarity?.toFixed(3) ?? "—",
      audioWindow.speaker_match == null ? "—" : (audioWindow.speaker_match ? "Consistent" : "Differs"),
      audioWindow.pitch_hz ? `${audioWindow.pitch_hz} Hz` : "—",
    ];
    for (const value of values) row.insertCell().textContent = value;
    row.insertCell().append(element("span", `level-tag ${tone}`, label));

    segment.addEventListener("click", () => {
      selectedSegment?.setAttribute("aria-pressed", "false");
      selectedRow?.classList.remove("is-selected");
      segment.setAttribute("aria-pressed", "true");
      row.classList.add("is-selected");
      selectedSegment = segment;
      selectedRow = row;
      seekTo(audioWindow.start_sec);
    });
    timeline.append(segment);
  }

  byId("melspecImg").src = "data:image/png;base64," + data.melspec_png_base64;
  resultsPanel.hidden = false;
  syncPlayer();
  byId("resultsHeading").focus({ preventScroll: true });
  resultsPanel.scrollIntoView({ block: "nearest" });
}

syncSpeechControls();
syncControls();
void loadDetectorStatus();
