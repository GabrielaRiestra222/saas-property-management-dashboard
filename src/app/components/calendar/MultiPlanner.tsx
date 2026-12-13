import { useEffect, useMemo, useRef, useState } from "react";
import { addDays, differenceInCalendarDays, format, isToday, isWeekend, parseISO } from "date-fns";
import { es } from "date-fns/locale";
import { Ban, CalendarPlus, Home, X } from "lucide-react";

import { Button } from "@/app/components/ui/button";
import type { Booking, CalendarBlock, Property } from "@/types";

/**
 * Planner multi-apartamento, estilo hoja de cálculo:
 * - una fila por apartamento, con la columna del nombre fija al hacer scroll lateral;
 * - la cabecera de días fija al hacer scroll vertical;
 * - reservas y bloqueos como barras de la noche de llegada a la de salida;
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

const DAY_WIDTH = 38;
const ROW_HEIGHT = 46;
const NAME_WIDTH = 210;

type Props = {
  days: Date[];
  properties: Property[];
  items: PlannerItem[];
  activeKinds: Set<PlannerItemKind>;
  onOpenItem: (item: PlannerItem) => void;
  onCreateBooking: (selection: PlannerSelection) => void;
  onCreateBlocks: (selection: PlannerSelection, reason: "BLOCKED" | "OWNER_USE") => Promise<boolean>;
  busy?: boolean;
};

type Cell = { row: number; day: number };

export function MultiPlanner({ days, properties, items, activeKinds, onOpenItem, onCreateBooking, onCreateBlocks, busy }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const [anchor, setAnchor] = useState<Cell | null>(null);
  const [focus, setFocus] = useState<Cell | null>(null);
  const [dragging, setDragging] = useState(false);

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

  // Al abrir, el día de hoy queda a la vista.
  useEffect(() => {
    const todayIndex = days.findIndex((day) => isToday(day));
    if (scroller.current) scroller.current.scrollLeft = todayIndex > 3 ? (todayIndex - 3) * DAY_WIDTH : 0;
  }, [days]);

  // Esc cancela la selección.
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

  const selection = useMemo<PlannerSelection | null>(() => {
    if (!anchor || !focus) return null;
    const rows = [Math.min(anchor.row, focus.row), Math.max(anchor.row, focus.row)];
    const span = [Math.min(anchor.day, focus.day), Math.max(anchor.day, focus.day)];
    return {
      propertyIds: properties.slice(rows[0], rows[1] + 1).map((property) => property.id),
      from: days[span[0]],
      to: days[span[1]],
    };
  }, [anchor, focus, properties, days]);

  const selectedRows = anchor && focus ? [Math.min(anchor.row, focus.row), Math.max(anchor.row, focus.row)] : null;
  const selectedDays = anchor && focus ? [Math.min(anchor.day, focus.day), Math.max(anchor.day, focus.day)] : null;
  const isSelected = (row: number, day: number) =>
    !!selectedRows && !!selectedDays && row >= selectedRows[0] && row <= selectedRows[1] && day >= selectedDays[0] && day <= selectedDays[1];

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
    return { row: Number(element.dataset.row), day: Number(element.dataset.day) };
  }

  function onPointerDown(event: React.PointerEvent, cell: Cell) {
    if (event.button !== 0) return;
    if (event.pointerType !== "mouse") {
      // Táctil: primer toque = inicio, segundo toque = final.
      if (anchor && focus && anchor.row === focus.row && anchor.day === focus.day) {
        setFocus(cell);
      } else {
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
    if (cell && (cell.row !== focus?.row || cell.day !== focus?.day)) setFocus(cell);
  }

  async function createBlocks(reason: "BLOCKED" | "OWNER_USE") {
    if (!selection) return;
    if (await onCreateBlocks(selection, reason)) {
      setAnchor(null);
      setFocus(null);
    }
  }

  const nights = selection ? differenceInCalendarDays(selection.to, selection.from) + 1 : 0;
  const width = NAME_WIDTH + days.length * DAY_WIDTH;

  return (
    <div className="relative">
      <div
        ref={scroller}
        className="planner-scroller overflow-auto rounded-lg border border-border"
        style={{ maxHeight: "calc(100vh - 230px)", minHeight: 320 }}
        onPointerMove={onPointerMove}
      >
        <div style={{ width, minWidth: "100%" }} className="select-none">
          {/* Cabecera de días (fija arriba) */}
          <div className="sticky top-0 z-30 flex border-b border-border bg-muted" style={{ height: 48 }}>
            <div
              className="sticky left-0 z-40 flex shrink-0 items-end border-r border-border bg-muted px-3 pb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground"
              style={{ width: NAME_WIDTH }}
            >
              Apartamento
            </div>
            {days.map((day) => (
              <div
                key={day.toISOString()}
                className={`flex shrink-0 flex-col items-center justify-center border-r border-border/60 text-[11px] leading-tight ${
                  isToday(day) ? "bg-primary text-primary-foreground" : isWeekend(day) ? "bg-muted-foreground/10" : ""
                }`}
                style={{ width: DAY_WIDTH }}
              >
                <span className="uppercase opacity-70">{format(day, "EEEEE", { locale: es })}</span>
                <span className="text-sm font-semibold">{format(day, "d")}</span>
              </div>
            ))}
          </div>

          {properties.map((property, row) => {
            const names = shortPropertyName(property);
            const rowItems = itemsByProperty.get(property.id) ?? [];
            return (
              <div key={property.id} className="group relative flex border-b border-border" style={{ height: ROW_HEIGHT }}>
                {/* Nombre del piso (fijo a la izquierda) */}
                <div
                  className="sticky left-0 z-20 flex shrink-0 flex-col justify-center border-r border-border bg-card px-3 group-hover:bg-muted"
                  style={{ width: NAME_WIDTH }}
                  title={property.title}
                >
                  <span className="truncate text-sm font-semibold">
                    {names.building ? <span className="mr-1.5 text-xs font-medium text-muted-foreground">{names.building}</span> : null}
                    {names.unit}
                  </span>
                  <span className="truncate text-[11px] text-muted-foreground">
                    {names.name}
                    {!property.is_published ? " · borrador" : ""}
                  </span>
                </div>

                {/* Celdas */}
                {days.map((day, dayIdx) => (
                  <div
                    key={day.toISOString()}
                    data-cell
                    data-row={row}
                    data-day={dayIdx}
                    onPointerDown={(event) => onPointerDown(event, { row, day: dayIdx })}
                    className={`shrink-0 cursor-cell border-r border-border/50 ${
                      isSelected(row, dayIdx)
                        ? "bg-primary/25"
                        : isToday(day)
                          ? "bg-primary/5"
                          : isWeekend(day)
                            ? "bg-muted/60"
                            : "hover:bg-muted/70"
                    }`}
                    style={{ width: DAY_WIDTH }}
                  />
                ))}

                {/* Barras: de la mitad del día de llegada a la mitad del de salida */}
                {rowItems.map((item) => {
                  const startIdx = dayIndex(item.start);
                  const endIdx = dayIndex(item.end);
                  if (endIdx <= 0 || startIdx >= days.length) return null;
                  const clippedStart = startIdx < 0;
                  const clippedEnd = endIdx > days.length;
                  const left = NAME_WIDTH + (clippedStart ? 0 : startIdx * DAY_WIDTH + DAY_WIDTH / 2);
                  const right = NAME_WIDTH + (clippedEnd ? days.length * DAY_WIDTH : endIdx * DAY_WIDTH + DAY_WIDTH / 2);
                  const kind = KIND[item.kind];
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => onOpenItem(item)}
                      onPointerDown={(event) => event.stopPropagation()}
                      className={`absolute top-[7px] z-10 flex items-center overflow-clip px-2 text-left text-xs font-medium text-white shadow-sm transition hover:brightness-110 ${
                        clippedStart ? "rounded-l-none" : "rounded-l-full"
                      } ${clippedEnd ? "rounded-r-none" : "rounded-r-full"}`}
                      style={{
                        left,
                        width: Math.max(right - left - 2, 14),
                        height: ROW_HEIGHT - 14,
                        backgroundColor: kind.color,
                        backgroundImage: kind.striped
                          ? "repeating-linear-gradient(135deg, rgba(255,255,255,.22) 0 6px, transparent 6px 12px)"
                          : undefined,
                      }}
                      title={`${item.label} · ${format(item.start, "d MMM", { locale: es })} → ${format(item.end, "d MMM", { locale: es })}\n${item.detail}`}
                    >
                      {/* El nombre se queda pegado a la columna fija si la barra empieza antes de lo visible. */}
                      <span className="sticky truncate" style={{ left: NAME_WIDTH + 8 }}>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      {/* Barra de acciones de la selección */}
      {selection && !dragging ? (
        <div className="sticky bottom-3 z-40 mx-auto mt-3 flex w-fit max-w-full flex-wrap items-center gap-2 rounded-xl border border-border bg-card px-4 py-3 shadow-lg">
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
