import React from "react";
import { ScrollView, Text } from "react-native";
import { router } from "expo-router";
import Shell from "../components/Shell";
import { Button, Card, styles as ui } from "../components/ui";
export default function About() {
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
        <Text style={ui.eyebrow}>
          ONE COMMUNITY. A WORLD OF ISLAMIC CONTENT.
        </Text>
        <Text style={ui.heading}>About Islamyfit</Text>
        <Text style={ui.body}>
          Islamyfit brings Islamic learning, reminders and inspiration into one
          shared feed for Muslims and anyone who wants to learn about Islam. Our
          goal is to bring together Islamic videos from YouTube,
          Facebook, Instagram, TikTok and other social platforms.
        </Text>
        <Card style={{ gap: 12 }}>
          <Text style={ui.heading}>Free, for everyone.</Text>
          <Text style={ui.body}>
            No signup, subscription or payment is needed to watch. Donations are
            completely optional and help support hosting and the service.
          </Text>
        </Card>
        <Text style={ui.body}>
          Users choose the Islamic creators and videos shared here. We import their
          accessible public videos and keep checking for new uploads. Automatic
          channel discovery and Snapchat imports are disabled. Videos stream
          from their original platforms; availability depends on the source.
        </Text>
        <Card style={{ gap: 12 }}>
          <Text style={ui.heading}>Help the community discover more.</Text>
          <Text style={ui.body}>
            Know an Islamic creator or video? Share its public profile or video
            link. Where the source supports it, we find the creator and keep
            checking their accessible videos, including new posts. Public videos
            that can play in the app join everyone’s feed.
          </Text>
          <Button
            title="Add a video or creator"
            onPress={() => router.push("/creators")}
          />
        </Card>
        <Text style={ui.body}>
          AI can make mistakes. Report a non-Islamic video to remove that source
          video permanently from Islamyfit. It stays blocked even if someone
          shares its link again.
        </Text>
      </ScrollView>
    </Shell>
  );
}
