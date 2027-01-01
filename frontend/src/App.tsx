import { useCallback, useEffect, useRef, useState } from "react";
import { api, type Health, type ModelsResponse, type Options, type Project, type UpdateInfo } from "./api";
import { Cpu, Plus } from "lucide-react";
import { TitleBar } from "./components/TitleBar";
import { UpdateBanner } from "./components/UpdateBanner";
import { ModelsPanel } from "./components/ModelsPanel";
import { NewProject } from "./components/NewProject";
import { ProjectList } from "./components/ProjectList";
import { ProjectView } from "./components/ProjectView";
import { cloudOwner, isCloud, putAccounts, rememberUse } from "./lib/accounts";
import { isActive } from "./lib/format";
import { useFileDrop } from "./lib/ui";
import { useI18n } from "./i18n";

type Selection = number | "new" | "models";

function selectionFromHash(hash: string): Selection {
  const m = /^#\/project\/(\d+)$/.exec(hash);
  if (hash === "#/models") return "models";
  return m?.[1] ? Number(m[1]) : "new";
}

export default function App() {
  const { t, lang } = useI18n();
  const [options, setOptions] = useState<Options | null>(null);
  const [health, setHealth] = useState<Health | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [selected, setSelectedState] = useState<Selection>(() => selectionFromHash(window.location.hash));
  const setSelected = useCallback((s: Selection) => {
    window.location.hash = s === "new" ? "" : s === "models" ? "/models" : `/project/${s}`;
    setSelectedState(s);
  }, []);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [models, setModels] = useState<ModelsResponse | null>(null);

  const refreshOptions = useCallback(() => {
    api.options().then(setOptions).catch(() => undefined);
  }, []);

  const refreshModels = useCallback(() => {
    api.models().then(setModels).catch(() => undefined);
  }, []);

  const refreshProjects = useCallback(async () => {
    try {
      setProjects(await api.projects());
      setLoadError(null);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const refreshHealth = useCallback(() => {
    api.health().then(setHealth).catch(() => setHealth(null));
  }, []);

  useEffect(() => {
    api.options().then(setOptions).catch((e: unknown) => setLoadError(String(e)));
    void refreshProjects();
    refreshHealth();
    refreshModels();
  }, [refreshProjects, refreshHealth, refreshModels, lang]);

  // Poll while a download runs so the progress bars move.
  const downloading = models?.busy ?? false;
  // The pickers in the dub forms list which models are downloaded: reload them when a download ends and
  // whenever another page is opened, so "(not downloaded)" never outlives the download.
  // The translation picker also reads Ollama's model list from the health answer, so that is reloaded too.
  const wasDownloading = useRef(false);
  useEffect(() => {
    if (wasDownloading.current && !downloading) {
      refreshOptions();
      refreshHealth();
    }
    wasDownloading.current = downloading;
  }, [downloading, refreshOptions, refreshHealth]);
  useEffect(() => {
    refreshOptions();
    refreshHealth();
  }, [selected, refreshOptions, refreshHealth]);
  useEffect(() => {
    if (!downloading) return;
    const t = window.setInterval(refreshModels, 1000);
    return () => window.clearInterval(t);
  }, [downloading, refreshModels]);

  useEffect(() => {
    const onHash = () => setSelectedState(selectionFromHash(window.location.hash));
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const [newFormKey, setNewFormKey] = useState(0);
  const [dropped, setDropped] = useState<File[] | null>(null);
  const dragging = useFileDrop((files) => {
    setDropped(files);
    setSelected("new");
  });
  const [notice, setNotice] = useState<string | null>(null);
  // "Sign in and choose a model" leads to the step with the accounts; every time anew, also from that very page
  const [translationVisit, setTranslationVisit] = useState(0);

  // The list shows how far every dub is, also the ones that are not open.
  const working = projects.some((p) => isActive(p.latest_job));
  useEffect(() => {
    if (!working) return;
    const timer = window.setInterval(() => void refreshProjects(), 3000);
    return () => window.clearInterval(timer);
  }, [working, refreshProjects]);

  const main = useRef<HTMLElement>(null);
  useEffect(() => {
    main.current?.scrollTo?.(0, 0); // another page starts at its top
  }, [selected]);

  const [checkUpdates, setCheckUpdates] = useState(() => {
    try {
      return localStorage.getItem("localdub.updates") !== "off";
    } catch {
      return true;
    }
  });
  const [foundUpdate, setFoundUpdate] = useState<UpdateInfo | null>(null);
  const ollamaOk = health?.ollama.reachable ?? false;
  const modelsNeeded = (models?.required_missing.length ?? 0) > 0;
  const neededForCloud = (models?.required_missing ?? []).some((id) => {
    const role = models?.models.find((m) => m.id === id)?.role;
    return role !== "ollama" && role !== "translation";
  });
  // until the first answers are here nothing is wrong yet, only unknown
  const starting = loadError === null && (options === null || health === null || models === null);
  const cloudDefault = isCloud(options?.default_llm) ? cloudOwner(options?.default_llm ?? "").title : null;

  // Ollama often starts a little after this window (both start with Windows), and until it answers nobody
  // knows which translation models it holds. Keep asking, and reload the model list as soon as it answers
  // (or stops), so a stale "download needed" is never left on screen.
  const ollamaWaiting = options !== null && (health === null || (!ollamaOk && health.ollama.installed !== false));
  useEffect(() => {
    if (!ollamaWaiting) return;
    const timer = window.setInterval(refreshHealth, 5000);
    return () => window.clearInterval(timer);
  }, [ollamaWaiting, refreshHealth]);
  const lastOllamaOk = useRef(ollamaOk);
  useEffect(() => {
    if (lastOllamaOk.current === ollamaOk) return;
    lastOllamaOk.current = ollamaOk;
    refreshModels();
    refreshOptions();
  }, [ollamaOk, refreshModels, refreshOptions]);

  const [tone, state] = starting
    ? (["idle", t("Loading…")] as const)
    : health === null
      ? (["bad", t("Cannot reach the LocalDub server.")] as const)
      : models?.busy
        ? (["warn", t("downloading…")] as const)
        : modelsNeeded
          ? (["warn", t("download needed")] as const)
          : cloudDefault
            ? (["ok", t("{name} translates new dubs", { name: cloudDefault })] as const)
            : ollamaOk
              ? (["ok", t("Everything is ready")] as const)
              : (["warn", health.ollama.installed === false ? t("Ollama is not installed") : t("Ollama is not running")] as const);
  const dot = { idle: "bg-line-strong", ok: "bg-ok", warn: "bg-warn", bad: "bg-bad" }[tone];

  return (
    <div className="shell">
      <TitleBar
        version={health?.version}
        checkUpdates={checkUpdates}
        onCheckUpdates={(on) => {
          setCheckUpdates(on);
          try {
            localStorage.setItem("localdub.updates", on ? "on" : "off");
          } catch {
            /* only this session then */
          }
        }}
        onLookNow={async () => {
          const r = await api.update(true);
          setFoundUpdate(r);
          if (r.available) main.current?.scrollTo?.(0, 0);
          return r;
        }}
        accounts={options === null ? undefined : options.cloud_accounts === true}
        onAccounts={(on) => {
          setNotice(null);
          api
            .setCloudAccounts(on)
            .then(() => {
              if (on) rememberUse(); // switching it on is the wish to use them
              putAccounts(null); // asked anew when a page needs them
              refreshOptions();
              refreshModels(); // with such a model Ollama is not needed, without it it is
            })
            .catch((e: unknown) => setNotice(e instanceof Error ? e.message : String(e)));
        }}
        onOpenModels={() => {
          setTranslationVisit((n) => n + 1);
          setSelected("models");
        }}
        onOpenModelsFolder={() => {
          setNotice(null);
          api.openModelsFolder().catch((e: unknown) => setNotice(e instanceof Error ? e.message : String(e)));
        }}
      />
      <div className="shell-body">
        <aside className="shell-side">
          <button type="button" onClick={() => setSelected("new")} className="btn-secondary w-full" aria-current={selected === "new"}>
            <Plus className="size-[18px] text-dub" strokeWidth={2} aria-hidden /> {t("New dub")}
          </button>
          <ProjectList projects={projects} selected={selected} onSelect={setSelected} />
          <button type="button" onClick={() => { setTranslationVisit(0); setSelected("models"); }} aria-current={selected === "models"} className="nav mt-auto flex-none">
            <Cpu className="size-[19px] flex-none" strokeWidth={1.75} aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{t("AI models")}</span>
              <span className="hint block truncate font-normal" role="status">
                {state}
              </span>
            </span>
            <span className={`size-2 flex-none rounded-full ${dot}`} aria-hidden="true" />
          </button>
        </aside>

        <main ref={main} className="shell-main">
          <div className="page">
            {(loadError ?? notice) && (
              <p className="alert alert-bad" role="alert">
                {loadError ?? notice}
              </p>
            )}
            <UpdateBanner enabled={checkUpdates} found={foundUpdate} />
            {modelsNeeded && selected !== "models" && (
              <div className="alert alert-warn flex flex-wrap items-center justify-between gap-3" role="status">
                <span>
                  {models?.busy
                    ? t("Downloading the AI models… dubbing starts when they are ready.")
                    : t("The AI models are not downloaded yet. They are needed before the first dub.")}
                </span>
                <button type="button" onClick={() => setSelected("models")} className="btn-secondary btn-sm">
                  {models?.busy ? t("Show progress") : t("Download models")}
                </button>
              </div>
            )}
            {options === null ? (
              <p className="text-muted">{t("Loading…")}</p>
            ) : (
              <>
                {/* Never unmounted, only hidden: the chosen files, link and settings survive a visit to another page. */}
                <div hidden={selected !== "new"}>
                  <NewProject
                    key={newFormKey}
                    options={options}
                    health={health}
                    modelsMissing={modelsNeeded}
                    modelsMissingForCloud={neededForCloud}
                    dropped={dropped}
                    onOptionsChanged={refreshOptions}
                    onHealthChanged={refreshHealth}
                    onCreated={(p) => {
                      void refreshProjects();
                      setDropped(null);
                      setNewFormKey((k) => k + 1); // a fresh form for the next video; settings are kept
                      setSelected(p.id);
                    }}
                  />
                </div>
                {selected === "models" && (
                  <div key="models" className="rise">
                    <ModelsPanel
                      key={translationVisit}
                      firstStep={translationVisit > 0 ? 1 : null}
                      data={models}
                      cloudAccounts={options.cloud_accounts}
                      translator={options.default_llm}
                      onChanged={() => {
                        refreshModels();
                        refreshOptions(); // the default models may have changed
                      }}
                    />
                  </div>
                )}
                {selected !== "new" && selected !== "models" && (
                  <div key={String(selected)} className="rise">
                    <ProjectView
                      key={selected}
                      projectId={selected}
                      options={options}
                      health={health}
                      onChanged={refreshProjects}
                      onOptionsChanged={refreshOptions}
                      onDeleted={() => {
                        void refreshProjects();
                        setSelected("new");
                      }}
                    />
                  </div>
                )}
              </>
            )}
          </div>
        </main>
      </div>
      {dragging && (
        <div className="pointer-events-none fixed inset-2 z-50 grid place-items-center rounded-2xl border-2 border-dashed border-dub bg-bg/85">
          <p className="title-sm">{t("Drop the video here")}</p>
        </div>
      )}
    </div>
  );
}
