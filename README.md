# toast-notification-manager

`toast-notification-manager` keeps the state of toast notifications: adding, dismissing, updating, auto-dismiss with pause and resume, a maximum number of visible toasts, duplicate handling, and stacking order by position. It draws nothing. Your UI reads the list and renders it. The core works in any framework, and a small React hook is included.

## Safe Public Boundary

State only: no DOM, no network, no storage. Nothing leaves the page.

## Install

This project is distributed as source on GitHub and is not published to npm. Build a tarball and install it into your application:

```bash
git clone https://github.com/jare20895/toast-notification-manager
cd toast-notification-manager
npm ci
npm run build
npm pack
npm install /absolute/path/to/toast-notification-manager/toast-notification-manager-0.1.0.tgz
```

The core has no dependencies. The React hook needs React 18 or later (an optional peer).

## Usage

```ts
import { createToastManager } from "toast-notification-manager";

const toasts = createToastManager({
  position: "bottom-right",
  maxToasts: 3,
  preventDuplicates: true,
  defaultDuration: 4000,
});

toasts.subscribe((list) => render(list));          // list is in display order
toasts.add({ id: "saved", message: "Saved", type: "success" });
toasts.add({ message: "Uploading…", duration: 0 }); // 0 means it stays until dismissed
```

React:

```tsx
import { createToastManager, type ToastManager } from "toast-notification-manager";
import { useToasts } from "toast-notification-manager/react";

const manager: ToastManager = createToastManager();

function Toaster() {
  const list = useToasts(manager);
  return <ul>{list.map((t) => <li key={t.id}>{t.message}</li>)}</ul>;
}
```

`examples/usage.ts` is the framework-free version.

## API

| Method | Purpose |
| --- | --- |
| `add(input)` | Adds a toast and returns its id. `id`, `message`, `type` (`info`, `success`, `warning`, `error`), `duration`, `pauseOnHover`. Without an `id`, it uses the next `toast-N` that no toast in this manager is using. |
| `dismiss(id)` | Starts the exit: `dismissed` becomes `true`, and the toast is removed after `exitDelay`. |
| `dismissAll()` | Dismisses every live toast. |
| `update(id, changes)` | Changes a toast's fields. A changed `duration` restarts its timer. A field given as `undefined` is left as it was. |
| `getToasts()` | The list, in display order. The same array until the next change. |
| `pause()` / `resume()` | Stops and restarts every auto-dismiss timer, keeping the time left. |
| `setPosition(p)` / `getPosition()` | Changes the position, and with it the stacking order. |
| `subscribe(fn)` | Calls `fn` with the list after each change. Returns an unsubscribe function. |

Options: `maxToasts` (5; a whole number of at least 1, or `Infinity` for no limit), `preventDuplicates` (false), `position` (`top-right`), `defaultDuration` (5000 ms), `exitDelay` (200 ms; 0 or more), `onListenerError` (called with the error when a subscriber throws), and `timers` (for tests: `now`, `setTimeout`, and `clearTimeout`).

## Behaviour

- **Bad input.** A `duration` (or `defaultDuration`) that is negative, `NaN`, or not a number throws a `RangeError` before anything changes; 0 and `Infinity` mean "never auto-dismiss". `createToastManager` also throws a `RangeError` for a `maxToasts` that is not a whole number of at least 1 (or `Infinity`), and for an `exitDelay` that is negative, `NaN`, or `Infinity`.
- **Listeners that throw.** One subscriber that throws cannot stop the others or break `add`/`dismiss`: the error is passed to `onListenerError` if you set it, and otherwise re-thrown on the next tick so it still reaches your error reporting.
- **Duration.** A toast with `duration` 0 or `Infinity` never auto-dismisses. A toast without a duration uses `defaultDuration`. Durations longer than `setTimeout`'s limit (2^31 - 1 ms, about 24.8 days) are waited out in steps instead of firing at once.
- **Pause on hover.** `pauseOnHover` (default `true`) is a flag for your UI. The manager does not watch the pointer. When the pointer enters a toast whose flag is set, call `pause()`; call `resume()` when it leaves. `pause()` affects all toasts.
- **Maximum.** Adding past `maxToasts` dismisses the oldest live toasts first.
- **Duplicates.** With `preventDuplicates`, adding an existing id removes the old toast and adds the new one. Without it, the add throws, unless the old toast is already dismissed: a toast in its exit delay never blocks its id, and is replaced at once.
- **Stacking.** Top positions list the newest toast first, and bottom positions list the oldest first. "Newest" means added last, so toasts added in the same millisecond keep the order they were added in, whatever their ids.

## Non-goals

- Rendering, animation, or styling. Those belong to your UI.
- Persisting toasts across page loads.
- Positioning on screen. The position is a value the UI interprets.

## Development

```bash
npm install
npm test
npm run build
npm run lint
```

See [validation.md](validation.md) for the executed evidence, [issues.md](issues.md) for known defects, and [backlog.md](backlog.md) for planned work.
