import net from "node:net";
import { ok } from "@/lib/api-response";
import { getPool } from "@/lib/db";

async function checkMysql(): Promise<string> {
  try {
    await getPool().query("SELECT 1");
    return "healthy";
  } catch {
    return "unreachable";
  }
}

async function checkRedis(): Promise<string> {
  const redisUrl = process.env.REDIS_URL;
  let host = process.env.REDIS_HOST ?? "127.0.0.1";
  let port = Number(process.env.REDIS_PORT ?? "6379");

  if (redisUrl) {
    try {
      const parsed = new URL(redisUrl);
      host = parsed.hostname || host;
      port = Number(parsed.port || port);
    } catch {
      return "misconfigured";
    }
  }

  return new Promise((resolve) => {
    const socket = net.createConnection({ host, port, timeout: 1000 });
    socket.on("connect", () => {
      socket.destroy();
      resolve("healthy");
    });
    socket.on("timeout", () => {
      socket.destroy();
      resolve("unreachable");
    });
    socket.on("error", () => {
      socket.destroy();
      resolve("unreachable");
    });
  });
}

async function checkRustEngine(): Promise<string> {
  const internalUrl = process.env.INTERNAL_API_URL ?? "http://127.0.0.1:8080";
  try {
    const res = await fetch(`${internalUrl}/internal/health`, {
      signal: AbortSignal.timeout(1500),
      cache: "no-store",
    });
    return res.ok ? "healthy" : `degraded (${res.status})`;
  } catch {
    return "unreachable";
  }
}

export async function GET() {
  const [mysqlStatus, redisStatus, engineStatus] = await Promise.all([
    checkMysql(),
    checkRedis(),
    checkRustEngine(),
  ]);

  return ok({
    control_plane: "healthy",
    mysql: mysqlStatus,
    redis: redisStatus,
    mail_engine: engineStatus,
    version: process.env.APP_VERSION ?? "0.1.0",
  });
}
