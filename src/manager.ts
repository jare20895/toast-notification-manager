/**
 * Toast state, with no rendering. The manager holds the list, the timers, and the subscribers. A UI reads
 * `getToasts()` (or subscribes) and draws the toasts however it likes.
 */
export type ToastType = "info" | "success" | "warning" | "error";
export type Position = "top-right" | "top-center" | "top-left" | "bottom-right" | "bottom-center" | "bottom-left";

export interface ToastInput {
  id?: string;
  message: string;
  type?: ToastType;
  /** Milliseconds before auto-dismiss. 0 or Infinity means never. Defaults to the manager's `defaultDuration`. */
  duration?: number;
  pauseOnHover?: boolean;
}

export interface Toast {
  id: string;
  message: string;
  type: ToastType;
  duration: number;
  pauseOnHover: boolean;
  createdAt: number;
  /** True while the exit animation runs. The toast is removed `exitDelay` ms after it is dismissed. */
  dismissed: boolean;
}

export interface Timers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  now: () => number;
}

export interface ToastManagerOptions {
  maxToasts?: number;
  preventDuplicates?: boolean;
  position?: Position;
  defaultDuration?: number;
  exitDelay?: number;
  timers?: Partial<Timers>;
  /**
   * Called when a subscriber throws. By default the error is rethrown on the next tick, so it reaches the page's
   * error reporting without stopping `add()` or the other subscribers.
   */
  onListenerError?: (error: unknown) => void;
}

export interface ToastManager {
  add(input: ToastInput): string;
  dismiss(id: string): void;
  dismissAll(): void;
  update(id: string, changes: Partial<Omit<Toast, "id" | "createdAt" | "dismissed">>): void;
  getToasts(): Toast[];
  getPosition(): Position;
  setPosition(position: Position): void;
  pause(): void;
  resume(): void;
  subscribe(listener: (toasts: Toast[]) => void): () => void;
}

/** A duration is milliseconds, 0, or Infinity. Anything else (NaN, a negative number, a string) is a mistake. */
function checkDuration(value: unknown): void {
  if (typeof value !== "number" || Number.isNaN(value) || value < 0) {
    throw new RangeError(`duration must be a number of milliseconds (0 or Infinity means never), got ${String(value)}`);
  }
}

/** `maxToasts` is a whole number of at least 1, or Infinity for no limit. */
function checkMaxToasts(value: unknown): void {
  if (typeof value !== "number" || !(value >= 1) || (Number.isFinite(value) && !Number.isInteger(value))) {
    throw new RangeError(`maxToasts must be a whole number of at least 1 (or Infinity), got ${String(value)}`);
  }
}

/** `exitDelay` is a finite number of milliseconds, 0 or more. */
function checkExitDelay(value: unknown): void {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`exitDelay must be a finite number of milliseconds (0 or more), got ${String(value)}`);
  }
}

/** The longest delay `setTimeout` accepts. A longer one fires at once, so longer durations are waited out in steps. */
const MAX_DELAY = 2_147_483_647;

const TOP: readonly Position[] = ["top-right", "top-center", "top-left"];

/** Puts a creation-ordered list (oldest first) in display order for a position. */
function displayOrder(oldestFirst: readonly Toast[], position: Position): Toast[] {
  return TOP.includes(position) ? [...oldestFirst].reverse() : [...oldestFirst];
}

/**
 * Top positions show the newest toast first, bottom positions show the oldest first. Toasts are ordered by
 * `createdAt`; toasts created in the same millisecond keep the order they have in `toasts` (oldest first).
 */
export function stackOrder(toasts: readonly Toast[], position: Position): Toast[] {
  return displayOrder([...toasts].sort((a, b) => a.createdAt - b.createdAt), position);
}

interface Timer {
  handle: unknown | null;
  startedAt: number;
  remaining: number;
}

const DEFAULT_TIMERS: Timers = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

