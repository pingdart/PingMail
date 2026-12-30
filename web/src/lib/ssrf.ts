import net from "node:net";

/**
 * Validates that an IPv4 or IPv6 address is publicly routable (SSRF guard).
 * Blocks RFC 1918, loopback, link-local, IPv6 ULA/link-local, and IPv4-mapped IPv6.
 */
export function isPublicIp(ip: string): boolean {
  const normalized = ip.trim().toLowerCase();
  if (normalized.startsWith("::ffff:")) {
    return isPublicIp(normalized.slice(7));
  }

  const version = net.isIP(normalized);
  if (version === 4) {
    const parts = normalized.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return false;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // CGNAT
    if (a >= 224) return false; // Multicast / reserved
    return true;
  }

  if (version === 6) {
    if (normalized === "::" || normalized === "::1") return false;
    if (normalized.startsWith("fc") || normalized.startsWith("fd")) return false; // ULA
    if (normalized.startsWith("fe80")) return false; // Link-local
    if (normalized.startsWith("ff")) return false; // Multicast
    return true;
  }

  return false;
}
