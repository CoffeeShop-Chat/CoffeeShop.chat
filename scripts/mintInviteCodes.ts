#!/usr/bin/env tsx
/**
 * Mint / list / revoke closed-beta invite codes.
 * Needs DATABASE_URL in the env (tsx does not auto-load .env):
 *   DATABASE_URL=postgresql://... npx tsx scripts/mintInviteCodes.ts --count 10 --label "june-friends"
 *   DATABASE_URL=postgresql://... npx tsx scripts/mintInviteCodes.ts --list
 *   DATABASE_URL=postgresql://... npx tsx scripts/mintInviteCodes.ts --revoke FA3K-9Q2M
 */
import { mintCodes, listCodes, revokeCode, formatCode, normalizeCode } from "../server/inviteCodes";

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
function has(flag: string): boolean {
  return process.argv.includes(flag);
}

async function main() {
  if (has("--list")) {
    const rows = await listCodes();
    if (rows.length === 0) { console.log("No invite codes."); return; }
    for (const r of rows) {
      console.log(`${formatCode(r.code)}  ${r.status.padEnd(7)}  ${r.usedBy ?? "-"}  ${r.createdAt.toISOString().slice(0, 10)}`);
    }
    console.log(`\n${rows.length} code(s).`);
    return;
  }
  const revoke = arg("--revoke");
  if (revoke) {
    const ok = await revokeCode(normalizeCode(revoke));
    console.log(ok ? `Revoked ${revoke}.` : `No unused code matched ${revoke} (already used or unknown).`);
    return;
  }
  const count = parseInt(arg("--count") || "", 10);
  if (!count || count < 1) {
    console.error("Usage: --count N [--label \"...\"] | --list | --revoke CODE");
    process.exit(1);
  }
  const codes = await mintCodes(count, arg("--label"));
  console.log(`Minted ${codes.length} invite code(s):\n`);
  codes.forEach((c) => console.log(`  ${formatCode(c)}`));
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
