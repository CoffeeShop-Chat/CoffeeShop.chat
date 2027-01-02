import { describe, expect, it, vi } from "vitest";
import { CLOSE_TOO_MANY, LiveConnections, MAX_CONNECTIONS_PER_PERSON } from "../../server/liveConnections";

const OPEN = 1;
const socket = () => {
  const ws = { readyState: OPEN, send: vi.fn(), close: vi.fn(() => { ws.readyState = 3; }) };
  return ws;
};
const add = (live: LiveConnections, user: string, session: string, device?: string) => {
  const ws = socket();
  live.add(user, ws as never, { session, device });
  return ws;
};
const sent = (ws: ReturnType<typeof socket>) => ws.send.mock.calls.map(([text]) => JSON.parse(text));

describe("LiveConnections", () => {
  it("keeps every device of a person and sends to all of them, and to nobody else", () => {
    const live = new LiveConnections();
    const phone = add(live, "ann", "s1", "app:s1");
    const laptop = add(live, "ann", "s2", "tab:a");
    const other = add(live, "ben", "s3");
    expect(live.send("ann", { type: "x" })).toBe(true);
    expect(sent(phone)).toEqual([{ type: "x" }]);
    expect(sent(laptop)).toEqual([{ type: "x" }]);
    expect(other.send).not.toHaveBeenCalled();
    expect(phone.close).not.toHaveBeenCalled();
    expect(live.people.size).toBe(2);
  });

  it("says whether anything was sent, and passes over a connection that is closing", () => {
    const live = new LiveConnections();
    expect(live.send("ann", {})).toBe(false);
    const closing = add(live, "ann", "s1");
    closing.readyState = 2;
    expect(live.send("ann", {})).toBe(false);
    expect(live.open("ann")).toEqual([]);
  });

  it("can leave out the connection or the device a thing came from", () => {
    const live = new LiveConnections();
    const phone = add(live, "ann", "s1", "app:s1");
    const laptop = add(live, "ann", "s2");
    live.send("ann", { n: 1 }, { except: laptop as never });
    live.send("ann", { n: 2 }, { exceptDevice: "app:s1" });
    expect(sent(phone)).toEqual([{ n: 1 }]);
    expect(sent(laptop)).toEqual([{ n: 2 }]);
  });

  it("replaces the earlier connection of the same device, whose late close then changes nothing", () => {
    const live = new LiveConnections();
    const before = add(live, "ann", "s1", "app:s1");
    const after = add(live, "ann", "s1", "app:s1");
    expect(before.close).toHaveBeenCalledWith(1000, "Replaced by a newer connection");
    expect(live.remove("ann", before as never)).toBe(false);
    expect(live.open("ann")).toEqual([after]);
  });

  it("does not take two connections for one device when the device is unknown", () => {
    const live = new LiveConnections();
    const one = add(live, "ann", "s1");
    add(live, "ann", "s1");
    expect(one.close).not.toHaveBeenCalled();
    expect(live.open("ann")).toHaveLength(2);
  });

  it("counts a person as connected until the last connection is gone", () => {
    const live = new LiveConnections();
    const phone = add(live, "ann", "s1");
    const laptop = add(live, "ann", "s2");
    expect(live.remove("ann", phone as never)).toBe(false);
    expect(live.people.has("ann")).toBe(true);
    expect(live.remove("ann", laptop as never)).toBe(true);
    expect(live.people.has("ann")).toBe(false);
  });

  it("closes the oldest when there are too many", () => {
    const live = new LiveConnections();
    const all = Array.from({ length: MAX_CONNECTIONS_PER_PERSON + 1 }, (_, i) => add(live, "ann", "s", `tab:${i}`));
    expect(all[0].close).toHaveBeenCalledWith(CLOSE_TOO_MANY, expect.any(String));
    expect(all.slice(1).every((ws) => ws.close.mock.calls.length === 0)).toBe(true);
    expect(live.open("ann")).toHaveLength(MAX_CONNECTIONS_PER_PERSON);
  });

  it("closes all, those of one sign-in, or all but those of one sign-in", () => {
    const live = new LiveConnections();
    const [a1, a2, b] = [add(live, "ann", "s1", "tab:1"), add(live, "ann", "s1", "tab:2"), add(live, "ann", "s2")];
    live.close("ann", 1008, "why", { session: "s2" });
    expect([a1, a2, b].map((ws) => ws.close.mock.calls.length)).toEqual([0, 0, 1]);
    const c = add(live, "ann", "s3");
    live.close("ann", 1008, "why", { exceptSession: "s1" });
    expect([a1, a2, c].map((ws) => ws.close.mock.calls.length)).toEqual([0, 0, 1]);
    live.close("ann", 1008, "why");
    expect(a1.close).toHaveBeenCalledWith(1008, "why");
    expect(live.people.has("ann")).toBe(false);
  });

  it("follows a sign-in whose token is replaced", () => {
    const live = new LiveConnections();
    const phone = add(live, "ann", "old", "app:old");
    live.renameSession("ann", "old", "new");
    live.close("ann", 1008, "why", { exceptSession: "new" });
    expect(phone.close).not.toHaveBeenCalled();
    // The app connects again with the new token: still the same device.
    add(live, "ann", "new", "app:new");
    expect(phone.close).toHaveBeenCalledWith(1000, "Replaced by a newer connection");
  });
});
