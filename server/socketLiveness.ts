import { WebSocket } from "ws";

// Protocol pings are answered by the browser even when a background tab's JS
// timers are suspended. They require no database work or client changes.
export function watchSocket(ws: WebSocket, release: () => void) {
  let missed = 0;
  const pong = () => { missed = 0; };
  ws.on("pong", pong);

  // Start each timer at connection time to spread work across the arrival window.
  const timer = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) return;
    if (missed >= 2) {
      ws.terminate();
      return;
    }
    missed++;
    ws.ping();
  }, 30_000);
  timer.unref();

  ws.on("error", () => ws.terminate());
  ws.once("close", () => {
    clearInterval(timer);
    ws.off("pong", pong);
    release();
  });
}
