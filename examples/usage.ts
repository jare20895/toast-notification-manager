// Synthetic usage without a framework: the manager holds state, and a few lines draw it.
import { createToastManager } from "../src/index.js";

const toasts = createToastManager({ position: "bottom-right", maxToasts: 3, preventDuplicates: true, defaultDuration: 4000 });

toasts.subscribe((list) => {
  // Draw however you like. Here, a plain text list.
  console.log(list.map((t) => `${t.type}: ${t.message}${t.dismissed ? " (leaving)" : ""}`).join("\n"));
});

toasts.add({ id: "saved", message: "Changes saved", type: "success" });
toasts.add({ message: "Uploading…", duration: 0 });
