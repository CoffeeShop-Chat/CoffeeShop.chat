/** Key handling for the one-line reply box: Enter sends; no newlines. */
export function replyKeyAction(e: { key: string; shiftKey: boolean; isComposing: boolean }): "send" | "default" {
  if (e.key !== "Enter" || e.isComposing) return "default";
  return "send";
}
