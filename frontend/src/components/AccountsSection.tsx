import { useEffect, useRef, useState } from "react";
import { api, type Account, type Effort, type PlanLimit } from "../api";
import { useI18n, useT } from "../i18n";
import { EFFORTS, isCloud, loadAccounts, nearestEffort, putAccounts, rememberUse, useAccounts, usedBefore } from "../lib/accounts";

const POLL_MS = 3000;
const POLL_FOR_MS = 10 * 60 * 1000;

function Limits({ account }: { account: Account }) {
  const t = useT();
  const { lang } = useI18n();
  const [limits, setLimits] = useState<PlanLimit[] | "loading" | null>(null);
  if (limits === null || limits === "loading") {
    return (
      <button
        type="button"
        className="link text-[13px]"
        disabled={limits === "loading"}
        onClick={() => {
          setLimits("loading");
          api.accountLimits(account.key).then((r) => setLimits(r.limits)).catch(() => setLimits([]));
        }}
      >
        {limits === "loading" ? t("Asking… this can take a minute") : t("How much of the plan is used?")}
      </button>
    );
  }
  if (limits.length === 0) return <span className="hint">{t("The program did not say how much is used.")}</span>;
  const span = (minutes: number) => (minutes >= 1440 ? t("{n}-day limit", { n: Math.round(minutes / 1440) }) : t("{n}-hour limit", { n: Math.round(minutes / 60) }));
  return (
    <ul className="hint">
      {limits.map((l) => (
        <li key={l.minutes}>
          {t("{limit}: {percent}% used", { limit: span(l.minutes), percent: Math.round(l.used_percent) })}
          {l.resets_at !== null && ` · ${t("starts again {time}", { time: new Date(l.resets_at * 1000).toLocaleString(lang, { weekday: "short", hour: "2-digit", minute: "2-digit" }) })}`}
        </li>
      ))}
    </ul>
  );
}

