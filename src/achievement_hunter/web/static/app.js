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

function initGames() {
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

// --- Progress over time --------------------------------------------------------
// Two edges per chart: the highest and lowest the running total could have been (they
// differ only while undated unlocks might or might not have happened yet). The shaded
// band between them is every possible history; where they meet it reads as one line.

const SVG_NS = "http://www.w3.org/2000/svg";
const DAY_MS = 86400000;
const CHART_HEIGHT = 240; // includes the x-axis band, so the card never scrolls
const MARGIN = { top: 12, right: 16, bottom: 28, left: 52 };
const numberFormat = new Intl.NumberFormat("en-GB");
const compactFormat = new Intl.NumberFormat("en-GB", { notation: "compact" });
const dateFormat = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function svg(name, attributes = {}, parent = null) {
  const element = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  parent?.append(element);
  return element;
}

function niceStep(max, ticks) {
  const rough = max / ticks;
  const power = 10 ** Math.floor(Math.log10(rough || 1));
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((step) => step >= rough);
}

function formatRange(low, high) {
  return low === high ? numberFormat.format(low) : `${numberFormat.format(low)}–${numberFormat.format(high)}`;
}

async function initProgress() {
  const slot = document.querySelector("[data-progress]");
  if (!slot) return;
  try {
    const response = await fetch("/profile/timeline", { headers: { Accept: "text/html" } });
    if (!response.ok) throw new Error(String(response.status));
    slot.innerHTML = await response.text(); // our own escaped template, same origin
  } catch {
    slot.innerHTML = "";
    const message = document.createElement("p");
    message.className = "muted";
    message.textContent = "Couldn't work out your history. Try Refresh.";
    slot.append(message);
    return;
  } finally {
    slot.setAttribute("aria-busy", "false");
  }
  const root = slot.querySelector("[data-timeline]");
  if (!root) return;
  // {measure: [[day, high, low], ...]}; each carries its totals on to today.
  const today = Math.floor(Date.now() / DAY_MS);
  const data = JSON.parse(root.dataset.points);
  const start = Number(root.dataset.start);
  const figure = root.querySelector(".chart");
  const buttons = root.querySelectorAll("[data-measure]");
  let measure = buttons[0].dataset.measure;

  const draw = () => {
    const points = data[measure];
    if (!points.length) return figure.querySelector("[data-chart-plot]").replaceChildren();
    const series = points.map(([day, high, low]) => ({ day, high, low }));
    if (series[0].day > start) series.unshift({ day: start, high: 0, low: 0 });
    if (series.at(-1).day < today) series.push({ ...series.at(-1), day: today });
    drawChart(figure, series);
  };
  for (const button of buttons) {
    button.addEventListener("click", () => {
      measure = button.dataset.measure;
      for (const b of buttons) b.setAttribute("aria-pressed", String(b === button));
      figure.dataset.label = button.dataset.label;
      figure.querySelector("[data-chart-label]").textContent = button.dataset.label;
      figure.querySelector("[data-chart-total]").textContent = button.dataset.total;
      for (const note of root.querySelectorAll("[data-note-for]")) {
        note.hidden = !note.dataset.noteFor.split(" ").includes(measure);
      }
      draw();
    });
  }
  figure.dataset.label = buttons[0].dataset.label;
  new ResizeObserver(draw).observe(figure);
}

function drawChart(figure, series) {
  const plot = figure.querySelector("[data-chart-plot]");
  const width = plot.clientWidth;
  if (!width) return; // hidden; drawn when shown (the ResizeObserver fires then)
  plot.replaceChildren();
  const label = figure.dataset.label;
  const innerWidth = width - MARGIN.left - MARGIN.right;
  const innerHeight = CHART_HEIGHT - MARGIN.top - MARGIN.bottom;
  const first = series[0].day;
  const last = series.at(-1).day;
  const maxValue = Math.max(...series.map((p) => p.high));
  const yStep = niceStep(maxValue, 4);
  const yMax = Math.ceil(maxValue / yStep) * yStep || 1;
  const x = (day) => MARGIN.left + ((day - first) / Math.max(last - first, 1)) * innerWidth;
  const y = (value) => MARGIN.top + innerHeight - (value / yMax) * innerHeight;

  const chart = svg("svg", {
    width, height: CHART_HEIGHT, viewBox: `0 0 ${width} ${CHART_HEIGHT}`, class: "chart-svg",
    role: "img", tabindex: "0",
    "aria-label": `${label} over time. Use the left and right arrow keys to read the totals, or see the table below.`,
  }, plot);

  // Recessive grid and axes: hairlines, labels in the text colour.
  const grid = svg("g", { class: "chart-grid" }, chart);
  for (let value = 0; value <= yMax; value += yStep) {
    svg("line", { x1: MARGIN.left, x2: width - MARGIN.right, y1: y(value), y2: y(value) }, grid);
    const text = svg("text", { x: MARGIN.left - 8, y: y(value), class: "chart-tick", "text-anchor": "end", "dominant-baseline": "middle" }, grid);
    text.textContent = value >= 10000 ? compactFormat.format(value) : numberFormat.format(value);
  }
  const firstYear = new Date(first * DAY_MS).getUTCFullYear();
  const lastYear = new Date(last * DAY_MS).getUTCFullYear();
  const yearWidth = innerWidth / Math.max(lastYear - firstYear + 1, 1);
  const yearStep = [1, 2, 5, 10].find((step) => step * yearWidth >= 44) ?? 10;
  for (let year = Math.ceil(firstYear / yearStep) * yearStep; year <= lastYear; year += yearStep) {
    const day = Date.UTC(year, 0, 1) / DAY_MS;
    if (day < first) continue;
    const text = svg("text", { x: x(day), y: CHART_HEIGHT - 8, class: "chart-tick", "text-anchor": "middle" }, grid);
    text.textContent = String(year);
  }

  // Step lines: a total holds until the next unlock.
  const steps = (key) => series.map((p, i) => (i === 0 ? `M${x(p.day)},${y(p[key])}` : `H${x(p.day)}V${y(p[key])}`)).join("");
  // Back along the low edge: from each step's end, down to the previous total, then left.
  const lowBack = [...series].reverse().map((p, i) => (i === 0 ? `L${x(p.day)},${y(p.low)}` : `V${y(p.low)}H${x(p.day)}`)).join("");
  svg("path", { d: `${steps("high")}${lowBack}V${y(series[0].high)}Z`, class: "chart-band" }, chart);
  svg("path", { d: steps("low"), class: "chart-edge" }, chart);
  svg("path", { d: steps("high"), class: "chart-edge" }, chart);

  // Hover and keyboard: a crosshair snapped to the nearest day with a change.
  const crosshair = svg("line", { class: "chart-crosshair", y1: MARGIN.top, y2: MARGIN.top + innerHeight, visibility: "hidden" }, chart);
  const dot = svg("circle", { r: 4, class: "chart-dot", visibility: "hidden" }, chart);
  const tooltip = document.createElement("div");
  tooltip.className = "chart-tooltip";
  tooltip.hidden = true;
  const value = document.createElement("strong");
  const when = document.createElement("span");
  tooltip.append(value, when);
  plot.append(tooltip);
  let current = series.length - 1;

  const show = (index) => {
    current = index;
    const p = series[index];
    const px = x(p.day);
    for (const element of [crosshair, dot]) element.setAttribute("visibility", "visible");
    crosshair.setAttribute("x1", px);
    crosshair.setAttribute("x2", px);
    dot.setAttribute("cx", px);
    dot.setAttribute("cy", y(p.high));
    value.textContent = formatRange(p.low, p.high);
    when.textContent = `${label}${p.low === p.high ? "" : " (range)"}, ${dateFormat.format(new Date(p.day * DAY_MS))}`;
    tooltip.hidden = false;
    const left = Math.min(Math.max(px - tooltip.offsetWidth / 2, 0), width - tooltip.offsetWidth);
    tooltip.style.left = `${left}px`;
  };
  const hide = () => {
    for (const element of [crosshair, dot]) element.setAttribute("visibility", "hidden");
    tooltip.hidden = true;
  };
  const nearest = (day) => {
    let best = 0;
    for (let i = 1; i < series.length; i++) {
      if (Math.abs(series[i].day - day) < Math.abs(series[best].day - day)) best = i;
    }
    return best;
  };
  chart.addEventListener("pointermove", (event) => {
    const bounds = chart.getBoundingClientRect();
    const day = first + ((event.clientX - bounds.left - MARGIN.left) / innerWidth) * (last - first);
    show(nearest(day));
  });
  chart.addEventListener("pointerleave", hide);
  chart.addEventListener("blur", hide);
  chart.addEventListener("focus", () => show(current));
  chart.addEventListener("keydown", (event) => {
    const moves = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity };
    if (!(event.key in moves)) return;
    event.preventDefault();
    show(Math.min(Math.max(current + moves[event.key], 0), series.length - 1));
  });
}

const pages = {
  login: initLogin,
  games: initGames,
  profile: () => {
    initShowcase();
    initProgress();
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
