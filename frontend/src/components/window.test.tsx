import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import type { ModelsResponse, SegmentRow, UpdateInfo } from "../api";
import { I18nProvider } from "../i18n";
import { captionAt, Player } from "./Player";
import { TitleBar } from "./TitleBar";

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});
afterEach(() => {
  cleanup();
  delete window.pywebview;
  delete document.documentElement.dataset.theme;
  vi.unstubAllGlobals();
});

describe("the bar at the top of the window", () => {
  const open = (over: Partial<Parameters<typeof TitleBar>[0]> = {}) =>
    render(
      <I18nProvider initial="en">
        <TitleBar version="1.2.3" checkUpdates onCheckUpdates={vi.fn()} onLookNow={vi.fn()} onOpenModelsFolder={vi.fn()} {...over} />
      </I18nProvider>,
    );

  it("switches the language and the theme with one click each, and remembers both", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: "Switch to the dark theme" }));
    expect(document.documentElement.dataset.theme).toBe("dark");
    expect(window.localStorage.getItem("localdub.theme")).toBe("dark");
    fireEvent.click(screen.getByRole("button", { name: "Language: switch to Slovenčina" }));
    expect(screen.getByRole("button", { name: "Prepnúť na svetlý vzhľad" })).toBeTruthy();
    expect(window.localStorage.getItem("localdub.lang")).toBe("sk");
  });

  it("keeps the rest in one place, and closes it with Escape", () => {
    const onCheckUpdates = vi.fn();
    open({ onCheckUpdates });
    expect(screen.queryByRole("group", { name: "App settings" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "App settings" }));
    const menu = within(screen.getByRole("group", { name: "App settings" }));
    fireEvent.click(menu.getByRole("switch", { name: /Look for new versions/ }));
    expect(onCheckUpdates).toHaveBeenCalledWith(false);
    expect((menu.getByRole("switch", { name: /Follow the system theme/ }) as HTMLInputElement).checked).toBe(true);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("group", { name: "App settings" })).toBeNull();
  });

  it("looks for a new version of the program on request and says what came of it", async () => {
    const answer = (over: Partial<UpdateInfo>): UpdateInfo => ({
      current: "1.2.3", available: false, version: null, notes: null, page: null, asset: null, size: null, error: null,
      download: { status: "idle", done: 0, total: 0, error: null }, ...over,
    });
    const onLookNow = vi.fn<() => Promise<UpdateInfo>>();
    open({ onLookNow });
    fireEvent.click(screen.getByRole("button", { name: "App settings" }));
    const look = () => fireEvent.click(screen.getByRole("button", { name: /Look for a new version now/ }));
    onLookNow.mockResolvedValueOnce(answer({}));
    look();
    expect(await screen.findByText("You have the newest version (1.2.3).")).toBeTruthy();
    onLookNow.mockResolvedValueOnce(answer({ error: "Could not ask GitHub: offline" }));
    look();
    expect((await screen.findByText("GitHub could not be asked. Are you online?")).title).toContain("offline");
    onLookNow.mockResolvedValueOnce(answer({ available: true, version: "1.3.0" }));
    look();
    await waitFor(() => expect(screen.queryByRole("group", { name: "App settings" })).toBeNull()); // the offer is on the page
  });

  it("keeps the accounts behind a switch, and leads to them once it is on", () => {
    const onAccounts = vi.fn();
    const onOpenModels = vi.fn();
    const first = open({ accounts: false, onAccounts, onOpenModels });
    fireEvent.click(screen.getByRole("button", { name: "App settings" }));
    expect(screen.queryByRole("button", { name: "Sign in and choose a model" })).toBeNull();
    const off = screen.getByRole("switch", { name: /Claude and ChatGPT accounts/ }) as HTMLInputElement;
    expect(off.checked).toBe(false);
    fireEvent.click(off);
    expect(onAccounts).toHaveBeenCalledWith(true);
    first.unmount();
    open({ accounts: true, onAccounts, onOpenModels });
    fireEvent.click(screen.getByRole("button", { name: "App settings" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign in and choose a model" }));
    expect(onOpenModels).toHaveBeenCalled();
    expect(screen.queryByRole("group", { name: "App settings" })).toBeNull();
  });

  it("has window buttons only in a window without a system frame", () => {
    open();
    expect(screen.queryByRole("button", { name: "Close the window" })).toBeNull();
  });

  it("tells the program what to do with the window, every click anew", () => {
    window.history.replaceState(null, "", "/?window=own");
    const state = new EventTarget() as EventTarget & { window_action?: string; maximized?: boolean };
    window.pywebview = { state };
    const now = vi.spyOn(Date, "now").mockReturnValue(1);
    open();
    fireEvent.click(screen.getByRole("button", { name: "Minimise" }));
    expect(state.window_action).toBe("minimize 1");
    now.mockReturnValue(2);
    fireEvent.click(screen.getByRole("button", { name: "Minimise" }));
    expect(state.window_action).toBe("minimize 2");
    act(() => {
      state.maximized = true;
      state.dispatchEvent(new Event("change"));
    });
    fireEvent.click(screen.getByRole("button", { name: "Restore the window" }));
    expect(state.window_action).toBe("maximize 2");
    now.mockRestore();
  });
});

describe("the state under AI models", () => {
  it("claims nothing before the list of models is here, and then says what is missing", async () => {
    let answer: (r: Response) => void = () => undefined;
    const reply = (x: unknown) => new Response(JSON.stringify(x));
    window.localStorage.setItem("localdub.updates", "off"); // the search for a new version has tests of its own
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const path = url.split("?")[0];
      if (path === "/api/models") return new Promise<Response>((r) => (answer = r));
      if (path === "/api/projects") return reply([]);
      if (path === "/api/health") return reply({ ok: true, ollama: { reachable: true, error: null, models: [] } });
      if (path === "/api/options") {
        return reply({
          voices: ["F1"], source_languages: { en: "English" }, target_language: "sk", default_voice: "F1", default_llm: "m", default_asr: "a",
          asr_choices: [], translation_choices: [], stages: [], max_upload_mb: 1, default_max_upload_mb: 1, free_disk_mb: 1, separation_available: false,
        });
      }
      return reply({});
    }));
    render(<I18nProvider initial="en"><App /></I18nProvider>);
    await screen.findByRole("heading", { name: "New dub" });
    const line = () => screen.getByRole("button", { name: /AI models/ }).textContent;
    await act(async () => new Promise((r) => setTimeout(r, 30)));
    expect(line()).toContain("Loading…");
    const models: ModelsResponse = { models: [], required_missing: ["whisper-large-v3"], busy: false };
    await act(async () => answer(reply(models)));
    expect(line()).toContain("download needed");
  });
});

