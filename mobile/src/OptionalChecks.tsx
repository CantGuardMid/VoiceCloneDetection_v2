import Feather from '@expo/vector-icons/Feather';
import type { ComponentProps } from 'react';
import { type DimensionValue, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import type { Phrasing, Reference } from './api';
import { clockTime, color, font } from './theme';

const breakdownLabels: Record<string, string> = {
  sentence_length_uniformity: 'Sentence uniformity',
  low_lexical_diversity: 'Vocabulary diversity',
  stock_phrase_density: 'Stock phrases',
  lack_of_disfluency: 'Lack of filler words',
  repeated_sentence_openers: 'Repeated sentence openers',
};

type ActionProps = {
  label: string;
  icon: ComponentProps<typeof Feather>['name'];
  onPress: () => void;
  disabled?: boolean;
  filled?: boolean;
};

export function ToolAction({ label, icon, onPress, disabled, filled }: ActionProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.action, filled && styles.filled, disabled && styles.disabled, pressed && styles.pressed]}
    >
      <Feather name={icon} size={15} color={filled ? color.paper : color.green} />
      <Text style={[styles.actionText, filled && styles.filledText]}>{label}</Text>
    </Pressable>
  );
}

type ReferenceProps = {
  enrolled: boolean;
  detail: Reference | null;
  status: string | null;
  recording: boolean;
  seconds: number;
  locked: boolean;
  preparing: boolean;
  onUpload: () => void;
  onRecord: () => void;
  onRemove: () => void;
};

export function ReferencePanel(props: ReferenceProps) {
  const detail = props.detail;
  const referenceSummary = detail
    ? detail.duration_sec.toFixed(1) + ' s enrolled' + (detail.pitch_hz > 0 ? ' · Pitch ' + detail.pitch_hz + ' Hz' : '')
    : null;
  return (
    <View style={styles.panel}>
      <View style={styles.header}>
        <View style={styles.headingGroup}>
          <Feather name="user-check" size={20} color={color.green} />
          <Text style={styles.title} accessibilityRole="header">Reference voice</Text>
        </View>
        <Text style={[styles.pill, props.enrolled && styles.activePill]}>{props.enrolled ? 'Enrolled' : 'Optional'}</Text>
      </View>
      <Text style={styles.hint}>Add 2–5 seconds of genuine speech to compare the speaker.</Text>
      <View style={styles.actions}>
        <ToolAction label="Upload reference WAV" icon="upload" disabled={props.locked || props.recording} onPress={props.onUpload} />
        <ToolAction
          label={props.recording ? 'Stop reference recording' : 'Record reference'}
          icon={props.recording ? 'square' : 'mic'}
          disabled={props.preparing || (!props.recording && props.locked)}
          onPress={props.onRecord}
        />
      </View>
      {props.recording && <Text style={styles.status}>Recording reference · {clockTime(props.seconds)}</Text>}
      {(props.status || referenceSummary) && (
        <Text style={styles.status} accessibilityLiveRegion="polite">{props.status || referenceSummary}</Text>
      )}
      {props.enrolled && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Remove reference"
          disabled={props.locked || props.recording}
          onPress={props.onRemove}
          style={styles.remove}
        >
          <Text style={[styles.actionText, (props.locked || props.recording) && styles.disabled]}>Remove reference</Text>
        </Pressable>
      )}
    </View>
  );
}

type TranscriptProps = {
  expanded: boolean;
  text: string;
  result: Phrasing | null;
  status: string | null;
  error: string | null;
  recording: boolean;
  checking: boolean;
  seconds: number;
  locked: boolean;
  preparing: boolean;
  onToggle: () => void;
  onText: (text: string) => void;
  onCheck: () => void;
  onDictate: () => void;
};

function phrasingTitle(result: Phrasing) {
  if (result.confidence === 'low') return 'Short transcript';
  if (result.ai_likelihood >= 65) return 'Many scripted patterns';
  if (result.ai_likelihood >= 35) return 'Some scripted patterns';
  return 'Few scripted patterns';
}

