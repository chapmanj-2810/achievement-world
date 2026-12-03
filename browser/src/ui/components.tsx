/** Small pieces shared by the app's pages, matching the Python app's markup and styles. */
import type { ComponentChildren } from "preact";
import { playOn, type Title } from "../xbox/titles";

const numbers = new Intl.NumberFormat("en-GB");
const dates = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric" });

export const formatNumber = (n: number) => numbers.format(n);
/** "03 Dec 2026". */
export const formatDate = (iso: string) => dates.format(new Date(iso));

/** A line icon from icons.svg. Decorative unless given a label for screen readers. */
export function Icon({
  name,
  label,
  className = "",
}: {
  name: string;
  label?: string;
  className?: string;
}) {
  const use = <use href={`/icons.svg#${name}`} />;
  const classes = `icon ${className}`.trim();
  return label ? (
    <svg class={classes} role="img" aria-label={label} focusable="false">
      <title>{label}</title>
      {use}
    </svg>
  ) : (
    <svg class={classes} aria-hidden="true" focusable="false">
      {use}
    </svg>
  );
}

/** The gamerscore symbol and a figure, e.g. "[G] 520 / 1,000". */
export function Gamerscore({
  value,
  total,
  className = "gs",
}: {
  value: number;
  total?: number;
  className?: string;
}) {
  return (
    <span class={className}>
      <Icon name="gamerscore" label="Gamerscore" className="icon-gs" />
      {formatNumber(value)}
      {total ? ` / ${formatNumber(total)}` : ""}
    </span>
  );
}

export function Meter({ percent, label }: { percent: number; label: string }) {
  return (
    <progress class="meter" max={100} value={percent} aria-label={label}>
      {Math.round(percent)}%
    </progress>
  );
}

/** The platform badge: Xbox 360, PC or Xbox. */
export function PlatformBadge({ title }: { title: Title }) {
  const text = title.generation === "xbox360" ? "Xbox 360" : playOn(title) === "pc" ? "PC" : "Xbox";
  return <span class="badge">{text}</span>;
}

export function Completed() {
  return (
    <span class="completed">
      <Icon name="check" />
      Completed
    </span>
  );
}

/** Our own emblem (a star in a laurel), in the spirit of Xbox's Mythic styling. */
export function MythicEmblem({ className = "mythic-emblem" }: { className?: string }) {
  return <img class={className} src="/mythic.svg" alt="Mythic" width={64} height={64} />;
}

/** A native select with our own chevron, set in from the border. */
export function Select({ children }: { children: ComponentChildren }) {
  return <span class="select">{children}</span>;
}
