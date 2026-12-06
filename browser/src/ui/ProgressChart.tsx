/**
 * Your progress over time. Two edges per chart: the highest and lowest the running total
 * could have been (they differ only while undated unlocks might or might not have happened
 * yet). The shaded band between them is every possible history; where they meet it reads
 * as one line.
 */
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Progress } from "../session";
import {
  chartSeries,
  DAY_MS,
  type DayTotal,
  FIRST_RANGE,
  isEmpty,
  MEASURE_LABELS,
  MEASURES,
  type Measure,
  RANGE_BUTTONS,
  RANGE_LABELS,
  RANGES,
  type Range,
  rangeStart,
  totalNow,
  undatedSince,
} from "../timeline";
import { formatNumber, Icon, Select } from "./components";
import type { Loaded } from "./GamePage";

export const CHART_HEIGHT = 240; // includes the x-axis band, so the card never scrolls
const MARGIN = { top: 12, right: 16, bottom: 28, left: 52 };
const compactFormat = new Intl.NumberFormat("en-GB", { notation: "compact" });
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const monthFormat = new Intl.DateTimeFormat("en-GB", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

/** A round step for about `ticks` gridlines up to `max`. */
export function niceStep(max: number, ticks: number): number {
  const rough = max / ticks;
  const power = 10 ** Math.floor(Math.log10(rough || 1));
  return [1, 2, 2.5, 5, 10].map((m) => m * power).find((step) => step >= rough) ?? 10 * power;
}

/**
 * The y-axis: from nothing up to the most, unless the chart starts partway through your
 * history (a time range), where it zooms in on the change. Returns [min, max, step].
 */
export function yAxis(series: readonly DayTotal[]): [number, number, number] {
  const max = Math.max(...series.map((p) => p.high));
  const min = Math.min(...series.map((p) => p.low));
  const zoom = min > 0 && max > min;
  const step = niceStep(zoom ? max - min : max, 4);
  const yMin = zoom ? Math.floor(min / step) * step : 0;
  return [yMin, Math.ceil(max / step) * step || yMin + 1, step];
}

export const formatRange = (low: number, high: number) =>
  low === high ? formatNumber(low) : `${formatNumber(low)}–${formatNumber(high)}`;

/** The years to label along the bottom: every 1, 2, 5 or 10, so they don't crowd. */
export function yearTicks(firstDay: number, lastDay: number, innerWidth: number): number[] {
  const firstYear = new Date(firstDay * DAY_MS).getUTCFullYear();
  const lastYear = new Date(lastDay * DAY_MS).getUTCFullYear();
  const yearWidth = innerWidth / Math.max(lastYear - firstYear + 1, 1);
  const step = [1, 2, 5, 10].find((s) => s * yearWidth >= 44) ?? 10;
  const years: number[] = [];
  for (let year = Math.ceil(firstYear / step) * step; year <= lastYear; year += step) {
    if (Date.UTC(year, 0, 1) / DAY_MS >= firstDay) years.push(year);
  }
  return years;
}

const shortMonth = new Intl.DateTimeFormat("en-GB", { month: "short", timeZone: "UTC" });
const dayMonth = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
const MIN_GAP = 48; // px between labels, so they don't crowd

/**
 * The dates to label along the bottom: years for long spans, months (with the year at
 * January) for a year or two, and days or weeks for a month or two.
 */
export function timeTicks(
  firstDay: number,
  lastDay: number,
  innerWidth: number,
): { day: number; label: string }[] {
  const span = Math.max(lastDay - firstDay, 1);
  const dayWidth = innerWidth / span;
  if (span > 3 * 365) {
    return yearTicks(firstDay, lastDay, innerWidth).map((year) => ({
      day: Date.UTC(year, 0, 1) / DAY_MS,
      label: String(year),
    }));
  }
  if (span > 70) {
    const step = [1, 2, 3, 6].find((s) => s * 30.4 * dayWidth >= MIN_GAP) ?? 12;
    const start = new Date(firstDay * DAY_MS);
    const ticks: { day: number; label: string }[] = [];
    for (let m = start.getUTCFullYear() * 12 + start.getUTCMonth(); ; m++) {
      const day = Date.UTC(Math.floor(m / 12), m % 12, 1) / DAY_MS;
      if (day > lastDay) break;
      if (day < firstDay || (m % 12) % step) continue;
      const date = new Date(day * DAY_MS);
      ticks.push({ day, label: m % 12 ? shortMonth.format(date) : String(date.getUTCFullYear()) });
    }
    return ticks;
  }
  // Weeks start on a Monday (1 January 1970 was a Thursday).
  const step = [1, 7, 14].find((s) => s * dayWidth >= MIN_GAP) ?? 28;
  const ticks: { day: number; label: string }[] = [];
  let day = Math.ceil(firstDay);
  if (step > 1) day += (((4 - day) % 7) + 7) % 7;
  for (; day <= lastDay; day += step) ticks.push({ day, label: dayMonth.format(day * DAY_MS) });
  return ticks;
}

function Chart({ series, label }: { series: DayTotal[]; label: string }) {
  const plot = useRef<HTMLDivElement>(null);
  const tooltip = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [current, setCurrent] = useState(series.length - 1);
  const [showing, setShowing] = useState(false);

  useLayoutEffect(() => {
    const box = plot.current;
    if (!box) return;
    const measure = () => setWidth(box.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  const innerWidth = width - MARGIN.left - MARGIN.right;
  const innerHeight = CHART_HEIGHT - MARGIN.top - MARGIN.bottom;
  const first = (series[0] as DayTotal).day;
  const last = (series.at(-1) as DayTotal).day;
  const [yMin, yMax, yStep] = yAxis(series);
  const x = (day: number) => MARGIN.left + ((day - first) / Math.max(last - first, 1)) * innerWidth;
  const y = (value: number) =>
    MARGIN.top + innerHeight - ((value - yMin) / (yMax - yMin)) * innerHeight;
  const point = series[Math.min(current, series.length - 1)] as DayTotal;

  // Keep the tooltip over its point, but inside the chart.
  useLayoutEffect(() => {
    const tip = tooltip.current;
    if (!tip || !showing) return;
    const left = Math.min(Math.max(x(point.day) - tip.offsetWidth / 2, 0), width - tip.offsetWidth);
    tip.style.left = `${left}px`;
  });

  if (!width) return <div class="chart-plot" ref={plot} />;

  // Step lines: a total holds until the next unlock.
  const steps = (key: "high" | "low") =>
    series
      .map((p, i) => (i === 0 ? `M${x(p.day)},${y(p[key])}` : `H${x(p.day)}V${y(p[key])}`))
      .join("");
  // Back along the low edge: from each step's end, down to the previous total, then left.
  const lowBack = [...series]
    .reverse()
    .map((p, i) => (i === 0 ? `L${x(p.day)},${y(p.low)}` : `V${y(p.low)}H${x(p.day)}`))
    .join("");
  const yValues: number[] = [];
  for (let value = yMin; value <= yMax; value += yStep) yValues.push(value);

  const show = (index: number) => {
    setCurrent(Math.min(Math.max(index, 0), series.length - 1));
    setShowing(true);
  };
  const nearest = (day: number) =>
    series.reduce(
      (best, p, i) =>
        Math.abs(p.day - day) < Math.abs((series[best] as DayTotal).day - day) ? i : best,
      0,
    );
  const moves: Record<string, number> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    Home: Number.NEGATIVE_INFINITY,
    End: Number.POSITIVE_INFINITY,
  };

  return (
    <div class="chart-plot" ref={plot}>
      {/* Focus is on a box around the drawing: Safari won't focus an <svg>. */}
      <div
        class="chart-frame"
        role="img"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the arrow keys read out its totals
        tabIndex={0}
        aria-label={`${label} over time. Use the left and right arrow keys to read the totals.`}
        onPointerMove={(event) => {
          const bounds = event.currentTarget.getBoundingClientRect();
          const offset = (event.clientX - bounds.left - MARGIN.left) / innerWidth;
          show(nearest(first + offset * (last - first)));
        }}
        onPointerLeave={() => setShowing(false)}
        onBlur={() => setShowing(false)}
        onFocus={() => show(current)}
        onKeyDown={(event) => {
          const move = moves[event.key];
          if (move === undefined) return;
          event.preventDefault();
          show(current + move);
        }}
      >
        <svg
          width={width}
          height={CHART_HEIGHT}
          viewBox={`0 0 ${width} ${CHART_HEIGHT}`}
          class="chart-svg"
          aria-hidden="true"
        >
          {/* Recessive grid and axes: hairlines, labels in the text colour. */}
          <g class="chart-grid">
            {yValues.map((value) => (
              <g key={value}>
                <line x1={MARGIN.left} x2={width - MARGIN.right} y1={y(value)} y2={y(value)} />
                <text
                  x={MARGIN.left - 8}
                  y={y(value)}
                  class="chart-tick"
                  text-anchor="end"
                  dominant-baseline="middle"
                >
                  {value >= 10_000 ? compactFormat.format(value) : formatNumber(value)}
                </text>
              </g>
            ))}
            {timeTicks(first, last, innerWidth).map((tick) => (
              <text
                key={tick.day}
                x={x(tick.day)}
                y={CHART_HEIGHT - 8}
                class="chart-tick"
                text-anchor="middle"
              >
                {tick.label}
              </text>
            ))}
          </g>
          <path
            d={`${steps("high")}${lowBack}V${y((series[0] as DayTotal).high)}Z`}
            class="chart-band"
          />
          <path d={steps("low")} class="chart-edge" />
          <path d={steps("high")} class="chart-edge" />
          {showing && (
            <>
              <line
                class="chart-crosshair"
                x1={x(point.day)}
                x2={x(point.day)}
                y1={MARGIN.top}
                y2={MARGIN.top + innerHeight}
              />
              <circle r={4} class="chart-dot" cx={x(point.day)} cy={y(point.high)} />
            </>
          )}
        </svg>
      </div>
      {showing && (
        <div class="chart-tooltip" ref={tooltip}>
          <strong>{formatRange(point.low, point.high)}</strong>
          <span>
            {label}
            {point.low === point.high ? "" : " (range)"}, {dateFormat.format(point.day * DAY_MS)}
          </span>
        </div>
      )}
    </div>
  );
}

const PER_GAME: readonly Measure[] = ["games", "completions", "mythics"];

/** What the shaded band means, how games are counted, and anything Xbox couldn't load. */
function ChartNotes({
  progress,
  measure,
  start,
  gamesPlayed,
}: {
  progress: Progress;
  measure: Measure;
  start: number;
  gamesPlayed: number;
}) {
  const { timeline, failedGames, gamesWithUnlocks, firstXbox } = progress;
  const withoutUnlocks = gamesPlayed - gamesWithUnlocks;
  const undated = undatedSince(timeline, start);
  return (
    <>
      {undated.count > 0 && (
        <p class="muted chart-note">
          {formatNumber(undated.count)} {undated.count === 1 ? "unlock" : "unlocks"} (
          {formatNumber(undated.gamerscore)} G) {undated.count === 1 ? "has" : "have"} no date from
          Xbox, usually because they were earned offline on an Xbox 360. The shaded band covers
          every date they could have happened: between the unlocks either side of them, and no
          earlier than{" "}
          {firstXbox === undefined ? (
            <>
              your first dated unlock. <a href="/settings">Tell us when you got your first Xbox</a>{" "}
              to make this more accurate.
            </>
          ) : (
            `your first Xbox (${monthFormat.format(firstXbox)}).`
          )}
        </p>
      )}
      {PER_GAME.includes(measure) && (
        <p class="muted chart-note">
          A game counts from its first unlock, and as completed from its last.
          {withoutUnlocks === 1 &&
            " 1 game you've played has no unlocks to date it by, so isn't counted."}
          {withoutUnlocks > 1 &&
            ` ${withoutUnlocks} games you've played have no unlocks to date them by, so aren't counted.`}{" "}
          Xbox doesn't say which achievements are DLC, so a game could have become Mythic at any
          point from its first unlock to its last.
        </p>
      )}
      {failedGames > 0 && (
        <p class="muted chart-note">
          <Icon name="cross" />
          Couldn't load {failedGames} {failedGames === 1 ? "game" : "games"} from Xbox, so these
          totals are short. Try Refresh.
        </p>
      )}
    </>
  );
}

/** How much a total grew over a chart: a range while its start is uncertain. */
export function gained(series: readonly DayTotal[]): string | undefined {
  const first = series[0];
  const last = series.at(-1);
  if (!first || !last) return undefined;
  return `+${formatRange(last.low - first.high, last.low - first.low)}`;
}

/** Whether a loaded history covers a range (one read since a date covers ranges after it). */
const covers = (progress: Loaded<Progress>, from: number | undefined) =>
  progress.kind === "ready" &&
  (progress.value.since === undefined || (from !== undefined && from >= progress.value.since));

/**
 * Your progress over time. `quick` is read from only the games played in the first range,
 * so it's ready sooner; `full` is everything, and covers every range once it's in.
 */
export function ProgressSection({
  quick,
  full,
  gamesPlayed,
  now = Date.now(),
}: {
  quick: Loaded<Progress>;
  full: Loaded<Progress>;
  gamesPlayed: number;
  now?: number;
}) {
  const [measure, setMeasure] = useState<Measure>("gamerscore");
  const [range, setRange] = useState<Range>(FIRST_RANGE);
  const from = rangeStart(range, now);
  const ready = [full, quick].find((p) => p.kind === "ready");
  const shown = [full, quick].find((p) => covers(p, from));
  const progress = shown?.kind === "ready" ? shown.value : undefined;
  const label = MEASURE_LABELS[measure];
  const start = progress && Math.max(from ?? progress.timeline.start, progress.timeline.start);
  const series =
    progress && start !== undefined
      ? chartSeries(progress.timeline.series[measure], start, now)
      : [];

  let body: ComponentChildren;
  if (!ready) {
    body =
      full.kind === "failed" ? (
        <p class="muted">Couldn't work out your history. Try Refresh.</p>
      ) : (
        <p class="muted">Working out your history…</p>
      );
  } else if (ready.kind === "ready" && isEmpty(ready.value.timeline)) {
    body = <p class="muted">No unlocks yet.</p>;
  } else {
    body = (
      <>
        {/* biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, as in the current app */}
        <div class="segmented timeline-picker" role="group" aria-label="Show over time">
          {MEASURES.map((m) => (
            <button
              type="button"
              key={m}
              aria-pressed={m === measure}
              onClick={() => setMeasure(m)}
            >
              {MEASURE_LABELS[m]}
            </button>
          ))}
        </div>
        {/* On a phone the buttons would wrap onto three rows: a dropdown instead (see styles.css). */}
        <Select>
          <select
            class="timeline-select"
            aria-label="Show over time"
            value={measure}
            onChange={(event) => setMeasure(event.currentTarget.value as Measure)}
          >
            {MEASURES.map((m) => (
              <option value={m} key={m}>
                {MEASURE_LABELS[m]}
              </option>
            ))}
          </select>
        </Select>
        <figure class="chart">
          <div class="chart-head">
            <figcaption class="chart-title">
              {label}{" "}
              {progress && (
                <span class="chart-total">
                  {formatNumber(totalNow(progress.timeline, measure))} now
                </span>
              )}{" "}
              {progress && from !== undefined && series.length > 0 && (
                <span class="chart-total chart-gain">
                  {gained(series)} in the {RANGE_LABELS[range].toLowerCase()}
                </span>
              )}
            </figcaption>
            {/* biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, as in the current app */}
            <div class="segmented range-picker" role="group" aria-label="Time range">
              {RANGES.map((r) => (
                <button
                  type="button"
                  key={r}
                  aria-pressed={r === range}
                  onClick={() => setRange(r)}
                >
                  {RANGE_BUTTONS[r]}
                </button>
              ))}
            </div>
          </div>
          {!progress ? (
            <div class="chart-plot chart-waiting">
              <p class="muted">
                {full.kind === "failed"
                  ? "Couldn't load the rest of your history. Try Refresh."
                  : "Loading the rest of your history…"}
              </p>
            </div>
          ) : series.length ? (
            <Chart key={`${measure} ${start}`} series={series} label={label} />
          ) : (
            <div class="chart-plot" />
          )}
        </figure>
        {progress && start !== undefined && (
          <ChartNotes
            progress={progress}
            measure={measure}
            start={start}
            gamesPlayed={gamesPlayed}
          />
        )}
      </>
    );
  }

  return (
    <section class="progress" aria-labelledby="progress-heading">
      <div class="section-head">
        <h2 id="progress-heading">Your progress over time</h2>
      </div>
      <div class="timeline" aria-live="polite" aria-busy={!progress && full.kind === "loading"}>
        {body}
      </div>
    </section>
  );
}
