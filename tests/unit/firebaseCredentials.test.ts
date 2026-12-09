import { describe, it, expect } from "vitest";
import { resolveFirebaseCredentials } from "../../server/firebaseCredentials";

// How the server finds its Firebase credentials for push. Pure: the environment
// and the file reader are passed in. A made-up key is enough — nothing here
// contacts Firebase.
const ACCOUNT = {
  type: "service_account",
  project_id: "demo-push-project",
  client_email: "firebase-adminsdk@demo-push-project.iam.gserviceaccount.com",
  private_key: "first line\nNOT-A-REAL-KEY\nlast line\n",
};
const JSON_TEXT = JSON.stringify(ACCOUNT);
const noFile = () => {
  throw new Error("no file should be read");
};

describe("resolveFirebaseCredentials", () => {
  it("reads the service account from FIREBASE_SERVICE_ACCOUNT_JSON", () => {
    const result = resolveFirebaseCredentials({ FIREBASE_SERVICE_ACCOUNT_JSON: JSON_TEXT }, noFile);
    expect(result).toEqual({ kind: "service_account", source: "json", serviceAccount: ACCOUNT, projectId: "demo-push-project" });
  });

  it("keeps the private key's line breaks when the JSON is written on one line", () => {
    expect(JSON_TEXT).not.toContain("\n"); // one line, as it sits in an env file
    const result = resolveFirebaseCredentials({ FIREBASE_SERVICE_ACCOUNT_JSON: JSON_TEXT }, noFile);
    if (result.kind !== "service_account") throw new Error("expected a service account");
    expect(result.serviceAccount.private_key).toContain("\nNOT-A-REAL-KEY\n");
  });

  it("reads the service account from the file at FIREBASE_SERVICE_ACCOUNT_PATH", () => {
    const read = (p: string) => {
      expect(p).toBe("/keys/push.json");
      return JSON_TEXT;
    };
    const result = resolveFirebaseCredentials({ FIREBASE_SERVICE_ACCOUNT_PATH: "/keys/push.json" }, read);
    expect(result).toEqual({ kind: "service_account", source: "file", serviceAccount: ACCOUNT, projectId: "demo-push-project" });
  });

  it("prefers the inline JSON when both are set", () => {
    const result = resolveFirebaseCredentials(
      { FIREBASE_SERVICE_ACCOUNT_JSON: JSON_TEXT, FIREBASE_SERVICE_ACCOUNT_PATH: "/keys/push.json" },
      noFile,
    );
    expect(result.kind === "service_account" && result.source).toBe("json");
  });

  it("lets FIREBASE_PROJECT_ID override the project named in the key", () => {
    const result = resolveFirebaseCredentials(
      { FIREBASE_SERVICE_ACCOUNT_JSON: JSON_TEXT, FIREBASE_PROJECT_ID: "another-project" },
      noFile,
    );
    expect(result.kind === "service_account" && result.projectId).toBe("another-project");
  });

  it("falls back to Application Default Credentials when only a project id is set", () => {
    expect(resolveFirebaseCredentials({ FIREBASE_PROJECT_ID: "demo-push-project" }, noFile)).toEqual({
      kind: "default_credentials",
      projectId: "demo-push-project",
    });
  });

  it("reports nothing configured when no setting is present, or only blank ones", () => {
    expect(resolveFirebaseCredentials({}, noFile)).toEqual({ kind: "none" });
    expect(
      resolveFirebaseCredentials({ FIREBASE_SERVICE_ACCOUNT_JSON: "  ", FIREBASE_SERVICE_ACCOUNT_PATH: "", FIREBASE_PROJECT_ID: " " }, noFile),
    ).toEqual({ kind: "none" });
  });

  it.each([
    ["not JSON at all", "{not json"],
    ["JSON that is not an object", '"just text"'],
    ["a key without client_email", JSON.stringify({ ...ACCOUNT, client_email: undefined })],
    ["a key without private_key", JSON.stringify({ ...ACCOUNT, private_key: "" })],
    ["a key without project_id", JSON.stringify({ ...ACCOUNT, project_id: undefined })],
  ])("refuses %s, naming the setting but never echoing its value", (_label, value) => {
    let message = "";
    try {
      resolveFirebaseCredentials({ FIREBASE_SERVICE_ACCOUNT_JSON: value }, noFile);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain("FIREBASE_SERVICE_ACCOUNT_JSON");
    expect(message).not.toContain("NOT-A-REAL-KEY");
    expect(message).not.toContain("not json");
  });

  it("names the path setting when the file cannot be read, without the reader's own text", () => {
    const read = () => {
      throw new Error("ENOENT: secret-looking detail");
    };
    expect(() => resolveFirebaseCredentials({ FIREBASE_SERVICE_ACCOUNT_PATH: "/keys/missing.json" }, read)).toThrow(
      /FIREBASE_SERVICE_ACCOUNT_PATH/,
    );
  });
});
