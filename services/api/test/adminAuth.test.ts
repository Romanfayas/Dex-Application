import assert from "node:assert/strict";
import { generateKeyPairSync, createSign } from "node:crypto";
import { describe, it } from "node:test";
import { GoogleAuthError, issueToken, verifyGoogleIdToken, verifyToken, type Jwk } from "../src/lib/adminAuth.js";

const EMAIL = "ops@example.com";

describe("admin session tokens", () => {
  it("round-trips and returns the admin e-mail (lower-cased, trimmed)", () => {
    const { token } = issueToken("  Ops@Example.com ");
    assert.equal(verifyToken(token), EMAIL);
  });
  it("expires", () => {
    const { token, expiresAt } = issueToken(EMAIL, 1_000_000, 60);
    assert.equal(verifyToken(token, expiresAt - 1), EMAIL);
    assert.equal(verifyToken(token, expiresAt + 1), null);
  });
  it("rejects tampering, truncation and garbage", () => {
    const { token } = issueToken(EMAIL);
    const [payload, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ a: "attacker@example.com", exp: Date.now() + 1e9 })).toString("base64url");
    assert.equal(verifyToken(`${forged}.${sig}`), null);          // valid signature of a different payload
    assert.equal(verifyToken(`${payload}.${sig.slice(0, -2)}AA`), null);
    assert.equal(verifyToken(payload), null);
    assert.equal(verifyToken(""), null);
    assert.equal(verifyToken(undefined), null);
    assert.equal(verifyToken("a.b"), null);
  });
});

// A throw-away RSA key stands in for Google's: same RS256 JWT format, so every check is exercised for real.
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk: Jwk = { ...(publicKey.export({ format: "jwk" }) as any), kid: "k1", alg: "RS256" };
const CLIENT = "123-abc.apps.googleusercontent.com";
const NOW = 1_800_000_000_000;

function idToken(claims: Record<string, unknown>, opts: { kid?: string; alg?: string; key?: typeof privateKey } = {}) {
  const enc = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const head = enc({ alg: opts.alg ?? "RS256", kid: opts.kid ?? "k1", typ: "JWT" });
  const body = enc({ iss: "https://accounts.google.com", aud: CLIENT, exp: NOW / 1000 + 3600, email: EMAIL, email_verified: true, name: "Ops", ...claims });
  const sig = createSign("RSA-SHA256").update(`${head}.${body}`).sign(opts.key ?? privateKey).toString("base64url");
  return `${head}.${body}.${sig}`;
}
const verify = (t: string) => verifyGoogleIdToken(t, CLIENT, { now: NOW, keys: [jwk] });
const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return e instanceof GoogleAuthError ? e.code : `other:${e}`; } };

describe("Google ID token verification", () => {
  it("accepts a correctly signed token and lower-cases the e-mail", async () => {
    assert.deepEqual(await verify(idToken({ email: "Ops@Example.COM" })), { email: EMAIL, name: "Ops" });
    assert.equal((await verify(idToken({ iss: "accounts.google.com" }))).email, EMAIL);
  });
  it("rejects a token signed by someone else's key", async () => {
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    assert.equal(await code(verify(idToken({}, { key: other }))), "bad_token");
  });
  it("rejects a tampered payload (signature no longer matches)", async () => {
    const [h, , s] = idToken({}).split(".");
    const evil = Buffer.from(JSON.stringify({ iss: "https://accounts.google.com", aud: CLIENT, exp: NOW / 1000 + 3600, email: "attacker@example.com", email_verified: true })).toString("base64url");
    assert.equal(await code(verify(`${h}.${evil}.${s}`)), "bad_token");
  });
  it("rejects wrong audience, issuer, expired, unverified e-mail and missing e-mail", async () => {
    assert.equal(await code(verify(idToken({ aud: "someone-elses-app" }))), "bad_audience");
    assert.equal(await code(verify(idToken({ iss: "https://evil.example" }))), "bad_issuer");
    assert.equal(await code(verify(idToken({ exp: NOW / 1000 - 1 }))), "expired");
    assert.equal(await code(verify(idToken({ email_verified: false }))), "email_unverified");
    assert.equal(await code(verify(idToken({ email: undefined }))), "email_unverified");
  });
  it("rejects alg=none / HS256 downgrade, unknown key ids and garbage", async () => {
    assert.equal(await code(verify(idToken({}, { alg: "none" }))), "bad_token");
    assert.equal(await code(verify(idToken({}, { alg: "HS256" }))), "bad_token");
    assert.equal(await code(verify(idToken({}, { kid: "nope" }))), "bad_token");
    assert.equal(await code(verify("not-a-jwt")), "bad_token");
    assert.equal(await code(verify("a.b.c")), "bad_token");
  });
});

import { PasswordAuthError, checkPassword, hashPassword, isAdminEmail, isGoogleAdmin, verifyPassword } from "../src/lib/adminAuth.js";

describe("admin passwords", () => {
  it("hashes with a random salt and verifies only the right password", async () => {
    const a = await hashPassword("Correct-Horse-9"), b = await hashPassword("Correct-Horse-9");
    assert.notEqual(a, b);                                  // salted
    assert.match(a, /^scrypt\$[\w-]+\$[\w-]+$/);
    assert.ok(!a.includes("Correct"));                      // plaintext is not in the stored value
    assert.equal(await verifyPassword("Correct-Horse-9", a), true);
    assert.equal(await verifyPassword("correct-horse-9", a), false);
    assert.equal(await verifyPassword("", a), false);
  });
  it("refuses malformed stored hashes", async () => {
    for (const bad of ["", "plain", "scrypt$", "md5$a$b", "scrypt$a"]) assert.equal(await verifyPassword("x", bad), false);
  });
  it("the shipped local demo admin accepts exactly its password", async () => {
    assert.equal(isAdminEmail("admin@demo.com"), true);
    assert.equal(isGoogleAdmin("admin@demo.com"), false);   // a password account is not automatically a Google account
    assert.equal(await checkPassword("Admin@DEMO.com ", "Admin@123"), "admin@demo.com");   // e-mail is case/space-insensitive
    for (const pw of ["admin@123", "Admin@1234", "Admin@12", " Admin@123"]) {
      await assert.rejects(() => checkPassword("admin@demo.com", pw), (e: any) => e instanceof PasswordAuthError && e.code === "bad_credentials");
    }
    assert.equal(await checkPassword("admin@demo.com", "Admin@123"), "admin@demo.com");   // a correct sign-in clears the failure count
  });
  it("unknown e-mails get the same error as a wrong password", async () => {
    await assert.rejects(() => checkPassword("nobody@demo.com", "Admin@123"), (e: any) => e instanceof PasswordAuthError && e.code === "bad_credentials" && e.message === "Wrong e-mail or password");
  });
  it("5 wrong passwords lock the e-mail for a minute, a correct one before that resets the count", async () => {
    const t = 5_000_000;
    for (let i = 0; i < 4; i++) await assert.rejects(() => checkPassword("admin@demo.com", "no", t + i));
    assert.equal(await checkPassword("admin@demo.com", "Admin@123", t + 5), "admin@demo.com");   // reset
    for (let i = 0; i < 5; i++) await assert.rejects(() => checkPassword("admin@demo.com", "no", t + 10 + i));
    await assert.rejects(() => checkPassword("admin@demo.com", "Admin@123", t + 100), (e: any) => e.code === "locked" && e.retryAfterSec > 0);   // even the right password waits
    assert.equal(await checkPassword("admin@demo.com", "Admin@123", t + 14 + 60_001), "admin@demo.com");   // lock expires
  });
});
