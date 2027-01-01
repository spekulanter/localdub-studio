import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, AccountsResponse, Health, Options, SegmentsResponse } from "../api";
import { putAccounts } from "../lib/accounts";
import { mkModel, mkResponse } from "../testing/models";
import { DialogueEditor } from "./DialogueEditor";
import { ModelsPanel } from "./ModelsPanel";
import { NewProject } from "./NewProject";

const claude: Account = {
  key: "claude", title: "Claude", program: "Claude Code", install_url: "https://example.org/claude",
  installed: true, signed_in: true, plan: "max", pays_per_use: false, effort: "medium",
  models: [
    { id: "@claude/opus", name: "Claude Opus 9", default: true, efforts: ["low", "medium", "high", "xhigh", "max"] },
    { id: "@claude/haiku", name: "Claude Haiku 9", default: false, efforts: ["low"] },
  ],
};
const gpt: Account = {
  key: "gpt", title: "ChatGPT", program: "Codex", install_url: "https://example.org/codex",
  installed: false, signed_in: false, plan: null, pays_per_use: false, effort: "medium", models: [],
};
const both = (over: Partial<Account> = {}): AccountsResponse => ({ enabled: true, accounts: [{ ...claude, ...over }, gpt], selected: null });

const options: Options = {
  voices: ["F1", "M1"], source_languages: { en: "English" }, target_language: "sk", default_voice: "F1",
  default_llm: "translategemma:4b", default_asr: "whisper-large-v3", asr_choices: [],
  translation_choices: [{ id: "t", title: "TranslateGemma 4B", status: "recommended", summary: "", tag: "translategemma:4b", source_langs: null, installed: true }],
  stages: [], max_upload_mb: 1, default_max_upload_mb: 4096, free_disk_mb: 100000, separation_available: false, cloud_accounts: true,
};
const health: Health = { ok: true, ollama: { reachable: false, error: "x", models: [] } };
const library = mkResponse([mkModel({ id: "t", role: "translation", group: "translation", title: "TranslateGemma 4B" })], {
  roles: [{ id: "translation", title: "Translation", description: "", required: true, selectable: true, selected_id: null }],
});

let calls: { what: string; body: unknown }[] = [];
let answers: Record<string, (body: unknown) => unknown> = {};

beforeEach(() => {
  calls = [];
  answers = { "GET /api/accounts": () => both() };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    const what = `${init?.method ?? "GET"} ${url}`;
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ what, body });
    const made = answers[what]?.(body) ?? {};
    return made instanceof Response ? made : new Response(JSON.stringify(made));
  }));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  putAccounts(null);
});
const asked = (what: string) => calls.filter((c) => c.what === what);

describe("the level of thinking on the new-dub page", () => {
  it("stands below the translator when an account translates, and is kept for that account", async () => {
    window.localStorage.setItem("localdub.accounts", "on");
    window.localStorage.setItem("localdub.newdub", JSON.stringify({ llm_model: "@claude/opus" }));
    answers["PUT /api/accounts/claude/effort"] = (b) => b;
    render(<NewProject options={options} health={health} onCreated={vi.fn()} />);
    const level = (await screen.findByLabelText("How much Claude thinks")) as HTMLSelectElement;
    expect(Array.from(level.options).map((o) => o.text)).toEqual(["low", "medium", "high", "very high", "highest"]);
    expect(level.value).toBe("medium");
    fireEvent.change(level, { target: { value: "high" } });
    expect(await screen.findByText(/Higher levels take longer/)).toBeTruthy();
    expect(level.value).toBe("high");
    expect(asked("PUT /api/accounts/claude/effort")[0]?.body).toEqual({ effort: "high" });
    fireEvent.change(screen.getByLabelText(/Translated by/), { target: { value: "translategemma:4b" } });
    expect(screen.queryByLabelText("How much Claude thinks")).toBeNull(); // the local model has no such level
  });

  it("says so when the level could not be kept", async () => {
    window.localStorage.setItem("localdub.accounts", "on");
    window.localStorage.setItem("localdub.newdub", JSON.stringify({ llm_model: "@claude/opus" }));
    answers["PUT /api/accounts/claude/effort"] = () => new Response(JSON.stringify({ detail: "no room on the disk" }), { status: 500 });
    render(<NewProject options={options} health={health} onCreated={vi.fn()} />);
    const level = (await screen.findByLabelText("How much Claude thinks")) as HTMLSelectElement;
    fireEvent.change(level, { target: { value: "high" } });
    expect((await screen.findByText("no room on the disk")).getAttribute("role")).toBe("alert");
    expect(level.value).toBe("medium");
  });
});

