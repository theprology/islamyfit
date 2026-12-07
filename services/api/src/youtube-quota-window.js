// YouTube's daily allowance resets at midnight Pacific, including DST changes.
const pacific = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
function parts(at) {
  return Object.fromEntries(pacific.formatToParts(at).filter(p => p.type !== 'literal').map(p => [p.type, Number(p.value)]));
}
function midnight(wall) {
  let at = wall + 8 * 3600000;
  for (let i = 0; i < 3; i++) {
    const p = parts(at);
    const offset = Date.UTC(p.year,p.month-1,p.day,p.hour,p.minute,p.second) - at;
    at = wall - offset;
  }
  return at;
}
export function youtubeQuotaWindow(now = Date.now()) {
  const p = parts(now), wall = Date.UTC(p.year,p.month-1,p.day);
  return { start: midnight(wall), end: midnight(wall + 86400000) };
}
