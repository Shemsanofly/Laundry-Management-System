import { BlockList, isIP } from 'node:net';
import type { RequestHandler } from 'express';
import { AppError } from '../lib/errors.js';
import { logger } from '../lib/logger.js';

/**
 * Builds a list of allowed client addresses from entries such as `203.0.113.7`,
 * `198.51.100.0/24` or `2001:db8::/32`. Throws on an entry it cannot read, so a typo fails the
 * start-up instead of silently opening or closing the console.
 */
export function parseAllowlist(entries: string[]): BlockList {
  const list = new BlockList();
  for (const entry of entries) {
    const [address, prefixText] = entry.split('/');
    const family = isIP(address ?? '');
    if (!address || family === 0) throw new Error(`Invalid address in allow list: "${entry}"`);
    const type = family === 4 ? 'ipv4' : 'ipv6';
    if (prefixText === undefined) {
      list.addAddress(address, type);
      continue;
    }
    const prefix = Number(prefixText);
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > (family === 4 ? 32 : 128)) {
      throw new Error(`Invalid prefix length in allow list: "${entry}"`);
    }
    list.addSubnet(address, prefix, type);
  }
  return list;
}

export function isAllowed(list: BlockList, ip: string | undefined): boolean {
  if (!ip) return false;
  // Express reports IPv4 clients of a dual-stack socket as IPv4-mapped IPv6 (::ffff:a.b.c.d).
  const plain = ip.startsWith('::ffff:') && isIP(ip.slice(7)) === 4 ? ip.slice(7) : ip;
  const family = isIP(plain);
  if (family === 0) return false;
  return list.check(plain, family === 4 ? 'ipv4' : 'ipv6');
}

/**
 * Restricts a path to the listed client addresses; with an empty list every address may pass.
 * The client address is `req.ip`, so TRUST_PROXY_HOPS must match the proxies in front of the API.
 */
export function ipAllowlist(entries: string[]): RequestHandler {
  if (entries.length === 0) return (_req, _res, next) => next();
  const list = parseAllowlist(entries);
  return (req, _res, next) => {
    if (!isAllowed(list, req.ip)) {
      logger.warn(
        { ip: req.ip, path: req.path },
        'platform console request from a blocked address',
      );
      throw new AppError(403, 'IP_NOT_ALLOWED', 'The platform console is not available from here.');
    }
    next();
  };
}
