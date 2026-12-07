import { useFullscreen } from "../lib/fullscreen-mode";
import { useFloatingPlayback } from "../lib/floating-playback";
import React, { useRef } from "react";
import {
  View,
  Platform,
  Text,
  Pressable,
  StyleSheet,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { router, usePathname } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
const links = [
  {
    path: "/",
    label: "Home",
    accessibility: "Discover",
    icon: "home-outline",
    selected: "home",
  },
  {
    path: "/creators",
    label: "Add creator",
    accessibility: "Creators",
    icon: "add-circle-outline",
    selected: "add-circle",
  },
  {
    path: "/support",
    label: "Support",
    accessibility: "Support",
    icon: "heart-outline",
    selected: "heart",
  },
  {
    path: "/about",
    label: "About",
    accessibility: "About",
    icon: "information-circle-outline",
    selected: "information-circle",
  },
] as const;
export default function Shell({ children, beforeNavigate }: {
  children: React.ReactNode;
  beforeNavigate?: () => Promise<void>;
}) {
  const navigating = useRef(false);
  const fullscreen = useFullscreen();
  const floatingActive = useFloatingPlayback();
  const floating = floatingActive && Platform.OS === "android";
  const { width } = useWindowDimensions(),
    insets = useSafeAreaInsets(),
    path = usePathname(),
    wide = width >= 900,
    immersive = path === "/";
  const navigateTo = async (target: (typeof links)[number]["path"]) => {
    if (target === path || navigating.current) return;
    navigating.current = true;
    try {
      if (beforeNavigate) await beforeNavigate();
      router.replace(target);
    } catch {
      // The feed reports a failed stop and stays mounted so it can be retried.
    } finally {
      navigating.current = false;
    }
  };
  const nav = links.map((link) => (
    <Pressable
      key={link.path}
      accessibilityRole="tab"
      accessibilityLabel={link.accessibility}
      accessibilityState={{ selected: path === link.path }}
      onPress={() => void navigateTo(link.path)}
      style={[s.navItem, wide && s.railItem]}
    >
      <Ionicons
        name={path === link.path ? link.selected : link.icon}
        size={link.path === "/creators" ? 30 : 25}
        color={path === link.path ? "#fff" : "#929298"}
      />
      <Text
        style={[
          s.navText,
          path === link.path && { color: "#fff", fontWeight: "700" },
        ]}
      >
        {link.label}
      </Text>
    </Pressable>
  ));
  return (
    <View style={[s.root, wide && { flexDirection: "row" }]}>
      {wide && !floating && !fullscreen && (
        <View style={[s.rail, { paddingTop: insets.top + 22 }]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Home"
            onPress={() => void navigateTo("/")}
            style={s.brand}
          >
            <Ionicons name="moon" size={27} color="#fff" />
          </Pressable>
          <View style={{ gap: 22, marginTop: 38 }}>{nav}</View>
        </View>
      )}
      <View
        style={[s.main, { backgroundColor: immersive ? "#000" : "#F6F4EC" }]}
      >
        {!immersive && (
          <View
            style={[
              s.utilityHeader,
              { paddingTop: insets.top, height: 62 + insets.top },
            ]}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Back to videos"
              onPress={() => void navigateTo("/")}
              style={{ padding: 10 }}
            >
              <Ionicons name="arrow-back" size={23} color="#173E32" />
            </Pressable>
            <Text style={s.wordmark}>Islamyfit.</Text>
          </View>
        )}
        <View style={{ flex: 1, minHeight: 0 }}>{children}</View>
      </View>
      {!wide && !floating && !fullscreen && (
        <View
          style={[s.bottomNav, { paddingBottom: Math.max(insets.bottom, 8) }]}
        >
          {nav}
        </View>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#000" },
  main: { flex: 1, minWidth: 0, minHeight: 0 },
  rail: {
    width: 82,
    borderRightWidth: 1,
    borderRightColor: "#1d1d22",
    backgroundColor: "#080809",
    alignItems: "center",
  },
  brand: { padding: 12 },
  navItem: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    minHeight: 48,
  },
  railItem: { flex: 0, width: 80, minHeight: 60 },
  navText: { color: "#929298", fontSize: 10, fontWeight: "500" },
  bottomNav: {
    flexDirection: "row",
    backgroundColor: "#050506",
    borderTopWidth: 1,
    borderTopColor: "#242428",
    paddingTop: 6,
    paddingHorizontal: 7,
  },
  utilityHeader: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 10,
    borderBottomWidth: 1,
    borderBottomColor: "#E1E4D9",
  },
  wordmark: {
    fontSize: 23,
    fontWeight: "700",
    color: "#173E32",
    letterSpacing: -1,
  },
});
