import { CloudUpload } from "lucide-react";
import type { AccountsResponse } from "../api";
import { useT } from "../i18n";
import { cloudName, cloudOwner, isCloud } from "../lib/accounts";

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
