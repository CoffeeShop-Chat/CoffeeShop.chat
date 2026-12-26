import { Request, Response, NextFunction } from 'express';
import { IncomingMessage } from 'http';
// Default import on purpose. The built server is an ES module with packages left
// external, and Node gives `import * as x` of a CommonJS package only `default`:
// `ipaddr.parse` was then undefined in production (and only there), the TypeError
// was caught below as "invalid address", and every hash came out undefined.
// Pinned by tests/unit/ipHashProductionBuild.test.ts.
import ipaddr from 'ipaddr.js';
import crypto from 'crypto';

// Pepper for keyed IP hashing. In production set IP_HASH_SECRET (kept out of the DB).
// If unset (dev/test), use a process-local random key so hashes are still non-reversible.
const IP_HASH_SECRET =
  process.env.IP_HASH_SECRET ?? crypto.randomBytes(32).toString('hex');

/**
 * True when running in production without an explicit IP_HASH_SECRET. In that state the
 * pepper is a process-local random key that rotates on every restart, so the same client
 * hashes to different values across restarts (breaking cross-restart IP-pattern detection).
 */
export function isIpHashSecretMissingInProduction(
  env: NodeJS.ProcessEnv = process.env
): boolean {
  return env.NODE_ENV === 'production' && !env.IP_HASH_SECRET;
}

if (isIpHashSecretMissingInProduction()) {
  // eslint-disable-next-line no-console
  console.warn(
    '[SECURITY] IP_HASH_SECRET is not set in production. IP pseudonymization is using a ' +
    'process-local key that rotates on every restart (breaks cross-restart IP correlation). ' +
    'Set IP_HASH_SECRET (generate with: openssl rand -hex 32).'
  );
}

// Extend Express Request type to include hashed IP
declare global {
  namespace Express {
    interface Request {
      hashedIp?: string;
    }
  }
}

/**
 * Normalize and hash IP address for GDPR-compliant pseudonymization
 * 
 * Handles:
 * - IPv4 and IPv6 addresses
 * - IPv6-mapped IPv4 (::ffff:192.0.2.1)
 * - Already-hashed values (prevents double-hashing)
 * 
 * @param rawIp - Raw IP address from request
 * @returns HMAC-SHA-256 hash of normalized IP, or undefined if invalid
 */
export function hashIpAddress(rawIp: string | undefined): string | undefined {
  if (!rawIp) return undefined;

  // Check if already hashed (SHA-256 = 64 hex characters)
  if (/^[a-f0-9]{64}$/i.test(rawIp)) {
    return rawIp; // Already hashed, return as-is
  }

  // Strip port if present (handles both IPv4:port and [IPv6]:port)
  let cleanIp = rawIp.trim();
  if (cleanIp.startsWith('[') && cleanIp.includes(']:')) {
    // IPv6 with port: [::1]:3000 → ::1
    cleanIp = cleanIp.substring(1, cleanIp.indexOf(']'));
  } else if (cleanIp.includes(':') && !cleanIp.includes('::')) {
    // IPv4 with port: 192.168.1.1:3000 → 192.168.1.1
    // Only split if it's not IPv6 (IPv6 has :: or multiple colons)
    const parts = cleanIp.split(':');
    if (parts.length === 2) {
      cleanIp = parts[0];
    }
  }

  try {
    // Parse and normalize IP using ipaddr.js
    const parsedAddr = ipaddr.parse(cleanIp);

    // Convert IPv6-mapped IPv4 to IPv4 for consistent hashing
    // e.g., ::ffff:192.0.2.1 → 192.0.2.1
    let normalized: string;
    if (parsedAddr.kind() === 'ipv6') {
      // Type guard: parsedAddr is now known to be IPv6
      const ipv6Addr = parsedAddr as ipaddr.IPv6;
      normalized = ipv6Addr.isIPv4MappedAddress()
        ? ipv6Addr.toIPv4Address().toString()
        : ipv6Addr.toString();
    } else {
      // IPv4 address
      normalized = parsedAddr.toString();
    }

    // Hash the normalized IP with HMAC-SHA-256 keyed by IP_HASH_SECRET
    return crypto.createHmac('sha256', IP_HASH_SECRET).update(normalized).digest('hex');
  } catch (error) {
    // Invalid IP address format
    return undefined;
  }
}

/**
 * Whether an ordinary address can be hashed at all. False means the address
 * parser is unreachable in this build (see the import note at the top), in
 * which case every hash is undefined and nothing that relies on one works.
 */
export function ipHashingWorks(): boolean {
  return hashIpAddress('203.0.113.1') !== undefined; // TEST-NET-3, a documentation address
}

/**
 * Middleware to extract, normalize, and hash client IP addresses for GDPR compliance
 * 
 * Attaches `req.hashedIp` for use in security logging.
 * The original `req.ip` remains available for in-request logic.
 * 
 * GDPR Compliance:
 * - IP addresses are personal data under Article 4(1)
 * - Keyed HMAC-SHA-256 pseudonymization satisfies Article 4(5) + data minimization (5(1)(c))
 * - Without the IP_HASH_SECRET pepper the hash is not reversible via IPv4 brute force
 * - Same client always produces same hash within a key epoch (useful for pattern detection)
 */
export function ipPseudonymizationMiddleware(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  // Get client IP from Express (respects trust proxy settings)
  const clientIp = req.ip || req.socket?.remoteAddress;
  
  // Hash and attach to request object
  req.hashedIp = hashIpAddress(clientIp);
  
  next();
}

/**
 * Hash IP for WebSocket upgrade requests (called before Express middleware)
 * 
 * WebSocket upgrades happen before Express middleware runs, so we need
 * a separate function to hash IPs for WebSocket security logging.
 */
export function hashWebSocketIp(req: IncomingMessage): string | undefined {
  const clientIp = req.socket?.remoteAddress;
  return hashIpAddress(clientIp);
}

// Said once at startup, because the failure is otherwise silent: requests keep
// working and only the hash is missing.
if (!ipHashingWorks()) {
  console.error(
    '[SECURITY] Network addresses cannot be hashed in this build. Sign-ups store no ' +
    'network hash, network bans match nobody and audit rows carry no network field. ' +
    'Check the ipaddr.js import in server/ipPseudonymization.ts.'
  );
}
