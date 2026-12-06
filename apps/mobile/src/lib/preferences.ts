import { countries } from "./countries";
import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
export const languages = [
  ["all", "All languages"],
  ["en", "English"],
  ["sq", "Albanian (Shqip)"],
  ["bs", "Bosnian"],
  ["de", "German"],
  ["it", "Italian"],
  ["es", "Spanish"],
  ["pt", "Portuguese"],
  ["nl", "Dutch"],
  ["sv", "Swedish"],
  ["ru", "Russian"],
  ["fa", "Persian"],
  ["ku", "Kurdish"],
  ["ps", "Pashto"],
  ["so", "Somali"],
  ["hi", "Hindi"],
  ["ta", "Tamil"],
  ["zh", "Chinese"],
  ["ar", "Arabic"],
  ["ur", "Urdu"],
  ["fr", "French"],
  ["tr", "Turkish"],
  ["id", "Indonesian"],
  ["ms", "Malay"],
  ["bn", "Bengali"],
  ["ha", "Hausa"],
  ["sw", "Swahili"],
  ["ml", "Malayalam"],
  ["unknown", "Language not provided"],
] as const;
export type Preferences = {
  language: string;
  countries: string[];
  autoplay: boolean;
};
export const defaults: Preferences = {
  language: "all",
  countries: [],
  autoplay: false,
};
export async function readPreferences(): Promise<Preferences> {
  try {
    const raw =
      Platform.OS === "web"
        ? localStorage.getItem("islamyfit-preferences")
        : await SecureStore.getItemAsync("islamyfit-preferences");
    const value = JSON.parse(raw || "{}");
    return {
      language: languages.some(([code]) => code === value.language)
        ? value.language
        : "all",
      countries: Array.isArray(value.countries)
        ? [
            ...new Set<string>(
              value.countries.filter(
                (code: unknown) =>
                  typeof code === "string" &&
                  countries.some(([c]) => c === code),
              ),
            ),
          ].sort()
        : [],
      autoplay: value.autoplay === true,
    };
  } catch {
    return defaults;
  }
}
export async function savePreferences(value: Preferences) {
  try {
    if (Platform.OS === "web")
      localStorage.setItem("islamyfit-preferences", JSON.stringify(value));
    else
      await SecureStore.setItemAsync(
        "islamyfit-preferences",
        JSON.stringify(value),
      );
  } catch {
    /* Preferences still apply for this visit. */
  }
}

export async function readRecentVideos(): Promise<string[]> {
  try {
    const raw =
      Platform.OS === "web"
        ? localStorage.getItem("islamyfit-recent-videos")
        : await SecureStore.getItemAsync("islamyfit-recent-videos");
    const ids = JSON.parse(raw || "[]");
    return Array.isArray(ids)
      ? ids
          .filter(
            (id): id is string =>
              typeof id === "string" && /^[a-f0-9-]{24,64}$/.test(id),
          )
          .slice(-200)
      : [];
  } catch {
    return [];
  }
}
export async function saveRecentVideos(ids: string[]) {
  try {
    const raw = JSON.stringify(ids.slice(-200));
    if (Platform.OS === "web")
      localStorage.setItem("islamyfit-recent-videos", raw);
    else await SecureStore.setItemAsync("islamyfit-recent-videos", raw);
  } catch {
    /* In-memory history still avoids repeats this visit. */
  }
}

export type FavoriteCreator = { id: string; name: string; platform: string };
export async function readFavorites(): Promise<FavoriteCreator[]> {
  try {
    const raw =
      Platform.OS === "web"
        ? localStorage.getItem("islamyfit-favorites")
        : await SecureStore.getItemAsync("islamyfit-favorites");
    const value = JSON.parse(raw || "[]");
    return Array.isArray(value)
      ? value
          .filter(
            (v) =>
              v &&
              typeof v.id === "string" &&
              /^[a-f0-9-]{36}$/.test(v.id) &&
              typeof v.name === "string" &&
              typeof v.platform === "string",
          )
          .slice(0, 100)
      : [];
  } catch {
    return [];
  }
}
export async function saveFavorites(value: FavoriteCreator[]) {
  try {
    const raw = JSON.stringify(value.slice(0, 100));
    if (Platform.OS === "web") localStorage.setItem("islamyfit-favorites", raw);
    else await SecureStore.setItemAsync("islamyfit-favorites", raw);
  } catch {
    /* Saved in memory for this visit. */
  }
}
