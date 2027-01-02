import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const webDir = process.cwd();
const envPath = path.join(webDir, ".env.local");

function loadEnvLocal() {
  const out = { ...process.env };
  if (!fs.existsSync(envPath)) return out;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const k = trimmed.slice(0, eq).trim();
    let v = trimmed.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    if (!(k in out)) out[k] = v;
  }
  return out;
}

const env = loadEnvLocal();
const httpPort = env.HTTP_PORT || "8000";
const mfBin = path.resolve(webDir, env.MAILFORGE_BIN || "../mailforge-installer/source/mailforge");

// Stop any existing listener on HTTP_PORT before starting our dev binary
try {
  const pids = execSync(`lsof -tiTCP:${httpPort} -sTCP:LISTEN`, { encoding: "utf8" })
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  for (const pid of pids) {
    process.kill(Number(pid), "SIGTERM");
  }
} catch {
  // No existing process on HTTP_PORT
}

let mfProc = null;
if (fs.existsSync(mfBin)) {
  console.log(`[pingmail] Starting MailForge (${env.HTTP_HOST || "127.0.0.1"}:${httpPort}) from ${mfBin}...`);
  mfProc = spawn(mfBin, [], {
    cwd: path.resolve(webDir, ".."),
    stdio: "inherit",
    env,
  });
  mfProc.on("error", (err) => {
    console.warn(`[pingmail] MailForge failed to start: ${err.message}`);
  });
} else {
  console.warn(`[pingmail] MailForge binary not found at ${mfBin}; starting Next.js only.`);
}

const nextBin = path.join(webDir, "node_modules", ".bin", "next");
const nextProc = spawn(nextBin, ["dev"], {
  cwd: webDir,
  stdio: "inherit",
  env,
});

function shutdown(signal) {
  if (mfProc && !mfProc.killed) mfProc.kill(signal);
  if (!nextProc.killed) nextProc.kill(signal);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

nextProc.on("exit", (code) => {
  if (mfProc && !mfProc.killed) mfProc.kill("SIGTERM");
  process.exit(code ?? 0);
});
