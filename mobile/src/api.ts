import Constants from 'expo-constants';
import type { DocumentPickerAsset } from 'expo-document-picker';
import { File as LocalFile } from 'expo-file-system';
import { fetch } from 'expo/fetch';
import { Platform } from 'react-native';

const DETECTOR_PORT = 5051;

export type RiskLabel = 'SAFE' | 'SUSPICIOUS' | 'ALERT';

export type AudioClip = Pick<DocumentPickerAsset, 'uri' | 'name' | 'size'> & {
  file?: Blob;
  recorded?: boolean;
  durationSec?: number;
};

export interface DetectorModel {
  source: string;
  name?: string | null;
  real_recordings?: number | null;
  fake_recordings?: number | null;
  evaluation?: { real_recordings: number; fake_recordings: number } | null;
}

export interface DetectorStatus {
  model: DetectorModel;
  enrolled: boolean;
  acceptsPhoneRecordings: boolean;
}

export interface Reference {
  duration_sec: number;
  pitch_hz: number;
}

export interface Phrasing {
  ai_likelihood: number;
  confidence: string;
  word_count: number;
  breakdown: Record<string, number>;
  matched_stock_phrases: string[];
}

export interface Segment {
  index: number;
  start_sec: number;
  end_sec: number;
  synthetic_prob: number;
  speaker_similarity: number | null;
  speaker_match: boolean | null;
  pitch_hz: number;
  risk_label: RiskLabel;
}

export interface Analysis {
  duration_sec: number;
  overall_risk_score: number;
  overall_risk_label: RiskLabel;
  flagged_duration_percent: number;
  speaker_enrolled: boolean;
  speaker_match: boolean | null;
  melspec_png_base64: string;
  model: DetectorModel;
  windows: Segment[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function isModel(value: unknown): value is DetectorModel {
  return isRecord(value) && typeof value.source === 'string';
}

function isRiskLabel(value: unknown): value is RiskLabel {
  return value === 'SAFE' || value === 'SUSPICIOUS' || value === 'ALERT';
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isSegment(value: unknown): value is Segment {
  return isRecord(value)
    && isFiniteNumber(value.index)
    && isFiniteNumber(value.start_sec)
    && isFiniteNumber(value.end_sec)
    && isFiniteNumber(value.synthetic_prob)
    && (value.speaker_similarity === null || isFiniteNumber(value.speaker_similarity))
    && (value.speaker_match === null || typeof value.speaker_match === 'boolean')
    && isFiniteNumber(value.pitch_hz)
    && isRiskLabel(value.risk_label);
}

function isScoreRecord(value: unknown): value is Record<string, number> {
  return isRecord(value) && Object.values(value).every(isFiniteNumber);
}

export function normalizeAddress(value: string) {
  const address = value.trim();
  if (!address) {
    throw new Error('Enter the address of the detector on your computer.');
  }
  const url = new URL(address.includes('://') ? address : 'http://' + address);
  if ((url.protocol !== 'http:' && url.protocol !== 'https:')
      || !url.hostname || url.username || url.password || url.search || url.hash) {
    throw new Error('Use an HTTP or HTTPS detector address.');
  }
  return url.origin + url.pathname.replace(/\/+$/, '');
}

export function defaultAddress() {
  const configured = process.env.EXPO_PUBLIC_DETECTOR_URL;
  if (configured) {
    return normalizeAddress(configured);
  }
  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    return window.location.origin;
  }
  const metroHost = Constants.expoConfig?.hostUri;
  if (metroHost) {
    const metro = new URL(metroHost.includes('://') ? metroHost : 'http://' + metroHost);
    if (process.env.EXPO_PUBLIC_VOICE_CHECK_PROXY === '1') return metro.origin;
    return 'http://' + metro.hostname + ':' + DETECTOR_PORT;
  }
  const host = Platform.OS === 'android' ? '10.0.2.2' : 'localhost';
  return 'http://' + host + ':' + DETECTOR_PORT;
}

async function request(
  address: string,
  path: string,
  signal: AbortSignal,
  timeoutMs: number,
  options: { method?: 'GET' | 'POST'; body?: FormData | string } = {},
): Promise<unknown> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) {
    abort();
  }
  const timeout = setTimeout(abort, timeoutMs);

