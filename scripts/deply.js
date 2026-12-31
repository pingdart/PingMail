#!/usr/bin/env node
"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const APP_DIR = path.resolve(__dirname, "..");
const WEB_DIR = path.join(APP_DIR, "web");

function loadEnvFile(envPath) {
    if (!fs.existsSync(envPath)) return;
    for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
        const t = line.trim();
        if (!t || t.startsWith("#")) continue;
        const eq = t.indexOf("=");
        if (eq === -1) continue;
        const k = t.slice(0, eq).trim();
        let v = t.slice(eq + 1).trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
            v = v.slice(1, -1);
        }
        if (!(k in process.env)) {
            process.env[k] = v;
        }
    }
}

loadEnvFile(path.join(APP_DIR, ".env"));

function argValue(flag, fallback = "") {
    const idx = process.argv.indexOf(flag);
    if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
    const eq = process.argv.find((a) => a.startsWith(`${flag}=`));
    return eq ? eq.slice(flag.length + 1) : fallback;
}

const HOST = argValue("--host", process.env.DEPLOY_HOST || "");
const USER = argValue("--user", process.env.DEPLOY_USER || "root");
const PASSWORD = argValue("--password", process.env.DEPLOY_PASSWORD || "");
const SSH_PORT = argValue("--port", process.env.DEPLOY_PORT || "22");
const REMOTE_DIR = argValue("--dir", process.env.DEPLOY_DIR || "/var/www/emailserver");
const APP_NAME = argValue("--name", process.env.PM2_APP_NAME || "pingnative-web");
const WEB_PORT = argValue("--web-port", process.env.PORT || "8081");
const SKIP_BUILD = process.argv.includes("--skip-build");

if (!HOST) {
    console.error(
        "Missing host IP. Pass --host <ip> or set DEPLOY_HOST in .env.\n" +
        "Example:\n" +
        "  node apps/developer-portal/script/deply.js",
    );
    process.exit(1);
}

const sshTarget = `${USER}@${HOST}`;
const sshOpts = [
    "-p",
    SSH_PORT,
    "-o",
    "StrictHostKeyChecking=accept-new",
];

function hasBin(bin) {
    try {
        execFileSync("which", [bin], { stdio: "ignore" });
        return true;
    } catch {
        return false;
    }
}

function runWithOptionalPass(cmd, args, cwd = APP_DIR) {
    const env = { ...process.env };
    console.log(`> ${cmd} ${args.join(" ")}`);
    if (!PASSWORD) {
        execFileSync(cmd, args, { cwd, env, stdio: "inherit" });
        return;
    }
    env.SSHPASS = PASSWORD;
    if (hasBin("sshpass")) {
        execFileSync("sshpass", ["-e", cmd, ...args], { cwd, env, stdio: "inherit" });
        return;
    }
    const tclArgs = [cmd, ...args]
        .map((a) => `"${String(a).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\$/g, "\\$").replace(/\[/g, "\\[")}"`)
        .join(" ");
    const expectScript = `
set timeout -1
log_user 1
spawn -noecho ${tclArgs}
expect {
  -re "(?i)(yes/no)" { send "yes\\r"; exp_continue }
  -re "(?i)password:" { send "$env(SSHPASS)\\r"; exp_continue }
  eof
}
catch wait result
exit [lindex $result 3]
`;
    execFileSync("expect", ["-"], { cwd, env, input: expectScript, stdio: ["pipe", "inherit", "inherit"] });
}

