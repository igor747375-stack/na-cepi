// Тест игровых событий: смерть в лаве → респавн на чекпоинте (оба), победа → экран на обоих.
import { chromium } from "playwright";
import { createServer } from "http";
import { readFile } from "fs/promises";
import { extname, join } from "path";

const root = process.cwd() + "/dist";
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer(async (req, res) => {
  let p = req.url.split("?")[0]; if (p === "/") p = "/index.html";
  try { const d = await readFile(join(root, p)); res.writeHead(200, { "content-type": types[extname(p)] ?? "text/plain" }); res.end(d); }
  catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, r));
const browser = await chromium.launch({ executablePath: "/opt/ms-playwright/chromium-1247/chrome-linux64/chrome", headless: false, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const errs = [];
const A = await ctx.newPage(); A.on("pageerror", e => errs.push("A:" + String(e).slice(0, 150)));
const B = await ctx.newPage(); B.on("pageerror", e => errs.push("B:" + String(e).slice(0, 150)));
const base = `http://127.0.0.1:${server.address().port}/`;

await A.goto(base);
await A.waitForSelector('.screen[data-s="title"].visible', { timeout: 15000 });
await A.keyboard.press("Space");
await A.waitForSelector('.screen[data-s="lobby"].visible', { timeout: 15000 });
await A.waitForTimeout(1000);
const code = (await A.textContent(".bigcode")).trim();

await B.goto(base);
await B.waitForSelector('.screen[data-s="title"].visible', { timeout: 15000 });
await B.fill('input[data-e="code"]', code);
await B.click('button[data-a="join"]');
await B.waitForSelector(".hudbar.visible", { timeout: 15000 });
await A.waitForTimeout(600);

// --- смерть в лаве: хост взлетает, лава догоняет, оба респаунятся
await A.bringToFront();
await A.evaluate(() => window.__debugApi.kill());
await A.waitForTimeout(1200);
const fallsA = await A.textContent("[data-e='falls']");
const fallsB = await B.textContent("[data-e='falls']");
const yA = (await A.evaluate(() => window.__gameProbe())).y;
console.log("falls A/B:", fallsA, fallsB, "| respawn y:", yA.toFixed(2), Number(fallsA) >= 1 && Number(fallsB) >= 1 && yA < 3 ? "OK" : "FAIL");

// --- победа: телепорт обоих на вершину → win-экраны на обоих клиентах
await A.bringToFront();
await A.evaluate(() => window.__debugApi.winNow());
await A.waitForSelector('.screen[data-s="win"].visible', { timeout: 8000 });
await B.waitForSelector('.screen[data-s="win"].visible', { timeout: 8000 });
console.log("WIN screens on both: OK");
await A.screenshot({ path: "verification-shots/win-host.png" });
await B.screenshot({ path: "verification-shots/win-guest.png" });

// --- рестарт: хост жмёт «Ещё раз», у гостя игра пересобирается
await A.click('button[data-a="restart"]');
let stB = "";
for (let i = 0; i < 20; i++) {
  await A.waitForTimeout(500);
  stB = JSON.stringify(await B.evaluate(() => window.__debugGame()));
  if (stB.includes('"state":"playing"') && (await B.evaluate(() => document.querySelector(".hudbar")?.classList.contains("visible")))) break;
}
console.log("B after restart:", stB);
const hudB = await B.evaluate(() => document.querySelector(".hudbar")?.classList.contains("visible"));
const stA = (await A.evaluate(() => window.__debugGame())).state;
console.log("restart states:", stA, "hudB:", hudB, stA === "playing" && hudB ? "OK" : "FAIL");

// --- разрыв: гость уходит → у хоста ошибка
await B.close();
await A.waitForSelector('.screen[data-s="error"].visible', { timeout: 8000 });
console.log("disconnect error on host: OK");
await A.screenshot({ path: "verification-shots/disconnect.png" });

console.log("pageerrors:", errs.length ? errs : "none");
console.log(errs.length === 0 ? "EVENTS OK" : "EVENTS FAIL");
await browser.close(); server.close();