  try {
    const response = await fetch(address + path, {
      ...options,
      signal: controller.signal,
      headers: typeof options.body === 'string'
        ? { Accept: 'application/json', 'Content-Type': 'application/json' }
        : { Accept: 'application/json' },
    });
    const json: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      if (path === '/api/transcribe' && response.status === 404) {
        throw new Error('Restart Flask on your PC to enable mobile dictation.');
      }
      const message = isRecord(json) && typeof json.error === 'string' ? json.error : null;
      if (message?.startsWith('unsupported or corrupted WAV encoding: File format')) {
        const preview = defaultAddress();
        const nextStep = address === preview
          ? 'Restart Flask to enable phone recordings.'
          : 'Use ' + preview + ' in Detector connection for phone recordings.';
        throw new Error('The detector at ' + address + ' uses the older WAV reader. ' + nextStep);
      }
      throw new Error(message || 'The detector returned an error. Check the server address.');
    }
    return json;
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    if (controller.signal.aborted) {
      throw new Error('The detector timed out. Try again.');
    }
    if (error instanceof TypeError) {
      throw new Error('Could not reach the detector. Check its address and your Wi-Fi.');
    }
    throw error;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', abort);
  }
}

function audioUpload(clip: AudioClip) {
  const body = new FormData();
  const file = clip.file ?? new LocalFile(clip.uri);
  body.append('audio', file, clip.name);
  return { method: 'POST' as const, body };
}

export async function checkDetector(address: string, signal: AbortSignal): Promise<DetectorStatus> {
  const data = await request(address, '/api/health', signal, 5000);
  if (!isRecord(data) || data.status !== 'ok' || !isModel(data.model) || typeof data.enrolled !== 'boolean') {
    throw new Error('This address did not respond as a voice detector.');
  }
  return {
    model: data.model,
    enrolled: data.enrolled,
    acceptsPhoneRecordings: data.accepts_phone_recordings === true,
  };
}

export async function enrollReference(address: string, clip: AudioClip, signal: AbortSignal): Promise<Reference> {
  const data = await request(address, '/api/enroll', signal, 30000, audioUpload(clip));
  if (!isRecord(data) || data.status !== 'enrolled' || !isFiniteNumber(data.duration_sec) || !isFiniteNumber(data.pitch_hz)) {
    throw new Error('Could not read the reference enrollment result.');
  }
  return { duration_sec: data.duration_sec, pitch_hz: data.pitch_hz };
}

export async function removeReference(address: string, signal: AbortSignal) {
  const data = await request(address, '/api/reset', signal, 10000, { method: 'POST' });
  if (!isRecord(data) || data.status !== 'reset') {
    throw new Error('Could not remove the reference voice.');
  }
}

export async function transcribeRecording(address: string, clip: AudioClip, signal: AbortSignal) {
  const data = await request(address, '/api/transcribe', signal, 180000, audioUpload(clip));
  if (!isRecord(data) || typeof data.text !== 'string' || !data.text.trim()) {
    throw new Error('The detector returned an empty transcript.');
  }
  return data.text;
}

export async function checkPhrasing(address: string, text: string, signal: AbortSignal): Promise<Phrasing> {
  const data = await request(address, '/api/text-check', signal, 15000, {
    method: 'POST',
    body: JSON.stringify({ text }),
  });
  if (!isRecord(data)
      || !isFiniteNumber(data.ai_likelihood)
      || !isFiniteNumber(data.word_count)
      || typeof data.confidence !== 'string'
      || !isScoreRecord(data.breakdown)
      || !Array.isArray(data.matched_stock_phrases)
      || !data.matched_stock_phrases.every((phrase) => typeof phrase === 'string')) {
    throw new Error('Could not read the transcript score.');
  }
  return {
    ai_likelihood: data.ai_likelihood,
    confidence: data.confidence,
    word_count: data.word_count,
    breakdown: data.breakdown,
    matched_stock_phrases: data.matched_stock_phrases,
  };
}

export async function analyzeRecording(
  address: string,
  clip: AudioClip,
  signal: AbortSignal,
): Promise<Analysis> {
  const data = await request(address, '/api/analyze', signal, 120000, audioUpload(clip));
  if (!isRecord(data)
      || !isFiniteNumber(data.duration_sec)
      || !isFiniteNumber(data.overall_risk_score)
      || !isFiniteNumber(data.flagged_duration_percent)
      || typeof data.speaker_enrolled !== 'boolean'
      || (data.speaker_match !== null && typeof data.speaker_match !== 'boolean')
      || typeof data.melspec_png_base64 !== 'string'
      || !isRiskLabel(data.overall_risk_label)
      || !isModel(data.model)
      || !Array.isArray(data.windows)
      || !data.windows.every(isSegment)) {
    throw new Error('The detector returned a result this app could not read.');
  }
  return {
    duration_sec: data.duration_sec,
    overall_risk_score: data.overall_risk_score,
    overall_risk_label: data.overall_risk_label,
    flagged_duration_percent: data.flagged_duration_percent,
    speaker_enrolled: data.speaker_enrolled,
    speaker_match: data.speaker_match,
    melspec_png_base64: data.melspec_png_base64,
    model: data.model,
    windows: data.windows,
  };
}
