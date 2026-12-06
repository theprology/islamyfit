import { spawnSync } from "node:child_process";
for (const [command, args, env] of [
  [
    "npm",
    ["run", "export:test", "-w", "mobile"],
    { ...process.env, EXPO_PUBLIC_API_URL: "http://localhost:4199" },
  ],
  ["npx", ["playwright", "test"], process.env],
]) {
  const result = spawnSync(command, args, { stdio: "inherit", env });
  if (result.status !== 0) process.exit(result.status || 1);
}
