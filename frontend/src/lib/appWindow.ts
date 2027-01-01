import { useEffect, useState } from "react";

/**
 * The program's window on Windows has no system title bar: localdub/window_frame.py takes it off and opens
 * the page with `?window=own`, and the page draws the bar with the three buttons. In a browser, on a Mac and
 * where that was not possible the system draws its own frame, and the page shows no window buttons.
 */
type Action = "minimize" | "maximize" | "close" | "drag" | "resize-top";

/** The part of pywebview that is used: values shared between the page and the program. */
interface Shared extends EventTarget {
  window_action?: string;
  maximized?: boolean;
}
declare global {
  interface Window {
    pywebview?: { state?: Shared };
  }
}

export const ownFrame = (): boolean => new URLSearchParams(window.location.search).get("window") === "own";

/** Runs `fn` as soon as the program has connected itself to the page; returns how to give up. */
function whenConnected(fn: (shared: Shared) => void): () => void {
  const shared = window.pywebview?.state;
  if (shared) {
    fn(shared);
    return () => undefined;
  }
  const ready = () => {
    if (window.pywebview?.state) fn(window.pywebview.state);
  };
  window.addEventListener("pywebviewready", ready, { once: true });
  return () => window.removeEventListener("pywebviewready", ready);
}

export function windowAction(action: Action): void {
  // the stamp makes every click a change of the shared value, also the second click on the same button
  whenConnected((shared) => {
    shared.window_action = `${action} ${Date.now()}`;
  });
}

/** Pressing the bar takes hold of the window, a double click maximises it, as with a system title bar. */
export function pressBar(e: { button: number; detail: number; target: EventTarget; preventDefault: () => void }): void {
  if (!ownFrame() || e.button !== 0 || (e.target as Element).closest("button, a, label, .pop, .bar-edge")) return;
  e.preventDefault(); // no text is selected on the way
  windowAction(e.detail > 1 ? "maximize" : "drag");
}

export function useMaximized(): boolean {
  const [maximized, setMaximized] = useState(false);
  useEffect(() => {
    let shared: Shared | null = null;
    const read = () => setMaximized(shared?.maximized === true);
    const giveUp = whenConnected((s) => {
      shared = s;
      s.addEventListener("change", read);
      read();
    });
    return () => {
      giveUp();
      shared?.removeEventListener("change", read);
    };
  }, []);
  return maximized;
}
