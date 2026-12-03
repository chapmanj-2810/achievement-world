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
  // Checkbox dropdowns: within one, any ticked value matches; nothing ticked means all.
  const groups = Array.from(document.querySelectorAll("[data-filter-group]"), (dropdown) => ({
    dropdown,
    key: dropdown.dataset.filterGroup,
    boxes: Array.from(dropdown.querySelectorAll("input[type=checkbox]")),
    summary: dropdown.querySelector("[data-filter-summary]"),
  }));
  const ticked = (group) => group.boxes.filter((box) => box.checked);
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
    const wanted = groups.map((group) => {
      const values = ticked(group).map((box) => box.value);
      return { key: group.key, values: values.length === group.boxes.length ? [] : values };
    });
    for (const group of groups) {
      const boxes = ticked(group);
      const { all, noun } = group.dropdown.dataset;
      group.summary.textContent =
        boxes.length === 0 || boxes.length === group.boxes.length
          ? all
          : boxes.length === 1
            ? boxes[0].parentElement.textContent.trim()
            : `${boxes.length} ${noun}`;
    }
    let visible = 0;
    for (const card of cards) {
      const matches =
        card.dataset.name.includes(query) &&
        wanted.every(({ key, values }) => !values.length || values.includes(card.dataset[key]));
      card.hidden = !matches;
      visible += matches;
    }
    grid.append(...[...cards].sort(comparators[sort.value]));
    count.textContent = visible === cards.length ? `${cards.length} games` : `Showing ${visible} of ${cards.length} games`;
    empty.hidden = visible > 0;
  };

  search.addEventListener("input", apply);
  for (const group of groups) group.dropdown.addEventListener("change", apply);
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
  initCarousel("showcase");
}

// One scrollable row; its arrows page through it and switch off at either end. Safe to
// call again when the row is replaced (the hall of fame re-renders after changes).
function initCarousel(name) {
  const controls = document.querySelector(`[data-carousel-controls="${name}"]`);
  const list = document.querySelector(`[data-carousel="${name}"]`);
  if (!controls) return;
  const [previous, next] = controls.querySelectorAll("[data-scroll]");
  const update = () => {
    const row = controls.carouselList;
    const max = row ? row.scrollWidth - row.clientWidth : 0;
    controls.hidden = max <= 1;
    previous.disabled = !row || row.scrollLeft <= 1;
    next.disabled = !row || row.scrollLeft >= max - 1;
  };
  if (!controls.carouselReady) {
    controls.carouselReady = true;
    for (const button of [previous, next]) {
      button.addEventListener("click", () => {
        const row = controls.carouselList;
        if (!row) return;
        const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        row.scrollBy({
          left: Number(button.dataset.scroll) * row.clientWidth,
          behavior: reduceMotion ? "auto" : "smooth",
        });
      });
    }
    window.addEventListener("resize", update);
  }
  controls.carouselList = list;
  list?.addEventListener("scroll", update, { passive: true });
  update();
}

// --- Hall of fame -----------------------------------------------------------

let toastTimer;
function showToast(message) {
  const toast = document.querySelector("[data-toast]");
  if (!toast) return;
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.hidden = true;
  }, 4000);
}

// Three-dots menus: close when clicking elsewhere, pressing Escape, or opening another.
function initMenus() {
  document.addEventListener("click", (event) => {
    for (const menu of document.querySelectorAll("[data-menu][open]")) {
      if (!menu.contains(event.target)) menu.open = false;
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    for (const menu of document.querySelectorAll("[data-menu][open]")) {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  });
}

// Add/remove forms post in the background, then flip to the opposite action.
function initHallOfFameForms({ onChange } = {}) {
  document.addEventListener("submit", async (event) => {
    const form = event.target.closest("[data-hall-of-fame-form]");
    if (!form) return;
    event.preventDefault();
    const button = form.querySelector("button");
    button.disabled = true;
    let result;
    try {
      const response = await fetch(form.action, {
        method: "POST",
        body: new FormData(form),
        headers: { Accept: "application/json" },
      });
      result = { ok: response.ok, body: await response.json() };
    } catch {
      result = { ok: false, body: {} };
    }
    button.disabled = false;
    if (!result.ok) {
      showToast(result.body.message || result.body.detail || "Something went wrong. Try again.");
      return;
    }
    const inHall = result.body.in_hall_of_fame;
    form.action = inHall ? "/hall-of-fame/remove" : "/hall-of-fame";
    form.querySelector('[data-when="in"]').hidden = !inHall;
    form.querySelector('[data-when="out"]').hidden = inHall;
    const row = form.closest("li");
    const badge = row?.querySelector("[data-hall-of-fame-badge]");
    if (badge) badge.hidden = !inHall;
    const menu = form.closest("[data-menu]");
    if (menu) menu.open = false;
    showToast(result.body.message);
    onChange?.();
  });
}

async function refreshHallOfFame() {
  const slot = document.querySelector("[data-hall-of-fame]");
  const response = await fetch("/hall-of-fame", { headers: { Accept: "text/html" } });
  if (response.ok) slot.innerHTML = await response.text(); // our own escaped template
  initCarousel("hall-of-fame");
}

function initPicker() {
  const dialog = document.querySelector("[data-picker]");
  if (!dialog) return;
  const body = dialog.querySelector("[data-picker-body]");

  const load = async (url) => {
    body.setAttribute("aria-busy", "true");
    body.replaceChildren(Object.assign(document.createElement("p"), {
      className: "muted",
      textContent: "Loading…",
    }));
    try {
      const response = await fetch(url, { headers: { Accept: "text/html" } });
      if (!response.ok) throw new Error(String(response.status));
      body.innerHTML = await response.text(); // our own escaped template
    } catch {
      body.replaceChildren(Object.assign(document.createElement("p"), {
        className: "muted",
        textContent: "Couldn't load that. Try again in a moment.",
      }));
    } finally {
      body.setAttribute("aria-busy", "false");
    }
  };

  const showGames = async () => {
    await load("/hall-of-fame/picker");
    const search = body.querySelector("[data-picker-search]");
    search?.focus();
    search?.addEventListener("input", () => {
      const query = search.value.trim().toLowerCase();
      let shown = 0;
      for (const item of body.querySelectorAll("[data-picker-games] > li")) {
        item.hidden = !item.dataset.name.includes(query);
        shown += item.hidden ? 0 : 1;
      }
      body.querySelector("[data-picker-empty]").hidden = shown > 0;
    });
  };

  document.addEventListener("click", (event) => {
    if (event.target.closest("[data-open-picker]")) {
      dialog.showModal();
      showGames();
    }
  });
  body.addEventListener("click", async (event) => {
    const game = event.target.closest("[data-picker-game]");
    if (game) {
      await load(`/hall-of-fame/picker/${encodeURIComponent(game.dataset.pickerGame)}`);
      body.querySelector("[data-picker-back]")?.focus();
    } else if (event.target.closest("[data-picker-back]")) {
      showGames();
    }
  });
  dialog.querySelector("[data-picker-close]").addEventListener("click", () => dialog.close());
  // Clicking the backdrop (outside the dialog box) closes it too.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
  return dialog;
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
    initCarousel("hall-of-fame");
    initMenus();
    const picker = initPicker();
    initHallOfFameForms({
      onChange: async () => {
        await refreshHallOfFame();
        picker?.close();
      },
    });
  },
  game: () => {
    initGame();
    initSecrets();
    initMenus();
    initHallOfFameForms();
  },
};
pages[document.body.dataset.page]?.();
