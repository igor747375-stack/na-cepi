/**
 * hud.ts — все DOM-экраны: титул, лобби, HUD в игре, пауза, победа, ошибки.
 * Игра сама рисует это поверх canvas; React не участвует (нет перерисовок по кадрам).
 */

export type Screen = "title" | "lobby" | "joining" | "hud" | "pause" | "win" | "error" | "none";

export interface HudCallbacks {
  onCreate: () => void;
  onJoin: (code: string) => void;
  onLocal: () => void;
  onCopy: (code: string) => void;
  onResume: () => void;
  onRestart: () => void;
  onMenu: () => void;
}

export class Hud {
  private root: HTMLElement;
  private els: Record<string, HTMLElement> = {};
  private cb: HudCallbacks;
  private current: Screen = "none";
  private lastHud = 0;

  constructor(parent: HTMLElement, cb: HudCallbacks) {
    this.cb = cb;
    this.root = document.createElement("div");
    this.root.id = "hud-root";
    parent.appendChild(this.root);
    this.root.innerHTML = `
      <div class="screen" data-s="title">
        <div class="panel title-panel">
          <h1>НА&nbsp;ЦЕПИ</h1>
          <p class="sub">побег из ада вдвоём · вы связаны цепью · поднимайтесь или горите</p>
          <div class="menu">
            <button class="btn primary" data-a="create">Создать онлайн-комнату</button>
            <div class="join-row">
              <input data-e="code" maxlength="4" placeholder="КОД" autocomplete="off" spellcheck="false"/>
              <button class="btn" data-a="join">Подключиться</button>
            </div>
            <button class="btn ghost" data-a="local" data-testid="btn-local">Локально — две вкладки (Space)</button>
          </div>
          <p class="hint">WASD — движение · Space — прыжок · E — подтянуть напарника · мышь — камера · M — звук</p>
          <p class="err" data-e="titleErr"></p>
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
      </div>`;

    this.root.querySelectorAll<HTMLElement>("[data-s]").forEach((el) => {
      this.els[el.dataset.s!] = el;
    });
    this.root.querySelectorAll<HTMLElement>("[data-e]").forEach((el) => {
      this.els[el.dataset.e!] = el;
    });

    this.root.addEventListener("click", (e) => {
      const b = (e.target as HTMLElement).closest("[data-a]") as HTMLElement | null;
      if (!b) return;
      const a = b.dataset.a!;
      if (a === "create") this.cb.onCreate();
      else if (a === "join") this.cb.onJoin(this.getCodeInput());
      else if (a === "local") this.cb.onLocal();
      else if (a === "copy") this.cb.onCopy(this.els.lobbyCode.textContent?.trim() ?? "");
      else if (a === "copyHud") this.cb.onCopy(this.els.hudCode.textContent?.trim() ?? "");
      else if (a === "resume") this.cb.onResume();
      else if (a === "restart") this.cb.onRestart();
      else if (a === "menu") this.cb.onMenu();
    });
    this.root.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && (e.target as HTMLElement).dataset.e === "code") this.cb.onJoin(this.getCodeInput());
    });
  }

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
