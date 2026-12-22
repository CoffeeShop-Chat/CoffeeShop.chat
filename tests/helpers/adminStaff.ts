import { eq } from "drizzle-orm";
import { admins, users } from "@shared/schema";
import { seedAdminSession } from "./admin";
import { db } from "./testDb";
import { storage } from "../../server/storage";
import { generateTotpSecret } from "../../server/totp";
import { encryptSecret } from "../../server/adminTwoStepSecrets";
import { twoStepKey } from "../../server/adminTwoStep";

export type Staff = Awaited<ReturnType<typeof seedAdminSession>> & {
  headers: { Cookie: string; "X-CSRF-Token": string };
};
export async function staff(name: string, role: string) {
  const s = await seedAdminSession();
  await db
    .update(users)
    .set({ username: name })
    .where(eq(users.id, s.admin.userId));
  await db
    .update(admins)
    .set({ email: name + "@test.example", role })
    .where(eq(admins.id, s.admin.id));
  return {
    ...s,
    headers: {
      Cookie: s.adminCookie,
      "X-CSRF-Token": await storage.generateCsrfToken(s.admin.userId),
    },
  };
}

export async function reviewer(name = "reviewer") {
  const actor = await staff(name, "super_admin");
  const key = generateTotpSecret();
  await db
    .update(admins)
    .set({
      twoStepSecret: encryptSecret(key, twoStepKey().key!),
      twoStepEnabledAt: new Date(),
    })
    .where(eq(admins.id, actor.admin.id));
  return { actor, key };
}