export function createToastManager(options: ToastManagerOptions = {}): ToastManager {
  const maxToasts = options.maxToasts ?? 5;
  checkMaxToasts(maxToasts);
  const preventDuplicates = options.preventDuplicates ?? false;
  const defaultDuration = options.defaultDuration ?? 5000;
  checkDuration(defaultDuration);
  const exitDelay = options.exitDelay ?? 200;
  checkExitDelay(exitDelay);
  const timers: Timers = { ...DEFAULT_TIMERS, ...options.timers };
  let position: Position = options.position ?? "top-right";
  // Kept in creation order, oldest first, so ordering never depends on the clock or on how ids sort.
  let toasts: Toast[] = [];
  let paused = false;
  let nextId = 1;
  const running = new Map<string, Timer>();
  const removals = new Map<string, unknown>();
  const listeners = new Set<(toasts: Toast[]) => void>();
  let snapshot: Toast[] = [];
  const reportListenerError =
    options.onListenerError ??
    ((error: unknown) => {
      globalThis.setTimeout(() => {
        throw error;
      }, 0);
    });

  function notify() {
    snapshot = displayOrder(toasts, position);
    // A copy, so a subscriber that unsubscribes (or subscribes) while being notified cannot skip or repeat others.
    for (const listener of [...listeners]) {
      try {
        listener(snapshot);
      } catch (error) {
        reportListenerError(error);
      }
    }
  }

  function clearTimer(id: string) {
    const timer = running.get(id);
    if (timer?.handle !== undefined && timer?.handle !== null) timers.clearTimeout(timer.handle);
    running.delete(id);
  }

  /** Schedules the next step of a timer: the whole time left, or `MAX_DELAY` if more is left than that. */
  function arm(id: string, timer: Timer) {
    const step = Math.min(timer.remaining, MAX_DELAY);
    timer.startedAt = timers.now();
    timer.handle = timers.setTimeout(() => {
      timer.remaining -= step;
      if (timer.remaining > 0) arm(id, timer);
      else dismiss(id);
    }, step);
  }

  function startTimer(id: string, ms: number) {
    clearTimer(id);
    if (!Number.isFinite(ms) || ms <= 0) return;
    const timer: Timer = { handle: null, startedAt: timers.now(), remaining: ms };
    running.set(id, timer);
    if (!paused) arm(id, timer);
  }

  /** Drops a toast at once, with no exit delay and no notification. */
  function drop(id: string) {
    clearTimer(id);
    const pending = removals.get(id);
    if (pending !== undefined) timers.clearTimeout(pending);
    removals.delete(id);
    toasts = toasts.filter((t) => t.id !== id);
  }

  /** The next `toast-N` id that no toast in this manager is using. */
  function generateId(): string {
    let id: string;
    do id = `toast-${nextId++}`;
    while (toasts.some((t) => t.id === id));
    return id;
  }

  function remove(id: string) {
    toasts = toasts.filter((t) => t.id !== id);
    removals.delete(id);
    clearTimer(id);
    notify();
  }

  function dismiss(id: string) {
    const toast = toasts.find((t) => t.id === id);
    if (!toast || toast.dismissed) return;
    clearTimer(id);
    toasts = toasts.map((t) => (t.id === id ? { ...t, dismissed: true } : t));
    removals.set(id, timers.setTimeout(() => remove(id), exitDelay));
    notify();
  }

  function enforceMax() {
    const live = toasts.filter((t) => !t.dismissed); // creation order, oldest first
    const excess = live.length - maxToasts;
    for (let i = 0; i < excess; i++) dismiss(live[i].id);
  }

  return {
    add(input) {
      // Check before changing anything, so a refused toast leaves the list as it was.
      if (input.duration !== undefined) checkDuration(input.duration);
      const id = input.id ?? generateId();
      const existing = toasts.find((t) => t.id === id);
      if (existing && (preventDuplicates || existing.dismissed)) {
        // A duplicate replaces the earlier toast: the old one is removed now and the new one takes its place.
        // A toast that is already leaving (dismissed, in its exit delay) never blocks its id.
        drop(id);
      } else if (existing) {
        throw new Error(`toast id ${id} already exists (set preventDuplicates to replace it)`);
      }
      const duration = input.duration ?? defaultDuration;
      const toast: Toast = {
        id,
        message: input.message,
        type: input.type ?? "info",
        duration,
        pauseOnHover: input.pauseOnHover ?? true,
        createdAt: timers.now(),
        dismissed: false,
      };
      toasts = [...toasts, toast];
      startTimer(id, duration);
      enforceMax();
      notify();
      return id;
    },
    dismiss,
    dismissAll() {
      for (const t of toasts) if (!t.dismissed) dismiss(t.id);
    },
    update(id, changes) {
      if (changes.duration !== undefined) checkDuration(changes.duration);
      const toast = toasts.find((t) => t.id === id);
      if (!toast || toast.dismissed) return;
      // A field given as `undefined` is left as it was, so an update cannot blank a toast's message or duration.
      const defined = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
      toasts = toasts.map((t) => (t.id === id ? { ...t, ...defined, id: t.id, createdAt: t.createdAt, dismissed: false } : t));
      if (changes.duration !== undefined && changes.duration !== toast.duration) startTimer(id, changes.duration);
      notify();
    },
    getToasts() {
      return snapshot;
    },
    getPosition() {
      return position;
    },
    setPosition(next) {
      position = next;
      notify();
    },
    pause() {
      if (paused) return;
      paused = true;
      // pause() stops every running timer. `pauseOnHover` is a per-toast flag for the UI: the UI calls pause()
      // only when the pointer is over a toast whose flag is set.
      for (const timer of running.values()) {
        if (timer.handle !== null) timers.clearTimeout(timer.handle);
        timer.handle = null;
        // Elapsed time is kept between 0 and the time left, so a clock set backwards cannot add time to a toast.
        const elapsed = Math.min(timer.remaining, Math.max(0, timers.now() - timer.startedAt));
        timer.remaining -= elapsed;
      }
    },
    resume() {
      if (!paused) return;
      paused = false;
      for (const [id, timer] of running) arm(id, timer);
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
