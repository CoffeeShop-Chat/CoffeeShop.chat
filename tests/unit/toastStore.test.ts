import { describe, it, expect } from "vitest";
import * as hookToast from "../../client/src/hooks/use-toast";
import * as uiToast from "../../client/src/components/ui/use-toast";

// The app mounts ONE <Toaster>, and it renders the store in hooks/use-toast. A
// second copy of that module under components/ui kept its own store, so every
// toast raised through it (the whole admin panel) was never shown.
describe("toast modules share one store", () => {
  it("components/ui/use-toast raises toasts in the store the Toaster renders", () => {
    expect(uiToast.toast).toBe(hookToast.toast);
    expect(uiToast.useToast).toBe(hookToast.useToast);
  });
});
