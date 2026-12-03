import { describe, expect, it, vi } from "vitest";
import { createToastManager, stackOrder, type Toast } from "../src/manager.js";

/** A manual clock: timers fire only when `advance` moves time past them. */
function fakeClock() {
  let now = 0;
  let next = 1;
  const queue = new Map<number, { at: number; fn: () => void }>();
  return {
    timers: {
      now: () => now,
      setTimeout: (fn: () => void, ms: number) => {
        const handle = next++;
        queue.set(handle, { at: now + ms, fn });
        return handle;
      },
      clearTimeout: (handle: unknown) => {
        queue.delete(handle as number);
      },
    },
    advance(ms: number) {
      const end = now + ms;
      for (;;) {
        const due = [...queue.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        queue.delete(due[0]);
        now = due[1].at;
        due[1].fn();
      }
      now = end;
    },
    pending: () => queue.size,
  };
}

const state = (toasts: Toast[]) => toasts.map((t) => `${t.id}:${t.dismissed ? "out" : "live"}`);

describe("auto-dismiss", () => {
  it("dismisses after the default duration, then removes after the exit delay", () => {
    const clock = fakeClock();
    const m = createToastManager({ timers: clock.timers, exitDelay: 200 });
    m.add({ id: "a", message: "saved" });
    clock.advance(4999);
    expect(state(m.getToasts())).toEqual(["a:live"]);
    clock.advance(1);
    expect(state(m.getToasts())).toEqual(["a:out"]);
    clock.advance(200);
    expect(m.getToasts()).toEqual([]);
  });

  it("never auto-dismisses with duration 0 or Infinity", () => {
    const clock = fakeClock();
    const m = createToastManager({ timers: clock.timers });
    m.add({ id: "zero", message: "x", duration: 0 });
    m.add({ id: "inf", message: "y", duration: Infinity });
    clock.advance(1e9);
    expect(state(m.getToasts()).sort()).toEqual(["inf:live", "zero:live"]);
  });
});

describe("pause and resume", () => {
  it("stops the clock while paused and continues with the time left", () => {
    const clock = fakeClock();
    const m = createToastManager({ timers: clock.timers, exitDelay: 0 });
    m.add({ id: "a", message: "x", duration: 5000 });
    clock.advance(2000);
    m.pause();
    clock.advance(10_000);
    expect(state(m.getToasts())).toEqual(["a:live"]);
    m.resume();
    clock.advance(2999);
    expect(state(m.getToasts())).toEqual(["a:live"]);
    clock.advance(1);
    // exitDelay is 0 here, so the toast is removed in the same step it is dismissed.
    expect(m.getToasts()).toEqual([]);
  });
});

describe("limits, duplicates, and updates", () => {
  it("dismisses the oldest toasts first when over the maximum", () => {
    const clock = fakeClock();
    const m = createToastManager({ timers: clock.timers, maxToasts: 2, exitDelay: 0, defaultDuration: 0 });
    m.add({ id: "a", message: "1" });
    clock.advance(1);
    m.add({ id: "b", message: "2" });
    clock.advance(1);
    m.add({ id: "c", message: "3" });
    expect(state(m.getToasts()).sort()).toEqual(["a:out", "b:live", "c:live"]);
  });

  it("replaces a duplicate when preventDuplicates is set, and refuses it otherwise", () => {
    const clock = fakeClock();
    const strict = createToastManager({ timers: clock.timers, defaultDuration: 0 });
    strict.add({ id: "x", message: "one" });
    expect(() => strict.add({ id: "x", message: "two" })).toThrow(/already exists/);

    const lenient = createToastManager({ timers: clock.timers, preventDuplicates: true, defaultDuration: 0 });
    lenient.add({ id: "x", message: "one" });
    lenient.add({ id: "x", message: "two" });
    expect(lenient.getToasts().map((t) => t.message)).toEqual(["two"]);
  });

  it("updates content and restarts the timer when the duration changes", () => {
    const clock = fakeClock();
    const m = createToastManager({ timers: clock.timers, exitDelay: 0 });
    m.add({ id: "p", message: "uploading", duration: 0 });
    m.update("p", { message: "done", type: "success", duration: 1000 });
    expect(m.getToasts()[0]).toMatchObject({ message: "done", type: "success", duration: 1000 });
    clock.advance(999);
    expect(state(m.getToasts())).toEqual(["p:live"]);
    clock.advance(1);
    expect(m.getToasts()).toEqual([]);
  });

  it("dismissAll dismisses every live toast", () => {
    const clock = fakeClock();
    const m = createToastManager({ timers: clock.timers, exitDelay: 0, defaultDuration: 0 });
    m.add({ id: "a", message: "1" });
    m.add({ id: "b", message: "2" });
    m.dismissAll();
    expect(m.getToasts().every((t) => t.dismissed)).toBe(true);
  });
});

describe("positioning and stacking", () => {
  const toasts: Toast[] = [
    { id: "old", message: "", type: "info", duration: 0, pauseOnHover: true, createdAt: 1, dismissed: false },
    { id: "new", message: "", type: "info", duration: 0, pauseOnHover: true, createdAt: 2, dismissed: false },
  ];

  it("shows newest first at the top and oldest first at the bottom", () => {
    expect(stackOrder(toasts, "top-right").map((t) => t.id)).toEqual(["new", "old"]);
    expect(stackOrder(toasts, "bottom-center").map((t) => t.id)).toEqual(["old", "new"]);
  });

  it("changes the order when the position changes", () => {
    const clock = fakeClock();
    const m = createToastManager({ timers: clock.timers, defaultDuration: 0 });
    m.add({ id: "old", message: "" });
    clock.advance(1);
    m.add({ id: "new", message: "" });
    expect(m.getToasts().map((t) => t.id)).toEqual(["new", "old"]);
    m.setPosition("bottom-left");
    expect(m.getToasts().map((t) => t.id)).toEqual(["old", "new"]);
    expect(m.getPosition()).toBe("bottom-left");
  });
});

describe("subscriptions", () => {
  it("notifies with the current list and stops after unsubscribing", () => {
    const clock = fakeClock();
    const m = createToastManager({ timers: clock.timers, defaultDuration: 0 });
    const seen = vi.fn();
    const unsubscribe = m.subscribe(seen);
    m.add({ id: "a", message: "x" });
    expect(seen).toHaveBeenLastCalledWith([expect.objectContaining({ id: "a" })]);
    unsubscribe();
    m.add({ id: "b", message: "y" });
    expect(seen).toHaveBeenCalledTimes(1);
  });
});

describe("durations", () => {
  it.each([
    ["negative", -5],
    ["NaN", Number.NaN],
    ["a string", "3000" as unknown as number],
    ["null", null as unknown as number],
  ])("refuses %s instead of leaving the toast on screen forever", (_label, duration) => {
    const clock = fakeClock();
    const manager = createToastManager({ timers: clock.timers });
    expect(() => manager.add({ id: "a", message: "A", duration })).toThrow(RangeError);
    expect(manager.getToasts()).toHaveLength(0);
  });

  it("refuses a bad duration in update and leaves the toast as it was", () => {
    const clock = fakeClock();
    const manager = createToastManager({ timers: clock.timers });
    manager.add({ id: "a", message: "A", duration: 1000 });
    expect(() => manager.update("a", { duration: -1 })).toThrow(RangeError);
    expect(manager.getToasts()[0].duration).toBe(1000);
    clock.advance(1000);
    expect(manager.getToasts()[0].dismissed).toBe(true);
  });

  it("refuses a bad defaultDuration when the manager is created", () => {
    expect(() => createToastManager({ defaultDuration: Number.NaN })).toThrow(RangeError);
    expect(() => createToastManager({ defaultDuration: -1 })).toThrow(RangeError);
  });

  it("does not replace a toast when the replacement has a bad duration", () => {
    const clock = fakeClock();
    const manager = createToastManager({ timers: clock.timers, preventDuplicates: true });
    manager.add({ id: "a", message: "first", duration: 0 });
    expect(() => manager.add({ id: "a", message: "second", duration: -1 })).toThrow(RangeError);
    expect(manager.getToasts().map((t) => t.message)).toEqual(["first"]);
  });

  it("still accepts 0 and Infinity as 'never'", () => {
    const clock = fakeClock();
    const manager = createToastManager({ timers: clock.timers });
    manager.add({ id: "zero", message: "A", duration: 0 });
    manager.add({ id: "inf", message: "B", duration: Number.POSITIVE_INFINITY });
    clock.advance(60_000);
    expect(manager.getToasts().every((t) => !t.dismissed)).toBe(true);
  });
});

describe("subscribers that throw", () => {
  it("do not stop add(), other subscribers or the manager's state", () => {
    const clock = fakeClock();
    const onListenerError = vi.fn();
    const manager = createToastManager({ timers: clock.timers, onListenerError });
    const boom = new Error("boom");
    const seen: number[] = [];
    manager.subscribe(() => {
      throw boom;
    });
    manager.subscribe((list) => seen.push(list.length));

    expect(() => manager.add({ id: "a", message: "A", duration: 0 })).not.toThrow();
    expect(seen).toEqual([1]);
    expect(manager.getToasts()).toHaveLength(1);
    expect(onListenerError).toHaveBeenCalledWith(boom);
  });

  it("are reported on the next tick by default, so the page's error reporting still sees them", () => {
    vi.useFakeTimers();
    try {
      const manager = createToastManager({ timers: fakeClock().timers });
      manager.subscribe(() => {
        throw new Error("late boom");
      });
      expect(() => manager.add({ message: "A", duration: 0 })).not.toThrow();
      expect(() => vi.advanceTimersByTime(0)).toThrow("late boom");
    } finally {
      vi.useRealTimers();
    }
  });

  it("can unsubscribe themselves while being notified without skipping the others", () => {
    const manager = createToastManager({ timers: fakeClock().timers });
    const calls: string[] = [];
    const off = manager.subscribe(() => {
      calls.push("first");
      off();
    });
    manager.subscribe(() => calls.push("second"));
    manager.add({ message: "A", duration: 0 });
    manager.add({ message: "B", duration: 0 });
    expect(calls).toEqual(["first", "second", "second"]);
  });
});

describe("ordering of toasts added in the same millisecond", () => {
  it("keeps creation order past toast-9, at the top and at the bottom", () => {
    const m = createToastManager({ timers: fakeClock().timers, defaultDuration: 0, maxToasts: 20 });
    for (let i = 0; i < 11; i++) m.add({ message: String(i) });
    const created = Array.from({ length: 11 }, (_, i) => `toast-${i + 1}`);
    expect(m.getToasts().map((t) => t.id)).toEqual([...created].reverse());
    m.setPosition("bottom-right");
    expect(m.getToasts().map((t) => t.id)).toEqual(created);
  });

  it("dismisses the oldest toast over the maximum, whatever its id", () => {
    const m = createToastManager({ timers: fakeClock().timers, defaultDuration: 0, maxToasts: 1, exitDelay: 1000 });
    m.add({ id: "b", message: "first" });
    m.add({ id: "a", message: "second" });
    expect(state(m.getToasts())).toEqual(["a:live", "b:out"]);
  });

  it("stackOrder keeps the given order for equal createdAt", () => {
    const at = (id: string): Toast => ({ id, message: "", type: "info", duration: 0, pauseOnHover: true, createdAt: 5, dismissed: false });
    expect(stackOrder([at("b"), at("a")], "bottom-left").map((t) => t.id)).toEqual(["b", "a"]);
    expect(stackOrder([at("b"), at("a")], "top-left").map((t) => t.id)).toEqual(["a", "b"]);
  });
});

describe("ids", () => {
  it("skips a generated id that a caller already used", () => {
    const m = createToastManager({ timers: fakeClock().timers, defaultDuration: 0 });
    m.add({ id: "toast-2", message: "mine" });
    expect(m.add({ message: "x" })).toBe("toast-1");
    expect(m.add({ message: "y" })).toBe("toast-3");
    expect(m.getToasts().map((t) => t.message).sort()).toEqual(["mine", "x", "y"]);
  });

  it("lets a dismissed toast's id be reused during its exit delay", () => {
    const clock = fakeClock();
    const m = createToastManager({ timers: clock.timers, defaultDuration: 0, exitDelay: 200 });
    m.add({ id: "saved", message: "Saved" });
    m.dismiss("saved");
    expect(() => m.add({ id: "saved", message: "Saved again" })).not.toThrow();
    expect(state(m.getToasts())).toEqual(["saved:live"]);
    clock.advance(1000); // the old exit-delay removal must not remove the new toast
    expect(m.getToasts().map((t) => t.message)).toEqual(["Saved again"]);
  });
});

describe("timers", () => {
  it("waits out a duration longer than setTimeout's 24.8-day limit instead of dismissing at once", () => {
    const clock = fakeClock();
    // Like browsers and Node.js, a delay above 2^31 - 1 ms fires almost at once (Node.js uses 1 ms).
    const setTimeout = (fn: () => void, ms: number) => clock.timers.setTimeout(fn, ms > 2_147_483_647 ? 1 : ms);
    const m = createToastManager({ timers: { ...clock.timers, setTimeout }, exitDelay: 0 });
    m.add({ id: "long", message: "x", duration: 3_000_000_000 });
    clock.advance(2_999_999_999);
    expect(state(m.getToasts())).toEqual(["long:live"]);
    clock.advance(1);
    expect(m.getToasts()).toEqual([]);
  });

  it("does not add time to a toast when the clock is set backwards before a pause", () => {
    let now = 1_000_000;
    const clock = fakeClock();
    const m = createToastManager({ timers: { ...clock.timers, now: () => now }, exitDelay: 0 });
    m.add({ id: "a", message: "x", duration: 5000 });
    now -= 3_600_000; // the system clock goes back an hour
    m.pause();
    m.resume();
    clock.advance(5000);
    expect(m.getToasts()).toEqual([]);
  });

  it("an update with undefined fields keeps the toast's message and duration", () => {
    const clock = fakeClock();
    const m = createToastManager({ timers: clock.timers, exitDelay: 0 });
    m.add({ id: "a", message: "kept", duration: 1000 });
    m.update("a", { message: undefined, duration: undefined, type: "error" });
    expect(m.getToasts()[0]).toMatchObject({ message: "kept", duration: 1000, type: "error" });
    clock.advance(1000);
    expect(m.getToasts()).toEqual([]);
  });
});

describe("options", () => {
  it.each([0, -1, 2.5, Number.NaN, "3" as unknown as number])("refuses maxToasts %s", (maxToasts) => {
    expect(() => createToastManager({ maxToasts })).toThrow(RangeError);
  });

  it("accepts maxToasts Infinity as no limit", () => {
    const m = createToastManager({ timers: fakeClock().timers, maxToasts: Infinity, defaultDuration: 0 });
    for (let i = 0; i < 50; i++) m.add({ message: "x" });
    expect(m.getToasts().filter((t) => !t.dismissed)).toHaveLength(50);
  });

  it.each([-1, Number.NaN, Infinity])("refuses exitDelay %s", (exitDelay) => {
    expect(() => createToastManager({ exitDelay })).toThrow(RangeError);
  });
});
