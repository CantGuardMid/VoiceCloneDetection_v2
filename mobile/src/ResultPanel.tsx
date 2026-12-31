import Feather from '@expo/vector-icons/Feather';
import { useState } from 'react';
import { type DimensionValue, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import type { Analysis, Segment } from './api';
import { ToolAction } from './OptionalChecks';
import { clockTime, color, font, modelTitle, riskTitle } from './theme';

type Props = {
  result: Analysis;
  playbackReady: boolean;
  playing: boolean;
  onTogglePlayback: () => void;
  onSeek: (seconds: number) => void;
};

const levels = { ALERT: 'High', SUSPICIOUS: 'Review', SAFE: 'Low' };

function speakerCheck(value: boolean | null) {
  if (value === null) return 'Inconclusive';
  return value ? 'Consistent' : 'Differs';
}

function windowTime(window: Segment) {
  return clockTime(window.start_sec) + ' – ' + clockTime(window.end_sec);
}

function WindowDetails({ segment, measured }: { segment: Segment; measured: boolean }) {
  const values = [
    ['Synthetic signal', (100 * segment.synthetic_prob).toFixed(1) + '/100'],
    ['Similarity', segment.speaker_similarity?.toFixed(3) ?? '—'],
    ['Speaker check', segment.speaker_match === null ? '—' : speakerCheck(segment.speaker_match)],
    ['Pitch', segment.pitch_hz > 0 ? segment.pitch_hz + ' Hz' : '—'],
    ['Level', measured ? levels[segment.risk_label] : '—'],
  ];
  return (
    <View style={styles.detail}>
      <Text style={styles.detailTitle}>{windowTime(segment)}</Text>
      {values.map(([name, value]) => (
        <View style={styles.detailRow} key={name}>
          <Text style={styles.metricLabel}>{name}</Text>
          <Text style={styles.detailValue}>{value}</Text>
        </View>
      ))}
    </View>
  );
}

export default function ResultPanel({ result, playbackReady, playing, onTogglePlayback, onSeek }: Props) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const measured = result.model.source === 'pretrained' || result.model.source === 'labeled';
  const title = measured
    ? riskTitle[result.overall_risk_label]
    : result.model.source === 'demo' ? 'Demo score' : 'Audio score';
  const score = Math.max(0, Math.min(100, result.overall_risk_score * 100));
  const flagged = Math.round(result.flagged_duration_percent * 10) / 10;

  return (
    <View style={styles.group}>
      <Text style={styles.resultTitle} accessibilityRole="header">Analysis results</Text>
      <View style={styles.scoreCard} accessibilityLiveRegion="polite">
        <View style={styles.heading}>
          <View style={styles.signalIcon}>
            <Feather name="activity" size={20} color={color.strong} />
          </View>
          <View style={styles.headingText}>
            <Text style={styles.title} accessibilityRole="header">{title}</Text>
            <Text style={styles.model}>{modelTitle(result.model)}</Text>
          </View>
        </View>
        <View style={styles.scoreRow}>
          <Text style={styles.value}>{score.toFixed(1)}</Text>
          <Text style={styles.scale}> / 100</Text>
        </View>
        <View
          style={styles.meter}
          accessibilityRole="progressbar"
          accessibilityLabel="Synthetic speech signal"
          accessibilityValue={{ min: 0, max: 100, now: Math.round(score) }}
        >
          <View style={[styles.meterFill, { width: (score.toString() + '%') as DimensionValue }]} />
        </View>
        <View style={styles.metrics}>
          <View style={styles.metric}>
            <Text style={styles.metricValue}>{result.duration_sec.toFixed(1)} s</Text>
            <Text style={styles.metricLabel}>Analyzed</Text>
          </View>
          <View style={styles.metric}>
            <Text style={styles.metricValue}>{measured ? flagged.toString() + '%' : '—'}</Text>
            <Text style={styles.metricLabel}>Flagged coverage</Text>
          </View>
          <View style={styles.metric}>
            <Text style={styles.referenceValue}>{result.speaker_enrolled ? speakerCheck(result.speaker_match) : 'Skipped'}</Text>
            <Text style={styles.metricLabel}>Reference comparison</Text>
          </View>
        </View>
      </View>

      <View style={styles.timeline}>
        <View style={styles.timelineHeader}>
          <Text style={styles.timelineTitle} accessibilityRole="header">Clip timeline</Text>
          <ToolAction
            label={playing ? 'Pause timeline' : 'Play timeline'}
            icon={playing ? 'pause' : 'play'}
            onPress={onTogglePlayback}
            disabled={!playbackReady}
          />
        </View>
        {result.windows.map((segment) => {
          const time = windowTime(segment);
          const segmentScore = (100 * segment.synthetic_prob).toFixed(1) + '/100';
          const high = measured && segment.risk_label === 'ALERT';
          return (
            <Pressable
              key={segment.index}
              onPress={() => { setSelected(segment.index); onSeek(segment.start_sec); }}
              disabled={!playbackReady}
              accessibilityRole="button"
              accessibilityLabel={'Jump to ' + time + ', ' + segmentScore}
              accessibilityState={{ selected: selected === segment.index, disabled: !playbackReady }}
              style={({ pressed }) => [styles.segment, selected === segment.index && styles.selected, pressed && styles.pressed]}
            >
              <Feather name="play-circle" size={20} color={color.green} />
              <Text style={styles.time}>{time}</Text>
              <Text style={[styles.badge, high && styles.badgeHigh]}>
                {measured ? levels[segment.risk_label] + ' · ' : ''}{segmentScore}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={styles.timeline}>
        <Text style={styles.timelineTitle} accessibilityRole="header">Mel spectrogram</Text>
        <Image
          source={{ uri: 'data:image/png;base64,' + result.melspec_png_base64 }}
          resizeMode="contain"
          accessibilityLabel="Speech energy by frequency band and time"
          style={styles.spectrogram}
        />
      </View>

      <View style={styles.timeline}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Window details"
          accessibilityState={{ expanded: detailsOpen }}
          onPress={() => setDetailsOpen((open) => !open)}
          style={styles.detailsButton}
        >
          <Text style={styles.timelineTitle}>Window details</Text>
          <Feather name={detailsOpen ? 'chevron-up' : 'chevron-down'} size={18} color={color.olive} />
        </Pressable>
        {detailsOpen && result.windows.map((segment) => (
          <WindowDetails key={segment.index} segment={segment} measured={measured} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 14 },
  resultTitle: { fontFamily: font.bold, color: color.strong, fontSize: 19 },
  scoreCard: {
    backgroundColor: color.paper,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: color.line,
    padding: 20,
  },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headingText: { flex: 1 },
  signalIcon: {
    width: 43,
    height: 43,
    borderRadius: 14,
    backgroundColor: color.soft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: { fontFamily: font.bold, color: color.strong, fontSize: 17 },
  model: { fontFamily: font.body, color: color.olive, fontSize: 12, marginTop: 2 },
  scoreRow: { flexDirection: 'row', alignItems: 'baseline', marginTop: 16 },
  value: { fontFamily: font.bold, color: color.strong, fontSize: 53, letterSpacing: -2 },
  scale: { fontFamily: font.body, color: color.olive, fontSize: 16 },
  meter: { backgroundColor: color.soft, height: 7, borderRadius: 4, overflow: 'hidden', marginTop: 6 },
  meterFill: { backgroundColor: color.green, height: '100%', borderRadius: 4 },
  metrics: {
    flexDirection: 'row',
    gap: 8,
    paddingTop: 15,
    marginTop: 19,
    borderTopWidth: 1,
    borderColor: color.quietLine,
  },
  metric: { flex: 1 },
  metricValue: { fontFamily: font.bold, color: color.ink, fontSize: 17 },
  referenceValue: { fontFamily: font.bold, color: color.ink, fontSize: 12, paddingTop: 4 },
  metricLabel: { fontFamily: font.body, color: color.olive, fontSize: 12, marginTop: 3 },
  timeline: {
    paddingHorizontal: 15,
    paddingTop: 16,
    paddingBottom: 5,
    backgroundColor: color.paper,
    borderRadius: 21,
    borderWidth: 1,
    borderColor: color.line,
  },
  timelineHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 8 },
  timelineTitle: { fontFamily: font.bold, color: color.strong, fontSize: 16 },
  segment: {
    minHeight: 47,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderTopWidth: 1,
    borderColor: color.quietLine,
  },
  time: { flex: 1, fontFamily: font.body, color: color.ink, fontSize: 14 },
  badge: {
    fontFamily: font.bold,
    fontSize: 11,
    color: color.olive,
    backgroundColor: color.tint,
    borderRadius: 10,
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 5,
  },
  badgeHigh: { color: color.strong, backgroundColor: color.soft },
  selected: { backgroundColor: color.tint },
  spectrogram: { width: '100%', aspectRatio: 2.45, marginTop: 8, marginBottom: 4 },
  detailsButton: { minHeight: 43, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  detail: { borderTopWidth: 1, borderColor: color.quietLine, paddingVertical: 11, gap: 5 },
  detailTitle: { fontFamily: font.bold, color: color.strong, fontSize: 14, marginBottom: 3 },
  detailRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  detailValue: { fontFamily: font.body, color: color.ink, fontSize: 12 },
  pressed: { opacity: 0.75 },
});
