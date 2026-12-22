// Usage: pnpm --filter @dex/api admin:hash 'the password'
// Prints a salted scrypt hash to use in ADMIN_USERS="you@company.com=<hash>". The password itself is never stored.
import { hashPassword } from "../src/lib/adminAuth.js";
const pw = process.argv[2];
if (!pw || pw.length < 8) { console.error("usage: admin:hash '<password, 8+ characters>'"); process.exit(1); }
console.log(await hashPassword(pw));
