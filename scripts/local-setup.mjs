import { randomBytes } from "node:crypto";
import {
  existsSync,
  readFileSync,
  writeFileSync,
  chmodSync,
  mkdirSync,
} from "node:fs";
import { parseEnv } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const projectRoot = fileURLToPath(new URL("../", import.meta.url));
export function initializeLocal(root = projectRoot) {
  const server = path.join(root, ".env"),
    mobile = path.join(root, "apps/mobile/.env");
  let text = existsSync(server)
    ? readFileSync(server, "utf8")
    : readFileSync(path.join(root, ".env.example"), "utf8");
  const original = text,
    values = parseEnv(text),
    generated = [];
  for (const key of ["ADMIN_TOKEN", "CREDENTIAL_ENCRYPTION_KEY"]) {
    if (values[key]?.trim()) continue;
    const value = randomBytes(32).toString("hex");
    const line = new RegExp(`^${key}=.*$`, "m");
    text = line.test(text)
      ? text.replace(line, `${key}=${value}`)
      : `${text.trimEnd()}\n${key}=${value}\n`;
    generated.push(key);
  }
  const createdServer = !existsSync(server);
  if (createdServer) writeFileSync(server, text, { mode: 0o600, flag: "wx" });
  else if (text !== original) writeFileSync(server, text, { mode: 0o600 });
  chmodSync(server, 0o600);
  const createdMobile = !existsSync(mobile);
  if (createdMobile) {
    mkdirSync(path.dirname(mobile), { recursive: true });
    writeFileSync(
      mobile,
      readFileSync(path.join(root, "apps/mobile/.env.example"), "utf8"),
      { mode: 0o600, flag: "wx" },
    );
  }
  return {
    createdServer,
    createdMobile,
    generated,
    existingValuesPreserved: true,
  };
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const result = initializeLocal();
    console.log(
      result.createdServer
        ? "Created private server configuration."
        : "Preserved existing server configuration.",
    );
    console.log(
      result.generated.length
        ? `Generated ${result.generated.join(" and ")} directly into .env. Values are not displayed.`
        : "Existing internal keys were retained.",
    );
    console.log(
      result.createdMobile
        ? "Created mobile API-origin configuration."
        : "Preserved existing mobile configuration.",
    );
    console.log(
      "Platform access is unchanged. Run npm run preflight to see remaining setup.",
    );
  } catch {
    console.error(
      "Setup could not safely finish. Check configuration file permissions and syntax. No configuration values were printed.",
    );
    process.exitCode = 1;
  }
}
