// Двухвкладочный e2e-тест: хост (Space) + гость (код) через BroadcastChannel.
// Проверяет сквозную синхронизацию: ввод гостя → хост → снапшоты → рендер гостя.
import { chromium } from "playwright";
import { createServer } from "http";
import { readFile } from "fs/promises";
import { extname, join } from "path";

const root = process.cwd() + "/dist";
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer(async (req, res) => {
  let p = req.url.split("?")[0];
  if (p === "/") p = "/index.html";
  try {
    const data = await readFile(join(root, p));
    res.writeHead(200, { "content-type": types[extname(p)] ?? "application/octet-stream" });
    res.end(data);
  } catch { res.writeHead(404); res.end(); }
});
await new Promise(r => server.listen(0, r));
const port = server.address().port;

const browser = await chromium.launch({
  executablePath: "/opt/ms-playwright/chromium-1247/chrome-linux64/chrome",
  headless: false,
  args: [
    "--no-sandbox", "--disable-dev-shm-usage",
    // обе вкладки должны крутить rAF независимо от фокуса
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
  ],
});

const errorsA = [], errorsB = [];
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const A = await ctx.newPage();
A.on("pageerror", e => errorsA.push(String(e)));
A.on("console", m => { if (m.type() === "error") errorsA.push(m.text()); });
const B = await ctx.newPage();
B.on("pageerror", e => errorsB.push(String(e)));
B.on("console", m => { if (m.type() === "error") errorsB.push(m.text()); });

const base = `http://127.0.0.1:${port}/`;
await A.goto(base);
await A.waitForSelector('.screen[data-s="title"].visible', { timeout: 15000 });

// хост: Space → локальная комната
await A.keyboard.press("Space");
await A.waitForSelector('.screen[data-s="lobby"].visible', { timeout: 15000 });
await A.waitForTimeout(1500);
const code = (await A.textContent(".bigcode")).trim();
console.log("ROOM CODE:", code);

// гость: ввод кода, подключение
await B.goto(base);
await B.waitForSelector('.screen[data-s="title"].visible', { timeout: 15000 });
await B.fill('input[data-e="code"]', code);
await B.click('button[data-a="join"]');

// оба в игре?
await B.waitForSelector(".hudbar.visible", { timeout: 15000 });
await A.waitForTimeout(500);
const hudA = await A.evaluate(() => document.querySelector(".hudbar")?.classList.contains("visible"));
console.log("A hudbar:", hudA, "| B hudbar: true");
const statusA = await A.textContent("[data-e='lobbyStatus']");
console.log("A lobby status:", statusA.trim());

// 1) хост двигается сам (локальная физика)
await A.bringToFront();
await A.waitForTimeout(200);
const pA0 = await A.evaluate(() => window.__gameProbe());
await A.keyboard.down("KeyW");
await A.waitForTimeout(900);
await A.keyboard.up("KeyW");
const pA1 = await A.evaluate(() => window.__gameProbe());
const movedA = Math.hypot(pA1.x - pA0.x, pA1.z - pA0.z);
console.log("HOST moved:", movedA.toFixed(2), "m", movedA > 1 ? "OK" : "FAIL");

// 2) гость двигается (полный сетевой круг: ввод→хост→снапшот→рендер)
await B.bringToFront();
await B.waitForTimeout(400);
const pB0 = await B.evaluate(() => window.__gameProbe());
await B.keyboard.down("KeyD");
await B.waitForTimeout(1200);
await B.keyboard.up("KeyD");
const pB1 = await B.evaluate(() => window.__gameProbe());
const movedB = Math.hypot(pB1.x - pB0.x, pB1.z - pB0.z);
console.log("GUEST moved:", movedB.toFixed(2), "m", movedB > 0.8 ? "OK" : "FAIL");

// 3) прыжки обоих + E-подтяжка
await A.keyboard.press("Space");
await B.keyboard.press("Space");
await A.waitForTimeout(700);
await A.screenshot({ path: "verification-shots/twotab-host.png" });
await B.screenshot({ path: "verification-shots/twotab-guest.png" });

// 4) хост тянет напарника: гость стоит, хост отбегает и жмёт E
await A.keyboard.down("KeyS");
await A.waitForTimeout(1300);
await A.keyboard.up("KeyS");
await A.keyboard.down("KeyE");
await A.waitForTimeout(1500);
await A.keyboard.up("KeyE");
await A.screenshot({ path: "verification-shots/twotab-pull.png" });
const pB2 = await B.evaluate(() => window.__gameProbe());
console.log("GUEST pos after pull attempt:", JSON.stringify(pB2));

const heightA = await A.textContent("[data-e='height']");
const falls = await A.textContent("[data-e='falls']");
console.log("HUD height:", heightA, "falls:", falls);

console.log("ERRORS A:", errorsA.length ? errorsA.slice(0, 5) : "none");
console.log("ERRORS B:", errorsB.length ? errorsB.slice(0, 5) : "none");
console.log(movedA > 1 && movedB > 0.8 && errorsA.length === 0 && errorsB.length === 0 ? "TWOTAB OK" : "TWOTAB FAIL");

await browser.close();
server.close();
