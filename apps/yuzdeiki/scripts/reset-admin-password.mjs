/**
 * Print a D1 statement that sets an admin password.
 *
 * The hash is PBKDF2-SHA256, 100000 iterations, matching packages/core/src/auth/password.ts.
 * The users row must already exist. Run from apps/yuzdeiki:
 *
 *   node scripts/reset-admin-password.mjs admin@example.com 'yeni-sifre'
 *   ./node_modules/.bin/wrangler d1 execute yuzdeiki-db --remote --config dist/server/wrangler.json --command "<printed SQL>"
 */
import { pbkdf2Sync, randomBytes, randomUUID } from "node:crypto";

const email = String(process.argv[2] ?? "").trim().toLowerCase();
const password = String(process.argv[3] ?? "");
if (!email.includes("@") || password.length < 8) {
	console.error("Kullanım: node scripts/reset-admin-password.mjs <e-posta> <şifre>");
	process.exit(1);
}

const salt = randomBytes(16);
const hash = pbkdf2Sync(password, salt, 100_000, 32, "sha256");
const now = new Date().toISOString();
const data = JSON.stringify({
	userId: "",
	email,
	salt: salt.toString("hex"),
	hash: hash.toString("hex"),
	iterations: 100_000,
	failed: 0,
	lockedUntil: null,
});
const escapedEmail = email.replaceAll("'", "''");
const escapedData = data.replaceAll("'", "''");
const revision = randomUUID();

const sql = `INSERT INTO _plugin_storage (plugin_id, collection, id, data, revision, created_at, updated_at)
SELECT 'auth:password', 'credentials', '${escapedEmail}',
  json_set('${escapedData}', '$.userId', id),
  '${revision}', '${now}', '${now}'
FROM users WHERE lower(email) = '${escapedEmail}'
ON CONFLICT(plugin_id, collection, id) DO UPDATE SET
  data = excluded.data,
  revision = excluded.revision,
  updated_at = excluded.updated_at;
DELETE FROM _plugin_storage
WHERE plugin_id = 'auth:password' AND collection = 'attempts' AND id = 'email:${escapedEmail}';`;

console.log(sql);
