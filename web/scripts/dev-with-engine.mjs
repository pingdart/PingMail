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

if (cargoBin && fs.existsSync(path.join(engineDir, "Cargo.toml"))) {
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
