import { CloudUpload } from "lucide-react";
import type { Account, AccountsResponse, Effort } from "../api";
import { useT } from "../i18n";
import { cloudName, cloudOwner, EFFORTS, isCloud, nearestEffort, saveEffort } from "../lib/accounts";

/** The models of every signed-in account as groups of a <select>, plus `value` when it is not among them. */
export function CloudModelOptions({ accounts, value }: { accounts: AccountsResponse | null; value: string }) {
  const t = useT();
  const ready = (accounts?.accounts ?? []).filter((a) => a.signed_in && a.models.length > 0);
  const listed = ready.some((a) => a.models.some((m) => m.id === value));
  return (
    <>
      {isCloud(value) && !listed && <option value={value}>{cloudName(value, accounts)}</option>}
      {ready.map((a) => (
        <optgroup key={a.key} label={t("{name}: your own account", { name: a.title })}>
          {a.models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

/** How much the model of an account thinks: only the levels it has. Kept for the account, not for one dub. */
export function EffortSelect({ account, model, labelled = false, className, onProblem }: {
  account: Account;
  model: string;
  /** A label stands in front of it, so the choices need not say what they are. */
  labelled?: boolean;
  className?: string;
  onProblem: (message: string | null) => void;
}) {
  const t = useT();
  const offered = account.models.find((m) => m.id === model)?.efforts ?? [];
  const levels = offered.length > 0 ? EFFORTS.filter((e) => offered.includes(e.id)) : EFFORTS;
  return (
    <select
      className={className}
      aria-label={t("How much {name} thinks", { name: account.title })}
      title={t("Higher levels take longer and use more of your plan. Medium is enough for most videos.")}
      value={nearestEffort(account.effort, levels.map((e) => e.id))}
      onChange={(e) => {
        onProblem(null);
        saveEffort(account.key, e.target.value as Effort).catch((err: unknown) => onProblem(err instanceof Error ? err.message : String(err)));
      }}
    >
      {levels.map((e) => (
        <option key={e.id} value={e.id}>
          {labelled ? t(e.name) : t("Thinking: {level}", { level: t(e.name) })}
        </option>
      ))}
    </select>
  );
}

/** Says plainly what leaves the computer. Nothing for a local model. */
export function CloudNote({ model, accounts }: { model: string; accounts: AccountsResponse | null }) {
  const t = useT();
  if (!isCloud(model)) return null;
  return (
    <p className="flex items-start gap-2.5 text-[13px] leading-[1.45]" role="note">
      <CloudUpload className="mt-px size-[18px] flex-none text-dub" strokeWidth={1.75} aria-hidden />
      <span>
        {t("{model} translates this dub: the text of the dialogue is sent to {company} and counts towards your plan. The video and its sound never leave this computer.", {
          model: cloudName(model, accounts),
          company: cloudOwner(model).company,
        })}
      </span>
    </p>
  );
}
