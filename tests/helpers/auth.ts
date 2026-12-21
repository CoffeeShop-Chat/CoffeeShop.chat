import { randomBytes } from "crypto";
import { storage } from "../../server/storage";

export interface TestUser {
  id: string;
  username: string;
  sessionToken: string;
}

/** Create a real anonymous user + a valid session token usable as a cookie. */
export async function createAuthedUser(overrides: Partial<{ username: string; city: string; country: string }> = {}): Promise<TestUser> {
  const username = overrides.username ?? `tester_${randomBytes(4).toString("hex")}`;
  const user = await storage.createUser({
    username,
    isRegistered: false,
    latitude: null, longitude: null,
    city: overrides.city ?? null, country: overrides.country ?? null,
    ageRange: null, gender: null,
  } as any);
  const sessionToken = randomBytes(32).toString("hex");
  await storage.createAnonymousSession({
    userId: user.id,
    sessionToken,
    expiresAt: new Date(Date.now() + 2 * 60 * 60 * 1000),
  } as any);
  return { id: user.id, username: user.username, sessionToken };
}

/** Cookie header value for supertest: `.set("Cookie", cookie(user))`. */
export function cookie(u: TestUser): string {
  return `sessionToken=${u.sessionToken}`;
}


/** HTTP authentication is cookie-only. Never depend on a JSON credential. */
export function sessionFromCookie(response: { headers: Record<string, any> }): string {
  const cookie = response.headers["set-cookie"]?.find((line: string) => line.startsWith("sessionToken="));
  if (!cookie) throw new Error("Expected a session cookie");
  return cookie.split(";")[0].slice("sessionToken=".length);
}
