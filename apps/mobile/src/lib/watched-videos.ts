import { File, FileMode, Paths } from "expo-file-system";
import { Platform } from "react-native";

const storageKey = "islamyfit-watched-videos";
const historyFile = () => new File(Paths.document, storageKey + ".txt");

export function readWatchedVideos(): string[] {
  try {
    const raw = Platform.OS === "web"
      ? localStorage.getItem(storageKey) || ""
      : historyFile().textSync();
    return raw.split("\n").filter((key) => /^[a-f0-9]{64}$|^[a-f0-9-]{36}$/.test(key));
  } catch {
    return [];
  }
}

export function rememberWatchedVideo(key: string) {
  try {
    const entry = key + "\n";
    if (Platform.OS === "web") {
      localStorage.setItem(storageKey, (localStorage.getItem(storageKey) || "") + entry);
      return;
    }
    const file = historyFile();
    if (!file.exists) file.create();
    const handle = file.open(FileMode.Append);
    try {
      handle.writeBytesSync(Uint8Array.from(entry, (character) => character.charCodeAt(0)));
    } finally {
      handle.close();
    }
  } catch {
    // The current session still tracks watched videos if device storage is unavailable.
  }
}

export function clearWatchedVideos() {
  if (Platform.OS === "web") localStorage.removeItem(storageKey);
  else {
    const file = historyFile();
    if (file.exists) file.delete();
  }
}
