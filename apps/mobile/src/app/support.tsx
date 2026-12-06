import React, { useCallback, useState } from "react";
import { ScrollView, Text, View, Linking } from "react-native";
import { useFocusEffect } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import Shell from "../components/Shell";
import { Button, Card, colors, Notice, styles as ui } from "../components/ui";
import { api, Configuration, message } from "../lib/api";
export default function Support() {
  const [cfg, setCfg] = useState<Configuration | null>(null),
    [error, setError] = useState("");
  useFocusEffect(
    useCallback(() => {
      api<Configuration>("/api/config")
        .then(setCfg)
        .catch((e) => setError(message(e)));
    }, []),
  );
  return (
    <Shell>
      <ScrollView
        contentContainerStyle={{
          width: "100%",
          maxWidth: 650,
          alignSelf: "center",
          padding: 26,
          gap: 22,
          paddingBottom: 40,
        }}
      >
        <View
          style={{
            width: 65,
            height: 65,
            borderRadius: 23,
            backgroundColor: "#E7EBDD",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Ionicons name="heart-outline" size={32} color={colors.ink} />
        </View>
        <Text style={ui.eyebrow}>BUILT FOR PEOPLE, SUPPORTED BY PEOPLE</Text>
        <Text style={ui.heading}>Keep the light going.</Text>
        <Text style={ui.body}>
          Islamyfit is free to watch. Optional contributions can help cover
          hosting, maintenance, and platform access. Watching never depends on
          donating.
        </Text>
        <Card style={{ gap: 18 }}>
          <Text style={{ fontSize: 20, fontWeight: "600", color: colors.ink }}>
            A small contribution. A shared space.
          </Text>
          <Text style={ui.body}>
            Support is voluntary. It does not buy visibility, unlock content, or
            affect what appears in your feed.
          </Text>
          {cfg?.donationUrl ? (
            <>
              <Button
                title="Support Islamyfit"
                icon="heart-outline"
                onPress={() =>
                  void Linking.openURL(cfg.donationUrl!).catch(() =>
                    setError(
                      "Unable to open the support page. Please try again.",
                    ),
                  )
                }
              />
              <Text style={[ui.body, { fontSize: 12 }]}>
                Opens the configured support provider in your browser. Payment
                details are handled there.
              </Text>
            </>
          ) : (
            <Notice>
              Contributions aren’t enabled yet. You can already help by sharing
              an Islamic creator’s profile.
            </Notice>
          )}
        </Card>
        <Button
          title="Privacy policy"
          secondary
          onPress={() =>
            void Linking.openURL("https://islamyfit.com/privacy.html").catch(() =>
              setError("Unable to open the privacy policy. Please try again."),
            )
          }
        />
        {!!error && <Notice error>{error}</Notice>}
        <Text style={[ui.body, { fontSize: 12 }]}>
          Thank you for helping make this space possible. You can contribute to
          the community by sharing creators, even without making a payment.
        </Text>
      </ScrollView>
    </Shell>
  );
}
