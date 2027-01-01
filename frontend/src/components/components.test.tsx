import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Health, Job, ModelInfo, Options, SegmentRow, SegmentsResponse } from "../api";
import { mkModel, mkResponse } from "../testing/models";
import { ModelsPanel } from "./ModelsPanel";
import { InstallNotice } from "./InstallNotice";

const INTRO = (size: string) => `This needs an extra download of about ${size} (PyTorch).`;
import { NewProject } from "./NewProject";
import { ProgressPanel, remainingText } from "./ProgressPanel";
import { DialogueEditor } from "./DialogueEditor";

afterEach(cleanup);

const options: Options = {
  voices: ["F1", "M1"],
  source_languages: { en: "English", auto: "Auto-detect" },
  target_language: "sk",
  default_voice: "F1",
  default_llm: "translategemma:4b",
  default_asr: "whisper-large-v3",
  asr_choices: [
    { id: "whisper-large-v3", title: "Whisper large-v3", status: "recommended", summary: "", tag: null, source_langs: null, installed: true },
    { id: "parakeet-tdt-0.6b-v3", title: "NVIDIA Parakeet", status: "experimental", summary: "", tag: null, source_langs: ["en"], installed: false },
  ],
  translation_choices: [
    { id: "translategemma-4b", title: "TranslateGemma 4B", status: "recommended", summary: "", tag: "translategemma:4b", source_langs: null, installed: true },
    { id: "translategemma-12b", title: "TranslateGemma 12B", status: "available", summary: "", tag: "translategemma:12b", source_langs: null, installed: false },
  ],
  stages: ["probe", "extract", "asr", "translate", "tts", "assemble", "export"],
  max_upload_mb: 1, default_max_upload_mb: 4096, free_disk_mb: 100000,
  separation_available: false,
};
const health: Health = { ok: true, ollama: { reachable: true, error: null, models: ["translategemma:4b", "qwen3:8b"] } };

const job = (over: Partial<Job>): Job => ({
  id: 7, project_id: 1, status: "running", stage: "tts", message: "3/10", progress: 0.5, error: null,
  from_stage: null, attempts: 1, created_at: 0, started_at: 0, finished_at: null, ...over,
});

describe("NewProject", () => {
  it("keeps the submit button disabled until a file is chosen, and rejects oversized files", () => {
    render(<NewProject options={options} health={health} onCreated={vi.fn()} />);
    const submit = screen.getByRole("button", { name: "Start dubbing" });
    expect((submit as HTMLButtonElement).disabled).toBe(true);

    const input = screen.getByLabelText("Video file");
    const small = new File([new Uint8Array(10)], "malý klip ✓.mp4", { type: "video/mp4" });
    fireEvent.change(input, { target: { files: [small] } });
    expect(screen.getByText("malý klip ✓.mp4")).toBeTruthy();
    expect((submit as HTMLButtonElement).disabled).toBe(false);

    const big = new File([new Uint8Array(2 * 1024 * 1024)], "big.mp4", { type: "video/mp4" });
    fireEvent.change(input, { target: { files: [big] } });
    expect(screen.getByText(/larger than 1 MB/)).toBeTruthy();
    expect((submit as HTMLButtonElement).disabled).toBe(true);
  });

  it("calls a model downloaded since the window opened ready, even if Ollama's list is older", () => {
    const fresh: Options = {
      ...options,
      translation_choices: options.translation_choices.map((c) => (c.id === "translategemma-12b" ? { ...c, installed: true } : c)),
    };
    render(<NewProject options={fresh} health={health} onCreated={vi.fn()} />); // health still lacks 12b
    const labels = Array.from(document.querySelectorAll("option")).map((o) => o.textContent ?? "");
    expect(labels).toContain("TranslateGemma 12B");
    expect(labels.some((l) => l.startsWith("TranslateGemma 12B") && l.includes("not downloaded"))).toBe(false);
  });

  it("says at the choice itself that muting takes the music too", () => {
    render(<NewProject options={options} health={health} onCreated={vi.fn()} />);
    expect((screen.getByLabelText(/Dub only.*Music and effects go silent too/) as HTMLInputElement).type).toBe("radio");
  });

  it("takes videos dropped on the window, and lets go of them again", () => {
    const { rerender } = render(<NewProject options={options} health={health} onCreated={vi.fn()} dropped={null} />);
    const submit = screen.getByRole("button", { name: "Start dubbing" }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    rerender(<NewProject options={options} health={health} onCreated={vi.fn()} dropped={[new File([new Uint8Array(5)], "pustené.mp4")]} />);
    expect(screen.getByText("pustené.mp4")).toBeTruthy();
    expect(submit.disabled).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Take the files away" }));
    expect(screen.queryByText("pustené.mp4")).toBeNull();
    expect(submit.disabled).toBe(true);
  });

  it("offers to start Ollama when a local model needs it", async () => {
    const asked: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      asked.push(`${init?.method ?? "GET"} ${url.split("?")[0]}`);
      return new Response(JSON.stringify({ models: [], required_missing: [], busy: false }));
    }));
    const onHealthChanged = vi.fn();
    const down: Health = { ok: true, ollama: { reachable: false, error: "x", models: [], installed: true } };
    render(<NewProject options={options} health={down} onCreated={vi.fn()} onHealthChanged={onHealthChanged} />);
    fireEvent.click(screen.getByRole("button", { name: "Start Ollama" }));
    await waitFor(() => expect(onHealthChanged).toHaveBeenCalledOnce());
    expect(asked.filter((a) => a.startsWith("POST"))).toEqual(["POST /api/ollama/start"]);
    vi.unstubAllGlobals();
  });
});

