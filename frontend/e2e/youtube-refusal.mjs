// A YouTube link that is refused, in real Edge: tried again by itself, explained in Slovak, and the sign-in of a browser
// offered right there. YouTube's answers are made up, so nothing is asked of it. Usage: node e2e/youtube-refusal.mjs [out dir]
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
await page.addInitScript(() => localStorage.setItem("localdub.lang", "sk"));
const tool = (version) => ({ available: true, version, error: null });
await page.route("**/api/youtube/status", (route) =>
  route.fulfill({ json: { installed: true, yt_dlp: tool("2026.10.26"), deno: tool("deno 2.9.8"), qualities: ["auto", "720"], browsers: ["none", "edge", "chrome", "firefox"] } }),
);
const advice = "YouTube refuses for the moment because it checks for robots. Try again later, or use the sign-in of your browser";
const raw = "ERROR: [youtube] abc: Sign in to confirm you're not a bot. Use --cookies-from-browser or --cookies for the authentication.";
const asked = [];
await page.route("**/api/youtube/info", (route) => {
  const body = route.request().postDataJSON();
  asked.push(body);
  return body.cookies_browser === "firefox"
    ? route.fulfill({ json: { id: "abc", title: "Ukážkové video", uploader: "Niekto", thumbnail: null, duration: 125, is_live: false } })
    : route.fulfill({ status: 422, json: { detail: `${advice}: ${raw}`, code: "bot_check", advice, raw, temporary: true } });
});
await page.goto(`${BASE}/`);
await page.getByLabel("Odkazy na YouTube (jeden na riadok)").fill("https://www.youtube.com/watch?v=abc");
await page.getByRole("button", { name: "Skontrolovať odkaz" }).click();
await page.getByText("YouTube požiadavku na chvíľu odmietol. Skúša sa znova (2 z 4)…").waitFor();
check((await page.getByRole("alert").count()) === 0, "no error while it is still trying");
await page.screenshot({ path: `${out}/youtube_trying.png` });
const alert = page.getByRole("alert");
await alert.waitFor();
check(asked.length === 4 && asked[3].refresh === true && !asked[2].refresh, "asked four times, yt-dlp updated before the last");
const words = await alert.innerText();
check(words.includes("YouTube teraz odmieta") && !words.includes("ERROR"), "explained in Slovak, the program's words folded away");
await page.screenshot({ path: `${out}/youtube_refused.png` });
await alert.getByText("Čo odpovedal YouTube").click();
check((await alert.innerText()).includes("not a bot"), "they can be unfolded");
await page.getByRole("button", { name: "Mozilla Firefox" }).click();
await page.getByTestId("youtube-card").waitFor();
check(asked.at(-1).cookies_browser === "firefox" && (await alert.count()) === 0, "works with the sign-in of Firefox");
console.log(failed === 0 ? "ALL PASSED" : `${failed} FAILED`);
await closeBrowser(browser);
process.exit(failed === 0 ? 0 : 1);
