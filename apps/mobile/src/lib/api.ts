import { Platform } from "react-native";
import * as SecureStore from "expo-secure-store";
import { clearWatchedVideos } from "./watched-videos";
export const API = (
  process.env.EXPO_PUBLIC_API_URL || "http://localhost:4100"
).replace(/\/$/, "");
export type Reaction = "like" | "love" | "inspired";
export type Video = {
  id: string;
  watchKey?: string;
  creatorId?: string | null;
  platform: string;
  title: string;
  description: string;
  url: string;
  thumbnail: string | null;
  demo: boolean;
  creator: string;
  handle: string;
  publishedAt: number;
  reactions: Partial<Record<Reaction, number>>;
  myReaction: Reaction | null;
  myReactions?: Reaction[];
  embedPath: string;
  audioLanguage?: string | null;
  sourceCountry?: string | null;
  isLive?: boolean;
  preparePlayback?: boolean;
  startupRemoteId?: string;
};
export type Creator = {
  id: string;
  platform: string;
  handle: string;
  url: string;
  name: string;
  state: string;
  message: string;
  lastSync: number | null;
};
export type PlatformInfo = {
  id: string;
  name: string;
  state: string;
  mode: string;
  note: string;
  message: string;
};
export type Configuration = {
  name: string;
  demo: boolean;
  donationEnabled: boolean;
  donationUrl: string | null;
  platforms: PlatformInfo[];
};
let token: string | null = null;
let pending: Promise<string> | null = null;
async function readToken() {
  try {
    return Platform.OS === "web"
      ? localStorage.getItem("noor-session")
      : await SecureStore.getItemAsync("noor-session");
  } catch {
    return null;
  }
}
let tokenRead: Promise<string | null> | null = null;
export function warmGuestSession() {
  if (token) return Promise.resolve(token);
  if (!tokenRead) {
    tokenRead = readToken().then((stored) => (token ??= stored)).finally(() => {
      tokenRead = null;
    });
  }
  return tokenRead;
}
async function storeToken(value: string) {
  try {
    if (Platform.OS === "web") localStorage.setItem("noor-session", value);
    else await SecureStore.setItemAsync("noor-session", value);
  } catch {
    /* Browsing still works if device storage is unavailable. */
  }
}
async function raw(path: string, options: RequestInit = {}, attempt = 0): Promise<Awaited<ReturnType<Response["json"]>>> {
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      ...options,
      signal: AbortSignal.timeout(20000),
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...options.headers,
      },
    });
  } catch {
    throw new Error(
      "Unable to connect. Check your internet connection and try again.",
    );
  }
  const data = await response
    .json()
    .catch(() => ({ error: "The server returned an unreadable response." }));
  if (!response.ok) {
    if (response.status === 503 && data.code === "SERVER_BUSY" && attempt < 2) {
      await new Promise(resolve => setTimeout(resolve, (attempt + 1) * 400));
      return raw(path, options, attempt + 1);
    }
    const error = new Error(data.error || "Please try again.") as Error & {
      status: number;
    };
    error.status = response.status;
    throw error;
  }
  return data;
}
export async function ensureSession(): Promise<string> {
  if (token) return token;
  if (!pending)
    pending = (async () => {
      await warmGuestSession();
      if (!token) {
        const result = await raw("/api/sessions", { method: "POST" });
        token = result.token;
        await storeToken(token!);
      }
      return token!;
    })().finally(() => {
      pending = null;
    });
  return pending;
}
export async function deleteGuestData(): Promise<void> {
  // Wait for an in-flight session creation before deleting that same identity.
  if (pending) await pending;
  if (!token) await warmGuestSession();
  if (token) {
    try {
      await raw("/api/session", { method: "DELETE" });
    } catch (error) {
      // An expired identity is already unusable. Other failures must remain retryable.
      if ((error as { status?: number }).status !== 401) throw error;
    }
  }
  token = null;
  clearWatchedVideos();
  if (Platform.OS === "web") localStorage.removeItem("islamyfit-recent-videos");
  else await SecureStore.deleteItemAsync("islamyfit-recent-videos");
  if (Platform.OS === "web") localStorage.removeItem("noor-session");
  else await SecureStore.deleteItemAsync("noor-session");
}
export async function api<T>(
  path: string,
  options: RequestInit = {},
  write = false,
): Promise<T> {
  if (write) await ensureSession();
  else if (!token) await warmGuestSession();
  try {
    return await raw(path, options);
  } catch (error) {
    if (write && (error as { status?: number }).status === 401) {
      token = null;
      await storeToken("");
      await ensureSession();
      return raw(path, options);
    }
    throw error;
  }
}
export const message = (error: unknown) => {
  if (error && typeof error === "object" && "message" in error &&
      typeof error.message === "string" && error.message.trim()) return error.message;
  return "The request could not finish. Please try again.";
};
