import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { validatePasswordStrength } from "../../server/passwordUtils";

// Compiled here instead of imported: importing a file under mobile/ needs the
// app's own packages (its tsconfig extends one), and CI's root job has none.
const source = readFileSync(path.resolve(__dirname, "../../mobile/src/utils/passwordRules.ts"), "utf8");
const app: { meetsPasswordRule?: (password: string) => boolean } = {};
new Function("exports", ts.transpile(source, { module: ts.ModuleKind.CommonJS }))(app);

describe("the app's password check", () => {
  const symbols = [..."!@#$%^&*()_+-=[]{};':\"\\|,.<>/?~` "].map((s) => `Abcdefghij1${s}`);
  it.each(["Str0ng!Passw0rd9", "Short1!a", "alllowercase1!", "ALLUPPERCASE1!", "NoNumbersHere!", "NoSymbols1234", "", ...symbols])(
    "agrees with the server about %j",
    (password) => expect(app.meetsPasswordRule!(password)).toBe(validatePasswordStrength(password).isValid),
  );
});
