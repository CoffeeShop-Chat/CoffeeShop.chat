import type { Express, RequestHandler } from "express";
import { randomBytes } from "crypto";
import { storage } from "./storage";
import { getAppAttestConfig } from "./appleAppAttest";
import { appAttestRegisterSchema } from "@shared/schema";

const CHALLENGE_TTL_MS = 5 * 60 * 1000;

export function registerIosAttestationRoutes(app: Express, deps: {
  authenticateSession: RequestHandler; csrfProtection: RequestHandler; apiLimiter: RequestHandler;
}): void {
  const { authenticateSession, csrfProtection, apiLimiter } = deps;

  // Issue a one-time challenge for App Attest key registration.
  app.post("/api/attestation/ios/challenge", authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      if (!getAppAttestConfig()) return res.status(503).json({ message: "iOS attestation is unavailable" });
      const challenge = randomBytes(32).toString("base64url");
      await storage.createAppAttestChallenge({ challenge, userId: user.id, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS) });
      res.json({ challenge });
    } catch (error) {
      console.error("App Attest challenge error:", error);
      res.status(500).json({ message: "Failed to issue challenge" });
    }
  });

  // Verify an App Attest attestation and register the device key.
  app.post("/api/attestation/ios/register", authenticateSession, csrfProtection, apiLimiter, async (req, res) => {
    try {
      const user = (req as any).user;
      const cfg = getAppAttestConfig();
      if (!cfg) return res.status(503).json({ message: "iOS attestation is unavailable" });

      const parsed = appAttestRegisterSchema.safeParse(req.body);
      if (!parsed.success) return res.status(400).json({ message: "keyId, attestation, challenge required" });
      const { keyId, attestation, challenge } = parsed.data;

      const consumed = await storage.consumeAppAttestChallenge(challenge, user.id);
      if (!consumed) return res.status(400).json({ message: "Invalid or expired challenge" });

      const existing = await storage.getAppAttestKey(keyId);
      if (existing && existing.userId !== user.id) return res.status(409).json({ message: "Key already registered" });

      let result: { publicKey: string; signCount: number };
      try {
        result = await cfg.verifyAttestation({ attestation, keyId, challenge, expectedAppId: cfg.appId });
      } catch (e) {
        console.warn("[attestation] App Attest attestation verify failed:", (e as Error).message);
        return res.status(400).json({ message: "Invalid attestation" });
      }

      await storage.createAppAttestKey({ userId: user.id, keyId, publicKey: result.publicKey, signCount: result.signCount });
      res.json({ registered: true });
    } catch (error) {
      console.error("App Attest register error:", error);
      res.status(500).json({ message: "Failed to register key" });
    }
  });
}
