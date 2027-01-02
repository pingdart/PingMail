import net from "node:net";

export interface SetupHelperRequest {
  op:
    | "setup.get_state"
    | "preflight.inspect"
    | "packages.install"
    | "firewall.configure_ports"
    | "mysql.configure_databases"
    | "config.write_env"
    | "service.control";
  args?: Record<string, unknown>;
  confirm?: boolean;
}

export interface SetupHelperResponse<T = Record<string, unknown>> {
  status: number;
  body: {
    ok: boolean;
    data?: T;
    error?: string;
    message?: string;
  };
}

export interface SetupHelperClientOptions {
  socketPath?: string;
  token?: string;
  enabled?: boolean;
  timeoutMs?: number;
}

/**
 * Checks whether the restricted Unix-socket setup helper is enabled and configured.
 */
export function isSetupHelperConfigured(
  env: Record<string, string | undefined> = process.env
): {
  enabled: boolean;
  reason?: string;
} {
  if (env.SETUP_HELPER_ENABLED !== "true") {
    return { enabled: false, reason: "SETUP_HELPER_ENABLED is not 'true'." };
  }
  const token = env.SETUP_HELPER_TOKEN ?? "";
  if (token.length < 32) {
    return { enabled: false, reason: "SETUP_HELPER_TOKEN must be at least 32 characters." };
  }
  return { enabled: true };
}

/**
 * Sends a single allowlisted IPC request to the restricted setup helper over its Unix socket.
 * Never returns or logs the helper token or database credentials.
 */
export async function callSetupHelper<T = Record<string, unknown>>(
  req: SetupHelperRequest,
  opts: SetupHelperClientOptions = {}
): Promise<SetupHelperResponse<T>> {
  const enabled =
    opts.enabled !== undefined
      ? opts.enabled
      : process.env.SETUP_HELPER_ENABLED === "true";
  const token = opts.token ?? process.env.SETUP_HELPER_TOKEN ?? "";

  if (!enabled || token.length < 32) {
    return {
      status: 503,
      body: {
        ok: false,
        error: "HELPER_DISABLED",
        message: "Restricted setup helper is disabled or missing a valid token.",
      },
    };
  }

  const socketPath =
    opts.socketPath ??
    process.env.SETUP_HELPER_SOCKET ??
    "/run/pingmail/setup-helper.sock";
  const timeoutMs = opts.timeoutMs ?? 15_000;

  return new Promise((resolve) => {
    const socket = net.createConnection(socketPath);
    let buffer = "";
    let settled = false;

    const finish = (resp: SetupHelperResponse<T>) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(resp);
    };

    const timer = setTimeout(() => {
      finish({
        status: 504,
        body: { ok: false, error: "HELPER_TIMEOUT", message: "Setup helper IPC timed out." },
      });
    }, timeoutMs);

    socket.on("connect", () => {
      const payload = JSON.stringify({
        token,
        op: req.op,
        args: req.args ?? {},
        confirm: req.confirm === true,
      });
      socket.write(payload + "\n");
    });

    socket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      const nl = buffer.indexOf("\n");
      if (nl === -1) return;
      const line = buffer.slice(0, nl).trim();
      try {
        const parsed = JSON.parse(line) as SetupHelperResponse<T>;
        finish(parsed);
      } catch {
        finish({
          status: 502,
          body: { ok: false, error: "INVALID_HELPER_RESPONSE" },
        });
      }
    });

    socket.on("error", (err) => {
      finish({
        status: 503,
        body: {
          ok: false,
          error: "HELPER_UNAVAILABLE",
          message: err.message,
        },
      });
    });
  });
}
