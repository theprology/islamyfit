import React from "react";
import { WebView } from "react-native-webview";
import { sourcePage } from "../lib/player-navigation";
export default function SourcePage({
  url,
  onNavigate,
}: {
  url: string;
  onNavigate: (url: string) => void;
}) {
  return (
    <WebView
      source={{ uri: url }}
      style={{ flex: 1 }}
      originWhitelist={["*"]}
      javaScriptCanOpenWindowsAutomatically={false}
      setSupportMultipleWindows
      onOpenWindow={(e) => {
        const next = sourcePage(e.nativeEvent.targetUrl);
        if (next) onNavigate(next);
      }}
      onShouldStartLoadWithRequest={(r) => {
        if (r.url === "about:blank" || r.url === url) return true;
        const next = sourcePage(r.url);
        if (!next) return false;
        if (r.isTopFrame === false && r.navigationType !== "click") return true;
        onNavigate(next);
        return false;
      }}
      allowsInlineMediaPlayback
    />
  );
}