describe("NewProject batch", () => {
  it("lists several chosen videos and uploads them one after another", async () => {
    const posted: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      posted.push(((init?.body as FormData).get("file") as File).name);
      return new Response(JSON.stringify({ id: posted.length, name: "x" }), { status: 201 });
    }));
    const onCreated = vi.fn();
    render(<NewProject options={options} health={health} onCreated={onCreated} />);
    const a = new File([new Uint8Array(5)], "a.mp4", { type: "video/mp4" });
    const b = new File([new Uint8Array(5)], "b ľ.mp4", { type: "video/mp4" });
    fireEvent.change(screen.getByLabelText("Video file"), { target: { files: [a, b] } });
    expect(screen.getByText(/dubbed one after another/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /dub 2 videos/i }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect(posted).toEqual(["a.mp4", "b ľ.mp4"]);
    vi.unstubAllGlobals();
  });
});

describe("ProgressPanel", () => {
  it("shows percent, stage and a pause button while running", () => {
    const onCancel = vi.fn();
    render(<ProgressPanel job={job({})} onCancel={onCancel} onRetry={vi.fn()} busy={false} />);
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("50");
    expect(screen.getByRole("heading", { name: /Generating Slovak voice/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it("shows the remaining time, rounded, and counts it down", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(1_000_000_000));
    const now = Date.now() / 1000;
    render(<ProgressPanel job={job({ eta_end: now + 25 * 60 + 40 })} onCancel={vi.fn()} onRetry={vi.fn()} busy={false} />);
    expect(screen.getByText("about 25 min left")).toBeTruthy(); // 5-minute steps above 20 min
    act(() => vi.advanceTimersByTime(10 * 60 * 1000));
    expect(screen.getByText("about 16 min left")).toBeTruthy(); // a minute at a time below
    vi.useRealTimers();
  });

  it("words long, short and overdue estimates", () => {
    const t = (s: string, v?: Record<string, string | number>) =>
      s.replace(/\{(\w+)\}/g, (_, k: string) => String(v?.[k] ?? ""));
    expect(remainingText(3 * 3600 + 7 * 60, t as never)).toBe("about 3 h 5 min left");
    expect(remainingText(2 * 3600 + 60, t as never)).toBe("about 2 h left");
    expect(remainingText(40, t as never)).toBe("less than a minute left");
    expect(remainingText(-5, t as never)).toBe("taking a little longer than estimated");
  });

  it("shows no estimate for a job that is not running", () => {
    render(<ProgressPanel job={job({ status: "queued", eta_end: Date.now() / 1000 + 600 })} onCancel={vi.fn()} onRetry={vi.fn()} busy={false} />);
    expect(screen.queryByText(/left/)).toBeNull();
  });

  it("calls a stopped job paused and offers to resume it", () => {
    const onRetry = vi.fn();
    render(<ProgressPanel job={job({ status: "cancelled" })} onCancel={vi.fn()} onRetry={onRetry} busy={false} />);
    expect(screen.getByRole("heading", { name: "Paused" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Resume" }));
    expect(onRetry).toHaveBeenCalledOnce();
  });

  it("shows the error and offers a retry after a failure", () => {
    const onRetry = vi.fn();
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ lines: ["boom line"] }))));
    render(<ProgressPanel job={job({ status: "failed", error: "[translate] Ollama is not running" })} onCancel={vi.fn()} onRetry={onRetry} busy={false} />);
    expect(screen.getByRole("alert").textContent).toContain("Ollama is not running");
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(onRetry).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });
});

const segment = (over: Partial<SegmentRow>): SegmentRow => ({
  id: 1, start: 0, end: 2, source_text: "Hello", translated_text: "Ahoj", fit_status: "ok", speaker_id: "S1",
  voice_id: null, effective_voice: "F1", review_status: "pending", edited: false, stale_edit: false, has_audio: false, placed_start: null, audio_duration: null, ...over,
});
const data = (segments: SegmentRow[], pending = false): SegmentsResponse => ({
  stage: "segments", segments, edits_pending: pending, speaker_voices: {}, speaker_defaults: { S1: "F1", S2: "M1" }, speaker_gender_estimate: {},
});

describe("DialogueEditor", () => {
  const renderEditor = (d: SegmentsResponse | null, editable = true, onRerender = vi.fn()) =>
    render(<DialogueEditor projectId={1} data={d} options={options} editable={editable} renderVersion={0} onChange={vi.fn()} onRerender={onRerender} busy={false} />);

  it("renders rows with timing chips and counts tight and edited lines", () => {
    renderEditor(data([segment({}), segment({ id: 2, translated_text: "Dovidenia", fit_status: "overflow", edited: true })]));
    expect(screen.getByDisplayValue("Ahoj")).toBeTruthy();
    expect(screen.getByText("too long")).toBeTruthy();
    expect(screen.getByText(/1 where timing is tight/)).toBeTruthy();
    expect(screen.getByText(/1 edited by you/)).toBeTruthy();
  });

  it("enables Save only for a changed line and sends the edit", async () => {
    const patch = vi.fn().mockResolvedValue(segment({}));
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      patch(url, init?.body);
      return new Response(JSON.stringify(segment({})));
    }));
    renderEditor(data([segment({})]));
    expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
    fireEvent.change(screen.getByLabelText("Slovak text for line 1"), { target: { value: "Čau svet" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patch).toHaveBeenCalled());
    const [url, body] = patch.mock.calls[0] as [string, string];
    expect(url).toBe("/api/projects/1/segments/1");
    expect(JSON.parse(body)).toMatchObject({ translated_text: "Čau svet", voice_id: null, start: 0, end: 2 });
    vi.unstubAllGlobals();
  });

  it("keeps what was typed in a line while another one is open", () => {
    renderEditor(data([segment({}), segment({ id: 2, start: 2, end: 4, translated_text: "Dovidenia" })]));
    fireEvent.change(screen.getByLabelText("Slovak text for line 1"), { target: { value: "Čau svet" } });
    fireEvent.click(screen.getByRole("button", { name: /Dovidenia/ }));
    expect(screen.queryByLabelText("Slovak text for line 1")).toBeNull(); // one open line at a time
    expect(screen.getByLabelText("Slovak text for line 2")).toBeTruthy();
    expect(screen.getByText("not saved yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Čau svet/ }));
    expect((screen.getByLabelText("Slovak text for line 1") as HTMLTextAreaElement).value).toBe("Čau svet");
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("says by how much a line is too long", () => {
    renderEditor(data([segment({ fit_status: "overflow", has_audio: true, placed_start: 0, audio_duration: 2.8 })]));
    expect(screen.getByText("0.8 s longer than the original")).toBeTruthy();
  });

  it("offers re-render only when edits are pending", () => {
    const onRerender = vi.fn();
    const { rerender } = renderEditor(data([segment({})], false), true, onRerender);
    expect(screen.queryByRole("button", { name: /re-render/i })).toBeNull();
    rerender(<DialogueEditor projectId={1} data={data([segment({})], true)} options={options} editable renderVersion={0} onChange={vi.fn()} onRerender={onRerender} busy={false} />);
    fireEvent.click(screen.getByRole("button", { name: /re-render changed lines/i }));
    expect(onRerender).toHaveBeenCalledOnce();
  });

  it("locks editing while a job runs and shows speaker voices for multiple speakers", () => {
    renderEditor(data([segment({}), segment({ id: 2, speaker_id: "S2" })]), false);
    expect((screen.getByLabelText("Slovak text for line 1") as HTMLTextAreaElement).disabled).toBe(true);
    expect(screen.queryByText("Voice per speaker")).toBeNull();
    cleanup();
    renderEditor(data([segment({}), segment({ id: 2, speaker_id: "S2" })]), true);
    expect(screen.getByText("Voice per speaker")).toBeTruthy();
  });

  it("explains the empty state", () => {
    renderEditor(null);
    expect(screen.getByText(/appears here/)).toBeTruthy();
  });
});

describe("original voice options", () => {
  it("disables speech removal when the optional packages are missing and explains how to enable it", () => {
    render(<NewProject options={options} health={health} onCreated={vi.fn()} />);
    expect((screen.getByLabelText(/Remove the speech/) as HTMLInputElement).disabled).toBe(true);
    expect(screen.queryByText(/uv sync/)).toBeNull(); // no manual commands any more
  });

  it("enables it when available", () => {
    render(<NewProject options={{ ...options, separation_available: true }} health={health} onCreated={vi.fn()} />);
    const radio = screen.getByLabelText(/Remove the speech/) as HTMLInputElement;
    expect(radio.disabled).toBe(false);
    fireEvent.click(radio);
    expect(screen.getByText(/downloads an 80 MB model/)).toBeTruthy();
  });
});

describe("voice cloning consent", () => {
  it("is ticked from the start, and the dub cannot start once the user unticks it", () => {
    localStorage.clear();
    render(<NewProject options={{ ...options, separation_available: true }} health={health} onCreated={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("Video file"), { target: { files: [new File([new Uint8Array(5)], "a.mp4")] } });
    const submit = screen.getByRole("button", { name: "Start dubbing" }) as HTMLButtonElement;
    const consent = screen.getByLabelText(/I have the right to imitate/) as HTMLInputElement;
    expect(consent.checked).toBe(true);
    expect(submit.disabled).toBe(false);
    fireEvent.click(consent);
    expect(submit.disabled).toBe(true);
    fireEvent.click(consent);
    expect(submit.disabled).toBe(false);
    fireEvent.click(screen.getByLabelText(/Sound like the original speaker/));
    expect(screen.queryByLabelText(/I have the right to imitate/)).toBeNull();
    expect(submit.disabled).toBe(false);
  });

  it("is unavailable without the optional packages", () => {
    render(<NewProject options={options} health={health} onCreated={vi.fn()} />);
    expect((screen.getByLabelText(/Sound like the original speaker/) as HTMLInputElement).disabled).toBe(true);
  });
});

describe("ModelsPanel", () => {
  const model = mkModel;
  const resp = mkResponse;
  const roles = [
    { id: "asr", title: "Speech recognition", description: "Listens.", required: true, selectable: true, selected_id: "whisper-large-v3" },
    { id: "translation", title: "Translation", description: "Translates.", required: true, selectable: true, selected_id: null },
  ];
  const library = () =>
    resp(
      [
        model({ installed: true, selected: true, can_delete: true, can_open_folder: true, locations: ["C:\\models\\w"], choose_if: ["You have 6 GB."] }),
        model({ id: "parakeet-tdt-0.6b-v3", title: "NVIDIA Parakeet", status: "experimental", required: true, fits: { level: "cpu", text: "Runs on the processor." } }),
        model({ id: "translategemma-12b", role: "translation", group: "translation", title: "TranslateGemma 12B", status: "available", size_bytes: 8_110_000_000, fits: { level: "partial", text: "Only part fits." }, required: true }),
      ],
      {
        roles,
        hardware: { gpu: { name: "RTX 5060 Laptop", vram_gb: 8, vram_free_gb: 7.5, driver: "1" }, ram_gb: 32, cpu_threads: 24, disk_free_bytes: 300e9, disk_total_bytes: 1e12 },
        paths: { models: "C:\\models" },
        catalog_version: "2026.10.31",
      },
    );
  const openStep = (name: RegExp) => fireEvent.click(within(screen.getByRole("group", { name: "Steps" })).getByRole("button", { name }));
  const stubApi = (calls: string[]) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? "GET"} ${url}`);
        if (url.endsWith("/check-updates")) return new Response(JSON.stringify({ checked: 2, updates: ["whisper-large-v3"], errors: {} }));
        return new Response(JSON.stringify({ ok: true, deleted: true, warnings: [], started: [], id: "x", opened: "x" }));
      }),
    );

  it("offers one button for all missing required models and shows the total size", () => {
    render(<ModelsPanel data={resp([model({}), model({ id: "tts", title: "Voice", size_bytes: 400_000_000 })])} onChanged={vi.fn()} />);
    expect(screen.getByRole("button", { name: /Download the required models \(3\.4 GB\)/ })).toBeTruthy();
  });

  it("shows a progress bar with percent and bytes while downloading", () => {
    const dl = { status: "running" as const, done: 1_500_000_000, total: 3_000_000_000, message: "", error: null };
    render(<ModelsPanel data={resp([model({ download: dl })], { busy: true })} onChanged={vi.fn()} />);
    const bar = screen.getByRole("progressbar", { name: /Download of Speech recognition/ });
    expect(bar.getAttribute("aria-valuenow")).toBe("50");
    expect(screen.getByText(/50% · 1\.5 GB of 3\.0 GB/)).toBeTruthy();
  });

  it("shows a failed download with its reason and a retry button", () => {
    const dl = { status: "error" as const, done: 0, total: 1, message: "Failed", error: "Ollama is not running" };
    render(<ModelsPanel data={resp([model({ download: dl })])} onChanged={vi.fn()} />);
    expect(screen.getByRole("alert").textContent).toContain("Ollama is not running");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("marks installed models and explains unavailable optional ones", () => {
    render(<ModelsPanel data={resp([model({ installed: true }), model({ id: "separation", title: "Separation", required: false, available: false })])} onChanged={vi.fn()} />);
    expect(screen.getByText("✓ installed")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download with the optional packages" })).toBeTruthy();
  });

  it("is a library: roles with descriptions, status, fit for this computer and the choose-if advice", () => {
    render(<ModelsPanel data={library()} onChanged={vi.fn()} />);
    expect(screen.getByRole("region", { name: "Speech recognition" })).toBeTruthy();
    expect(screen.getByText(/RTX 5060 Laptop, 8 GB/)).toBeTruthy();
    expect(screen.getByText("Advanced")).toBeTruthy();
    expect(screen.getByText("Runs on the processor")).toBeTruthy();
    expect(screen.getByText("In use for new dubs")).toBeTruthy();
    expect(screen.queryByText("You have 6 GB.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Details of Speech recognition/ }));
    expect(screen.getByText("You have 6 GB.")).toBeTruthy();
    openStep(/Translates/);
    expect(screen.getByText("Translates.")).toBeTruthy();
    expect(screen.getByText("Only partly fits your card")).toBeTruthy();
    expect(screen.getByText(/Model list version 2026\.10\.31/)).toBeTruthy();
  });

  it("shows the four steps with who does each, and opens the one that needs a download", () => {
    const data = library();
    data.required_missing = ["translategemma-12b"];
    render(<ModelsPanel data={data} onChanged={vi.fn()} />);
    const steps = within(screen.getByRole("group", { name: "Steps" })).getAllByRole("button");
    expect(steps).toHaveLength(4);
    expect(steps[0]?.textContent).toContain("Speech recognition");
    expect(steps[1]?.textContent).toContain("download needed");
    expect(steps.map((s) => s.getAttribute("aria-pressed"))).toEqual(["false", "true", "false", "false"]);
    expect(screen.getByRole("region", { name: "Translation" })).toBeTruthy();
  });

  it("names the account that translates new dubs", () => {
    render(<ModelsPanel data={library()} onChanged={vi.fn()} cloudAccounts translator="@claude/opus" />);
    expect(within(screen.getByRole("group", { name: "Steps" })).getAllByRole("button")[1]?.textContent).toContain("Claude");
  });

  it("names an AMD card and says what can use it", () => {
    const data = library();
    data.hardware!.gpu = { name: "AMD Radeon RX 7800 XT", vram_gb: 16, vram_free_gb: 16, driver: "1", vendor: "amd" };
    data.models[0]!.fits = { level: "needs_nvidia", text: "Uses NVIDIA cards only." };
    render(<ModelsPanel data={data} onChanged={vi.fn()} />);
    expect(screen.getByText(/AMD Radeon RX 7800 XT, 16 GB \(translation in Ollama can use it/)).toBeTruthy();
    expect(screen.getByText("Needs an NVIDIA card")).toBeTruthy();
    expect(screen.queryByText(/no NVIDIA card found/)).toBeNull();
  });

  it("makes an installed model the default, and asks before deleting it", async () => {
    const calls: string[] = [];
    stubApi(calls);
    const data = library();
    data.models.push(model({ id: "whisper-small-en", title: "Whisper small", installed: true, required: true }));
    render(<ModelsPanel data={data} onChanged={vi.fn()} />);
    const small = within(screen.getByTestId("model-whisper-small-en"));
    fireEvent.click(small.getByRole("button", { name: "Use for new dubs" }));
    await waitFor(() => expect(calls).toContain("POST /api/models/whisper-small-en/select"));

    const big = within(screen.getByTestId("model-whisper-large-v3"));
    fireEvent.click(big.getByRole("button", { name: /^Details of/ }));
    fireEvent.click(big.getByRole("button", { name: "Delete" }));
    expect(calls.some((c) => c.startsWith("DELETE"))).toBe(false); // nothing happens without a confirmation
    fireEvent.click(big.getByRole("button", { name: "Cancel" }));
    fireEvent.click(big.getByRole("button", { name: "Delete" }));
    fireEvent.click(big.getByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(calls).toContain("DELETE /api/models/whisper-large-v3"));
    vi.unstubAllGlobals();
  });

  it("warns that deleting an Ollama model affects other programs too", () => {
    const data = resp([model({ id: "translategemma-4b", role: "translation", title: "TG 4B", installed: true, can_delete: true, store_note: "Stored by Ollama" })], { roles });
    render(<ModelsPanel data={data} onChanged={vi.fn()} />);
    openStep(/Translates/);
    fireEvent.click(screen.getByRole("button", { name: "Details of TG 4B" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(screen.getByText(/other programs lose this model too/)).toBeTruthy();
    expect(screen.getByText(/only one installed for this step/)).toBeTruthy();
  });

  it("checks for updates only on request and reports the result", async () => {
    const calls: string[] = [];
    stubApi(calls);
    render(<ModelsPanel data={library()} onChanged={vi.fn()} />);
    expect(calls.filter((c) => !c.includes("sizes=true"))).toEqual([]); // the local disk measurement is fine
    fireEvent.click(screen.getByRole("button", { name: "Check the models for updates" }));
    expect(await screen.findByText(/2 installed models checked: 1 can be updated/)).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("offers an update and a re-download for installed models", async () => {
    const calls: string[] = [];
    stubApi(calls);
    const data = resp([model({ installed: true, can_delete: true, update: { supported: true, available: true, checked_at: 1, error: null } })], { roles });
    render(<ModelsPanel data={data} onChanged={vi.fn()} />);
    expect(screen.getByText("Update available")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Update" }));
    await waitFor(() => expect(calls).toContain("POST /api/models/whisper-large-v3/update"));
    fireEvent.click(screen.getByRole("button", { name: /^Details of/ }));
    fireEvent.click(screen.getByRole("button", { name: "Re-download" }));
    await waitFor(() => expect(calls).toContain("POST /api/models/whisper-large-v3/repair"));
    vi.unstubAllGlobals();
  });

  it("adds an Ollama model by name", async () => {
    const calls: string[] = [];
    stubApi(calls);
    render(<ModelsPanel data={library()} onChanged={vi.fn()} />);
    openStep(/Translates/);
    fireEvent.change(screen.getByLabelText(/Add an Ollama model by name/), { target: { value: "gemma3:12b" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(calls).toContain("POST /api/models/custom-ollama"));
    vi.unstubAllGlobals();
  });
});

describe("failed job log actions", () => {
  it("copies the error and offers the full log as a download", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText: write } });
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ lines: [] }))));
    render(<ProgressPanel job={job({ status: "failed", error: "[tts] boom" })} onCancel={vi.fn()} onRetry={vi.fn()} busy={false} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy error" }));
    await waitFor(() => expect(write).toHaveBeenCalledWith("[tts] boom"));
    const link = screen.getByRole("link", { name: "Download log" }) as HTMLAnchorElement;
    expect(link.getAttribute("href")).toBe("/api/jobs/7/log/download");
    vi.unstubAllGlobals();
  });
});

describe("start is blocked while required models are missing", () => {
  it("disables the upload button and explains why", () => {
    render(<NewProject options={options} health={health} onCreated={vi.fn()} modelsMissing />);
    fireEvent.change(screen.getByLabelText("Video file"), { target: { files: [new File([new Uint8Array(5)], "a.mp4")] } });
    expect((screen.getByRole("button", { name: "Start dubbing" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Download the AI models first/)).toBeTruthy();
  });
});

describe("InstallNotice (install the optional packages without commands)", () => {
  const row = (over: Partial<ModelInfo>): ModelInfo =>
    mkModel({ id: "packages", title: "Optional packages", size_bytes: 2_900_000_000, required: false, group: "tools", role: "tools", ...over });
  const sep = (over: Partial<ModelInfo> = {}) =>
    row({ id: "separation", title: "Separation", size_bytes: 80_000_000, group: "separation", role: "separation", available: false, ...over });
  const reply = (models: ModelInfo[]) =>
    new Response(JSON.stringify({ models, required_missing: [], busy: false }), { status: 200 });

  it("offers one button with the total size and sends the packages together with the model", async () => {
    const posted: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        posted.push(String(init.body));
        return new Response(JSON.stringify({ started: ["packages", "separation"] }), { status: 202 });
      }
      return reply([row({}), sep()]);
    }));
    render(<InstallNotice intro={INTRO} ids={["packages", "separation"]} onInstalled={vi.fn()} />);
    const button = await screen.findByRole("button", { name: /Install now \(3\.0 GB\)/ });
    expect(screen.getByText(/no administrator rights and no commands are needed/)).toBeTruthy();
    fireEvent.click(button);
    await waitFor(() => expect(posted).toEqual(['{"ids":["packages","separation"]}']));
    vi.unstubAllGlobals();
  });

  it("shows live progress in bytes while installing", async () => {
    const dl = { status: "running" as const, done: 1_500_000_000, total: 2_900_000_000, message: "Downloading torch", error: null };
    vi.stubGlobal("fetch", vi.fn(async () => reply([row({ download: dl }), sep()])));
    render(<InstallNotice intro={INTRO} ids={["packages", "separation"]} onInstalled={vi.fn()} />);
    const bar = await screen.findByRole("progressbar", { name: /Installing the optional packages/ });
    expect(Number(bar.getAttribute("aria-valuenow"))).toBeGreaterThanOrEqual(49);
    expect(screen.getByText(/1\.5 GB of 3\.0 GB · Downloading torch/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Install now/ })).toBeNull();
    vi.unstubAllGlobals();
  });

  it("shows only a percentage and the step text for the package install (its total includes unpacking)", async () => {
    const dl = {
      status: "running" as const, done: 2_960_000_000, total: 7_400_000_000,
      message: "Downloading torch (1.2 GB of 2.9 GB)", error: null, show_bytes: false,
    };
    vi.stubGlobal("fetch", vi.fn(async () => reply([row({ download: dl }), sep({ installed: true })])));
    render(<InstallNotice intro={INTRO} ids={["packages", "separation"]} onInstalled={vi.fn()} />);
    expect(await screen.findByText("40% · Downloading torch (1.2 GB of 2.9 GB)")).toBeTruthy();
    expect(screen.queryByText(/7\.4 GB/)).toBeNull(); // no misleading byte totals
    vi.unstubAllGlobals();
  });

  it("shows why it failed and lets the user try again", async () => {
    const dl = { status: "error" as const, done: 0, total: 1, message: "Failed", error: "Not enough free disk space" };
    vi.stubGlobal("fetch", vi.fn(async () => reply([row({ download: dl }), sep()])));
    render(<InstallNotice intro={INTRO} ids={["packages", "separation"]} onInstalled={vi.fn()} />);
    expect((await screen.findByRole("alert")).textContent).toContain("Not enough free disk space");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    vi.unstubAllGlobals();
  });

  it("tells the page once when everything is installed", async () => {
    const onInstalled = vi.fn();
    vi.stubGlobal("fetch", vi.fn(async () => reply([row({ installed: true }), sep({ installed: true, available: true })])));
    render(<InstallNotice intro={INTRO} ids={["packages", "separation"]} onInstalled={onInstalled} />);
    expect(await screen.findByText(/Installed\. This option is ready to use\./)).toBeTruthy();
    await waitFor(() => expect(onInstalled).toHaveBeenCalledTimes(1));
    vi.unstubAllGlobals();
  });
});

describe("DialogueEditor audio", () => {
  const row = (over: Partial<SegmentRow> = {}): SegmentRow => ({
    id: 1, start: 0, end: 2, source_text: "Hello", translated_text: "Ahoj", fit_status: "ok", speaker_id: "S1",
    voice_id: null, effective_voice: "F1", review_status: "pending", edited: false, stale_edit: false,
    has_audio: false, placed_start: null, audio_duration: null, ...over,
  });

  it("frees the previewed clips and stops talking when the page is left", async () => {
    let n = 0;
    const created: string[] = [];
    const revoked: string[] = [];
    vi.stubGlobal("URL", Object.assign(URL, {
      createObjectURL: () => { const u = `blob:clip-${++n}`; created.push(u); return u; },
      revokeObjectURL: (u: string) => { revoked.push(u); },
    }));
    const pause = vi.fn();
    class FakeAudio {
      constructor(public src: string) {}
      play = vi.fn().mockResolvedValue(undefined);
      pause = pause;
    }
    vi.stubGlobal("Audio", FakeAudio);
    // a plain string body: jsdom's Blob has no .stream(), which Node 22's Response needs (it broke CI)
    vi.stubGlobal("fetch", vi.fn(async () => new Response("x", { headers: { "X-Audio-Duration": "1.0", "X-Window": "2.0" } })));
    const { unmount } = render(
      <DialogueEditor projectId={1} data={data([row()])} options={options} editable renderVersion={0} onChange={vi.fn()} onRerender={vi.fn()} busy={false} />,
    );
    const tryText = screen.getByRole("button", { name: /Try this text/ });
    fireEvent.click(tryText);
    await waitFor(() => expect(created).toEqual(["blob:clip-1"]));
    fireEvent.click(tryText);
    await waitFor(() => expect(created).toEqual(["blob:clip-1", "blob:clip-2"]));
    expect(revoked).toEqual(["blob:clip-1"]); // the first clip was freed when the second one played
    unmount();
    expect(revoked).toEqual(["blob:clip-1", "blob:clip-2"]);
    expect(pause).toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
