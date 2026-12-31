import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio';
import { useRef, useState } from 'react';
import { Platform } from 'react-native';
import type { AudioClip } from './api';

export type RecordingPurpose = 'clip' | 'reference' | 'dictation';

const recordingOptions = { ...RecordingPresets.HIGH_QUALITY, numberOfChannels: 1 };
const playbackMode = { allowsRecording: false, playsInSilentMode: true };
const webExtensions: Record<string, string> = { 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/wav': 'wav' };

async function savedRecording(uri: string, durationSec: number): Promise<AudioClip> {
  const file = Platform.OS === 'web' ? await (await fetch(uri)).blob() : undefined;
  const format = file?.type.split(';')[0];
  const extension = file
    ? (webExtensions[format ?? ''] ?? 'webm')
    : (uri.match(/\.([a-z0-9]+)(?:[?#].*)?$/i)?.[1] ?? 'm4a');
  return { uri, file, name: 'recording.' + extension, recorded: true, durationSec };
}

export function useMicrophone() {
  const recorder = useAudioRecorder(recordingOptions);
  const status = useAudioRecorderState(recorder, 200);
  const [purpose, setPurpose] = useState<RecordingPurpose | null>(null);
  const [changing, setChanging] = useState(false);
  const active = useRef<RecordingPurpose | null>(null);
  const inTransition = useRef(false);
  const started = useRef(0);

  async function start(next: RecordingPurpose) {
    if (active.current || inTransition.current) return;
    inTransition.current = true;
    setChanging(true);
    try {
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) throw new Error('Allow microphone access to record audio.');
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      started.current = Date.now();
      active.current = next;
      setPurpose(next);
    } catch (error) {
      await setAudioModeAsync(playbackMode).catch(() => undefined);
      throw error;
    } finally {
      inTransition.current = false;
      setChanging(false);
    }
  }

  async function stop(): Promise<AudioClip | null> {
    if (!active.current || inTransition.current) return null;
    inTransition.current = true;
    setChanging(true);
    try {
      const seconds = (recorder.getStatus().durationMillis || Date.now() - started.current) / 1000;
      await recorder.stop();
      if (!recorder.uri) throw new Error('The microphone did not save a recording.');
      if (seconds < 0.6) throw new Error('Record at least 0.6 seconds of speech.');
      return await savedRecording(recorder.uri, seconds);
    } finally {
      await setAudioModeAsync(playbackMode).catch(() => undefined);
      active.current = null;
      setPurpose(null);
      inTransition.current = false;
      setChanging(false);
    }
  }

  return { purpose, changing, seconds: status.durationMillis / 1000, start, stop };
}