function AccountCard({ account, selected, onSelect, onEffort, onProblem }: {
  account: Account;
  selected: string | null;
  onSelect: (model: string | null) => void;
  onEffort: (effort: Effort) => void;
  onProblem: (message: string | null) => void;
}) {
  const t = useT();
  const own = selected !== null && account.models.some((m) => m.id === selected) ? selected : null;
  const usual = (account.models.find((m) => m.default) ?? account.models[0])?.id ?? "";
  const [picked, setPicked] = useState<string | null>(null);
  const model = picked ?? own ?? usual;
  const offered = account.models.find((m) => m.id === model)?.efforts ?? [];
  const levels = offered.length > 0 ? EFFORTS.filter((e) => offered.includes(e.id)) : EFFORTS;
  const level = nearestEffort(account.effort, levels.map((e) => e.id));
  const [waiting, setWaiting] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const signIn = () => {
    onProblem(null);
    api
      .accountSignIn(account.key)
      .then(() => {
        setWaiting(true);
        const until = Date.now() + POLL_FOR_MS;
        const look = () => {
          // the next question only after the last answer: each one starts the program
          timer.current = window.setTimeout(() => {
            api
              .account(account.key)
              .then((a) => {
                if (a.signed_in) {
                  setWaiting(false);
                  return loadAccounts();
                }
                if (Date.now() < until) look();
                else setWaiting(false);
              })
              .catch(() => setWaiting(false));
          }, POLL_MS);
        };
        look();
      })
      .catch((e: unknown) => onProblem(e instanceof Error ? e.message : String(e)));
  };

  return (
    <li className="row" data-testid={`account-${account.key}`}>
      <div className="min-w-0 flex-[1_1_280px]">
        <p className="font-medium">{account.title}</p>
        <p className="hint">
          {account.signed_in ? (
            <span className="text-ok">
              {t("✓ signed in")}
              {account.plan ? ` · ${account.plan}` : ""}
            </span>
          ) : account.installed ? (
            t("not signed in")
          ) : (
            t("{program} is not installed", { program: account.program })
          )}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {own !== null && <span className="pill bg-dub-soft text-dub-ink">{t("In use for new dubs")}</span>}
        {account.installed && !account.signed_in && (
          <button type="button" className="btn-secondary btn-sm" disabled={waiting} onClick={signIn}>
            {waiting ? t("Waiting for the sign-in…") : t("Sign in to {name}", { name: account.title })}
          </button>
        )}
        {account.signed_in && model !== "" && (
          <>
            <select className="field field-sm !min-h-10 !w-auto" aria-label={t("{name} model", { name: account.title })} value={model} onChange={(e) => setPicked(e.target.value)}>
              {account.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <select
              className="field field-sm !min-h-10 !w-auto"
              aria-label={t("How much {name} thinks", { name: account.title })}
              title={t("Higher levels take longer and use more of your plan. Medium is enough for most videos.")}
              value={level}
              onChange={(e) => onEffort(e.target.value as Effort)}
            >
              {levels.map((e) => (
                <option key={e.id} value={e.id}>
                  {t(e.name)}
                </option>
              ))}
            </select>
            {model !== own && (
              <button type="button" className="btn-secondary btn-sm" onClick={() => onSelect(model)}>
                {t("Use for new dubs")}
              </button>
            )}
          </>
        )}
      </div>
      {(own !== null || account.signed_in || !account.installed || waiting) && (
        <div className="basis-full space-y-2">
          {!account.installed && (
            <p className="hint">
              {t("LocalDub talks to {name} through {program}, the official program of its maker. Install it, then press “Check again”.", { name: account.title, program: account.program })}{" "}
              <a href={account.install_url} target="_blank" rel="noreferrer noopener" className="link">
                {t("How to install {program}", { program: account.program })}
              </a>
            </p>
          )}
          {waiting && (
            <p className="hint" role="status">
              {t("Finish the sign-in in the window of {program} that has just opened. This page notices it by itself.", { program: account.program })}
            </p>
          )}
          {account.signed_in && account.pays_per_use && (
            <p className="alert alert-warn">{t("{program} is signed in with an API key, not with a subscription: every translation costs money.", { program: account.program })}</p>
          )}
          {account.signed_in && level !== "medium" && level !== "low" && (
            <p className="hint">{t("Higher levels take longer and use more of your plan. Medium is enough for most videos.")}</p>
          )}
          {account.signed_in && (
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <Limits account={account} />
              {own !== null && (
                <button type="button" className="link text-[13px]" onClick={() => onSelect(null)}>
                  {t("Back to the local model")}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </li>
  );
}

/** Translation through the user's own Claude or ChatGPT subscription. */
export function AccountsSection({ onChanged }: { onChanged: () => void }) {
  const t = useT();
  const [wanted, setWanted] = useState(usedBefore);
  const data = useAccounts(wanted);
  const [problem, setProblem] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const begin = () => {
    setWanted(true);
    rememberUse();
  };

  const select = (model: string | null) => {
    setProblem(null);
    api
      .selectAccountModel(model)
      .then((r) => {
        if (data) putAccounts({ ...data, selected: r.selected });
        onChanged();
      })
      .catch((e: unknown) => setProblem(e instanceof Error ? e.message : String(e)));
  };
  const setEffort = (key: string, effort: Effort) => {
    setProblem(null);
    api
      .setAccountEffort(key, effort)
      .then((r) => {
        if (data) putAccounts({ ...data, accounts: data.accounts.map((a) => (a.key === key ? { ...a, effort: r.effort } : a)) });
      })
      .catch((e: unknown) => setProblem(e instanceof Error ? e.message : String(e)));
  };
  const check = () => {
    setChecking(true);
    setProblem(null);
    loadAccounts(true)
      .catch((e: unknown) => setProblem(e instanceof Error ? e.message : String(e)))
      .finally(() => setChecking(false));
  };

  return (
    <section aria-label={t("Claude and ChatGPT accounts")} className="group-block">
      <div className="group-head">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="head">{t("Claude and ChatGPT accounts")}</h2>
          {data !== null && (
            <button type="button" className="link text-[13px]" onClick={check} disabled={checking}>
              {checking ? t("Checking…") : t("Check again")}
            </button>
          )}
        </div>
        <p className="hint">
          {t("Optional. Your own subscription translates the dialogue and suggests better wording in the editor. Only the text of the dialogue is sent to Anthropic or OpenAI; the video and its sound stay on this computer. You sign in in the program's own window: LocalDub never sees your password.")}
        </p>
      </div>
      {problem && (
        <p className="alert alert-bad mx-3.5" role="alert">
          {problem}
        </p>
      )}
      {data === null && !wanted ? (
        <div className="row">
          <button type="button" className="btn-secondary btn-sm" onClick={begin}>
            {t("Use my Claude or ChatGPT account")}
          </button>
        </div>
      ) : data === null ? (
        <p className="row hint" role="status">
          {t("Checking…")}
        </p>
      ) : (
        <ul>
          {data.accounts.map((a) => (
            <AccountCard key={a.key} account={a} selected={isCloud(data.selected) ? data.selected : null} onSelect={select} onEffort={(e) => setEffort(a.key, e)} onProblem={setProblem} />
          ))}
        </ul>
      )}
    </section>
  );
}
