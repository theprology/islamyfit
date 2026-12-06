import React from "react";
export default function SourcePage({
  url,
}: {
  url: string;
  onNavigate: (url: string) => void;
}) {
  return (
    <iframe
      title="Source page"
      src={url}
      style={{ flex: 1, width: "100%", border: 0 }}
      referrerPolicy="strict-origin-when-cross-origin"
    />
  );
}
