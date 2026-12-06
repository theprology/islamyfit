import React, { useEffect, useState } from "react";
import Constants from "expo-constants";
import { AppState, Linking, Platform, StyleSheet, Text, View } from "react-native";
import { api } from "../lib/api";
import { Button } from "../components/ui";
import { useFullscreen } from "../lib/fullscreen-mode";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { Stack, usePathname } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
export default function Layout() {
  const fullscreen = useFullscreen();
  const path = usePathname();
  const [updateRequired, setUpdateRequired] = useState(false);
  const storeUrl = Platform.OS === "ios"
    ? "https://apps.apple.com/app/id6839431284"
    : "https://play.google.com/store/apps/details?id=app.noor.community";
  useEffect(() => {
    const platform = Platform.OS;
    const build = Number(Constants.nativeBuildVersion);
    if ((platform !== "ios" && platform !== "android") ||
        !Number.isSafeInteger(build) || build < 1) return;
    let active = true;
    let request = 0;
    const check = async () => {
      const current = ++request;
      try {
        const policy = await api<{ ios: number; android: number }>("/api/update-policy");
        if (active && current === request && Number.isSafeInteger(policy[platform]))
          setUpdateRequired(build < policy[platform]);
      } catch {
        // A failed request should not block a working installation.
      }
    };
    void check();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void check();
    });
    return () => { active = false; listener.remove(); };
  }, []);
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <StatusBar
          hidden={fullscreen}
          style={path === "/" ? "light" : "dark"}
        />
        {updateRequired ? (
          <View style={styles.update}>
            <Text accessibilityRole="header" style={styles.title}>Update Islamyfit</Text>
            <Text style={styles.body}>Install the latest version to keep watching.</Text>
            <Button title="Open store" onPress={() => void Linking.openURL(storeUrl).catch(() => {})} />
          </View>
        ) : <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: "#000" },
          }}
        />}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  update: { flex: 1, justifyContent: "center", padding: 28, gap: 18, backgroundColor: "#000" },
  title: { fontSize: 27, fontWeight: "700", color: "#fff" },
  body: { fontSize: 16, color: "#ddd" },
});
