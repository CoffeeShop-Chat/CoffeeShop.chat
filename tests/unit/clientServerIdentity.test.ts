import { describe, it, expect } from "vitest";
import {
  IDENTITY_MAX,
  toServerIdentityForm,
  buildServerIdentity,
  describeIdentitySaveError,
} from "@/lib/serverIdentity";

describe("toServerIdentityForm", () => {
  it("turns nulls into empty text", () => {
    expect(toServerIdentityForm({ name: null, operatorName: null, operatorContact: null })).toEqual({
      name: "",
      operatorName: "",
      operatorContact: "",
    });
    expect(toServerIdentityForm({ name: "Riverside Café", operatorName: "R", operatorContact: "hello@example.org" }).name).toBe(
      "Riverside Café",
    );
  });
});

describe("buildServerIdentity", () => {
  it("trims and turns blank text into null", () => {
    expect(buildServerIdentity({ name: "  Riverside Café ", operatorName: "   ", operatorContact: "" })).toEqual({
      ok: true,
      identity: { name: "Riverside Café", operatorName: null, operatorContact: null },
    });
  });
  it("names the field that is too long", () => {
    expect(IDENTITY_MAX).toEqual({ name: 60, operatorName: 80, operatorContact: 200 });
    expect(buildServerIdentity({ name: "x".repeat(61), operatorName: "", operatorContact: "" })).toEqual({
      ok: false,
      message: "The server name can be at most 60 characters.",
    });
    expect(buildServerIdentity({ name: "", operatorName: "x".repeat(81), operatorContact: "" })).toEqual({
      ok: false,
      message: "The operator name can be at most 80 characters.",
    });
    expect(buildServerIdentity({ name: "", operatorName: "", operatorContact: "x".repeat(201) })).toEqual({
      ok: false,
      message: "The contact can be at most 200 characters.",
    });
  });
  it("accepts text exactly at the limit", () => {
    expect(buildServerIdentity({ name: "x".repeat(60), operatorName: "", operatorContact: "" }).ok).toBe(true);
  });
});

describe("describeIdentitySaveError", () => {
  it("explains each failure in plain words", () => {
    expect(describeIdentitySaveError("400: Invalid server details")).toBe(
      "The server did not accept these details. Check the lengths and try again.",
    );
    expect(describeIdentitySaveError("403: CSRF token mismatch")).toBe(
      "Your admin session has expired. Reload the page, sign in again and retry.",
    );
    expect(describeIdentitySaveError("Session expired. Please log in again.")).toBe(
      "Your admin session has expired. Reload the page, sign in again and retry.",
    );
    expect(describeIdentitySaveError("429: Too many requests")).toBe(
      "Too many changes in a short time. Wait a minute and try again.",
    );
    expect(describeIdentitySaveError(undefined)).toBe(
      "Could not save the server details. Check your connection and try again.",
    );
  });
});
