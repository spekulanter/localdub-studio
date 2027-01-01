// Two things people look for and must find, in real Edge: a new version of the program asked for by hand while the window
// is open, and the level of thinking next to the translator of a new dub. The answers of GitHub and of the accounts are
// made up. Usage: node e2e/look-now.mjs [out dir]
import { mkdirSync } from "node:fs";
import { BASE, closeBrowser, launch } from "./browser.mjs";

setTimeout(() => process.exit(2), 60000).unref();
const out = process.argv[2] ?? "../work/shots";
mkdirSync(out, { recursive: true });
const { browser, page } = await launch({ width: 1200, height: 900 });
page.setDefaultTimeout(15000);
let failed = 0;
const check = (ok, what) => {
  console.log(ok ? "PASS " : "FAIL ", what);
  if (!ok) failed += 1;
};
await page.addInitScript(() => {
  localStorage.setItem("localdub.lang", "sk");
  localStorage.setItem("localdub.accounts", "on");
  localStorage.setItem("localdub.newdub", JSON.stringify({ llm_model: "@claude/sonnet" }));
});
let published = false;
const none = { current: "0.7.3", available: false, version: null, notes: null, page: null, asset: null, size: null, error: null, download: { status: "idle", done: 0, total: 0, error: null } };
await page.route("**/api/update*", (route) =>
  // as the server does it: the remembered answer, unless it is asked to look again
  route.fulfill({ json: published && route.request().url().includes("refresh") ? { ...none, available: true, version: "0.8.0", size: 14_000_000, page: "https://example.org" } : none }),
);
await page.route("**/api/options*", async (route) => {
  const r = await route.fetch();
  return route.fulfill({ json: { ...(await r.json()), cloud_accounts: true } });
});
const all = ["low", "medium", "high", "xhigh", "max"];
let effort = "medium";
await page.route("**/api/accounts*", (route) => {
  const claude = { key: "claude", title: "Claude", program: "Claude Code", install_url: "https://example.org", installed: true, signed_in: true, plan: "max", pays_per_use: false, effort, models: [{ id: "@claude/opus", name: "Claude Opus 5.6", default: true, efforts: all }, { id: "@claude/sonnet", name: "Claude Sonnet 5.6", default: false, efforts: all }] };
  return route.fulfill({ json: { enabled: true, accounts: [claude], selected: null } });
});
await page.route("**/api/accounts/claude/effort", (route) => {
  effort = route.request().postDataJSON().effort;
  return route.fulfill({ json: { effort } });
});

await page.goto(`${BASE}/`);
const level = page.getByLabel("Ako veľmi Claude premýšľa");
await level.waitFor();
check((await level.inputValue()) === "medium", "the level stands next to the translator, medium at first");
await level.scrollIntoViewIfNeeded();
await level.selectOption({ label: "vysoké" });
await page.getByText("Na väčšinu videí stačí stredná.", { exact: false }).first().waitFor();
check(effort === "high", "another level is kept on the server");
await page.screenshot({ path: `${out}/effort_new_dub.png` });
await page.reload();
await level.waitFor();
check((await level.inputValue()) === "high", "and still there after a reload");

const settings = page.getByRole("button", { name: "Nastavenia aplikácie" });
const look = page.getByRole("button", { name: /Skontrolovať novú verziu teraz/ });
await settings.click();
await look.click();
await page.getByText("Máte najnovšiu verziu (0.7.3).").waitFor();
await page.screenshot({ path: `${out}/look_newest.png` });
check((await page.getByTestId("update-banner").count()) === 0, "nothing newer: said in the menu");
published = true; // while the window stays open
await look.click();
await page.getByTestId("update-banner").waitFor();
check(await page.getByText("Je dostupná verzia 0.8.0 (máte 0.7.3).").isVisible(), "a version published meanwhile is offered at once");
await page.screenshot({ path: `${out}/look_found.png` });
console.log(failed === 0 ? "ALL PASSED" : `${failed} FAILED`);
await closeBrowser(browser);
process.exit(failed === 0 ? 0 : 1);