function buildStandalone() {
    const distDir = process.env.NEXT_DIST_DIR || ".next";
    if (!SKIP_BUILD) {
        console.log("[build] Building Next.js standalone bundle...");
        execFileSync("npm", ["run", "build"], {
            cwd: WEB_DIR,
            env: {
                ...process.env,
            },
            stdio: "inherit",
        });
    }

    const standaloneDir = path.join(WEB_DIR, distDir, "standalone");
    const staticSrc = path.join(WEB_DIR, distDir, "static");
    const staticDest = path.join(standaloneDir, distDir, "static");
    const publicSrc = path.join(WEB_DIR, "public");
    const publicDest = path.join(standaloneDir, "public");

    if (!fs.existsSync(path.join(standaloneDir, "server.js"))) {
        throw new Error(`Standalone server.js not found in ${standaloneDir}. Ensure output: "standalone" is set in next.config.ts.`);
    }

    if (fs.existsSync(staticSrc)) {
        fs.mkdirSync(path.dirname(staticDest), { recursive: true });
        fs.cpSync(staticSrc, staticDest, { recursive: true, force: true });
    }
    if (fs.existsSync(publicSrc)) {
        fs.mkdirSync(publicDest, { recursive: true });
        fs.cpSync(publicSrc, publicDest, { recursive: true, force: true });
    }

    const envSrc = path.join(WEB_DIR, ".env.local");
    if (fs.existsSync(envSrc)) {
        let envText = fs.readFileSync(envSrc, "utf8");
        if (HOST) {
            envText = envText.replace(new RegExp(`^MYSQL_HOST=${HOST.replace(/\./g, "\\.")}$`, "m"), "MYSQL_HOST=127.0.0.1");
        }
        fs.writeFileSync(path.join(standaloneDir, ".env"), envText, "utf8");
    }

    return standaloneDir;
}

function main() {
    const standaloneDir = buildStandalone();

    // 1. Ensure remote directory and uploads folder exist
    runWithOptionalPass("ssh", [
        ...sshOpts,
        sshTarget,
        `mkdir -p ${REMOTE_DIR}/public/uploads ${REMOTE_DIR}/uploads/resumes && chmod -R 755 ${REMOTE_DIR}`,
    ]);

    // 2. Sync standalone bundle to remote server (never touch existing public/ or uploads/)
    const rsyncSsh = `ssh -p ${SSH_PORT} -o StrictHostKeyChecking=accept-new`;
    runWithOptionalPass("rsync", [
        "-az",
        "--delete",
        "--exclude=public",
        "--exclude=public/**",
        "--exclude=uploads",
        "--exclude=uploads/**",
        "-e",
        rsyncSsh,
        `${standaloneDir}/`,
        `${sshTarget}:${REMOTE_DIR}/`,
    ]);

    // 3. Copy only new files into public/ without overwriting or deleting existing server files
    const publicDir = path.join(standaloneDir, "public");
    if (fs.existsSync(publicDir)) {
        runWithOptionalPass("rsync", [
            "-az",
            "--ignore-existing",
            "-e",
            rsyncSsh,
            `${publicDir}/`,
            `${sshTarget}:${REMOTE_DIR}/public/`,
        ]);
    }

    // 3. Start or restart PM2 standalone server
    const remoteScript = [
        `set -e`,
        `cd ${REMOTE_DIR}`,
        `export PATH="$HOME/.local/bin:/usr/local/bin:$PATH"`,
        `export PORT=${WEB_PORT}`,
        `export HOSTNAME=0.0.0.0`,
        `if pm2 describe ${APP_NAME} >/dev/null 2>&1; then`,
        `  echo "[deploy] Restarting PM2 app ${APP_NAME}..."`,
        `  pm2 restart ${APP_NAME} --update-env`,
        `else`,
        `  echo "[deploy] Creating PM2 app ${APP_NAME}..."`,
        `  PORT=${WEB_PORT} HOSTNAME=0.0.0.0 pm2 start ${REMOTE_DIR}/server.js --name ${APP_NAME} --cwd ${REMOTE_DIR}`,
        `fi`,
        `pm2 save`,
        `pm2 status ${APP_NAME}`,
    ].join("\n");

    runWithOptionalPass("ssh", [...sshOpts, sshTarget, remoteScript]);
    console.log(`[deploy] Done -> ${sshTarget}:${REMOTE_DIR} (${APP_NAME} on port ${WEB_PORT})`);
}

main();
