import { randomBytes } from "crypto";
import { db } from "./testDb";
import { users, admins } from "@shared/schema";
import { storage } from "../../server/storage";
import { hashPassword } from "../../server/passwordUtils";

export async function seedAdminSession() {
  // Create a bare user row for the admin
  const [adminUser] = await db.insert(users).values({ username: "test_admin_user" }).returning();
  const passwordHash = await hashPassword("AdminPass1!");
  const [admin] = await db
    .insert(admins)
    .values({
      userId: adminUser.id,
      email: "testadmin@example.com",
      passwordHash,
      role: "super_admin",
      mustChangePassword: false,
    })
    .returning();
  const sessionToken = randomBytes(32).toString("hex");
  await storage.createAdminSession({
    adminId: admin.id,
    sessionToken,
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    // A finished sign-in (password and second step), as the panel requires.
    secondStepAt: new Date(),
  });
  return { admin, adminCookie: `adminSessionToken=${sessionToken}` };
}
