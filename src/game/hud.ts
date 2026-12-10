/**
 * hud.ts — все DOM-экраны: главное меню (играть / персонаж / настройки / выход),
 * лобби, HUD в игре, пауза, победа, ошибки.
 * Игра сама рисует это поверх canvas; React не участвует (нет перерисовок по кадрам).
 */

import { HATS, PALETTE, Hat, Look, Settings } from "./customize";

export type Screen =
  | "title" | "char" | "settings" | "exit"
  | "lobby" | "joining" | "hud" | "pause" | "win" | "error" | "none";

export interface HudCallbacks {
  onCreate: () => void;
  onJoin: (code: string) => void;
  onLocal: () => void;
  onSolo: () => void;
  onTest: (kind: "fly" | "lava" | "cp" | "resp") => void;
  onCopy: (code: string) => void;
  onResume: () => void;
  onRestart: () => void;
  onMenu: () => void;
  onExit: () => void;
  onLookChange: (look: Look) => void;
  onSettingsChange: (s: Settings) => void;
  onUiSound: (kind: "hover" | "click" | "back") => void;
}

export class Hud {
  private root: HTMLElement;
  private els: Record<string, HTMLElement> = {};
  private cb: HudCallbacks;
  current: Screen = "none";
  private lastHud = 0;
  private look: Look;
  private settings: Settings;