describe("taking hold of the window by the bar", () => {
  const open = () => {
    const state = new EventTarget() as EventTarget & { window_action?: string };
    window.pywebview = { state };
    render(
      <I18nProvider initial="en">
        <TitleBar version="1.2.3" checkUpdates onCheckUpdates={vi.fn()} onLookNow={vi.fn()} onOpenModelsFolder={vi.fn()} />
      </I18nProvider>,
    );
    return () => state.window_action?.split(" ")[0];
  };

  it("moves it, and a double click maximises it, but the buttons stay buttons", () => {
    window.history.replaceState(null, "", "/?window=own");
    const asked = open();
    fireEvent.mouseDown(screen.getByRole("button", { name: "App settings" }), { button: 0, detail: 1 });
    fireEvent.mouseDown(screen.getByText("LocalDub"), { button: 2, detail: 1 });
    expect(asked()).toBeUndefined();
    fireEvent.mouseDown(screen.getByText("LocalDub"), { button: 0, detail: 1 });
    expect(asked()).toBe("drag");
    fireEvent.mouseDown(screen.getByRole("banner"), { button: 0, detail: 2 });
    expect(asked()).toBe("maximize");
  });

  it("does nothing in a browser", () => {
    const asked = open();
    fireEvent.mouseDown(screen.getByRole("banner"), { button: 0, detail: 1 });
    expect(asked()).toBeUndefined();
  });
});

const line = (over: Partial<SegmentRow>): SegmentRow => ({
  id: 1, start: 1, end: 3, source_text: "Hello", translated_text: "Ahoj", fit_status: "ok", speaker_id: "S1", voice_id: null,
  effective_voice: "F1", review_status: "pending", edited: false, stale_edit: false, has_audio: true, placed_start: 1.5, audio_duration: 2, ...over,
});

describe("the player", () => {
  it("shows the line that is being spoken, in the language of the version", () => {
    const lines = [line({}), line({ id: 2, start: 4, end: 5, source_text: "Bye", translated_text: "Zbohom", placed_start: 4, audio_duration: 1 })];
    expect(captionAt(lines, 1.2, "original")).toBe("Hello");
    expect(captionAt(lines, 1.2, "dub")).toBe(""); // the dub starts a little later
    expect(captionAt(lines, 3.3, "dub")).toBe("Ahoj"); // and speaks a little longer
    expect(captionAt(lines, 3.3, "original")).toBe("");
    expect(captionAt(lines, 4.5, "dub")).toBe("Zbohom");
  });

  it("compares the two versions at the same place, and remembers hidden subtitles", () => {
    const onVersion = vi.fn();
    let video: HTMLVideoElement | null = null;
    const show = (version: "dub" | "original") => (
      <Player src={`/${version}.mp4`} version={version} onVersion={onVersion} video={video} setVideo={(v) => { video = v ?? video; }} clock={{ time: 2, playing: false }} duration={10} segments={[line({})]} />
    );
    const { rerender } = render(show("dub"));
    rerender(show("dub")); // now with the element
    expect(screen.getByText("Ahoj")).toBeTruthy();
    video!.currentTime = 2;
    fireEvent.click(screen.getByRole("button", { name: "Original" }));
    expect(onVersion).toHaveBeenCalledWith("original");
    rerender(show("original"));
    const next = screen.getByLabelText("Video") as HTMLVideoElement;
    fireEvent.loadedMetadata(next);
    expect(next.currentTime).toBe(2);
    fireEvent.click(screen.getByRole("button", { name: "Subtitles in the picture" }));
    expect(screen.queryByText("Hello")).toBeNull();
    expect(window.localStorage.getItem("localdub.captions")).toBe("off");
  });
});
