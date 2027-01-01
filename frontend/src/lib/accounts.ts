import { useEffect, useState } from "react";
import { api, type AccountsResponse, type Effort } from "../api";

/** A translation model of the user's Claude or ChatGPT account: "@claude/opus", "@gpt/gpt-6". */
export const isCloud = (model: string | null | undefined): boolean => Boolean(model?.startsWith("@"));

/** Who gets the text of the dialogue when this model translates. */
export function cloudOwner(model: string): { title: string; company: string } {
  return model.startsWith("@gpt/") ? { title: "ChatGPT", company: "OpenAI" } : { title: "Claude", company: "Anthropic" };
}

export function cloudName(model: string, known: AccountsResponse | null): string {
  const found = known?.accounts.flatMap((a) => a.models).find((m) => m.id === model);
  return found?.name ?? `${cloudOwner(model).title} (${model.slice(model.indexOf("/") + 1)})`;
}

/** How much a model thinks before it answers, from the quickest. */
export const EFFORTS: { id: Effort; name: string }[] = [
  { id: "low", name: "low" },
  { id: "medium", name: "medium" },
  { id: "high", name: "high" },
  { id: "xhigh", name: "very high" },
  { id: "max", name: "highest" },
];

/** The level itself or the next lower one the model has, as the server does it. */
export function nearestEffort(wanted: Effort, offered: Effort[]): Effort {
  const order = EFFORTS.map((e) => e.id);
  const known = order.filter((e) => offered.includes(e));
  return known.filter((e) => order.indexOf(e) <= order.indexOf(wanted)).at(-1) ?? known[0] ?? wanted;
}

const USED = "localdub.accounts";

/** Asking starts the programs, and they ask their makers: not before the user wanted it once. */
export function usedBefore(): boolean {
  try {
    return localStorage.getItem(USED) === "on";
  } catch {
    return false;
  }
}

export function rememberUse(): void {
  try {
    localStorage.setItem(USED, "on");
  } catch {
    /* asked again next time then */
  }
}

// Asking starts the two programs on the server, which takes seconds: every part of the page shares one answer.
let answer: AccountsResponse | null = null;
let pending: Promise<void> | null = null;
const listeners = new Set<(a: AccountsResponse | null) => void>();

export function putAccounts(next: AccountsResponse | null): void {
  answer = next;
  listeners.forEach((l) => l(next));
}

/** Keep the level of thinking of an account; every part of the page shows it at once. */
export async function saveEffort(key: string, effort: Effort): Promise<void> {
  const r = await api.setAccountEffort(key, effort);
  if (answer) putAccounts({ ...answer, accounts: answer.accounts.map((a) => (a.key === key ? { ...a, effort: r.effort } : a)) });
}

export function loadAccounts(refresh = false): Promise<void> {
  pending ??= api
    .accounts(refresh)
    .then((a) => {
      if (Array.isArray(a?.accounts)) putAccounts(a);
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** The accounts, asked for only once `wanted`: somebody who translates locally never starts the programs. */
export function useAccounts(wanted: boolean): AccountsResponse | null {
  const [value, setValue] = useState(answer);
  useEffect(() => {
    listeners.add(setValue);
    setValue(answer);
    return () => {
      listeners.delete(setValue);
    };
  }, []);
  useEffect(() => {
    if (wanted && answer === null) loadAccounts().catch(() => undefined);
  }, [wanted]);
  return value;
}
