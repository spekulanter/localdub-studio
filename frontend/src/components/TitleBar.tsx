import { Globe, Moon, SlidersHorizontal, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import type { UpdateInfo } from "../api";
import { LANGS, useI18n } from "../i18n";
import { useTheme } from "../i18n/theme";
import { ownFrame, pressBar, useMaximized, windowAction } from "../lib/appWindow";
import { usePopover } from "../lib/ui";
import { Logo } from "./Logo";

interface Props {
  version?: string;
  checkUpdates: boolean;
  onCheckUpdates: (on: boolean) => void;
  /** Ask for a newer version of the program now. */
  onLookNow: () => Promise<UpdateInfo>;
  onOpenModelsFolder: () => void;
  /** Translation with the user's Claude or ChatGPT account; undefined until the server has said. */
  accounts?: boolean;
  onAccounts?: (on: boolean) => void;
  onOpenModels?: () => void;
}

/** The three buttons of the window, drawn by the page because the window has no system title bar. */
function WindowButtons() {
  const { t } = useI18n();
  const maximized = useMaximized();
  const glyph = { width: 10, height: 10, fill: "none", stroke: "currentColor", "aria-hidden": true } as const;
  return (
    <div className="win">
      <button type="button" aria-label={t("Minimise")} onClick={() => windowAction("minimize")}>
        <svg {...glyph}><path d="M0 5.5h10" /></svg>
      </button>
      <button type="button" aria-label={maximized ? t("Restore the window") : t("Maximise")} onClick={() => windowAction("maximize")}>
        <svg {...glyph}><path d={maximized ? "M2.5 2.5v-2h7v7h-2M.5 2.5h7v7h-7z" : "M.5.5h9v9h-9z"} /></svg>
      </button>
      <button type="button" aria-label={t("Close the window")} onClick={() => windowAction("close")}>
        <svg {...glyph}><path d="M.5.5l9 9M9.5.5l-9 9" /></svg>
      </button>
      {!maximized && <span className="bar-edge" onPointerDown={(e) => e.button === 0 && windowAction("resize-top")} />}
    </div>
  );
}

export function TitleBar({ version, checkUpdates, onCheckUpdates, onLookNow, onOpenModelsFolder, accounts, onAccounts, onOpenModels }: Props) {
  const { t, lang, setLang } = useI18n();
  const { pref, setPref, dark } = useTheme();
  const menu = usePopover<HTMLDivElement>();
  const other = LANGS.find((l) => l.id !== lang) ?? LANGS[0]!;
  const langText = t("Language: switch to {name}", { name: other.label });
  const themeText = dark ? t("Switch to the light theme") : t("Switch to the dark theme");
  const settingsText = t("App settings");
  const [looking, setLooking] = useState(false);
  const [answer, setAnswer] = useState<{ text: string; why?: string } | null>(null);
  useEffect(() => {
    if (!menu.open) setAnswer(null); // an old answer may no longer be true
  }, [menu.open]);
  const look = () => {
    setLooking(true);
    setAnswer(null);
    onLookNow()
      .then((r) => {
        if (r.available) menu.close(); // the offer stands at the top of the page
        else if (r.error) setAnswer({ text: t("GitHub could not be asked. Are you online?"), why: r.error });
        else setAnswer({ text: t("You have the newest version ({v}).", { v: r.current }) });
      })
      .catch((e: unknown) => setAnswer({ text: t("GitHub could not be asked. Are you online?"), why: e instanceof Error ? e.message : String(e) }))
      .finally(() => setLooking(false));
  };
  return (
    <header className="bar" onMouseDown={pressBar}>
      <Logo />
      <b className="text-[15px] font-semibold tracking-[-0.01em]">LocalDub</b>
      {version && (
        <span className="rounded-md bg-raise px-1.5 py-0.5 text-[11px] font-medium text-muted tabular-nums" title={t("Program version")}>
          {version}
        </span>
      )}
      <button type="button" className="tool ml-1.5 px-2.5 text-[13px] font-semibold" aria-label={langText} title={langText} onClick={() => setLang(other.id)}>
        <Globe className="size-[17px]" strokeWidth={1.75} aria-hidden /> {lang.toUpperCase()}
      </button>
      <button type="button" className="tool" aria-label={themeText} title={themeText} onClick={() => setPref(dark ? "light" : "dark")}>
        {dark ? <Sun className="size-[18px]" strokeWidth={1.75} aria-hidden /> : <Moon className="size-[18px]" strokeWidth={1.75} aria-hidden />}
      </button>
      <span className="flex-1" />
      <div ref={menu.ref} className="relative mr-1.5">
        <button type="button" className="tool" aria-label={settingsText} title={settingsText} aria-expanded={menu.open} onClick={menu.toggle}>
          <SlidersHorizontal className="size-[18px]" strokeWidth={1.75} aria-hidden />
        </button>
        {menu.open && (
          <div className="pop top-[42px] right-0 w-[340px]" role="group" aria-label={settingsText}>
            <label className="switch nav">
              <span className="flex-1">{t("Follow the system theme")}</span>
              <input type="checkbox" role="switch" className="sw" checked={pref === "system"} onChange={(e) => setPref(e.target.checked ? "system" : dark ? "dark" : "light")} />
            </label>
            <label className="switch nav">
              <span className="flex-1">
                {t("Look for new versions by itself")}
                <span className="hint block font-normal">{t("At start and every few hours. Asks GitHub, sends nothing else")}</span>
              </span>
              <input type="checkbox" role="switch" className="sw" checked={checkUpdates} onChange={(e) => onCheckUpdates(e.target.checked)} />
            </label>
            <button type="button" className="nav" disabled={looking} onClick={look}>
              <span className="min-w-0 flex-1">
                {looking ? t("Checking…") : t("Look for a new version now")}
                {answer && (
                  <span role="status" title={answer.why} className={`block text-[13px] font-normal ${answer.why ? "text-bad" : "text-ok"}`}>
                    {answer.text}
                  </span>
                )}
              </span>
            </button>
            {accounts !== undefined && (
              <label className="switch nav">
                <span className="flex-1">
                  {t("Claude and ChatGPT accounts")}
                  <span className="hint block font-normal">{t("Your own subscription can translate. The text of the dialogue is then sent to Anthropic or OpenAI.")}</span>
                </span>
                <input type="checkbox" role="switch" className="sw" checked={accounts} onChange={(e) => onAccounts?.(e.target.checked)} />
              </label>
            )}
            {accounts === true && (
              <button
                type="button"
                className="nav"
                onClick={() => {
                  menu.close();
                  onOpenModels?.();
                }}
              >
                {t("Sign in and choose a model")}
              </button>
            )}
            <button
              type="button"
              className="nav"
              onClick={() => {
                menu.close();
                onOpenModelsFolder();
              }}
            >
              {t("Open models folder")}
            </button>
          </div>
        )}
      </div>
      {ownFrame() && <WindowButtons />}
    </header>
  );
}
