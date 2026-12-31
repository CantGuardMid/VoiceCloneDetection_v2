import type { DetectorModel, RiskLabel } from './api';

export const color = {
  ink: '#192E21',
  strong: '#183C29',
  green: '#246641',
  olive: '#48604E',
  soft: '#DCEBD9',
  tint: '#EDF5EA',
  canvas: '#E8EFE4',
  paper: '#FBFDF9',
  line: '#C6D7C5',
  quietLine: '#DCE7D9',
  mint: '#D8F2D1',
  heroText: '#F6FCF3',
  veil: 'rgba(24,60,41,0.42)',
};

export const font = {
  body: 'ParkinsansRegular',
  bold: 'ParkinsansBold',
};

export const riskTitle: Record<RiskLabel, string> = {
  ALERT: 'High signal',
  SUSPICIOUS: 'Review suggested',
  SAFE: 'Low signal',
};

export function modelTitle(model: DetectorModel) {
  if (model.name) return model.name;
  if (model.source === 'labeled') return 'Locally trained model';
  if (model.source === 'demo') return 'Demo model';
  return 'Voice detector';
}

export function modelDetail(model: DetectorModel) {
  const evaluation = model.evaluation;
  const tested = evaluation ? evaluation.real_recordings + evaluation.fake_recordings : null;
  if (model.source === 'pretrained' && tested !== null) return tested + ' FoR benchmark clips';
  if (model.source === 'demo') return 'Trained on generated practice audio';
  if (model.source === 'labeled' && model.real_recordings != null && model.fake_recordings != null) {
    const examples = model.real_recordings + ' genuine · ' + model.fake_recordings + ' cloned';
    return tested === null ? examples : examples + ' · ' + tested + ' held out';
  }
  return null;
}

export function clockTime(seconds: number) {
  const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return Math.floor(total / 60).toString() + ':' + (total % 60).toString().padStart(2, '0');
}
