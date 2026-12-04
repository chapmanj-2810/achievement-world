/**
 * Your progress over time. Two edges per chart: the highest and lowest the running total
 * could have been (they differ only while undated unlocks might or might not have happened
 * yet). The shaded band between them is every possible history; where they meet it reads
 * as one line.
 */
import { useLayoutEffect, useRef, useState } from "preact/hooks";
import type { Progress } from "../session";
import {
  chartSeries,
  DAY_MS,
  type DayTotal,
  isEmpty,
  MEASURE_LABELS,
  MEASURES,
  type Measure,
  totalNow,
} from "../timeline";
import { formatNumber, Icon } from "./components";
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
  const maxValue = Math.max(...series.map((p) => p.high));
  const yStep = niceStep(maxValue, 4);
  const yMax = Math.ceil(maxValue / yStep) * yStep || 1;
  const x = (day: number) => MARGIN.left + ((day - first) / Math.max(last - first, 1)) * innerWidth;
  const y = (value: number) => MARGIN.top + innerHeight - (value / yMax) * innerHeight;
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
  for (let value = 0; value <= yMax; value += yStep) yValues.push(value);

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
            {yearTicks(first, last, innerWidth).map((year) => (
              <text
                key={year}
                x={x(Date.UTC(year, 0, 1) / DAY_MS)}
                y={CHART_HEIGHT - 8}
                class="chart-tick"
                text-anchor="middle"
              >
                {year}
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

function ProgressChart({
  progress,
  gamesPlayed,
  now,
}: {
  progress: Progress;
  gamesPlayed: number;
  now: number;
}) {
  const [measure, setMeasure] = useState<Measure>("gamerscore");
  const { timeline, failedGames, gamesWithUnlocks, firstXbox } = progress;
  if (isEmpty(timeline)) return <p class="muted">No unlocks yet.</p>;
  const label = MEASURE_LABELS[measure];
  const series = chartSeries(timeline.series[measure], timeline.start, now);
  const withoutUnlocks = gamesPlayed - gamesWithUnlocks;
  const { undated, undatedGamerscore } = timeline;
  return (
    <div class="timeline">
      {/* biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, as in the current app */}
      <div class="segmented timeline-picker" role="group" aria-label="Show over time">
        {MEASURES.map((m) => (
          <button type="button" key={m} aria-pressed={m === measure} onClick={() => setMeasure(m)}>
            {MEASURE_LABELS[m]}
          </button>
        ))}
      </div>
      <figure class="chart">
        <figcaption class="chart-title">
          {label} <span class="chart-total">{formatNumber(totalNow(timeline, measure))} now</span>
        </figcaption>
        {series.length ? (
          <Chart key={measure} series={series} label={label} />
        ) : (
          <div class="chart-plot" />
        )}
      </figure>
      {undated > 0 && (
        <p class="muted chart-note">
          {formatNumber(undated)} {undated === 1 ? "unlock" : "unlocks"} (
          {formatNumber(undatedGamerscore)} G) {undated === 1 ? "has" : "have"} no date from Xbox,
          usually because they were earned offline on an Xbox 360. The shaded band covers every date
          they could have happened: between the unlocks either side of them, and no earlier than{" "}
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
    </div>
  );
}

export function ProgressSection({
  progress,
  gamesPlayed,
  now = Date.now(),
}: {
  progress: Loaded<Progress>;
  gamesPlayed: number;
  now?: number;
}) {
  return (
    <section class="progress" aria-labelledby="progress-heading">
      <div class="section-head">
        <h2 id="progress-heading">Your progress over time</h2>
      </div>
      <div aria-live="polite" aria-busy={progress.kind === "loading"}>
        {progress.kind === "loading" && <p class="muted">Working out your history…</p>}
        {progress.kind === "failed" && (
          <p class="muted">Couldn't work out your history. Try Refresh.</p>
        )}
        {progress.kind === "ready" && (
          <ProgressChart progress={progress.value} gamesPlayed={gamesPlayed} now={now} />
        )}
      </div>
    </section>
  );
}
