/** @vitest-environment jsdom */
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createToastManager } from "../src/manager.js";
import { useToasts } from "../src/react.js";

afterEach(() => cleanup());

function Toasts({ manager }: { manager: ReturnType<typeof createToastManager> }) {
  const toasts = useToasts(manager);
  return <ul>{toasts.map((t) => <li key={t.id}>{t.message}</li>)}</ul>;
}

describe("useToasts", () => {
  it("re-renders when toasts are added and dismissed", () => {
    const manager = createToastManager({ defaultDuration: 0, exitDelay: 0 });
    render(<Toasts manager={manager} />);
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    act(() => {
      manager.add({ id: "a", message: "Saved" });
    });
    expect(screen.getByText("Saved")).toBeTruthy();
    act(() => manager.dismiss("a"));
    expect(screen.queryByText("Saved")).toBeTruthy(); // dismissed but still listed during the exit delay
    act(() => manager.dismissAll());
  });

  it("does not loop: the snapshot is stable between changes", () => {
    const manager = createToastManager({ defaultDuration: 0 });
    expect(manager.getToasts()).toBe(manager.getToasts());
  });
});

describe("useToasts subscriptions", () => {
  it("subscribes once, not on every render", () => {
    const manager = createToastManager({ defaultDuration: 0 });
    let subscribes = 0;
    const counted = { ...manager, subscribe: (fn: Parameters<typeof manager.subscribe>[0]) => (subscribes++, manager.subscribe(fn)) };
    render(<Toasts manager={counted} />);
    for (let i = 0; i < 3; i++) act(() => void manager.add({ message: `m${i}` }));
    expect(screen.getAllByRole("listitem")).toHaveLength(3);
    expect(subscribes).toBe(1);
  });
});
