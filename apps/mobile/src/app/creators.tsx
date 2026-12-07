import React, { useState } from "react";
import {
  ScrollView,
  Text,
  TextInput,
  View,
  StyleSheet,
  Modal,
  ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import Shell from "../components/Shell";
import { Button, Card, colors, styles as ui } from "../components/ui";
import { api, Creator, message } from "../lib/api";
export default function Creators() {
  const [url, setUrl] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [success, setSuccess] = useState(""),
    [resultVisible, setResultVisible] = useState(false),
    [alreadyAdded, setAlreadyAdded] = useState(false);
  const submit = async () => {
    if (!url.trim() || busy) return;
    setBusy(true);
    setResultVisible(false);
    setError("");
    setSuccess("");
    setAlreadyAdded(false);
    try {
      const result = await api<{ creator: Creator; created: boolean; message?: string }>(
        "/api/creators",
        { method: "POST", body: JSON.stringify({ url: url.trim() }) },
        true,
      );
      setAlreadyAdded(result.created === false);
      setSuccess(result.message || "Creator saved. Playable public videos appear as they are imported.");
      setUrl("");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(false);
      setResultVisible(true);
    }
  };
  return (
    <Shell>
      <ScrollView
        contentContainerStyle={s.content}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={ui.eyebrow}>DISCOVERED BY YOU. SHARED WITH EVERYONE.</Text>
        <Text style={ui.heading}>Bring a little more light.</Text>
        <Text style={ui.body}>
          Found an Islamic video, creator or website? Paste its public link
          below. We look for the video and its creator’s accessible collection
          or feed. Playable public videos are added to everyone’s feed.
        </Text>
        <Card style={{ gap: 15 }}>
          <View style={ui.row}>
            <View style={s.icon}>
              <Ionicons name="link-outline" size={22} color={colors.ink} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.cardTitle}>Add a video or creator</Text>
              <Text style={s.caption}>
                Paste a public video page, creator profile, website collection
                or video feed.
              </Text>
            </View>
          </View>
          <TextInput
            accessibilityLabel="Creator profile link"
            placeholder="https://… video, profile or website link"
            placeholderTextColor="#8B968C"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            value={url}
            onChangeText={setUrl}
            onSubmitEditing={() => void submit()}
            style={ui.input}
          />
          <Button
            title={busy ? "Checking link…" : "Add to the community"}
            disabled={busy || !url.trim()}
            icon="add-outline"
            onPress={() => void submit()}
          />
          <Text style={s.caption}>
            Please share sources dedicated to Islamic content. No signup needed.
            Report unrelated videos in the feed to remove them for everyone.
          </Text>
        </Card>
        <Modal
          visible={busy || resultVisible}
          transparent
          animationType="fade"
          onRequestClose={() => {
            if (!busy) setResultVisible(false);
          }}
        >
          <View
            style={{
              flex: 1,
              backgroundColor: "#0009",
              alignItems: "center",
              justifyContent: "center",
              padding: 24,
            }}
          >
            <Card style={{ width: "100%", maxWidth: 440, gap: 16 }}>
              <Text accessibilityRole="header" style={s.cardTitle}>
                {busy
                  ? "Checking your link…"
                  : error
                    ? "Could not add this link"
                    : alreadyAdded ? "Creator already added" : "Creator added"}
              </Text>
              {busy ? (
                <ActivityIndicator color={colors.ink} />
              ) : (
                <Text accessibilityLiveRegion="assertive" style={ui.body}>
                  {error || success}
                </Text>
              )}
              <Button
                title="Got it"
                disabled={busy}
                onPress={() => setResultVisible(false)}
              />
            </Card>
          </View>
        </Modal>
        <Card style={{ gap: 14 }}>
          <Text style={s.cardTitle}>How to share a profile</Text>
          <Text style={ui.body}>
            1. Open the Islamic creator’s profile on their social platform.
          </Text>
          <Text style={ui.body}>
            2. Tap Share, then Copy link. Come back here and paste it above.
          </Text>
          <Text style={ui.body}>
            3. We follow the profile or public video feed where supported.
            Playable public videos can appear as they import.
          </Text>
        </Card>
        <Card style={{ gap: 10 }}>
          <Text style={s.cardTitle}>Found a video instead?</Text>
          <Text style={ui.body}>
            We look for the video’s creator or publisher and follow their public
            collection or feed when available. Public MP4/WebM links and
            supported embedded players can play here without storing video
            copies.
          </Text>
          <Text style={s.caption}>
            If the source does not expose a video, creator or feed, we explain
            what is missing. Some websites need a specific connection. Private
            videos and unsupported players cannot be imported.
          </Text>
        </Card>
      </ScrollView>
    </Shell>
  );
}
const s = StyleSheet.create({
  content: {
    width: "100%",
    maxWidth: 720,
    alignSelf: "center",
    padding: 24,
    gap: 18,
    paddingBottom: 40,
  },
  icon: {
    width: 45,
    height: 45,
    borderRadius: 14,
    backgroundColor: colors.light,
    alignItems: "center",
    justifyContent: "center",
  },
  cardTitle: { fontSize: 16, fontWeight: "600", color: colors.ink },
  caption: { fontSize: 12, lineHeight: 19, color: colors.muted },
});
