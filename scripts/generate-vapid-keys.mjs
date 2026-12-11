// Generates the VAPID key pair web push needs (docs/plans/push-notifications-plan.md,
// D10): a P-256 key whose public half is what browsers subscribe against and
// whose private half signs every push this server sends.
//
//   npm run push:keys            prints the pair for you to read
//   node scripts/generate-vapid-keys.mjs --env
//                                prints exactly two KEY=value lines (scripts/deploy.sh
//                                appends them to .env)
//
// Node's own crypto and nothing else, so it runs inside the production image,
// which has no dev dependencies.
//
// Generate ONCE per deployment and keep the pair in .env with SESSION_SECRET.
// A browser's subscription is bound to the public key it was made with, so
// replacing the pair orphans every subscription: members would have to turn
// notifications back on, device by device.
import { generateKeyPairSync } from "node:crypto";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = privateKey.export({ format: "jwk" });

// The uncompressed point: 0x04, then x and y at 32 bytes each. JWK pads
// both to full length, so the result is always 65 bytes (87 characters).
const publicKey = Buffer.concat([
  Buffer.from([0x04]),
  Buffer.from(jwk.x, "base64url"),
  Buffer.from(jwk.y, "base64url"),
]).toString("base64url");

if (process.argv.includes("--env")) {
  console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
  console.log(`VAPID_PRIVATE_KEY=${jwk.d}`);
} else {
  console.log("Add these to .env, and back them up with your other secrets.");
  console.log("Do not regenerate them later: every member would have to re-enable notifications.\n");
  console.log(`VAPID_PUBLIC_KEY=${publicKey}`);
  console.log(`VAPID_PRIVATE_KEY=${jwk.d}`);
}
