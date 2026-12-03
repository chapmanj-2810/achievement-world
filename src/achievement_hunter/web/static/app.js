"use strict";

async function postJson(url) {
  const response = await fetch(url, { method: "POST", headers: { Accept: "application/json" } });
  let body = {};
  try {
    body = await response.json();
  } catch {
    /* non-JSON error page */
  }
  return { ok: response.ok, body };
}

function initLogin() {
  const $ = (sel) => document.querySelector(sel);
  const startButton = $("[data-start]");
  const errorEl = $("[data-error]");

  const showError = (message) => {
    errorEl.textContent = message;
    errorEl.hidden = false;
    $('[data-step="start"]').hidden = false;
    $('[data-step="code"]').hidden = true;
    startButton.disabled = false;
  };

  $("[data-copy]").addEventListener("click", async (event) => {
    await navigator.clipboard.writeText($("[data-code]").textContent);
    event.target.textContent = "Copied";
  });

  startButton.addEventListener("click", async () => {
    startButton.disabled = true;
    errorEl.hidden = true;
    const { ok, body } = await postJson("/login/start");
    if (!ok) {
      showError(body.message || "Couldn't start sign-in. Please try again.");
      return;
    }
    const link = $("[data-link]");
    link.href = body.verification_uri;
    link.textContent = body.verification_uri.replace(/^https?:\/\/(www\.)?/, "");
    $("[data-code]").textContent = body.user_code;
    $('[data-step="start"]').hidden = true;
    $('[data-step="code"]').hidden = false;
    window.open(body.verification_uri, "_blank", "noopener");

    let delay = body.interval * 1000;
    const poll = async () => {
      let result;
      try {
        result = await postJson("/login/poll");
      } catch {
        setTimeout(poll, delay); // transient network error: keep waiting
        return;
      }
      const status = result.body.status;
      if (status === "complete") {
        $("[data-status]").textContent = "Signed in! Loading your games…";
        window.location.assign("/");
      } else if (status === "error" || !result.ok) {
        showError(result.body.message || "Sign-in failed. Please try again.");
      } else {
        if (status === "slow_down") delay += 5000;
        setTimeout(poll, delay);
      }
    };
    setTimeout(poll, delay);
  });
}

function initDashboard() {
  const grid = document.querySelector("[data-grid]");
  if (!grid) return;
  const cards = Array.from(grid.children);
  const search = document.querySelector("[data-search]");
  const platform = document.querySelector("[data-platform]");
  const playOn = document.querySelector("[data-play-on]");
  const mythic = document.querySelector("[data-mythic]");
  const sort = document.querySelector("[data-sort]");
  const count = document.querySelector("[data-count]");
  const empty = document.querySelector("[data-empty]");

  const num = (card, key) => Number(card.dataset[key]);
  const byName = (a, b) => a.dataset.name.localeCompare(b.dataset.name);
  const comparators = {
    recent: (a, b) => num(a, "order") - num(b, "order"),
    // Unfinished games nearest to 100% first; completed games sink to the bottom.
    progress: (a, b) =>
      num(a, "completed") - num(b, "completed") || num(b, "progress") - num(a, "progress") || byName(a, b),
    gamerscore: (a, b) => num(b, "gamerscore") - num(a, "gamerscore") || byName(a, b),
    name: byName,
  };

  const apply = () => {
    const query = search.value.trim().toLowerCase();
    let visible = 0;
    for (const card of cards) {
      const matches =
        card.dataset.name.includes(query) &&
        (!platform.value || card.dataset.generation === platform.value) &&
        (!playOn.value || card.dataset.playOn === playOn.value) &&
        (!mythic.value || card.dataset.mythic === mythic.value);
      card.hidden = !matches;
      visible += matches;
    }
    grid.append(...[...cards].sort(comparators[sort.value]));
    count.textContent = visible === cards.length ? `${cards.length} games` : `Showing ${visible} of ${cards.length} games`;
    empty.hidden = visible > 0;
  };

  search.addEventListener("input", apply);
  platform.addEventListener("change", apply);
  playOn.addEventListener("change", apply);
  mythic.addEventListener("change", apply);
  sort.addEventListener("change", apply);
  apply();
}

function initGame() {
  const buttons = document.querySelectorAll("[data-filter]");
  const rows = document.querySelectorAll("[data-state]");
  for (const button of buttons) {
    button.addEventListener("click", () => {
      const filter = button.dataset.filter;
      buttons.forEach((b) => b.setAttribute("aria-pressed", String(b === button)));
      rows.forEach((row) => {
        row.hidden = filter !== "all" && row.dataset.state !== filter;
      });
    });
  }

  // Sort by how many gamers unlocked each one; achievements without rarity data go last.
  const list = document.querySelector("[data-achievements]");
  const sort = document.querySelector("[data-achievement-sort]");
  if (!list || !sort) return;
  const items = Array.from(list.children);
  const rarityOf = (row) => (row.dataset.rarity === undefined ? null : Number(row.dataset.rarity));
  sort.addEventListener("change", () => {
    const order = (row) => Number(row.dataset.order);
    const sorted = [...items].sort((a, b) => {
      if (sort.value === "default") return order(a) - order(b);
      const ra = rarityOf(a);
      const rb = rarityOf(b);
      if (ra === null || rb === null) return (ra === null) - (rb === null) || order(a) - order(b);
      return (sort.value === "rarest" ? ra - rb : rb - ra) || order(a) - order(b);
    });
    list.append(...sorted);
  });
}

async function initShowcase() {
  const slot = document.querySelector("[data-showcase]");
  if (!slot) return;
  try {
    const response = await fetch("/showcase", { headers: { Accept: "text/html" } });
    if (!response.ok) throw new Error(String(response.status));
    // Server-rendered (and escaped) by our own template, same origin.
    slot.innerHTML = await response.text();
  } catch {
    slot.innerHTML = "";
    const message = document.createElement("p");
    message.className = "muted";
    message.textContent = "Couldn't load your rarest achievements. Try Refresh.";
    slot.append(message);
  } finally {
    slot.setAttribute("aria-busy", "false");
  }
}

function initSecrets() {
  for (const row of document.querySelectorAll("[data-secret]")) {
    const toggle = row.querySelector("[data-secret-toggle]");
    const setRevealed = (revealed) => {
      toggle.setAttribute("aria-expanded", String(revealed));
      toggle.querySelector('[data-when="hidden"]').hidden = revealed;
      toggle.querySelector('[data-when="shown"]').hidden = !revealed;
      row.classList.toggle("is-revealed", revealed);
      row.querySelectorAll("[data-secret-cover]").forEach((el) => (el.hidden = revealed));
      row.querySelectorAll("[data-secret-content]").forEach((el) => (el.hidden = !revealed));
    };
    toggle.addEventListener("click", (event) => {
      event.stopPropagation();
      setRevealed(toggle.getAttribute("aria-expanded") !== "true");
    });
    // The whole row is a click target, not just the button. Ignore clicks that end a
    // text selection, so copying the revealed description doesn't hide it again.
    row.addEventListener("click", () => {
      if (!window.getSelection()?.toString()) toggle.click();
    });
  }
}

const pages = {
  login: initLogin,
  dashboard: () => {
    initDashboard();
    initShowcase();
  },
  game: () => {
    initGame();
    initSecrets();
  },
};
pages[document.body.dataset.page]?.();
