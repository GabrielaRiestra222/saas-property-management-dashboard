import { useEffect, useMemo, useRef, useState } from "react";
import { addDays, differenceInCalendarDays, format, isToday, isWeekend, parseISO } from "date-fns";
import { resolveMediaUrl } from "@/lib/api";
import { es } from "date-fns/locale";
import { Ban, CalendarPlus, Home, X } from "lucide-react";

import { Button } from "@/app/components/ui/button";
import type { Booking, CalendarBlock, Property } from "@/types";

/**
 * Planner multi-apartamento, estilo hoja de cálculo (en vertical):
 * - una columna por apartamento, con su foto, fija arriba al hacer scroll;
 * - los días hacia abajo, con la columna de fechas fija a la izquierda;
 * - reservas y bloqueos como barras de la noche de llegada a la de salida;
 * - densidad por vista: mes (filas altas con nombres), trimestre o año (compacto);
 * - arrastrando sobre las celdas se seleccionan fechas (y varios pisos a la vez)
 *   para crear una reserva o bloquearlas de golpe. En táctil: un toque marca el
 *   inicio y otro el final.
 */

export type PlannerItemKind =
  | "DIRECT"
  | "AIRBNB"
  | "BOOKING_COM"
  | "ICAL_RESERVATION"
  | "CHANNEL_CLOSED"
  | "BLOCKED"
  | "OWNER_USE"
  | "MAINTENANCE"
  | "CLEANING";

export const PLANNER_KINDS: Array<{ key: PlannerItemKind; label: string; color: string; striped?: boolean }> = [
  { key: "DIRECT", label: "Reserva directa", color: "#2563eb" },
  { key: "AIRBNB", label: "Airbnb", color: "#ff385c" },
  { key: "BOOKING_COM", label: "Booking.com", color: "#1e3a8a" },
  { key: "ICAL_RESERVATION", label: "Reserva de canal sin ficha", color: "#fb8fa3", striped: true },
  { key: "CHANNEL_CLOSED", label: "Cerrado en el canal", color: "#94a3b8", striped: true },
  { key: "BLOCKED", label: "Bloqueado", color: "#334155" },
  { key: "OWNER_USE", label: "Propietario", color: "#7c3aed" },
  { key: "MAINTENANCE", label: "Mantenimiento", color: "#d97706" },
  { key: "CLEANING", label: "Limpieza", color: "#059669" },
];

const KIND = Object.fromEntries(PLANNER_KINDS.map((kind) => [kind.key, kind])) as Record<PlannerItemKind, (typeof PLANNER_KINDS)[number]>;

export type PlannerItem = {
  key: string;
  propertyId: number;
  kind: PlannerItemKind;
  /** Primera noche ocupada. */
  start: Date;
  /** Día de salida (la última noche es la anterior). */
  end: Date;
  label: string;
  detail: string;
  booking?: Booking;
  block?: CalendarBlock;
};

export type PlannerSelection = {
  propertyIds: number[];
  /** Primera noche seleccionada. */
  from: Date;
  /** Última noche seleccionada (inclusive). */
  to: Date;
};

const CHANNEL_LABELS: Record<string, string> = {
  AIRBNB: "Airbnb",
  BOOKING: "Booking.com",
  VRBO: "Vrbo",
  EXPEDIA: "Expedia",
};

function bookingKind(booking: Booking): PlannerItemKind {
  const notes = booking.notes ?? "";
  if (notes.includes("[AIRBNB ")) return "AIRBNB";
  if (notes.includes("[BOOKING ")) return "BOOKING_COM";
  return "DIRECT";
}

function bookingCode(booking: Booking) {
  return (booking.notes ?? "").match(/\[(?:AIRBNB|BOOKING|VRBO|EXPEDIA) ([^\]]+)\]/)?.[1] ?? "";
}

/** Convierte un bloqueo en barra. Los de iCal dicen de qué canal vienen y qué son. */
function blockItem(block: CalendarBlock, channelById: Map<number, string>): PlannerItem | null {
  if (block.booking) return null; // ya se pinta la reserva
  const start = parseISO(block.start_date);
  const end = addDays(parseISO(block.end_date), 1);
  const ical = block.notes?.match(/^iCal:(\d+)(?: · (.*))?$/);
  if (ical) {
    const channel = CHANNEL_LABELS[channelById.get(Number(ical[1])) ?? ""] ?? "Canal";
    const label = ical[2] || (block.reason === "BOOKING" ? `Reserva ${channel}` : `Cerrado en ${channel}`);
    const closed = block.reason !== "BOOKING" || /^Cerrado/.test(label);
    return {
      key: `block-${block.id}`,
      propertyId: block.property,
      kind: closed ? "CHANNEL_CLOSED" : "ICAL_RESERVATION",
      start,
      end,
      label,
      detail: closed
        ? `Fechas cerradas en ${channel} (sincronizado por iCal).`
        : `Reserva en ${channel} que llega solo por iCal: el canal no envía el nombre. Importa las reservas en Canales para ver al huésped.`,
      block,
    };
  }
  const kind = (["BLOCKED", "OWNER_USE", "MAINTENANCE", "CLEANING"] as const).find((item) => item === block.reason) ?? "BLOCKED";
  return {
    key: `block-${block.id}`,
    propertyId: block.property,
    kind,
    start,
    end,
    label: block.notes || KIND[kind].label,
    detail: block.notes || "",
    block,
  };
}

