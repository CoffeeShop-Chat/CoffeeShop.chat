import { describe, it, expect } from "vitest";
import { meetsPasswordRule } from "../../mobile/src/utils/passwordRules";
import { validatePasswordStrength } from "../../server/passwordUtils";

describe("the app's password check", () => {
  const symbols = [..."!@#$%^&*()_+-=[]{};':\"\\|,.<>/?~` "].map((s) => `Abcdefghij1${s}`);
  it.each(["Str0ng!Passw0rd9", "Short1!a", "alllowercase1!", "ALLUPPERCASE1!", "NoNumbersHere!", "NoSymbols1234", "", ...symbols])(
    "agrees with the server about %j",
    (password) => expect(meetsPasswordRule(password)).toBe(validatePasswordStrength(password).isValid),
  );
});