  constructor(parent: HTMLElement, cb: HudCallbacks, look: Look, settings: Settings) {
    this.cb = cb;
    this.look = { ...look };
    this.settings = { ...settings };
    this.root = document.createElement("div");
    this.root.id = "hud-root";
    parent.appendChild(this.root);
    this.root.innerHTML = `
      <div class="screen" data-s="title">
        <div class="panel title-panel">
          <div class="logo-chain">⛓</div>
          <h1>НА&nbsp;ЦЕПИ</h1>
          <p class="sub">побег из ада вдвоём · цепь крепче дружбы</p>
          <div class="menu">
            <button class="btn primary" data-a="create">Играть онлайн</button>
            <div class="join-row">
              <input data-e="code" maxlength="4" placeholder="КОД" autocomplete="off" spellcheck="false"/>
              <button class="btn" data-a="join">Подключиться</button>
            </div>
            <div class="menu-2col">
              <button class="btn" data-a="char">Персонаж</button>
              <button class="btn" data-a="settings">Настройки</button>
            </div>
            <button class="btn ghost" data-a="local" data-testid="btn-local">Локально — две вкладки (Space)</button>
            <button class="btn ghost" data-a="solo">Тренировка — соло (тест-режим)</button>
            <button class="btn ghost" data-a="exit">Выход</button>
          </div>
          <p class="hint">WASD — движение · Space — прыжок · E — подтянуть напарника · мышь — камера · M — звук</p>
          <p class="err" data-e="titleErr"></p>
        </div>
      </div>

      <div class="screen" data-s="char">
        <div class="panel char-panel">
          <h2>Персонаж</h2>
          <div class="char-preview" data-e="charPreview"></div>
          <div class="swatches" data-e="swatches"></div>
          <div class="hat-row" data-e="hats"></div>
          <button class="btn" data-a="backTitle">Назад</button>
        </div>
      </div>

      <div class="screen" data-s="settings">
        <div class="panel settings-panel">
          <h2>Настройки</h2>
          <div class="set-row">
            <label>Чувствительность мыши</label>
            <input type="range" min="0.3" max="2.5" step="0.05" data-e="sens"/>
            <span class="set-val" data-e="sensVal"></span>
          </div>
          <div class="set-row">
            <label>Громкость</label>
            <input type="range" min="0" max="1" step="0.05" data-e="vol"/>
            <span class="set-val" data-e="volVal"></span>
          </div>
          <label class="chk"><input type="checkbox" data-e="invert"/> Инвертировать камеру по вертикали</label>
          <div class="set-row">
            <label>Качество графики</label>
            <button class="btn" data-a="quality" data-e="qualityBtn"></button>
          </div>
          <button class="btn" data-a="backTitle">Назад</button>
        </div>
      </div>

      <div class="screen" data-s="exit">
        <div class="panel">
          <h2>Выход</h2>
          <p class="status">Браузер не даёт закрыть вкладку сам — закрой её сам. Ад тебя запомнит.</p>
          <button class="btn primary" data-a="backTitle">Вернуться в меню</button>
        </div>
      </div>

      <div class="screen" data-s="lobby">
        <div class="panel">
          <h2>Комната создана</h2>
          <div class="bigcode" data-e="lobbyCode">····</div>
          <button class="btn" data-a="copy">Скопировать ссылку-приглашение</button>
          <p class="status" data-e="lobbyStatus">Ждём второго игрока… игра уже началась, можешь разминаться</p>
        </div>
      </div>
      <div class="screen" data-s="joining">
        <div class="panel"><h2 data-e="joinText">Подключаемся…</h2></div>
      </div>
      <div class="screen" data-s="pause">
        <div class="panel">
          <h2>Пауза</h2>
          <p class="status">Внимание: игра продолжается — лава не ждёт</p>
          <button class="btn primary" data-a="resume">Продолжить</button>
          <button class="btn ghost" data-a="menu">В меню</button>
        </div>
      </div>
      <div class="screen" data-s="win">
        <div class="panel">
          <h2>ВЫ СБЕЖАЛИ ИЗ АДА</h2>
          <p class="status" data-e="winStats"></p>
          <div class="row">
            <button class="btn primary" data-a="restart" data-e="btnAgain">Ещё раз</button>
            <button class="btn ghost" data-a="menu">В меню</button>
          </div>
        </div>
      </div>
      <div class="screen" data-s="error">
        <div class="panel">
          <h2>Обрыв связи</h2>
          <p class="status" data-e="errText"></p>
          <button class="btn primary" data-a="menu">В меню</button>
        </div>
      </div>
      <div class="hudbar">
        <div class="hud-left">
          <div class="hud-height"><span data-e="height">0</span> м</div>
          <div class="hud-sub">падений: <span data-e="falls">0</span> · <span data-e="time">0:00</span></div>
        </div>
        <div class="hud-right">
          <div class="hud-code">код: <b data-e="hudCode">—</b></div>
          <button class="btn mini" data-a="copyHud">скопировать ссылку</button>
          <div class="hud-sub" data-e="muteState">M — звук вкл</div>
        </div>
        <div class="hud-center" data-e="flash"></div>
        <div class="test-panel">
          <span class="test-label">ТЕСТ</span>
          <button class="btn mini" data-a="soloFly" title="F">F · полёт</button>
          <button class="btn mini" data-a="soloLava" title="L">L · лава</button>
          <button class="btn mini" data-a="soloCp" title="K">K · чекпоинт +</button>
          <button class="btn mini" data-a="soloResp" title="J">J · на чекпоинт</button>
        </div>
      </div>`;

    this.root.querySelectorAll<HTMLElement>("[data-s]").forEach((el) => {
      this.els[el.dataset.s!] = el;
    });
    this.root.querySelectorAll<HTMLElement>("[data-e]").forEach((el) => {
      this.els[el.dataset.e!] = el;
    });

    this.buildCharControls();
    this.syncSettingsInputs();

    this.root.addEventListener("click", (e) => {
      const b = (e.target as HTMLElement).closest("[data-a]") as HTMLElement | null;
      if (!b) return;
      const a = b.dataset.a!;
      if (a === "create") { this.cb.onUiSound("click"); this.cb.onCreate(); }
      else if (a === "join") { this.cb.onUiSound("click"); this.cb.onJoin(this.getCodeInput()); }
      else if (a === "local") { this.cb.onUiSound("click"); this.cb.onLocal(); }
      else if (a === "solo") { this.cb.onUiSound("click"); this.cb.onSolo(); }
      else if (a === "soloFly") { this.cb.onUiSound("click"); this.cb.onTest("fly"); }
      else if (a === "soloLava") { this.cb.onUiSound("click"); this.cb.onTest("lava"); }
      else if (a === "soloCp") { this.cb.onUiSound("click"); this.cb.onTest("cp"); }
      else if (a === "soloResp") { this.cb.onUiSound("click"); this.cb.onTest("resp"); }
      else if (a === "char") { this.cb.onUiSound("click"); this.show("char"); }
      else if (a === "settings") { this.cb.onUiSound("click"); this.show("settings"); }
      else if (a === "exit") { this.cb.onUiSound("click"); this.cb.onExit(); }
      else if (a === "backTitle") { this.cb.onUiSound("back"); this.show("title"); }
      else if (a === "quality") { this.toggleQuality(); }
      else if (a === "copy") { this.cb.onUiSound("click"); this.cb.onCopy(this.els.lobbyCode.textContent?.trim() ?? ""); }
      else if (a === "copyHud") { this.cb.onUiSound("click"); this.cb.onCopy(this.els.hudCode.textContent?.trim() ?? ""); }
      else if (a === "resume") { this.cb.onUiSound("click"); this.cb.onResume(); }
      else if (a === "restart") { this.cb.onUiSound("click"); this.cb.onRestart(); }
      else if (a === "menu") { this.cb.onUiSound("back"); this.cb.onMenu(); }
    });
    this.root.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.target as HTMLElement).dataset.e === "code") {
        this.cb.onUiSound("click");
        this.cb.onJoin(this.getCodeInput());
      }
    });
    // звук наведения на любую кнопку
    this.root.addEventListener("mouseover", (e) => {
      const b = (e.target as HTMLElement).closest(".btn") as HTMLElement | null;
      if (b && !b.classList.contains("hovered")) {
        b.classList.add("hovered");
        this.cb.onUiSound("hover");
        setTimeout(() => b.classList.remove("hovered"), 300);
      }
    });
    // настройки: живой ввод
    (this.els.sens as HTMLInputElement).addEventListener("input", () => {
      this.settings.sens = Number((this.els.sens as HTMLInputElement).value);
      this.syncSettingsInputs();
      this.cb.onSettingsChange({ ...this.settings });
    });
    (this.els.vol as HTMLInputElement).addEventListener("input", () => {
      this.settings.volume = Number((this.els.vol as HTMLInputElement).value);
      this.syncSettingsInputs();
      this.cb.onSettingsChange({ ...this.settings });
    });
    (this.els.invert as HTMLInputElement).addEventListener("change", () => {
      this.settings.invertY = (this.els.invert as HTMLInputElement).checked;
      this.cb.onSettingsChange({ ...this.settings });
    });
  }

  // -------------------------------------------------------------------------
  // Экран персонажа
  // -------------------------------------------------------------------------
  private buildCharControls(): void {
    const sw = this.els.swatches;
    sw.innerHTML = "";
    for (const p of PALETTE) {
      const b = document.createElement("button");
      b.className = "swatch";
      b.style.background = `#${p.value.toString(16).padStart(6, "0")}`;
      b.title = p.name;
      b.dataset.color = String(p.value);
      b.addEventListener("click", () => {
        this.look.color = p.value;
        this.syncCharControls();
        this.cb.onUiSound("click");
        this.cb.onLookChange({ ...this.look });
      });
      sw.appendChild(b);
    }
    const hats = this.els.hats;
    hats.innerHTML = "";
    for (const h of HATS) {
      const b = document.createElement("button");
      b.className = "btn hat-btn";
      b.textContent = h.name;
      b.dataset.hat = h.id;
      b.addEventListener("click", () => {
        this.look.hat = h.id;
        this.syncCharControls();
        this.cb.onUiSound("click");
        this.cb.onLookChange({ ...this.look });
      });
      hats.appendChild(b);
    }
    this.syncCharControls();
  }

  private syncCharControls(): void {
    this.els.swatches.querySelectorAll<HTMLElement>(".swatch").forEach((el) => {
      el.classList.toggle("sel", Number(el.dataset.color) === this.look.color);
    });
    this.els.hats.querySelectorAll<HTMLElement>(".hat-btn").forEach((el) => {
      el.classList.toggle("sel", el.dataset.hat === this.look.hat);
    });
  }

  /** Контейнер, куда игра поместит 3D-превью персонажа. */
  charPreviewHost(): HTMLElement {
    return this.els.charPreview;
  }

  // -------------------------------------------------------------------------
  // Экран настроек
  // -------------------------------------------------------------------------
  private syncSettingsInputs(): void {
    (this.els.sens as HTMLInputElement).value = String(this.settings.sens);
    this.els.sensVal.textContent = `${this.settings.sens.toFixed(2)}×`;
    (this.els.vol as HTMLInputElement).value = String(this.settings.volume);
    this.els.volVal.textContent = `${Math.round(this.settings.volume * 100)}%`;
    (this.els.invert as HTMLInputElement).checked = this.settings.invertY;
    this.els.qualityBtn.textContent = this.settings.quality === "high" ? "Высокое" : "Низкое";
  }

  private toggleQuality(): void {
    this.settings.quality = this.settings.quality === "high" ? "low" : "high";
    this.syncSettingsInputs();
    this.cb.onUiSound("click");
    this.cb.onSettingsChange({ ...this.settings });
  }

  // -------------------------------------------------------------------------
  // Простые сеттеры
  // -------------------------------------------------------------------------
  private getCodeInput(): string {
    const el = this.root.querySelector<HTMLInputElement>('input[data-e="code"]');
    return (el?.value ?? "").trim().toUpperCase();
  }

  setTitleError(msg: string): void {
    this.els.titleErr.textContent = msg;
  }

  setJoinText(t: string): void {
    this.els.joinText.textContent = t;
  }

  show(s: Screen): void {
    this.current = s;
    for (const [name, el] of Object.entries(this.els)) {
      if (el.classList.contains("screen")) el.classList.toggle("visible", name === s);
    }
    this.root.querySelector(".hudbar")?.classList.toggle("visible", s === "hud" || s === "pause");
  }

  /** Панель тест-инструментов видна только в соло-режиме. */
  setSolo(v: boolean): void {
    this.root.querySelector(".hudbar")?.classList.toggle("solo", v);
  }

  setLobby(code: string): void {
    this.els.lobbyCode.textContent = code;
    this.els.hudCode.textContent = code;
  }

  setLobbyStatus(t: string): void {
    this.els.lobbyStatus.textContent = t;
  }

  flash(t: string, kind: "bad" | "good"): void {
    const el = this.els.flash;
    el.textContent = t;
    el.className = `hud-center show ${kind}`;
    setTimeout(() => el.classList.remove("show"), 1400);
  }

  showWin(stats: string, canRestart: boolean): void {
    this.els.winStats.textContent = stats;
    (this.els.btnAgain as HTMLButtonElement).style.display = canRestart ? "" : "none";
    this.show("win");
  }

  showError(msg: string): void {
    this.els.errText.textContent = msg;
    this.show("error");
  }

  setMute(muted: boolean): void {
    this.els.muteState.textContent = muted ? "M — звук выкл" : "M — звук вкл";
  }

  updateHud(height: number, falls: number, timeSec: number, now: number): void {
    if (now - this.lastHud < 0.2) return;
    this.lastHud = now;
    this.els.height.textContent = String(Math.max(0, Math.round(height)));
    this.els.falls.textContent = String(falls);
    const m = Math.floor(timeSec / 60);
    const s = Math.floor(timeSec % 60);
    this.els.time.textContent = `${m}:${String(s).padStart(2, "0")}`;
  }

  destroy(): void {
    this.root.remove();
  }
}
