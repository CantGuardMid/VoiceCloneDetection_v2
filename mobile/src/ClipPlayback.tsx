import Feather from '@expo/vector-icons/Feather';
import { useRef, useState } from 'react';
import { type DimensionValue, type GestureResponderEvent, Pressable, StyleSheet, Text, View } from 'react-native';
import { clockTime, color, font } from './theme';

type Props = {
  duration: number;
  position: number;
  playing: boolean;
  ready: boolean;
  onToggle: () => void;
  onSeek: (seconds: number) => void;
};

export default function ClipPlayback({ duration, position, playing, ready, onToggle, onSeek }: Props) {
  const width = useRef(1);
  const drag = useRef<{ startX: number; left: number } | null>(null);
  const [scrub, setScrub] = useState<number | null>(null);
  const displayed = scrub ?? position;
  const seekable = ready && duration > 0;
  const percent = seekable ? Math.max(0, Math.min(100, 100 * displayed / duration)) : 0;
  const progress = (percent.toString() + '%') as DimensionValue;

  function seekPosition(event: GestureResponderEvent) {
    const { locationX, pageX } = event.nativeEvent;
    const offset = drag.current ? drag.current.left + pageX - drag.current.startX : locationX;
    return Math.max(0, Math.min(duration, offset * duration / width.current));
  }

  return (
    <View style={styles.player}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={playing ? 'Pause recording' : 'Play recording'}
        disabled={!ready}
        onPress={onToggle}
        style={({ pressed }) => [styles.play, !ready && styles.disabled, pressed && styles.pressed]}
      >
        <Feather name={playing ? 'pause' : 'play'} size={18} color={color.paper} />
      </Pressable>
      <View style={styles.trackColumn}>
        <View
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel="Playback position"
          accessibilityState={{ disabled: !seekable }}
          accessibilityValue={{ min: 0, max: Math.round(duration), now: Math.round(displayed) }}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
          onAccessibilityAction={({ nativeEvent }) => {
            if (!seekable) return;
            const step = nativeEvent.actionName === 'increment' ? 1 : -1;
            onSeek(Math.max(0, Math.min(duration, displayed + step)));
          }}
          onLayout={({ nativeEvent }) => { width.current = Math.max(1, nativeEvent.layout.width); }}
          onStartShouldSetResponder={() => seekable}
          onResponderGrant={(event) => {
            const { locationX, pageX } = event.nativeEvent;
            drag.current = { startX: pageX, left: locationX };
            setScrub(seekPosition(event));
          }}
          onResponderMove={(event) => setScrub(seekPosition(event))}
          onResponderRelease={(event) => {
            onSeek(seekPosition(event));
            drag.current = null;
            setScrub(null);
          }}
          onResponderTerminate={() => {
            drag.current = null;
            setScrub(null);
          }}
          style={styles.hitArea}
        >
          <View pointerEvents="none" style={styles.track}>
            <View style={[styles.fill, { width: progress }]} />
            <View style={[styles.thumb, { left: progress }, !seekable && styles.disabled]} />
          </View>
        </View>
        <Text style={styles.clock}>{clockTime(displayed)} / {clockTime(duration)}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  player: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  play: {
    width: 44, height: 44, borderRadius: 14, backgroundColor: color.green,
    alignItems: 'center', justifyContent: 'center',
  },
  trackColumn: { flex: 1 },
  hitArea: { height: 37, justifyContent: 'center', marginHorizontal: 6 },
  track: { backgroundColor: color.soft, height: 6, borderRadius: 4, justifyContent: 'center' },
  fill: { height: '100%', backgroundColor: color.green, borderRadius: 4 },
  thumb: { position: 'absolute', width: 12, height: 12, borderRadius: 6, marginLeft: -6, backgroundColor: color.green },
  clock: { fontFamily: font.body, color: color.olive, fontSize: 11, alignSelf: 'flex-end', marginTop: -5 },
  disabled: { opacity: 0.45 },
  pressed: { opacity: 0.75 },
});
