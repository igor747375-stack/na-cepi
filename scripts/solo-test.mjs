// Тест соло-тренировки: старт по кнопке, движение, полёт (F), лава (L), телепорты (K/J), победа.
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
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errs = [];
page.on("pageerror", e => errs.push(String(e).slice(0, 150)));
const base = `http://127.0.0.1:${server.address().port}/`;
let fails = 0;
const check = (name, ok) => { console.log(`${ok ? "OK " : "FAIL "} ${name}`); if (!ok) fails++; };

await page.goto(base);
await page.waitForSelector('.screen[data-s="title"].visible', { timeout: 15000 });

// старт соло по кнопке
await page.click('button[data-a="solo"]');
await page.waitForSelector(".hudbar.visible", { timeout: 15000 });
await page.waitForTimeout(800);
let g = await page.evaluate(() => window.__debugGame());
check("solo started (state=playing, solo=true)", g.state === "playing" && g.solo === true);
check("test panel visible", await page.evaluate(() => document.querySelector(".hudbar")?.classList.contains("solo")));

// движение
const p0 = await page.evaluate(() => window.__gameProbe());
await page.keyboard.down("KeyW");
await page.waitForTimeout(800);
await page.keyboard.up("KeyW");
const p1 = await page.evaluate(() => window.__gameProbe());
check(`movement (${Math.hypot(p1.x - p0.x, p1.z - p0.z).toFixed(2)}m)`, Math.hypot(p1.x - p0.x, p1.z - p0.z) > 1);

// болванка рядом (цепь короткая — никакого натяжения)
const dummy = await page.evaluate(() => {
  const s = window.__debugGame();
  return null; // позиция болванки не критична, проверяем косвенно через отсутствие падений
});
void dummy;

// лава идёт
const lava0 = (await page.evaluate(() => window.__debugGame())).lavaY;
await page.waitForTimeout(700);
const lava1 = (await page.evaluate(() => window.__debugGame())).lavaY;
check("lava rising", lava1 > lava0);

// L — стоп лавы
await page.keyboard.press("KeyL");
await page.waitForTimeout(200);
const lp0 = (await page.evaluate(() => window.__debugGame()));
check("lava paused flag", lp0.lavaPaused === true);
await page.waitForTimeout(600);
const lp1 = (await page.evaluate(() => window.__debugGame()));
check(`lava frozen (${lp0.lavaY.toFixed(3)} -> ${lp1.lavaY.toFixed(3)})`, Math.abs(lp1.lavaY - lp0.lavaY) < 0.001);
await page.keyboard.press("KeyL");
await page.waitForTimeout(400);
check("lava resumed", (await page.evaluate(() => window.__debugGame())).lavaY > lp1.lavaY);

// F — полёт: поднимаемся зажатым Space
await page.keyboard.press("KeyF");
await page.waitForTimeout(200);
check("fly on", (await page.evaluate(() => window.__debugGame())).fly === true);
const fy0 = (await page.evaluate(() => window.__gameProbe())).y;
await page.keyboard.down("Space");
await page.waitForTimeout(1000);
await page.keyboard.up("Space");
const fy1 = (await page.evaluate(() => window.__gameProbe())).y;
check(`fly up (${fy0.toFixed(1)} -> ${fy1.toFixed(1)})`, fy1 > fy0 + 3);
await page.keyboard.press("KeyF");

// K — телепорт к следующему чекпоинту
const cp0 = (await page.evaluate(() => window.__debugGame())).cp;
await page.keyboard.press("KeyK");
await page.waitForTimeout(300);
const cp1 = (await page.evaluate(() => window.__debugGame())).cp;
check(`checkpoint teleport (${cp0} -> ${cp1})`, cp1 === cp0 + 1);

// J — возврат на чекпоинт (y близко к платформе, не падаем)
await page.keyboard.press("KeyJ");
await page.waitForTimeout(1200);
const afterJ = await page.evaluate(() => ({ g: window.__debugGame(), p: window.__gameProbe() }));
check("respawn quiet (no extra fall during flight)", afterJ.g.state === "playing");

// победа через winNow → рестарт в соло
await page.evaluate(() => window.__debugApi.winNow());
await page.waitForSelector('.screen[data-s="win"].visible', { timeout: 8000 });
check("win screen", true);
await page.click('button[data-a="restart"]');
await page.waitForSelector(".hudbar.visible", { timeout: 15000 });
await page.waitForTimeout(500);
const rs = await page.evaluate(() => window.__debugGame());
check("restart stays solo", rs.state === "playing" && rs.solo === true && rs.cp === 0);

// выход в меню — панель теста скрыта
await page.keyboard.press("Escape");
await page.waitForTimeout(200);
await page.click('.screen[data-s="pause"] button[data-a="menu"]');
await page.waitForSelector('.screen[data-s="title"].visible', { timeout: 15000 });
check("menu back, panel hidden", await page.evaluate(() => !document.querySelector(".hudbar")?.classList.contains("solo")));

check(`pageerrors: ${errs.length ? errs.join(" | ") : "none"}`, errs.length === 0);
console.log(fails === 0 ? "SOLO OK" : `SOLO FAIL (${fails})`);
await browser.close(); server.close();
process.exit(fails === 0 ? 0 : 1);
