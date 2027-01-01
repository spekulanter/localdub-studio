// New dub keeps what was chosen when the user visits another page, and after a reload. Usage: node e2e/remember.mjs
import { BASE, closeBrowser, launch } from "./browser.mjs";

setTimeout(() => process.exit(2), 90000).unref();
const { browser, page } = await launch({ width: 1200, height: 1000 });
page.setDefaultTimeout(20000);
await page.addInitScript(() => {
  if (!sessionStorage.getItem("seen")) { localStorage.clear(); sessionStorage.setItem("seen", "1"); }
  localStorage.setItem("localdub.lang", "en");
});
await page.goto(`${BASE}/`);
await page.getByRole("heading", { name: "New dub" }).waitFor();
const voice = () => page.locator('input[name="voice"]:checked').inputValue();
const radios = () => page.locator('input[name="original_audio"]').evaluateAll((els) => els.map((e) => e.checked));
console.log("first start: voice", await voice(), "| radios", await radios());
await page.locator('input[name="voice"][value="F2"]').check({ force: true });
await page.getByRole("radio", { name: /Dub only/ }).check();
await page.locator("aside").getByText("AI models", { exact: true }).click();
await page.getByRole("heading", { name: "AI models" }).waitFor();
await page.locator("aside").getByText("New dub", { exact: true }).click();
await page.getByRole("heading", { name: "New dub" }).waitFor();
console.log("after visiting AI models: voice", await voice(), "| radios", await radios());
await page.reload();
await page.getByRole("heading", { name: "New dub" }).waitFor();
console.log("after reload: voice", await voice(), "| radios", await radios());
await closeBrowser(browser);
process.exit(0);
