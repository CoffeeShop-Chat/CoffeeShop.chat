import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

// Only use a dedicated Age Validation integration where approval means 18+.
// Never reuse general identity-verification credentials.
export function ageProvider() {
  const {
    VERIFF_AGE_API_ORIGIN: origin,
    VERIFF_AGE_HOSTED_ORIGIN: hosted,
    VERIFF_AGE_KEY: key,
    VERIFF_AGE_SECRET: secret,
  } = process.env;
  const validOrigin = /^https:\/\/(?:[a-z0-9-]+\.)+veriff\.(?:com|me)$/;
  if (
    process.env.AGE_VERIFICATION_PROVIDER !== "veriff" ||
    process.env.VERIFF_AGE_ONLY_18_CONFIRMED !== "true" ||
    !key ||
    !secret ||
    !origin ||
    !hosted ||
    !validOrigin.test(origin) ||
    !validOrigin.test(hosted)
  )
    return null;

  const sign = (value: string | Buffer) =>
    createHmac("sha256", secret).update(value).digest();
  async function call(path: string, body?: string, sessionId?: string) {
    const response = await fetch(origin + "/v1/sessions" + path, {
      method: body ? "POST" : "GET",
      body,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: {
        "content-type": "application/json",
        "x-auth-client": key!,
        ...(sessionId && {
          "x-hmac-signature": sign(sessionId).toString("hex"),
        }),
      },
    });
    const signature = response.headers.get("x-hmac-signature");
    if (
      !response.ok ||
      response.headers.get("x-auth-client") !== key ||
      !signature ||
      !/^[a-f0-9]{64}$/i.test(signature)
    )
      throw Error("Invalid provider response");
    const raw = Buffer.from(await response.arrayBuffer());
    if (!timingSafeEqual(sign(raw), Buffer.from(signature, "hex")))
      throw Error("Invalid signature");
    const data = JSON.parse(raw.toString("utf8"));
    if (data.status !== "success") throw Error("Provider unavailable");
    return data.verification;
  }

  return {
    async start(challenge: string) {
      const verification = await call(
        "",
        JSON.stringify({ verification: { endUserId: challenge } })
      );
      const { id, url } = z
        .object({
          id: z.string().uuid(),
          url: z.string().url(),
          endUserId: z.literal(challenge),
        })
        .parse(verification);
      const target = new URL(url);
      if (target.origin !== hosted || target.username || target.password)
        throw Error("Invalid hosted URL");
      return { id, url: target.href };
    },
    async decision(sessionId: string, challenge: string) {
      const result = await call(
        "/" + sessionId + "/decision",
        undefined,
        sessionId
      );
      if (result === null) return "pending";
      if (
        result.id !== sessionId ||
        result.endUserId !== challenge ||
        result.person != null ||
        result.document != null ||
        result.dateOfBirth != null
      ) {
        throw Error("Unexpected decision payload");
      }
      if (result.code === 9001 && result.status === "approved")
        return "verified";
      if (result.code === 9102 && result.status === "declined")
        return "unconfirmed";
      if ([9103, 9104, 9121].includes(result.code)) return "retry";
      throw Error("Unknown decision");
    },
  };
}
