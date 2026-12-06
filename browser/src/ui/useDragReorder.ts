/**
 * Dragging cards along a row (or down a list) to reorder them, by a handle on each card. The
 * dragged card follows the pointer, the others slide aside to show where it'll land, and the
 * row (or the page, for a list) scrolls when you hold it near either end. Works with a mouse,
 * a finger or a pen.
 */
import { useEffect, useRef, useState } from "preact/hooks";

interface Drag {
  from: number;
  to: number;
  dx: number; // how far the dragged card has moved, in px
  pitch: number; // from one card to the next, in px
}

const EDGE = 48; // px from either end of the row where holding a card scrolls it
const SPEED = 10; // px per frame

export function useDragReorder(
  count: number,
  onMove: (from: number, to: number) => void,
  axis: "x" | "y" = "x", // a row of cards, or a list down the page
) {
  const [drag, setDrag] = useState<Drag>();
  const stop = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => stop.current?.(), []); // leaving mid-drag

  const start = (from: number, event: PointerEvent) => {
    if (event.button !== 0 || count < 2) return;
    const handle = event.currentTarget as HTMLElement;
    const card = handle.closest("li");
    const row = card?.parentElement;
    if (!card || !row) return;
    event.preventDefault();
    handle.setPointerCapture(event.pointerId);
    const across = axis === "x";
    const next = card.nextElementSibling as HTMLElement | null;
    const pitch = across
      ? next
        ? next.offsetLeft - card.offsetLeft
        : card.offsetWidth
      : next
        ? next.offsetTop - card.offsetTop
        : card.offsetHeight;
    const at = (e: PointerEvent) => (across ? e.clientX : e.clientY);
    // A row scrolls itself; a list scrolls with the page.
    const scrolled = () => (across ? row.scrollLeft : window.scrollY);
    const startX = at(event);
    const startScroll = scrolled();
    let x = startX;
    let state: Drag = { from, to: from, dx: 0, pitch };
    const update = () => {
      const dx = x - startX + scrolled() - startScroll;
      const to = Math.max(0, Math.min(count - 1, from + Math.round(dx / pitch)));
      state = { from, to, dx, pitch };
      setDrag(state);
    };
    // Held near an end: scroll that way, a little each frame.
    let frame = 0;
    const scroll = () => {
      const box = row.getBoundingClientRect();
      const [start, end] = across ? [box.left, box.right] : [0, window.innerHeight];
      const by = x < start + EDGE ? -SPEED : x > end - EDGE ? SPEED : 0;
      if (by) {
        if (across) row.scrollLeft += by;
        else window.scrollBy(0, by);
        update();
      }
      frame = requestAnimationFrame(scroll);
    };
    frame = requestAnimationFrame(scroll);
    row.classList.add("is-reordering");

    const move = (e: PointerEvent) => {
      x = at(e);
      update();
    };
    const end = (e: PointerEvent) => {
      finish();
      if (e.type === "pointerup" && state.to !== state.from) onMove(state.from, state.to);
    };
    const finish = () => {
      cancelAnimationFrame(frame);
      row.classList.remove("is-reordering");
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      stop.current = undefined;
      setDrag(undefined);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
    stop.current = finish;
    setDrag(state);
  };

  /** Where card `i` is drawn while dragging: the dragged one follows the pointer. */
  const shift = (
    i: number,
  ): { transform?: string | undefined; dragging: boolean; shifting: boolean } => {
    if (!drag) return { dragging: false, shifting: false };
    const { from, to, dx, pitch } = drag;
    const translate = axis === "x" ? "translateX" : "translateY";
    if (i === from) return { transform: `${translate}(${dx}px)`, dragging: true, shifting: false };
    const by =
      from < to && i > from && i <= to ? -pitch : to < from && i >= to && i < from ? pitch : 0;
    return { transform: by ? `${translate}(${by}px)` : undefined, dragging: false, shifting: true };
  };

  return { start, shift, dragging: drag !== undefined };
}
