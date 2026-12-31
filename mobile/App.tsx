import Feather from '@expo/vector-icons/Feather';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import { type ComponentRef, useRef, useState } from 'react';
import {
  ActivityIndicator, Image, KeyboardAvoidingView, Modal, Platform, Pressable,
  ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import type { Analysis } from './src/api';
import ClipPlayback from './src/ClipPlayback';
import { ReferencePanel, ToolAction, TranscriptPanel } from './src/OptionalChecks';
import ResultPanel from './src/ResultPanel';
import { color, font, clockTime, modelDetail, modelTitle } from './src/theme';
import { message, useVoiceCheck } from './src/useVoiceCheck';

const dither = require('./assets/dither.png');
const wave = [18, 30, 48, 69, 84, 105, 78, 60, 42, 60, 76, 52, 33, 18];

function fileDetails(size?: number) {
  if (size === undefined) return 'WAV';
  return size >= 1048576
    ? 'WAV · ' + (size / 1048576).toFixed(1) + ' MB'
    : 'WAV · ' + Math.max(1, Math.round(size / 1024)).toString() + ' KB';
}

export default function App() {
  const [fontsLoaded, fontError] = useFonts({
    ParkinsansRegular: require('./assets/Parkinsans-Regular.ttf'),
    ParkinsansBold: require('./assets/Parkinsans-Bold.ttf'),
    ...Feather.font,
  });
  return (
    <SafeAreaProvider style={styles.screen}>
      <StatusBar style="dark" />
      {fontsLoaded || fontError ? <VoiceCheck /> : (
        <View style={styles.loading}><ActivityIndicator color={color.green} /></View>
      )}
    </SafeAreaProvider>
  );
}

function VoiceCheck() {
  const insets = useSafeAreaInsets();
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrolledResult = useRef<Analysis | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [draftAddress, setDraftAddress] = useState('');
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const controls = useVoiceCheck();
  const { address, connection, clip, locked, microphone, playback, working, result } = controls;

  function showSettings() {
    setDraftAddress(address);
    setSettingsError(null);
    setSettingsOpen(true);
  }

  function saveSettings() {
    try {
      controls.connect(draftAddress);
      setSettingsOpen(false);
    } catch (error) {
      setSettingsError(message(error, 'Enter a valid detector address.'));
    }
  }

  const recordingClip = microphone.purpose === 'clip';
  const analyzing = working === 'analysis';
  const connected = connection.kind === 'online';
  const connectionText = connected ? 'Connected' : (connection.kind === 'checking' ? 'Checking' : 'Connect');
  const recordingAction = (
    <ToolAction
      label={recordingClip ? 'Stop recording' : 'Record audio'}
      icon={recordingClip ? 'square' : 'mic'}
      disabled={microphone.changing || (locked && !recordingClip)}
      onPress={() => void controls.toggleRecording('clip')}
    />
  );

  return (
    <SafeAreaView style={styles.screen} edges={['top', 'left', 'right']}>
      <Image source={dither} resizeMode="repeat" style={[styles.texture, styles.screenTexture]} />
      <ScrollView
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.scroll, { paddingBottom: Math.max(insets.bottom, 24) + 10 }]}
      >
        <View style={styles.content}>
          <View style={styles.header}>
            <View style={styles.brand}>
              <View style={styles.mark} aria-hidden>
                {[8, 14, 21, 14, 8].map((height, index) => (
                  <View key={index} style={[styles.markBar, { height }]} />
                ))}
              </View>
              <Text style={styles.brandText}>Voice Clone Detection</Text>
            </View>
            <Pressable
              onPress={showSettings}
              disabled={locked}
              accessibilityRole="button"
              accessibilityLabel={'Detector connection: ' + connectionText}
              style={({ pressed }) => [styles.connectionPill, connected && styles.connectionOnline, pressed && styles.pressed]}
            >
              <Feather name={connected ? 'wifi' : 'settings'} color={color.strong} size={14} />
              <Text style={styles.connectionPillText}>{connectionText}</Text>
            </Pressable>
          </View>

          <View style={styles.hero}>
            <Image source={dither} resizeMode="repeat" style={[styles.texture, styles.heroTexture]} />
            <View style={styles.heroGraphic} pointerEvents="none" aria-hidden>
              <View style={styles.orbit} />
              <View style={styles.orbitInner} />
              <View style={styles.heroWave}>
                {wave.map((height, index) => (
                  <View key={index} style={[styles.heroBar, { height, opacity: index < 3 ? 0.34 : 0.63 }]} />
                ))}
              </View>
            </View>
            <Text accessibilityRole="header" style={styles.heroTitle}>Analyze a{'\n'}voice clip</Text>
            <Text style={styles.heroSubtitle}>Check for synthetic speech and compare an optional reference voice.</Text>
          </View>

          <View style={styles.recording}>
            <Text accessibilityRole="header" style={styles.sectionTitle}>Recording</Text>
            <View style={styles.clipCard}>
              <View style={styles.clipHeader}>
                <View style={styles.fileIcon}>
                  <Feather name={clip ? 'headphones' : 'upload'} size={23} color={color.green} />
                </View>
                <View style={styles.clipName}>
                  <Text style={styles.fileTitle} numberOfLines={1}>
                    {clip ? (clip.recorded ? 'Microphone recording' : clip.name) : 'Choose a voice clip'}
                  </Text>
                  <Text style={styles.hint}>
                    {clip ? (clip.recorded ? 'Recorded on this device' : fileDetails(clip.size)) : 'WAV or microphone · 0.6 seconds or longer'}
                  </Text>
                </View>
                {clip && (
                  <Pressable
                    disabled={locked}
                    onPress={controls.removeClip}
                    accessibilityRole="button"
                    accessibilityLabel="Remove recording"
                    style={({ pressed }) => [styles.smallButton, pressed && styles.pressed]}
                  >
                    <Feather name="x" size={19} color={color.olive} />
                  </Pressable>
                )}
              </View>
              {clip && (
                <ClipPlayback {...playback} onToggle={() => void controls.togglePlayback()} onSeek={(seconds) => void controls.seek(seconds)} />
              )}
              <View style={styles.actions}>
                <ToolAction
                  label={clip ? 'Replace file' : 'Browse files'}
                  icon={clip ? 'refresh-cw' : 'folder'}
                  disabled={locked}
                  onPress={() => void controls.pickWav('clip')}
                />
                {recordingAction}
              </View>
            </View>

            <Text style={styles.statusText} accessibilityLiveRegion="polite">
              {recordingClip ? 'Recording audio · ' + clockTime(microphone.seconds) : controls.audioStatus}
            </Text>
            {controls.audioError && <Text style={styles.error} accessibilityRole="alert">{controls.audioError}</Text>}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={analyzing ? 'Analyzing audio' : 'Analyze audio'}
              accessibilityState={{ disabled: !clip || locked, busy: analyzing }}
              disabled={!clip || locked}
              onPress={() => void controls.analyze()}
              style={({ pressed }) => [styles.primary, (!clip || locked) && styles.primaryInactive, pressed && styles.pressed]}
            >
              {analyzing
                ? <ActivityIndicator size="small" color={color.strong} />
                : <Feather name="activity" size={19} color={clip && !locked ? color.paper : color.olive} />}
              <Text style={[styles.primaryText, (!clip || locked) && styles.primaryTextInactive]}>
                {analyzing ? 'Analyzing…' : 'Analyze audio'}
              </Text>
            </Pressable>
            {analyzing && <ToolAction label="Cancel analysis" icon="x" onPress={controls.cancelAnalysis} />}
          </View>

          <ReferencePanel
            enrolled={controls.referenceEnrolled}
            detail={controls.reference}
            status={controls.referenceStatus}
            recording={microphone.purpose === 'reference'}
            seconds={microphone.seconds}
            locked={locked}
            preparing={microphone.changing}
            onUpload={() => void controls.pickWav('reference')}
            onRecord={() => void controls.toggleRecording('reference')}
            onRemove={() => void controls.clearReference()}
          />

          <TranscriptPanel
            expanded={controls.transcriptOpen}
            text={controls.transcript}
            result={controls.phrasing}
            status={controls.textStatus}
            error={controls.textError}
            recording={microphone.purpose === 'dictation'}
            checking={working === 'phrasing'}
            seconds={microphone.seconds}
            locked={locked}
            preparing={microphone.changing}
            onToggle={() => controls.setTranscriptOpen((open) => !open)}
            onText={controls.editTranscript}
            onCheck={() => void controls.scoreTranscript()}
            onDictate={() => void controls.toggleRecording('dictation')}
          />

          {result && (
            <View onLayout={(event) => {
              if (scrolledResult.current === result) return;
              scrolledResult.current = result;
              scroll.current?.scrollTo({ y: Math.max(0, event.nativeEvent.layout.y - 14), animated: true });
            }}>
              <ResultPanel
                result={result}
                playbackReady={playback.ready}
                playing={playback.playing}
                onTogglePlayback={() => void controls.togglePlayback()}
                onSeek={(seconds) => void controls.seek(seconds)}
              />
            </View>
          )}

          <Pressable
            onPress={showSettings}
            disabled={locked}
            accessibilityRole="button"
            accessibilityLabel="Detector settings"
            style={({ pressed }) => [styles.detectorCard, pressed && styles.pressed]}
          >
            <View style={styles.detectorIcon}><Feather name="server" color={color.green} size={18} /></View>
            <View style={styles.detectorText}>
              <Text style={styles.detectorTitle}>Detector connection</Text>
              <Text style={styles.hint}>{connected ? modelTitle(connection.model) : 'Set your computer’s detector address'}</Text>
              {connected && modelDetail(connection.model) && <Text style={styles.hint}>{modelDetail(connection.model)}</Text>}
            </View>
            <Feather name="chevron-right" size={17} color={color.olive} />
          </Pressable>
        </View>
      </ScrollView>

      <Modal visible={settingsOpen} transparent animationType="slide" onRequestClose={() => setSettingsOpen(false)}>
        <KeyboardAvoidingView style={styles.modalFrame} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setSettingsOpen(false)}
            accessibilityRole="button"
            accessibilityLabel="Dismiss detector settings"
          />
          <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 22) }]} accessibilityViewIsModal>
            <View style={styles.sheetHeader}>
              <Text style={styles.sheetTitle} accessibilityRole="header">Connect detector</Text>
              <Pressable
                style={styles.smallButton}
                accessibilityRole="button"
                accessibilityLabel="Close detector settings"
                onPress={() => setSettingsOpen(false)}
              >
                <Feather name="x" size={20} color={color.olive} />
              </Pressable>
            </View>
            <Text style={styles.sheetCopy}>Connect your phone and computer to the same Wi-Fi.</Text>
            <Text style={styles.fieldLabel}>Detector address</Text>
            <TextInput
              accessibilityLabel="Detector address"
              value={draftAddress}
              onChangeText={(text) => { setDraftAddress(text); setSettingsError(null); }}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              returnKeyType="go"
              onSubmitEditing={saveSettings}
              placeholder="http://192.168.1.20:5051"
              placeholderTextColor={color.olive}
              style={styles.input}
            />
            {settingsError && <Text style={styles.error} accessibilityRole="alert">{settingsError}</Text>}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Connect"
              onPress={saveSettings}
              style={({ pressed }) => [styles.primary, styles.sheetButton, pressed && styles.pressed]}
            >
              <Feather name="wifi" size={18} color={color.paper} />
              <Text style={styles.primaryText}>Connect</Text>
            </Pressable>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.canvas },
  texture: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  screenTexture: { opacity: 0.55 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  scroll: { flexGrow: 1, alignItems: 'center' },
  content: { width: '100%', maxWidth: 488, paddingHorizontal: 19, paddingTop: 16, gap: 16 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  mark: {
    width: 39, height: 39, borderRadius: 13, backgroundColor: color.strong,
    flexDirection: 'row', gap: 3, alignItems: 'center', justifyContent: 'center',
  },
  markBar: { width: 3, backgroundColor: color.mint, borderRadius: 2 },
  brandText: { fontFamily: font.bold, color: color.strong, fontSize: 16, letterSpacing: -0.35, flexShrink: 1 },
  connectionPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5, minHeight: 44,
    paddingHorizontal: 9, borderRadius: 15, backgroundColor: color.paper,
    borderWidth: 1, borderColor: color.line,
  },
  connectionOnline: { backgroundColor: color.soft },
  connectionPillText: { fontFamily: font.bold, color: color.strong, fontSize: 11 },
  hero: { backgroundColor: color.strong, borderRadius: 23, padding: 19, overflow: 'hidden' },
  heroTexture: { opacity: 0.29 },
  heroGraphic: { position: 'absolute', right: -19, top: -13, width: 177, height: 179, alignItems: 'center', justifyContent: 'center' },
  orbit: { position: 'absolute', width: 176, height: 176, borderRadius: 88, borderWidth: 1, borderColor: 'rgba(216,242,209,0.17)' },
  orbitInner: { position: 'absolute', width: 143, height: 143, borderRadius: 72, borderWidth: 1, borderColor: 'rgba(216,242,209,0.19)' },
  heroWave: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  heroBar: { backgroundColor: '#739B71', width: 4, borderRadius: 3 },
  heroTitle: { color: color.heroText, fontFamily: font.bold, fontSize: 32, lineHeight: 37, letterSpacing: -1.3 },
  heroSubtitle: { color: color.mint, fontFamily: font.body, fontSize: 12, lineHeight: 18, marginTop: 8, maxWidth: 250 },
  recording: { gap: 8 },
  sectionTitle: { fontFamily: font.bold, color: color.strong, fontSize: 17, paddingLeft: 2 },
  clipCard: { backgroundColor: color.paper, borderRadius: 20, borderWidth: 1, borderColor: color.line, padding: 13, gap: 9 },
  clipHeader: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  clipName: { flex: 1 },
  fileIcon: { height: 45, width: 45, borderRadius: 14, backgroundColor: color.tint, alignItems: 'center', justifyContent: 'center' },
  fileTitle: { color: color.ink, fontFamily: font.bold, fontSize: 15 },
  hint: { color: color.olive, fontFamily: font.body, fontSize: 12, lineHeight: 17, marginTop: 2 },
  smallButton: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  statusText: { color: color.olive, fontSize: 12, fontFamily: font.body, paddingHorizontal: 3 },
  primary: {
    minHeight: 49, borderRadius: 15, backgroundColor: color.green,
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
  },
  primaryInactive: { backgroundColor: color.soft, borderWidth: 1, borderColor: color.line },
  primaryText: { fontFamily: font.bold, color: color.paper, fontSize: 15 },
  primaryTextInactive: { color: color.olive },
  pressed: { opacity: 0.76 },
  error: {
    backgroundColor: color.tint, borderWidth: 1, borderColor: color.line, borderRadius: 13, padding: 10,
    color: color.strong, fontFamily: font.body, fontSize: 13, lineHeight: 20,
  },
  detectorCard: {
    minHeight: 64, padding: 10, flexDirection: 'row', alignItems: 'center', gap: 9,
    borderRadius: 17, borderWidth: 1, borderColor: color.line, backgroundColor: color.paper,
  },
  detectorIcon: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: color.tint },
  detectorText: { flex: 1 },
  detectorTitle: { fontFamily: font.bold, color: color.strong, fontSize: 13 },
  modalFrame: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', backgroundColor: color.veil },
  sheet: { width: '100%', maxWidth: 488, paddingHorizontal: 21, paddingTop: 15, backgroundColor: color.paper, borderTopLeftRadius: 27, borderTopRightRadius: 27, gap: 10 },
  sheetHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  sheetTitle: { fontFamily: font.bold, color: color.strong, fontSize: 23, letterSpacing: -0.5 },
  sheetCopy: { fontFamily: font.body, color: color.olive, fontSize: 14, lineHeight: 21 },
  fieldLabel: { fontFamily: font.bold, color: color.strong, fontSize: 13, marginTop: 8 },
  input: {
    minHeight: 51, borderRadius: 13, borderWidth: 1, borderColor: color.line,
    backgroundColor: color.tint, color: color.ink, paddingHorizontal: 12,
    fontFamily: font.body, fontSize: 14,
  },
  sheetButton: { marginTop: 5 },
});
