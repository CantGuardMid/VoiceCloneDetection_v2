import AsyncStorage from '@react-native-async-storage/async-storage';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import * as DocumentPicker from 'expo-document-picker';
import { useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import {
  type Analysis,
  type AudioClip,
  type DetectorModel,
  type Phrasing,
  type Reference,
  analyzeRecording,
  checkDetector,
  checkPhrasing,
  defaultAddress,
  enrollReference,
  normalizeAddress,
  removeReference,
  transcribeRecording,
} from './api';
import { type RecordingPurpose, useMicrophone } from './useMicrophone';

type Job = 'analysis' | 'reference' | 'phrasing' | 'dictation';
type Connection = { kind: 'checking' | 'offline' } | { kind: 'online'; model: DetectorModel };
const ADDRESS_KEY = 'voice-check.detector-address';
const WAV_TYPES = new Set(['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave']);

export function message(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export function useVoiceCheck() {
  const [address, setAddress] = useState(defaultAddress);
  const [settingsReady, setSettingsReady] = useState(false);
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  const [connection, setConnection] = useState<Connection>({ kind: 'checking' });
  const [clip, setClip] = useState<AudioClip | null>(null);
  const [picking, setPicking] = useState(false);
  const [working, setWorking] = useState<Job | null>(null);
  const [audioStatus, setAudioStatus] = useState('Add a clip to continue.');
  const [audioError, setAudioError] = useState<string | null>(null);
  const [result, setResult] = useState<Analysis | null>(null);
  const [referenceEnrolled, setReferenceEnrolled] = useState(false);
  const [reference, setReference] = useState<Reference | null>(null);
  const [referenceStatus, setReferenceStatus] = useState<string | null>(null);
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [phrasing, setPhrasing] = useState<Phrasing | null>(null);
  const [textStatus, setTextStatus] = useState<string | null>(null);
  const [textError, setTextError] = useState<string | null>(null);
  const request = useRef<AbortController | null>(null);
  const referenceRevision = useRef(0);
  const microphone = useMicrophone();
  const player = useAudioPlayer(clip?.uri ?? null, { updateInterval: 200 });
  const playback = useAudioPlayerStatus(player);
  const duration = Number.isFinite(playback.duration) && playback.duration > 0
    ? playback.duration : (clip?.durationSec ?? 0);
  const position = Number.isFinite(playback.currentTime) ? playback.currentTime : 0;
  const canPlay = playback.isLoaded && !microphone.purpose && !microphone.changing;
  const locked = Boolean(working || picking || microphone.purpose || microphone.changing);

  useEffect(() => {
    let active = true;
    AsyncStorage.getItem(ADDRESS_KEY)
      .then((saved) => {
        if (saved && active) setAddress(normalizeAddress(saved));
      })
      .catch(() => undefined)
      .finally(() => { if (active) setSettingsReady(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!settingsReady) return;
    const controller = new AbortController();
    const revision = referenceRevision.current;
    setConnection({ kind: 'checking' });
    checkDetector(address, controller.signal)
      .catch(() => null)
      .then(async (status) => {
        if (controller.signal.aborted) return;

        const preview = defaultAddress();
        if (!status?.acceptsPhoneRecordings && address !== preview
            && new URL(address).hostname === new URL(preview).hostname) {
          const updated = await checkDetector(preview, controller.signal).catch(() => null);
          if (controller.signal.aborted) return;
          if (updated?.acceptsPhoneRecordings) {
            setAddress(preview);
            AsyncStorage.setItem(ADDRESS_KEY, preview).catch(() => undefined);
            return;
          }
        }

        if (!status) {
          setConnection({ kind: 'offline' });
          return;
        }
        const { model, enrolled } = status;
        setConnection({ kind: 'online', model });
        if (referenceRevision.current === revision) {
          setReferenceEnrolled(enrolled);
          if (!enrolled) setReference(null);
        }
      });
    return () => controller.abort();
  }, [address, connectionAttempt, settingsReady]);

  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    const uri = clip?.uri;
    return () => {
      if (Platform.OS === 'web' && uri?.startsWith('blob:')) URL.revokeObjectURL(uri);
    };
  }, [clip?.uri]);

  function connect(input: string) {
    const next = normalizeAddress(input);
    if (next !== address) {
      setResult(null);
      setReference(null);
      setReferenceEnrolled(false);
      setReferenceStatus(null);
      setPhrasing(null);
      setAudioStatus(clip ? 'Ready to analyze.' : 'Add a clip to continue.');
    }
    setAddress(next);
    setAudioError(null);
    setConnectionAttempt((count) => count + 1);
    AsyncStorage.setItem(ADDRESS_KEY, next).catch(() => undefined);
  }

  async function runJob(
    job: Job,
    work: (signal: AbortSignal) => Promise<void>,
    onError: (error: unknown) => void,
  ) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setWorking(job);
    try {
      await work(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) onError(error);
    } finally {
      request.current = null;
      setWorking(null);
    }
  }

  function selectClip(next: AudioClip | null) {
    player.pause();
    setClip(next);
    setResult(null);
    setAudioError(null);
    setAudioStatus(next ? 'Ready to analyze.' : 'Add a clip to continue.');
  }

  function refreshReference(enrolled: boolean, detail: Reference | null) {
    referenceRevision.current += 1;
    setReferenceEnrolled(enrolled);
    setReference(detail);
    setResult(null);
    setAudioStatus(clip ? 'Reference changed. Analyze the clip again.' : 'Add a clip to continue.');
  }

  async function saveReference(file: AudioClip) {
    setReferenceStatus('Checking reference audio…');
    await runJob('reference', async (signal) => {
      const detail = await enrollReference(address, file, signal);
      refreshReference(true, detail);
      setReferenceStatus(null);
    }, (error) => setReferenceStatus(message(error, 'Reference enrollment failed.')));
  }

  async function clearReference() {
    if (locked) return;
    await runJob('reference', async (signal) => {
      await removeReference(address, signal);
      refreshReference(false, null);
      setReferenceStatus('Reference removed.');
    }, (error) => setReferenceStatus(message(error, 'Could not remove the reference.')));
  }

  async function pickWav(target: 'clip' | 'reference') {
    if (locked) return;
    const feedback = target === 'clip' ? setAudioError : setReferenceStatus;
    setPicking(Platform.OS !== 'web');
    feedback(null);
    try {
      const selected = await DocumentPicker.getDocumentAsync({
        type: ['audio/*', 'application/octet-stream'],
        copyToCacheDirectory: true,
        base64: false,
      });
      if (selected.canceled) return;
      const file = selected.assets[0];
      if (!file.name.toLowerCase().endsWith('.wav') && !WAV_TYPES.has(file.mimeType ?? '')) {
        feedback('Choose a WAV recording.');
        if (Platform.OS === 'web' && file.uri.startsWith('blob:')) URL.revokeObjectURL(file.uri);
        return;
      }
      if (target === 'clip') selectClip(file);
      else {
        try {
          await saveReference(file);
        } finally {
          if (Platform.OS === 'web' && file.uri.startsWith('blob:')) URL.revokeObjectURL(file.uri);
        }
      }
    } catch (error) {
      feedback(message(error, 'Could not open the WAV recording.'));
    } finally {
      setPicking(false);
    }
  }

  function editTranscript(text: string) {
    setTranscript(text);
    setTextError(null);
    setPhrasing(null);
  }

  async function fillTranscript(file: AudioClip, signal: AbortSignal, autoCheck: boolean) {
    setTranscriptOpen(true);
    setTextError(null);
    setPhrasing(null);
    setTextStatus('Transcribing on your PC…');
    try {
      const text = await transcribeRecording(address, file, signal);
      if (signal.aborted) return;
      editTranscript(text);
      setTextStatus('Transcript ready.');
      if (autoCheck) setPhrasing(await checkPhrasing(address, text, signal));
    } catch (error) {
      if (!signal.aborted) setTextError(message(error, 'Could not transcribe the recording.'));
      setTextStatus(null);
    }
  }

  async function scoreTranscript() {
    if (locked) return;
    const text = transcript.trim();
    if (!text) {
      setTextError('Enter a transcript to check.');
      return;
    }
    setTextError(null);
    await runJob('phrasing', async (signal) => {
      setPhrasing(await checkPhrasing(address, text, signal));
    }, (error) => setTextError(message(error, 'Could not check the transcript.')));
  }

  async function toggleRecording(purpose: RecordingPurpose) {
    if (working || picking || microphone.changing || (microphone.purpose && microphone.purpose !== purpose)) return;
    const feedback = purpose === 'clip' ? setAudioError : purpose === 'reference' ? setReferenceStatus : setTextError;
    feedback(null);
    try {
      if (!microphone.purpose) {
        player.pause();
        if (purpose === 'dictation') setTextStatus(null);
        await microphone.start(purpose);
        return;
      }
      const audio = await microphone.stop();
      if (!audio) return;
      if (purpose === 'clip') selectClip(audio);
      else {
        try {
          if (purpose === 'reference') await saveReference(audio);
          else await runJob('dictation', (signal) => fillTranscript(audio, signal, false), setTextErrorFrom);
        } finally {
          if (Platform.OS === 'web' && audio.uri.startsWith('blob:')) URL.revokeObjectURL(audio.uri);
        }
      }
    } catch (error) {
      feedback(message(error, 'Could not record audio.'));
    }
  }

  function setTextErrorFrom(error: unknown) {
    setTextError(message(error, 'Could not transcribe the recording.'));
  }

  async function analyze() {
    if (locked || !clip) return;
    setAudioError(null);
    setAudioStatus('Analyzing clip…');
    setResult(null);
    await runJob('analysis', async (signal) => {
      const analysis = await analyzeRecording(address, clip, signal);
      if (signal.aborted) return;
      setResult(analysis);
      setAudioStatus('Analysis complete.');
      setConnection({ kind: 'online', model: analysis.model });
      setReferenceEnrolled(analysis.speaker_enrolled);
      if (!analysis.speaker_enrolled) setReference(null);
      if (clip.recorded) await fillTranscript(clip, signal, true);
    }, (error) => {
      setAudioError(message(error, 'Could not analyze the recording.'));
      setAudioStatus('Clip ready to retry.');
    });
  }

  function cancelAnalysis() {
    request.current?.abort();
    setAudioStatus(result ? 'Analysis complete.' : 'Ready to analyze.');
    setTextStatus(null);
  }

  async function seek(seconds: number) {
    if (!canPlay) return;
    try {
      await player.seekTo(seconds);
    } catch (error) {
      setAudioError(message(error, 'Could not seek in the recording.'));
    }
  }

  async function togglePlayback() {
    if (!canPlay) return;
    try {
      if (playback.playing) {
        player.pause();
      } else {
        if (Platform.OS === 'ios') await setAudioModeAsync({ playsInSilentMode: true, allowsRecording: false });
        if (duration > 0 && position >= duration - 0.1) await player.seekTo(0);
        player.play();
      }
    } catch (error) {
      setAudioError(message(error, 'Could not play the recording.'));
    }
  }

  return {
    address, connection, connect,
    clip, picking, pickWav, removeClip: () => selectClip(null),
    working, locked, microphone, toggleRecording,
    audioError, audioStatus, analyze, cancelAnalysis, result,
    playback: { ready: canPlay, duration, position, playing: playback.playing },
    seek, togglePlayback,
    referenceEnrolled, reference, referenceStatus, clearReference,
    transcriptOpen, setTranscriptOpen, transcript, editTranscript, phrasing, textStatus, textError, scoreTranscript,
  };
}
