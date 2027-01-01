// The switch of the Claude and ChatGPT accounts in real Edge: off at first, remembered, and followed by every page.
// The answers about the accounts are made up, so the real programs are never started. Usage: node e2e/accounts.mjs [out dir]
import { mkdirSync } from "node:fs";
import { BASE, closeBrowser, launch } from "./browser.mjs";

setTimeout(() => process.exit(2), 100000).unref();
const out = process.argv[2] ?? "../work/shots";
mkdirSync(out, { recursive: true });
const { browser, page } = await launch({ width: 1200, height: 860 });
page.setDefaultTimeout(15000);
let failed = 0;
const check = (ok, what) => {
  console.log(ok ? "PASS " : "FAIL ", what);
  if (!ok) failed += 1;
};
await page.addInitScript(() => localStorage.setItem("localdub.lang", "sk"));
let asked = 0;
await page.route("**/api/accounts*", (route) => {
  asked += 1;
  const claude = { key: "claude", title: "Claude", program: "Claude Code", install_url: "https://example.org", installed: true, signed_in: true, plan: "max", pays_per_use: false, effort: "medium", models: [{ id: "@claude/opus", name: "Claude Opus", default: true, efforts: ["low", "medium", "high"] }] };
  return route.fulfill({ json: { enabled: true, accounts: [claude], selected: null } });
});
await page.route("**/api/accounts/claude/effort", (route) => route.fulfill({ json: route.request().postDataJSON() }));
const onServer = async () => (await (await page.request.get(`${BASE}/api/options`)).json()).cloud_accounts;
const settings = page.getByRole("button", { name: "Nastavenia aplikácie" });
const toggle = page.getByRole("switch", { name: /Účty Claude a ChatGPT/ });
const words = async () => (await page.locator("main").innerText()).match(/Claude|ChatGPT|Anthropic|OpenAI/g) ?? [];

await page.request.put(`${BASE}/api/settings`, { data: { cloud_accounts: null } }); // as on a new computer
await page.goto(`${BASE}/`);
await page.getByRole("radio", { name: /M1/ }).waitFor({ state: "attached" });
check((await onServer()) === false, "off on the server at first");
check((await words()).length === 0, "the new-dub page does not mention the accounts");
await page.goto(`${BASE}/#/models`);
await page.waitForTimeout(800);
check((await words()).length === 0, "the AI models page does not mention them either");
check(asked === 0, "nobody was asked about an account");
await settings.click();
check(!(await toggle.isChecked()), "the switch is off");
await page.screenshot({ path: `${out}/accounts_off.png` });
await toggle.click();
await page.getByRole("button", { name: "Prihlásiť sa a vybrať model" }).waitFor();
check((await onServer()) === true, "switched on: the server knows it");
await page.screenshot({ path: `${out}/accounts_on.png` });
await page.getByRole("button", { name: "Prihlásiť sa a vybrať model" }).click();
await page.getByTestId("account-claude").waitFor();
check(asked > 0, "the accounts are shown on the AI models page");
const level = page.getByLabel("Ako veľmi Claude premýšľa");
check((await level.inputValue()) === "medium", "the level of thinking is medium at first");
await level.selectOption({ label: "Premýšľanie: vysoké" });
await page.getByText("Na väčšinu videí stačí stredná.", { exact: false }).first().waitFor();
check((await level.inputValue()) === "high", "another level can be chosen");
await page.screenshot({ path: `${out}/accounts_models.png` });
await page.reload();
await settings.click();
check(await toggle.isChecked(), "still on after a reload");
await toggle.click();
await page.getByRole("button", { name: "Prihlásiť sa a vybrať model" }).waitFor({ state: "detached" });
check((await onServer()) === false, "switched off again");
await page.keyboard.press("Escape");
await page.waitForTimeout(500);
check((await words()).length === 0, "and gone from the page");
console.log(failed === 0 ? "ALL PASSED" : `${failed} FAILED`);
await closeBrowser(browser);
process.exit(failed === 0 ? 0 : 1);