export function buildPlannerItems(bookings: Booking[], blocks: CalendarBlock[], channelById: Map<number, string>) {
  const items: PlannerItem[] = [];
  for (const booking of bookings) {
    if (booking.status === "CANCELLED") continue;
    const kind = bookingKind(booking);
    const code = bookingCode(booking);
    const nights = differenceInCalendarDays(parseISO(booking.check_out), parseISO(booking.check_in));
    items.push({
      key: `booking-${booking.id}`,
      propertyId: booking.apartment,
      kind,
      start: parseISO(booking.check_in),
      end: parseISO(booking.check_out),
      label: booking.client_name || "Reserva",
      detail: [KIND[kind].label, code, `${nights} noches`, booking.status === "PENDING" ? "pendiente" : ""].filter(Boolean).join(" · "),
      booking,
    });
  }
  for (const block of blocks) {
    const item = blockItem(block, channelById);
    if (item) items.push(item);
  }
  return items;
}

/** «Rúa 14 · 3 A», «SP50 · 1 B»… a partir de la dirección, para leer la fila de un vistazo. */
export function shortPropertyName(property: Property) {
  const address = `${property.address ?? ""} ${property.title ?? ""}`;
  const building = /r[úu]a\s*mayor/i.test(address)
    ? "Rúa 14"
    : address.match(/san\s*pablo,?\s*(\d+)/i)
      ? `SP${address.match(/san\s*pablo,?\s*(\d+)/i)?.[1]}`
      : "";
  const unit = property.title?.split(" - ").slice(1).join(" - ").trim();
  return { building, unit: unit || property.title, name: property.title?.split(" - ")[0] ?? "" };
}

function buildingOrder(property: Property) {
  const { building } = shortPropertyName(property);
  return ["Rúa 14", "SP50", "SP29"].indexOf(building) >>> 0;
}

export function sortPlannerProperties(properties: Property[]) {
  return [...properties].sort(
    (a, b) => buildingOrder(a) - buildingOrder(b) || shortPropertyName(a).unit.localeCompare(shortPropertyName(b).unit, "es", { numeric: true }),
  );
}

export type PlannerDensity = "month" | "quarter" | "year";

const ROW_HEIGHT: Record<PlannerDensity, number> = { month: 34, quarter: 20, year: 9 };
const DATE_WIDTH = 104;
const HEADER_HEIGHT = 92;

/** Un color por mes: tira a la izquierda de cada fecha y etiqueta del mes, para no perderse al bajar. */
export const MONTH_COLORS = [
  "#4f7cac", // ene
  "#c0587e", // feb
  "#5b9a68", // mar
  "#d08c3c", // abr
  "#8a63b8", // may
  "#2f9c9c", // jun
  "#d26a4f", // jul
  "#b8915f", // ago
  "#6c7a3f", // sep
  "#a0522d", // oct
  "#5a6fb0", // nov
  "#b23a48", // dic
];
const monthColor = (day: Date) => MONTH_COLORS[day.getMonth()];

export function mainImage(property: Property) {
  const image = property.images?.find((item) => item.is_main) ?? property.images?.[0];
  return resolveMediaUrl(image?.image || image?.image_url);
}

type Props = {
  days: Date[];
  density: PlannerDensity;
  properties: Property[];
  items: PlannerItem[];
  activeKinds: Set<PlannerItemKind>;
  onOpenItem: (item: PlannerItem) => void;
  onCreateBooking: (selection: PlannerSelection) => void;
  onCreateBlocks: (selection: PlannerSelection, reason: "BLOCKED" | "OWNER_USE") => Promise<boolean>;
  busy?: boolean;
  /** Ancho mínimo de cada piso; más pequeño = caben todos sin scroll lateral. */
  columnMin?: number;
  /** Alto disponible: si se da, en vista Mes las filas se ajustan para que quepa el mes entero. */
  fitHeight?: boolean;
};