describe("the accounts on the AI models page", () => {
  const open = (onChanged = vi.fn()) => render(<ModelsPanel data={library} onChanged={onChanged} cloudAccounts />);

  it("asks nobody until the user wants it, and then says what is sent", async () => {
    open();
    expect(asked("GET /api/accounts")).toHaveLength(0);
    expect(screen.getByText(/Only the text of the dialogue is sent to Anthropic or OpenAI/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Use my Claude or ChatGPT account" }));
    const card = await screen.findByTestId("account-claude");
    expect(within(card).getByText(/✓ signed in/)).toBeTruthy();
    const other = screen.getByTestId("account-gpt");
    expect(within(other).getByRole("link", { name: "How to install Codex" }).getAttribute("href")).toBe("https://example.org/codex");
    expect(within(other).queryByRole("button")).toBeNull();
  });

  it("is not there when the server has it switched off", () => {
    render(<ModelsPanel data={library} onChanged={vi.fn()} />);
    expect(screen.queryByText("Claude and ChatGPT accounts")).toBeNull();
  });

  it("chooses a model for new dubs and goes back to the local one", async () => {
    answers["PUT /api/accounts/selected"] = (b) => ({ selected: (b as { model: string | null }).model });
    const onChanged = vi.fn();
    open(onChanged);
    fireEvent.click(screen.getByRole("button", { name: "Use my Claude or ChatGPT account" }));
    const card = await screen.findByTestId("account-claude");
    fireEvent.change(within(card).getByLabelText("Claude model"), { target: { value: "@claude/haiku" } });
    fireEvent.click(within(card).getByRole("button", { name: "Use for new dubs" }));
    await within(card).findByText("In use for new dubs");
    expect(asked("PUT /api/accounts/selected")[0]?.body).toEqual({ model: "@claude/haiku" });
    fireEvent.click(within(card).getByRole("button", { name: "Back to the local model" }));
    await waitFor(() => expect(within(card).queryByText("In use for new dubs")).toBeNull());
    expect(onChanged).toHaveBeenCalledTimes(2);
  });

  it("offers the levels of thinking the chosen model has, medium at first, and remembers another one", async () => {
    answers["PUT /api/accounts/claude/effort"] = (b) => b;
    open();
    fireEvent.click(screen.getByRole("button", { name: "Use my Claude or ChatGPT account" }));
    const card = await screen.findByTestId("account-claude");
    const level = within(card).getByLabelText("How much Claude thinks") as HTMLSelectElement;
    expect(level.value).toBe("medium");
    expect(level.options).toHaveLength(5);
    expect(within(card).queryByText(/Higher levels take longer/)).toBeNull();
    fireEvent.change(level, { target: { value: "high" } });
    expect(await within(card).findByText(/Higher levels take longer and use more of your plan/)).toBeTruthy();
    expect(level.value).toBe("high");
    expect(asked("PUT /api/accounts/claude/effort")[0]?.body).toEqual({ effort: "high" });
    fireEvent.change(within(card).getByLabelText("Claude model"), { target: { value: "@claude/haiku" } });
    expect(Array.from(level.options).map((o) => o.text)).toEqual(["Thinking: low"]); // all this one has
    expect(level.value).toBe("low");
  });

  it("notices by itself that the sign-in is finished", async () => {
    let done = false;
    answers["GET /api/accounts"] = () => (done ? both() : both({ signed_in: false, plan: null, models: [] }));
    answers["GET /api/accounts/claude?refresh=true"] = () => (done ? claude : { ...claude, signed_in: false });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Use my Claude or ChatGPT account" }));
    const button = await screen.findByRole("button", { name: "Sign in to Claude" });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(button);
    expect(await screen.findByText(/Finish the sign-in in the window of Claude Code/)).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(3100));
    done = true;
    await act(() => vi.advanceTimersByTimeAsync(3100));
    expect(await screen.findByText(/✓ signed in/)).toBeTruthy();
    expect(asked("POST /api/accounts/claude/sign-in")).toHaveLength(1);
  });

  it("warns when every request costs money", async () => {
    answers["GET /api/accounts"] = () => both({ pays_per_use: true });
    open();
    fireEvent.click(screen.getByRole("button", { name: "Use my Claude or ChatGPT account" }));
    expect(await screen.findByText(/every translation costs money/)).toBeTruthy();
  });
});

describe("the form with a cloud model", () => {
  const file = new File([new Uint8Array(10)], "a.mp4", { type: "video/mp4" });

  it("says what leaves the computer and needs no Ollama", async () => {
    render(<NewProject options={{ ...options, default_llm: "@claude/opus" }} health={health} onCreated={vi.fn()} modelsMissing modelsMissingForCloud={false} />);
    expect(await screen.findByText(/Claude Opus 9 translates this dub: the text of the dialogue is sent to Anthropic/)).toBeTruthy();
    expect(screen.queryByText(/translation and the Slovak voice all run on this computer/)).toBeNull();
    fireEvent.change(screen.getByLabelText("Video file"), { target: { files: [file] } });
    expect((screen.getByRole("button", { name: "Start dubbing" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("does not start the programs for somebody who translates locally", () => {
    render(<NewProject options={options} health={health} onCreated={vi.fn()} />);
    fireEvent(document.querySelector("details")!, new Event("toggle"));
    expect(asked("GET /api/accounts")).toHaveLength(0);
    expect(screen.getByText(/all run on this computer/)).toBeTruthy();
  });

  it("follows the model chosen for new dubs, whatever it remembered", () => {
    window.localStorage.setItem("localdub.newdub", JSON.stringify({ llm_model: "translategemma:4b" }));
    const { rerender } = render(<NewProject options={options} health={health} onCreated={vi.fn()} />);
    rerender(<NewProject options={{ ...options, default_llm: "@gpt/gpt-9" }} health={health} onCreated={vi.fn()} />);
    expect(screen.getByText(/the text of the dialogue is sent to OpenAI/)).toBeTruthy();
  });

  it("forgets a cloud model when the feature was switched off", () => {
    window.localStorage.setItem("localdub.newdub", JSON.stringify({ llm_model: "@claude/opus" }));
    render(<NewProject options={{ ...options, cloud_accounts: false }} health={health} onCreated={vi.fn()} />);
    expect(screen.queryByText(/is sent to/)).toBeNull();
  });

  it("goes back to the local model when the feature is switched off while the form is open", () => {
    window.localStorage.setItem("localdub.newdub", JSON.stringify({ llm_model: "@claude/opus" }));
    const { rerender } = render(<NewProject options={options} health={health} onCreated={vi.fn()} />);
    expect(screen.getByText(/the text of the dialogue is sent to Anthropic/)).toBeTruthy();
    rerender(<NewProject options={{ ...options, cloud_accounts: false }} health={health} onCreated={vi.fn()} />);
    expect(screen.queryByText(/is sent to/)).toBeNull();
    expect((screen.getByRole("combobox", { name: /Translated by/ }) as HTMLSelectElement).value).toBe("translategemma:4b");
  });
});

describe("wording suggestions in the editor", () => {
  const data: SegmentsResponse = {
    stage: "tts", edits_pending: false, speaker_voices: {}, speaker_defaults: {}, speaker_gender_estimate: {},
    segments: [{
      id: 1, start: 0, end: 2, source_text: "Hello world", translated_text: "Ahoj svet", fit_status: "overflow", speaker_id: "S1", voice_id: null,
      effective_voice: "F1", review_status: "pending", edited: false, stale_edit: false, has_audio: false, placed_start: 0, audio_duration: 1,
    }],
  };
  const open = (llmModel: string, over: Partial<SegmentsResponse> = {}) =>
    render(<DialogueEditor projectId={1} data={{ ...data, ...over }} options={options} llmModel={llmModel} editable renderVersion={0} onChange={vi.fn()} onRerender={vi.fn()} busy={false} />);

  it("puts a suggestion into the line but saves nothing by itself", async () => {
    answers["POST /api/projects/1/segments/1/suggest"] = () => ({ options: ["Čaute", "Zdravím svet"] });
    open("@claude/opus");
    fireEvent.click(await screen.findByRole("button", { name: "Shorter" }));
    fireEvent.click(await screen.findByRole("button", { name: /Čaute/ }));
    expect((screen.getByLabelText("Slovak text for line 1") as HTMLTextAreaElement).value).toBe("Čaute");
    expect(asked("POST /api/projects/1/segments/1/suggest")[0]?.body).toEqual({ model: "@claude/opus", text: "Ahoj svet", kind: "shorter" });
    expect(calls.filter((c) => c.what.startsWith("PATCH"))).toHaveLength(0);
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("is off for a local dub until somebody is chosen", async () => {
    open("translategemma:4b");
    expect(screen.queryByRole("button", { name: "Better" })).toBeNull();
    expect(asked("GET /api/accounts")).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: /Let Claude or ChatGPT suggest/ }));
    await screen.findByRole("option", { name: "Claude Haiku 9" });
    fireEvent.change(screen.getByLabelText("Wording suggestions from"), { target: { value: "@claude/haiku" } });
    expect(screen.getByRole("button", { name: "Better" })).toBeTruthy();
  });

  it("shows why there is no suggestion", async () => {
    answers["POST /api/projects/1/segments/1/suggest"] = () => new Response(JSON.stringify({ detail: "The limit is used up." }), { status: 502 });
    open("@claude/opus");
    fireEvent.click(screen.getByRole("button", { name: "Better" }));
    expect(await screen.findByText("The limit is used up.")).toBeTruthy();
  });

  it("tells about a damaged file of edits", () => {
    open("m", { edits_set_aside: ["edits.unreadable-1.json"] });
    expect(screen.getByText(/kept as edits\.unreadable-1\.json/)).toBeTruthy();
  });
});
