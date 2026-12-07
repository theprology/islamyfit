import React, { useState } from "react";
import { ScrollView, Text, View } from "react-native";
import * as Linking from "expo-linking";
import Shell from "../components/Shell";
import { Button, Card, colors, Notice, styles as ui } from "../components/ui";
import { deleteGuestData, message } from "../lib/api";
export default function Privacy() {
  const [error, setError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleted, setDeleted] = useState(false);
  async function erase() {
    setDeleting(true);
    setError("");
    try {
      await deleteGuestData();
      setDeleted(true);
      setConfirmDelete(false);
    } catch (e) {
      setError(message(e));
    } finally {
      setDeleting(false);
    }
  }
  return (
    <Shell>
      <ScrollView
        contentContainerStyle={{
          width: "100%",
          maxWidth: 720,
          alignSelf: "center",
          padding: 24,
          gap: 20,
          paddingBottom: 40,
        }}
      >
        <Text style={ui.heading}>Privacy & guest data</Text>
        {!!error && <Notice error>{error}</Notice>}
        <Card style={{ gap: 12 }}>
          <Text style={{ fontSize: 18, fontWeight: "600", color: colors.ink }}>
            Your privacy, in plain language.
          </Text>
          <Text style={ui.body}>
            No email or password is requested. A random anonymous token is
            stored on this device to remember reactions and process reports. Our
            server stores reactions, submitted profiles, and removal decisions.
            Viewed video identifiers are saved on this device and linked to your
            anonymous guest identity on our server to prevent repeats. Viewing
            preferences stay on this device. Request limits use your connection’s
            IP address temporarily.
          </Text>
          <Text style={ui.body}>
            Social videos use their original providers’ embedded players. Those
            providers may receive your IP address and viewing information and
            may use cookies or other identifiers. No account does not mean no
            data collection.
          </Text>
          <Text style={ui.body}>
            Users choose the public channels and videos added to Islamyfit.
            Automatic channel discovery is disabled. User-submitted sources are
            imported without AI topic approval. Community reports remove
            unrelated videos for everyone.
          </Text>
          <Text style={ui.body}>
            Delete this device’s guest token, reactions, and viewing history below. Shared video
            exclusions remain without your guest identity, so reported videos
            stay blocked. Other devices, original platform data and existing
            backups are not erased by this action.
          </Text>
          {deleted && (
            <Notice>
              Your guest data was deleted. Browsing can continue without an
              account.
            </Notice>
          )}
          {confirmDelete ? (
            <View style={{ gap: 10 }}>
              <Notice>
                This permanently deletes this guest identity, reactions, and viewing history.
                Continue?
              </Notice>
              <Button
                title={deleting ? "Deleting…" : "Confirm deletion"}
                disabled={deleting}
                onPress={erase}
              />
              <Button
                title="Cancel deletion"
                secondary
                disabled={deleting}
                onPress={() => setConfirmDelete(false)}
              />
            </View>
          ) : (
            <Button
              title="Delete my guest data"
              secondary
              onPress={() => {
                setDeleted(false);
                setConfirmDelete(true);
              }}
            />
          )}
          <Button
            title="Privacy policy"
            secondary
            onPress={() => {
              Linking.openURL("https://islamyfit.com/privacy.html").catch((e) =>
                setError(message(e)),
              );
            }}
          />
          <Button
            title="Data deletion instructions"
            secondary
            onPress={() => {
              Linking.openURL("https://islamyfit.com/data-deletion.html").catch(
                (e) => setError(message(e)),
              );
            }}
          />
        </Card>
        <Card style={{ gap: 12 }}>
          <Text style={{ fontSize: 18, fontWeight: "600", color: colors.ink }}>
            Help keep the feed relevant.
          </Text>
          <Text style={ui.body}>
            Use the flag on a video to report non-Islamic content. After you
            confirm, it is removed from the shared feed and blocked from being
            imported again under that source video ID. Already-open screens
            check for removal every 15 seconds. The original platform’s video is
            not deleted.
          </Text>
        </Card>
      </ScrollView>
    </Shell>
  );
}
