import { config } from "./config.js";
import { openStore } from "./store.js";
import { filterPending } from "./content-filter.js";
import { screeningPass } from "./screening-budget.js";
const cfg = config(),
  db = openStore(cfg.dbPath);
let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => (stopping = true));
console.log("Islamyfit dedicated AI screening started.");
while (!stopping) {
  let checked = 0;
  try {
    const result = await screeningPass(db, cfg, () => filterPending(db, cfg));
    checked = result.checked;
    if (checked)
      console.log(
        JSON.stringify({ at: new Date().toISOString(), classified: checked }),
      );
  } catch {
    console.error("AI screening will retry; queued videos remain hidden.");
  }
  // Continue immediately while progressing; avoid a hot loop when idle or capped.
  for (let i = 0; i < (checked ? 0 : 30) && !stopping; i++)
    await new Promise((r) => setTimeout(r, 1000));
}
db.close();
