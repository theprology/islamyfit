import React from "react";
import { Pressable, StyleSheet, Text, View, ViewStyle } from "react-native";
import { Ionicons } from "@expo/vector-icons";
export const colors = {
  paper: "#F6F4EC",
  ink: "#173E32",
  muted: "#6C786E",
  line: "#E1E4D9",
  gold: "#B69A60",
  light: "#EDF0E6",
  white: "#FFFFFF",
};
export function Button({
  title,
  onPress,
  secondary = false,
  disabled = false,
  icon,
}: {
  title: string;
  onPress: () => void;
  secondary?: boolean;
  disabled?: boolean;
  icon?: React.ComponentProps<typeof Ionicons>["name"];
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        secondary && styles.secondary,
        { opacity: disabled ? 0.45 : pressed ? 0.75 : 1 },
      ]}
    >
      {icon && (
        <Ionicons
          name={icon}
          size={18}
          color={secondary ? colors.ink : "#fff"}
        />
      )}
      <Text style={[styles.buttonText, secondary && { color: colors.ink }]}>
        {title}
      </Text>
    </Pressable>
  );
}
export function Notice({
  children,
  error = false,
}: {
  children: React.ReactNode;
  error?: boolean;
}) {
  return (
    <View
      accessibilityRole={error ? "alert" : "text"}
      style={[styles.notice, error && { backgroundColor: "#F9E9E3" }]}
    >
      <Text
        style={{
          color: error ? "#873E2B" : colors.ink,
          lineHeight: 21,
          fontSize: 13,
        }}
      >
        {children}
      </Text>
    </View>
  );
}
export function Card({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: ViewStyle;
}) {
  return <View style={[styles.card, style]}>{children}</View>;
}
export const styles = StyleSheet.create({
  button: {
    backgroundColor: colors.ink,
    borderRadius: 14,
    paddingHorizontal: 18,
    paddingVertical: 14,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
    gap: 8,
    minHeight: 48,
  },
  secondary: { backgroundColor: colors.light },
  buttonText: { fontSize: 14, fontWeight: "600", color: "#fff" },
  notice: { padding: 14, borderRadius: 12, backgroundColor: "#E9EEDF" },
  card: {
    padding: 20,
    borderRadius: 20,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
  },
  heading: {
    fontSize: 30,
    lineHeight: 37,
    fontWeight: "600",
    color: colors.ink,
    letterSpacing: -1,
  },
  body: { fontSize: 14, lineHeight: 23, color: colors.muted },
  eyebrow: {
    fontSize: 10,
    letterSpacing: 2,
    fontWeight: "700",
    color: colors.gold,
  },
  input: {
    backgroundColor: "#fff",
    borderWidth: 1,
    borderColor: "#CAD2C5",
    borderRadius: 12,
    padding: 15,
    fontSize: 15,
    color: colors.ink,
    minHeight: 50,
  },
  row: { flexDirection: "row", alignItems: "center", gap: 12 },
});