/** col = índice del apartamento; day = índice del día. */
type Cell = { col: number; day: number };

export function MultiPlanner({
  days,
  density,
  properties,
  items,
  activeKinds,
  onOpenItem,
  onCreateBooking,
  onCreateBlocks,
  busy,
  columnMin = 92,
  fitHeight = false,
}: Props) {
  const COLUMN_MIN = columnMin;
  const scroller = useRef<HTMLDivElement>(null);
  const [viewportHeight, setViewportHeight] = useState(0);
  useEffect(() => {
    if (!fitHeight || !scroller.current) return;
    const element = scroller.current;
    const observer = new ResizeObserver(() => setViewportHeight(element.clientHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, [fitHeight]);
  const [anchor, setAnchor] = useState<Cell | null>(null);
  const [focus, setFocus] = useState<Cell | null>(null);
  const [dragging, setDragging] = useState(false);

  const rowHeight =
    fitHeight && density === "month" && viewportHeight
      ? Math.max(22, Math.min(44, Math.floor((viewportHeight - HEADER_HEIGHT - 2) / days.length)))
      : ROW_HEIGHT[density];
  const compact = density !== "month";
  const firstDay = days[0];
  const dayIndex = (date: Date) => differenceInCalendarDays(date, firstDay);

  const itemsByProperty = useMemo(() => {
    const map = new Map<number, PlannerItem[]>();
    for (const item of items) {
      if (!activeKinds.has(item.kind)) continue;
      const list = map.get(item.propertyId) ?? [];
      list.push(item);
      map.set(item.propertyId, list);
    }
    return map;
  }, [items, activeKinds]);

  // Al abrir o cambiar de vista, el día de hoy queda arriba (con un par de días de margen).
  useEffect(() => {
    const todayIndex = days.findIndex((day) => isToday(day));
    if (scroller.current) scroller.current.scrollTop = todayIndex > 2 ? (todayIndex - 2) * rowHeight : 0;
  }, [days, rowHeight]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setAnchor(null);
        setFocus(null);
        setDragging(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!dragging) return;
    const stop = () => setDragging(false);
    window.addEventListener("pointerup", stop);
    return () => window.removeEventListener("pointerup", stop);
  }, [dragging]);

  const cols = anchor && focus ? [Math.min(anchor.col, focus.col), Math.max(anchor.col, focus.col)] : null;
  const span = anchor && focus ? [Math.min(anchor.day, focus.day), Math.max(anchor.day, focus.day)] : null;

  const selection = useMemo<PlannerSelection | null>(() => {
    if (!cols || !span) return null;
    return {
      propertyIds: properties.slice(cols[0], cols[1] + 1).map((property) => property.id),
      from: days[span[0]],
      to: days[span[1]],
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchor, focus, properties, days]);

  const selectionHasBooking = useMemo(() => {
    if (!selection) return false;
    const checkOut = addDays(selection.to, 1);
    return selection.propertyIds.some((propertyId) =>
      (itemsByProperty.get(propertyId) ?? []).some((item) => item.start < checkOut && item.end > selection.from),
    );
  }, [selection, itemsByProperty]);

  function cellFromPoint(x: number, y: number): Cell | null {
    const element = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-cell]");
    if (!element) return null;
    return { col: Number(element.dataset.col), day: Number(element.dataset.day) };
  }

  function onPointerDown(event: React.PointerEvent, cell: Cell) {
    if (event.button !== 0) return;
    if (event.pointerType !== "mouse") {
      // Táctil: primer toque = inicio, segundo toque = final.
      if (anchor && focus && anchor.col === focus.col && anchor.day === focus.day) setFocus(cell);
      else {
        setAnchor(cell);
        setFocus(cell);
      }
      return;
    }
    event.preventDefault();
    if (event.shiftKey && anchor) {
      setFocus(cell);
      return;
    }
    setAnchor(cell);
    setFocus(cell);
    setDragging(true);
  }

  function onPointerMove(event: React.PointerEvent) {
    if (!dragging) return;
    const cell = cellFromPoint(event.clientX, event.clientY);
    if (cell && (cell.col !== focus?.col || cell.day !== focus?.day)) setFocus(cell);
  }

  async function createBlocks(reason: "BLOCKED" | "OWNER_USE") {
    if (!selection) return;
    if (await onCreateBlocks(selection, reason)) {
      setAnchor(null);
      setFocus(null);
    }
  }

  const nights = selection ? differenceInCalendarDays(selection.to, selection.from) + 1 : 0;
  const minWidth = DATE_WIDTH + properties.length * COLUMN_MIN;
  const bodyHeight = days.length * rowHeight;

  function dateLabel(day: Date, index: number) {
    const firstOfMonth = day.getDate() === 1 || index === 0;
    const color = monthColor(day);
    if (density === "year") {
      return firstOfMonth ? (
        <span className="font-semibold uppercase tracking-wide" style={{ color }}>
          {format(day, "MMMM yy", { locale: es })}
        </span>
      ) : null;
    }
    if (density === "quarter") {
      return (
        <span className="flex w-full items-baseline gap-1.5">
          <span className="w-3 text-muted-foreground">{format(day, "EEEEE", { locale: es }).toUpperCase()}</span>
          <span className="font-semibold tabular-nums">{format(day, "d")}</span>
          <span className="font-medium" style={{ color }}>{format(day, "MMM", { locale: es })}</span>
        </span>
      );
    }
    return (
      <span className="flex w-full items-baseline gap-1.5">
        <span className="w-7 capitalize text-muted-foreground">{format(day, "EEE", { locale: es }).replace(".", "")}</span>
        <span className="w-5 text-right text-[13px] font-semibold tabular-nums">{format(day, "d")}</span>
        <span className="font-medium" style={{ color }}>{format(day, "MMM", { locale: es }).replace(".", "")}</span>
      </span>
    );
  }

  return (
    <div className={fitHeight ? "relative h-full" : "relative"}>
      <div
        ref={scroller}
        className="overflow-auto rounded-lg border border-border bg-card"
        style={fitHeight ? { height: "100%" } : { maxHeight: "calc(100svh - 250px)", minHeight: 360 }}
        onPointerMove={onPointerMove}
      >
        <div className="select-none" style={{ minWidth }}>
          {/* Cabecera: un apartamento por columna (fija arriba) */}
          <div className="sticky top-0 z-30 flex border-b border-border bg-muted" style={{ height: HEADER_HEIGHT }}>
            <div
              className="sticky left-0 z-40 flex shrink-0 items-end border-r border-border bg-muted px-2 pb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground"
              style={{ width: DATE_WIDTH }}
            >
              Fecha
            </div>
            {properties.map((property) => {
              const names = shortPropertyName(property);
              const image = mainImage(property);
              return (
                <div
                  key={property.id}
                  className="flex min-w-0 flex-1 flex-col items-center justify-center gap-1 border-r border-border px-1 text-center"
                  style={{ minWidth: COLUMN_MIN, flexBasis: COLUMN_MIN }}
                  title={property.title}
                >
                  {image ? (
                    <img src={image} alt="" className="size-9 shrink-0 rounded-full object-cover ring-2 ring-background" loading="lazy" />
                  ) : (
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-background text-[10px] font-semibold text-muted-foreground ring-2 ring-background">
                      {names.unit.slice(0, 3)}
                    </span>
                  )}
                  <span className="w-full truncate text-xs font-semibold leading-tight">{names.unit}</span>
                  <span className="w-full truncate text-[10px] leading-tight text-muted-foreground">
                    {names.building || names.name}
                    {!property.is_published ? " · borr." : ""}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="flex">
            {/* Fechas (fijas a la izquierda) */}
            <div className="sticky left-0 z-20 shrink-0 border-r border-border bg-card" style={{ width: DATE_WIDTH }}>
              {days.map((day, index) => (
                <div
                  key={day.toISOString()}
                  className={`flex items-center pl-2.5 pr-2 text-[11px] leading-none ${
                    isToday(day) ? "bg-primary font-semibold text-primary-foreground" : isWeekend(day) ? "bg-muted" : ""
                  } ${day.getDate() === 1 ? "border-t-2" : compact ? "" : "border-t border-border/60"}`}
                  style={{
                    height: rowHeight,
                    boxShadow: `inset 5px 0 0 ${monthColor(day)}`,
                    borderTopColor: day.getDate() === 1 ? monthColor(day) : undefined,
                  }}
                  title={format(day, "EEEE d 'de' MMMM yyyy", { locale: es })}
                >
                  {isToday(day) && density !== "year" ? (
                    <span className="flex w-full items-baseline gap-1.5">
                      <span>Hoy</span>
                      <span className="tabular-nums">{format(day, "d MMM", { locale: es }).replace(".", "")}</span>
                    </span>
                  ) : (
                    dateLabel(day, index)
                  )}
                </div>
              ))}
            </div>

            {/* Una columna por apartamento */}
            {properties.map((property, col) => {
              const columnItems = itemsByProperty.get(property.id) ?? [];
              return (
                <div
                  key={property.id}
                  className="relative min-w-0 flex-1 border-r border-border"
                  style={{ minWidth: COLUMN_MIN, flexBasis: COLUMN_MIN, height: bodyHeight }}
                >
                  {days.map((day, index) => {
                    const selected = !!cols && !!span && col >= cols[0] && col <= cols[1] && index >= span[0] && index <= span[1];
                    return (
                      <div
                        key={day.toISOString()}
                        data-cell
                        data-col={col}
                        data-day={index}
                        onPointerDown={(event) => onPointerDown(event, { col, day: index })}
                        className={`cursor-cell ${
                          selected ? "bg-primary/25" : isToday(day) ? "bg-primary/10" : isWeekend(day) ? "bg-muted/60" : "hover:bg-muted/70"
                        } ${day.getDate() === 1 ? "border-t-2" : compact ? "" : "border-t border-border/50"}`}
                        style={{ height: rowHeight, borderTopColor: day.getDate() === 1 ? monthColor(day) : undefined }}
                      />
                    );
                  })}

                  {/* Barras: de la mitad del día de llegada a la mitad del de salida */}
                  {columnItems.map((item) => {
                    const startIdx = dayIndex(item.start);
                    const endIdx = dayIndex(item.end);
                    if (endIdx <= 0 || startIdx >= days.length) return null;
                    const clippedStart = startIdx < 0;
                    const clippedEnd = endIdx > days.length;
                    const top = clippedStart ? 0 : startIdx * rowHeight + rowHeight / 2;
                    const bottom = clippedEnd ? bodyHeight : endIdx * rowHeight + rowHeight / 2;
                    const kind = KIND[item.kind];
                    const radius = compact ? 4 : 10;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => onOpenItem(item)}
                        onPointerDown={(event) => event.stopPropagation()}
                        className="absolute inset-x-[5px] z-10 flex flex-col justify-start overflow-clip text-left text-[11px] font-medium leading-tight text-white shadow-sm transition hover:brightness-110"
                        style={{
                          top,
                          height: Math.max(bottom - top - 2, 6),
                          backgroundColor: kind.color,
                          backgroundImage: kind.striped
                            ? "repeating-linear-gradient(135deg, rgba(255,255,255,.22) 0 6px, transparent 6px 12px)"
                            : undefined,
                          borderRadius: `${clippedStart ? 0 : radius}px ${clippedStart ? 0 : radius}px ${clippedEnd ? 0 : radius}px ${clippedEnd ? 0 : radius}px`,
                        }}
                        title={`${item.label} · ${format(item.start, "d MMM", { locale: es })} → ${format(item.end, "d MMM", { locale: es })}\n${item.detail}`}
                      >
                        {/* El nombre baja con el scroll mientras la reserva siga a la vista. */}
                        {density !== "year" ? (
                          <span className="sticky block px-1.5 py-1" style={{ top: HEADER_HEIGHT }}>
                            <span className="line-clamp-2 break-words">{item.label}</span>
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Barra de acciones de la selección */}
      {selection && !dragging ? (
        <div
          className={`z-40 flex w-fit max-w-full flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-4 py-3 shadow-lg ${
            fitHeight ? "absolute bottom-4 left-1/2 -translate-x-1/2" : "sticky bottom-3 mx-auto mt-3"
          }`}
        >
          <div className="mr-2 text-sm">
            <p className="font-semibold">
              {selection.propertyIds.length === 1
                ? shortPropertyName(properties.find((property) => property.id === selection.propertyIds[0])!).unit
                : `${selection.propertyIds.length} apartamentos`}
              {" · "}
              {format(selection.from, "d MMM", { locale: es })} → {format(addDays(selection.to, 1), "d MMM", { locale: es })}
            </p>
            <p className="text-xs text-muted-foreground">
              {nights} {nights === 1 ? "noche" : "noches"}
              {selectionHasBooking ? " · ya hay algo en esas fechas" : ""}
            </p>
          </div>
          <Button
            size="sm"
            disabled={selection.propertyIds.length !== 1 || selectionHasBooking}
            title={selection.propertyIds.length !== 1 ? "Para reservar, selecciona un solo apartamento" : undefined}
            onClick={() => onCreateBooking(selection)}
          >
            <CalendarPlus className="mr-1.5 size-4" />
            Nueva reserva
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => createBlocks("BLOCKED")}>
            <Ban className="mr-1.5 size-4" />
            Bloquear
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => createBlocks("OWNER_USE")}>
            <Home className="mr-1.5 size-4" />
            Uso propietario
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setAnchor(null);
              setFocus(null);
            }}
            aria-label="Quitar selección"
          >
            <X className="size-4" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