export function TranscriptPanel(props: TranscriptProps) {
  const result = props.result;
  const summary = result?.confidence === 'low'
    ? 'Short transcript'
    : result ? result.ai_likelihood + '/100' : null;

  return (
    <View style={styles.panel}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Transcript phrasing"
        accessibilityState={{ expanded: props.expanded }}
        onPress={props.onToggle}
        style={[styles.header, styles.transcriptHeader]}
      >
        <View style={styles.headingGroup}>
          <Feather name="message-square" size={19} color={color.green} />
          <Text style={styles.title}>Transcript phrasing</Text>
        </View>
        {summary && <Text style={styles.pill}>{summary}</Text>}
        <Feather name={props.expanded ? 'chevron-up' : 'chevron-down'} size={18} color={color.olive} />
      </Pressable>
      {props.expanded && (
        <View style={styles.body}>
          <Text style={styles.hint}>Check wording patterns in a pasted or dictated transcript.</Text>
          <TextInput
            accessibilityLabel="Transcript"
            placeholder="Paste or type a transcript"
            placeholderTextColor={color.olive}
            value={props.text}
            onChangeText={props.onText}
            editable={!props.locked && !props.recording}
            multiline
            style={styles.input}
          />
          <View style={styles.actions}>
            <ToolAction label={props.checking ? 'Checking phrasing' : 'Check phrasing'} icon="list" filled disabled={props.locked || props.recording} onPress={props.onCheck} />
            <ToolAction
              label={props.recording ? 'Stop dictation' : 'Dictate'}
              icon={props.recording ? 'square' : 'mic'}
              disabled={props.preparing || (!props.recording && props.locked)}
              onPress={props.onDictate}
            />
          </View>
          {(props.recording || props.status) && (
            <Text style={styles.status} accessibilityLiveRegion="polite">
              {props.recording ? 'Listening · ' + clockTime(props.seconds) : props.status}
            </Text>
          )}
          {props.error && <Text style={styles.status} accessibilityRole="alert">{props.error}</Text>}
          {result && (
            <View style={styles.phrasingResult} accessibilityLiveRegion="polite">
              <Text style={styles.title}>{phrasingTitle(result)}</Text>
              <Text style={styles.status}>{result.ai_likelihood}/100 · {result.word_count} words</Text>
              {Object.entries(result.breakdown).map(([key, score]) => {
                const progress = (Math.max(0, Math.min(100, score)).toString() + '%') as DimensionValue;
                return (
                  <View key={key} style={styles.breakdownItem}>
                    <View style={styles.barLabel}>
                      <Text style={styles.hint}>{breakdownLabels[key] ?? key}</Text>
                      <Text style={styles.status}>{score}%</Text>
                    </View>
                    <View style={styles.track}><View style={[styles.fill, { width: progress }]} /></View>
                  </View>
                );
              })}
              {result.matched_stock_phrases.length > 0 && (
                <Text style={styles.status}>Matched phrases · {result.matched_stock_phrases.join(', ')}</Text>
              )}
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    padding: 15, borderWidth: 1, borderColor: color.line,
    backgroundColor: color.paper, borderRadius: 20, gap: 8,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  headingGroup: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 },
  transcriptHeader: { minHeight: 38 },
  title: { fontFamily: font.bold, fontSize: 16, color: color.strong, flexShrink: 1 },
  hint: { fontFamily: font.body, fontSize: 12, lineHeight: 19, color: color.olive },
  pill: {
    fontFamily: font.bold, fontSize: 10, color: color.olive,
    backgroundColor: color.tint, borderRadius: 12, overflow: 'hidden', paddingVertical: 5, paddingHorizontal: 8,
  },
  activePill: { color: color.strong, backgroundColor: color.soft },
  actions: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 3 },
  action: {
    minHeight: 44, paddingHorizontal: 11, borderRadius: 12, flexDirection: 'row', gap: 6,
    justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: color.line,
    backgroundColor: color.tint,
  },
  actionText: { fontFamily: font.bold, color: color.green, fontSize: 12 },
  filled: { backgroundColor: color.green, borderColor: color.green },
  filledText: { color: color.paper },
  status: { color: color.strong, fontFamily: font.body, fontSize: 12, lineHeight: 19 },
  remove: { minHeight: 38, alignSelf: 'flex-start', justifyContent: 'center' },
  body: { gap: 9 },
  input: {
    minHeight: 110, fontFamily: font.body, fontSize: 14, color: color.ink, lineHeight: 21,
    borderRadius: 13, padding: 11, borderWidth: 1, borderColor: color.line, backgroundColor: color.tint,
    textAlignVertical: 'top',
  },
  phrasingResult: { gap: 5, padding: 12, marginTop: 5, backgroundColor: color.tint, borderRadius: 13 },
  breakdownItem: { gap: 4 },
  barLabel: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  track: { height: 5, backgroundColor: color.soft, borderRadius: 3, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: color.green },
  pressed: { opacity: 0.72 },
  disabled: { opacity: 0.5 },
});
