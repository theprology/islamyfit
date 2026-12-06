import { useEffect, useState } from "react";
import { Animated, StyleSheet, View } from "react-native";

const dots = ["#46d6c5", "#fff", "#e5d4a5"];

export default function PlaybackLoading({ label = "Loading video" }: { label?: string }) {
  const [pulse] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const animation = Animated.loop(
      Animated.timing(pulse, { toValue: 1, duration: 840, useNativeDriver: true, isInteraction: false }),
    );
    animation.start();
    return () => animation.stop();
  }, [pulse]);

  return (
    <View accessible accessibilityLabel={label} accessibilityRole="progressbar" style={styles.row}>
      {dots.map((color, index) => (
        <Animated.View key={color} style={[
          styles.dot,
          {
            backgroundColor: color,
            opacity: pulse.interpolate({
              inputRange: [0, 0.22 + index * 0.17, 0.4 + index * 0.17, 1],
              outputRange: [0.45, 1, 0.45, 0.45],
            }),
          },
        ]} />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 5, alignItems: "center" },
  dot: { height: 7, width: 7, borderRadius: 4 },
});
