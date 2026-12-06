export function audioLanguage(value) {
  const code = String(value || "")
    .toLowerCase()
    .split(/[-_]/)[0];
  return /^[a-z]{2,3}$/.test(code) ? code : null;
}
export function broadcastStatus(value) {
  return value === "live" || value === "upcoming" ? value : "none";
}

export function sourceCountry(value) {
  const code = String(value || "").toUpperCase();
  return /^[A-Z]{2}$/.test(code) ? code : null;
}
