import express from "express";
import { fileURLToPath } from "node:url";
import path from "node:path";
const directory = process.env.PREVIEW_DIRECTORY
  ? path.resolve(process.env.PREVIEW_DIRECTORY)
  : fileURLToPath(new URL("../apps/mobile/dist-web/", import.meta.url));
const app = express();
app.use(express.static(directory));
app.get("/{*path}", (_req, res) =>
  res.sendFile(path.join(directory, "index.html")),
);
app.listen(Number(process.env.PREVIEW_PORT || 8082), "0.0.0.0", () =>
  console.log("Noor preview: http://localhost:8082"),
);
