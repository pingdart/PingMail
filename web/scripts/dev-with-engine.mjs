import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const mode = process.argv[2] === "start" ? "start" : "dev";
const webDir = process.cwd();
const engineDir = path.resolve(webDir, "../engine");

if (!process.env.INTERNAL_API_SECRET) {
  process.env.INTERNAL_API_SECRET = "pingmail-dev-internal-secret";
}

function findCargo() {
  const probe = spawnSync("which", ["cargo"], { encoding: "utf8" });
  if (probe.status === 0 && probe.stdout.trim()) {
    return probe.stdout.trim();
  }
  const homeCargo = path.join(os.homedir(), ".cargo", "bin", "cargo");
  if (fs.existsSync(homeCargo)) {
    return homeCargo;
  }
  return null;
}

let engineProc = null;
const cargoBin = findCargo();

function resolveConfiguredInternalUrl() {
  if (process.env.INTERNAL_API_URL) return process.env.INTERNAL_API_URL.trim();
  const envLocalPath = path.join(webDir, ".env.local");
  if (fs.existsSync(envLocalPath)) {
    const raw = fs.readFileSync(envLocalPath, "utf8");
    const m = /^INTERNAL_API_URL=(.*)$/m.exec(raw);
    if (m && m[1].trim()) return m[1].trim();
  }
  const rtPath = path.join(webDir, "data", "runtime-config.json");
  if (fs.existsSync(rtPath)) {
    try {
      const rt = JSON.parse(fs.readFileSync(rtPath, "utf8"));
      if (typeof rt.internal_api_url === "string" && rt.internal_api_url.trim()) {
        return rt.internal_api_url.trim();
      }
    } catch {
      // Ignore malformed runtime-config.json
    }
  }
  return "http://127.0.0.1:8080";
}

const configuredInternalUrl = resolveConfiguredInternalUrl();
const usesExternalEngine =
  process.env.SKIP_LOCAL_ENGINE === "1" ||
  (!configuredInternalUrl.includes(":8080") && !configuredInternalUrl.endsWith("/8080"));

if (usesExternalEngine) {
  console.log(
    `[pingmail] Using external/tunneled Rust Mail Engine (${configuredInternalUrl}); skipping local :8080 engine.`
  );
} else if (cargoBin && fs.existsSync(path.join(engineDir, "Cargo.toml"))) {
  console.log(`[pingmail] Starting Rust Mail Engine (:8080) from ${engineDir}...`);
  engineProc = spawn(cargoBin, ["run"], {
    cwd: engineDir,
    stdio: "inherit",
    env: process.env,
  });
  engineProc.on("error", (err) => {
    console.warn(`[pingmail] Rust Mail Engine failed to start: ${err.message}`);
  });
} else {
  console.warn("[pingmail] Cargo not found or ../engine missing; starting Next.js web only.");
}

const nextBin = path.join(webDir, "node_modules", ".bin", "next");
const nextProc = spawn(nextBin, [mode], {
  cwd: webDir,
  stdio: "inherit",
  env: process.env,
});

function shutdown(signal) {
  if (engineProc && !engineProc.killed) {
    engineProc.kill(signal);
  }
  if (!nextProc.killed) {
    nextProc.kill(signal);
  }
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

nextProc.on("exit", (code) => {
  if (engineProc && !engineProc.killed) {
    engineProc.kill("SIGTERM");
  }
  process.exit(code ?? 0);
});
