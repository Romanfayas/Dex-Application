// Admin authentication, two ways in (both end in the same short-lived HMAC-signed session token):
//  1. e-mail + password (ADMIN_USERS): only salted scrypt hashes are stored; checks are constant-time and throttled.
//  2. Google (Gmail / Workspace): the server verifies Google's RS256 signature, audience, issuer, expiry and that the
//     e-mail is verified and on the ADMIN_EMAILS allow-list.
// Wallets are NOT used to sign in: an admin connects the owner wallet later, only to send on-chain transactions.
import { createHmac, createPublicKey, createVerify, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { config, deployment } from "../config.js";

/** Google accounts allowed into the console. */
export const adminEmails: string[] = [...new Set(config.adminEmails)];
export const isGoogleAdmin = (e: string) => adminEmails.includes(e.trim().toLowerCase());
/** Password accounts allowed into the console. */
export const passwordUsers: Record<string, string> = config.adminUsers;
export const isPasswordAdmin = (e: string) => Object.hasOwn(passwordUsers, e.trim().toLowerCase());
/** Anyone who may hold a session. */
export const isAdminEmail = (e: string) => isGoogleAdmin(e) || isPasswordAdmin(e);
export const adminAccountCount = () => new Set([...adminEmails, ...Object.keys(passwordUsers)]).size;

/** Wallets that may send on-chain admin transactions (the deployer owns the contracts, more via ADMIN_ADDRESSES). */
export const adminAddresses: string[] = [...new Set([deployment.deployer.toLowerCase(), ...config.adminAddresses])];
export const isAdminWallet = (a: string) => adminAddresses.includes(a.toLowerCase());

const secret = config.adminSecret || randomBytes(32).toString("hex");   // random per boot: restarting logs everyone out

// ---- session tokens: base64url(payload).hmac   (payload.a = the admin's e-mail)
const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");
const mac = (payload: string) => createHmac("sha256", secret).update(payload).digest();

export function issueToken(email: string, now = Date.now(), ttlSec = config.adminSessionSec): { token: string; expiresAt: number } {
  const expiresAt = now + ttlSec * 1000;
  const payload = b64(JSON.stringify({ a: email.trim().toLowerCase(), exp: expiresAt }));
  return { token: `${payload}.${b64(mac(payload))}`, expiresAt };
}

/** The admin e-mail a valid, unexpired token belongs to; null otherwise. */
export function verifyToken(token: string | undefined, now = Date.now()): string | null {
  if (!token) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const good = mac(payload), given = Buffer.from(sig, "base64url");
  if (good.length !== given.length || !timingSafeEqual(good, given)) return null;
  try {
    const { a, exp } = JSON.parse(Buffer.from(payload, "base64url").toString());
    return typeof a === "string" && typeof exp === "number" && exp >= now ? a : null;
  } catch { return null; }
}

// ---- Google ID token verification
export interface Jwk { kid: string; kty: string; n: string; e: string; alg?: string }
export class GoogleAuthError extends Error { constructor(public code: string, msg: string) { super(msg); } }

let jwksCache: { keys: Jwk[]; exp: number } | null = null;
async function googleKeys(now = Date.now()): Promise<Jwk[]> {
  if (jwksCache && jwksCache.exp > now) return jwksCache.keys;
  const res = await fetch("https://www.googleapis.com/oauth2/v3/certs");
  if (!res.ok) throw new GoogleAuthError("google_unreachable", "Could not reach Google to verify the sign-in");
  const keys = ((await res.json()) as { keys: Jwk[] }).keys;
  jwksCache = { keys, exp: now + 60 * 60_000 };
  return keys;
}

/** Verify a Google ID token for this app. Returns the (lower-cased) verified e-mail, or throws GoogleAuthError. */
export async function verifyGoogleIdToken(idToken: string, clientId: string, opts: { now?: number; keys?: Jwk[] } = {}): Promise<{ email: string; name?: string }> {
  const now = opts.now ?? Date.now();
  const parts = idToken.split(".");
  if (parts.length !== 3) throw new GoogleAuthError("bad_token", "Not a Google sign-in token");
  let header: any, claims: any;
  try { header = JSON.parse(Buffer.from(parts[0], "base64url").toString()); claims = JSON.parse(Buffer.from(parts[1], "base64url").toString()); }
  catch { throw new GoogleAuthError("bad_token", "Not a Google sign-in token"); }
  if (header.alg !== "RS256") throw new GoogleAuthError("bad_token", "Unsupported token algorithm");

  const keys = opts.keys ?? (await googleKeys(now));
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new GoogleAuthError("bad_token", "Unknown signing key");
  const ok = createVerify("RSA-SHA256").update(`${parts[0]}.${parts[1]}`).verify(createPublicKey({ key: jwk as any, format: "jwk" }), Buffer.from(parts[2], "base64url"));
  if (!ok) throw new GoogleAuthError("bad_token", "Token signature is not Google's");

  if (claims.aud !== clientId) throw new GoogleAuthError("bad_audience", "This token was issued for a different app");
  if (claims.iss !== "https://accounts.google.com" && claims.iss !== "accounts.google.com") throw new GoogleAuthError("bad_issuer", "Token was not issued by Google");
  if (typeof claims.exp !== "number" || claims.exp * 1000 < now) throw new GoogleAuthError("expired", "Google sign-in expired. Try again");
  if (typeof claims.email !== "string" || claims.email_verified !== true) throw new GoogleAuthError("email_unverified", "Your Google e-mail is not verified");
  return { email: claims.email.toLowerCase(), name: typeof claims.name === "string" ? claims.name : undefined };
}

// ---- passwords: "scrypt$<salt b64url>$<hash b64url>"
const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64url")}$${(await scryptAsync(password, salt, 32)).toString("base64url")}`;
}
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, salt, hash] = stored.split("$");
  if (alg !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64url");
  const got = await scryptAsync(password, Buffer.from(salt, "base64url"), want.length);
  return got.length === want.length && timingSafeEqual(got, want);
}

// A hash to burn the same time on when the e-mail is unknown, so response time does not reveal which e-mails exist.
const DUMMY_HASH = "scrypt$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/** Why a password sign-in failed. `locked` carries the seconds left. */
export class PasswordAuthError extends Error { constructor(public code: "bad_credentials" | "locked", msg: string, public retryAfterSec = 0) { super(msg); } }

// ---- throttle: 5 wrong passwords for an e-mail (known or not) lock it for 60 s; a correct one resets the count
const MAX_FAILS = 5, LOCK_MS = 60_000;
const fails = new Map<string, { n: number; until: number }>();

/** Returns the normalised e-mail when the password is right; throws PasswordAuthError otherwise. */
export async function checkPassword(emailIn: string, password: string, now = Date.now()): Promise<string> {
  const email = emailIn.trim().toLowerCase();
  const f = fails.get(email);
  if (f && f.until > now) throw new PasswordAuthError("locked", "Too many wrong passwords. Try again in a minute", Math.ceil((f.until - now) / 1000));
  const stored = isPasswordAdmin(email) ? passwordUsers[email] : undefined;
  const ok = await verifyPassword(password, stored ?? DUMMY_HASH) && !!stored;
  if (!ok) {
    const n = (f && f.until <= now && f.until !== 0 ? 0 : f?.n ?? 0) + 1;
    fails.set(email, { n, until: n >= MAX_FAILS ? now + LOCK_MS : 0 });
    if (fails.size > 5000) for (const [k, v] of fails) if (v.until < now) fails.delete(k);
    throw new PasswordAuthError("bad_credentials", "Wrong e-mail or password");
  }
  fails.delete(email);
  return email;
}
