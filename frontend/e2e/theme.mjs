// Dark mode switch and the new source languages in real Edge. Usage: node e2e/theme.mjs [out dir]
import { mkdirSync } from "node:fs";
import { BASE, closeBrowser, launch } from "./browser.mjs";

setTimeout(() => process.exit(2), 100000).unref();
const out = process.argv[2] ?? "../work/shots";
mkdirSync(out, { recursive: true });
const { browser, page } = await launch({ width: 1360, height: 900 });
page.setDefaultTimeout(20000);
await page.addInitScript(() => localStorage.setItem("localdub.lang", "en"));
await page.emulateMedia({ colorScheme: "light" });
await page.goto(`${BASE}/`);
await page.getByRole("button", { name: "Switch to the dark theme" }).click();
await page.waitForTimeout(400);
console.log("theme attr:", await page.evaluate(() => document.documentElement.dataset.theme));
console.log("languages:", (await page.locator(".page select").first().innerText()).replace(/\n/g, ", "));
await page.screenshot({ path: `${out}/ui_dark_toggle_new.png`, fullPage: true });
await page.reload();
console.log("after reload:", await page.evaluate(() => document.documentElement.dataset.theme));
await page.getByRole("button", { name: "Switch to the light theme" }).click();
console.log("light:", await page.evaluate(() => document.documentElement.dataset.theme));
await page.getByRole("button", { name: "App settings" }).click();
await page.getByRole("switch", { name: "Follow the system theme" }).click();
console.log("system (emulated light):", await page.evaluate(() => document.documentElement.dataset.theme));
await closeBrowser(browser);
process.exit(0);
