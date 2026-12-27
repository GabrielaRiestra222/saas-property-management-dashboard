import { useMemo, useRef, useState } from "react";
import { addDays, addMonths, differenceInCalendarDays, eachDayOfInterval, endOfMonth, endOfWeek, format, isSameMonth, max as maxDate, min as minDate, parseISO, startOfDay, startOfMonth, startOfWeek } from "date-fns";
import { es } from "date-fns/locale";
import { ArrowRight, CalendarPlus, Check, ChevronDown, ChevronLeft, ChevronRight, Lock, Minus, Plus, Sparkles } from "lucide-react";

import { Button } from "@/app/components/ui/button";
import { useBookings } from "@/lib/hooks/useBookings";
import { useCalendarBlocks } from "@/lib/hooks/useCalendar";
import type { Booking, Property } from "@/types";
import { PLANNER_KINDS, buildPlannerItems, mainImage, shortPropertyName, type PlannerItem } from "./MultiPlanner";

const KIND_LABEL = Object.fromEntries(PLANNER_KINDS.map((kind) => [kind.key, kind.label])) as Record<string, string>;
const iso = (date: Date) => format(date, "yyyy-MM-dd");
const short = (date: Date) => format(date, "d MMM", { locale: es }).replace(".", "");
/** Entre una estancia y la siguiente queda siempre un día libre para la limpieza. */
const CLEANING_DAYS = 1;
const NEEDS_CLEANING = new Set(["DIRECT", "AIRBNB", "BOOKING_COM", "ICAL_RESERVATION", "OWNER_USE"]);
/** Días que se ven antes y después de las fechas buscadas en la línea de tiempo. */
const CONTEXT_DAYS = 3;
const noches = (n: number) => `${n} ${n === 1 ? "noche" : "noches"}`;
const euros = (value?: string) => {
  const amount = Number(value);
  return amount > 0 ? `${amount.toLocaleString("es-ES", { maximumFractionDigits: 0 })} €` : "";
};

/** Tarifa que aplica según la duración (la misma escala que la web pública). */
function tariff(property: Property, nights: number) {
  const tiers: Array<[number, string | undefined, string]> = [
    [180, property.price_6_months, "/mes (6 meses+)"],
    [90, property.price_3_5_months, "/mes (3–5 meses)"],
    [60, property.price_2_months, "/mes (2 meses)"],
    [30, property.price_1_month, "/mes"],
    [15, property.price_15_days, "por 15 días"],
  ];
  for (const [min, value, label] of tiers) if (nights >= min && euros(value)) return `${euros(value)} ${label}`;
  return euros(property.price_per_night) ? `${euros(property.price_per_night)} /noche` : "";
}

type Result = {
  property: Property;
  /** Reservas y bloqueos reales que caen en la línea de tiempo (con sus días de contexto). */
  around: PlannerItem[];
  busy: Array<{ item: PlannerItem; start: Date; end: Date }>;
  free: Array<{ from: Date; to: Date }>;
  freeNights: number;
};

type Props = {
  properties: Property[];
  channelById: Map<number, string>;
  onBook: (propertyId: number, from: Date, checkOut: Date, guests?: number) => void;
  onBlock: (propertyId: number, from: Date, checkOut: Date) => void;
};

/**
 * Móvil: «¿qué está libre del 7 al 12?». Paso 1, las fechas; paso 2, el piso.
 * Sin códigos de color: cada noche lleva su día y dice si está libre u ocupada, y cada botón dice qué reserva.
 */
export function Availability({ properties, channelById, onBook, onBlock }: Props) {
  const today = startOfDay(new Date());
  const [from, setFrom] = useState(iso(today));
  const [to, setTo] = useState(iso(addDays(today, 7)));
  const [guests, setGuests] = useState(2);
  const [showBusy, setShowBusy] = useState(false);
  const partialRef = useRef<HTMLElement>(null);
  const busyRef = useRef<HTMLElement>(null);

  const start = parseISO(from);
  const end = parseISO(to);
  const valid = Boolean(from && to) && end > start;
  const nights = valid ? differenceInCalendarDays(end, start) : 0;

  const range = useMemo(
    () => (valid ? { date_from: iso(addDays(start, -CONTEXT_DAYS - 2)), date_to: iso(addDays(end, CONTEXT_DAYS + 2)), page_size: 500 } : { date_from: from, date_to: to, page_size: 500 }),
    [from, to], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const bookingsQuery = useBookings(range);
  const blocksQuery = useCalendarBlocks(undefined, range);
  const loading = bookingsQuery.isLoading || blocksQuery.isLoading;

  const items = useMemo(
    () => buildPlannerItems((bookingsQuery.data?.results ?? []) as Booking[], blocksQuery.data?.results ?? [], channelById),
    [bookingsQuery.data?.results, blocksQuery.data?.results, channelById],
  );

  const results = useMemo<Result[]>(() => {
    if (!valid) return [];
    return properties
      .filter((property) => (property.max_guests ?? 0) >= guests)
      .map((property) => {
        const own = items.filter((item) => item.propertyId === property.id);
        // Cada estancia «ocupa» también un día de limpieza antes y otro después.
        const busy = own
          .map((item) => {
            const pad = NEEDS_CLEANING.has(item.kind) ? CLEANING_DAYS : 0;
            return { item, start: addDays(item.start, -pad), end: addDays(item.end, pad) };
          })
          .filter((interval) => interval.end > start && interval.start < end)
          .map((interval) => ({ item: interval.item, start: maxDate([interval.start, start]), end: minDate([interval.end, end]) }))
          .sort((a, b) => a.start.getTime() - b.start.getTime());
        const free: Result["free"] = [];
        let cursor = start;
        for (const interval of busy) {
          if (interval.start > cursor) free.push({ from: cursor, to: interval.start });
          if (interval.end > cursor) cursor = interval.end;
        }
        if (cursor < end) free.push({ from: cursor, to: end });
        const around = own.filter((item) => item.end > addDays(start, -CONTEXT_DAYS) && item.start < addDays(end, CONTEXT_DAYS));
        return { property, around, busy, free, freeNights: free.reduce((sum, gap) => sum + differenceInCalendarDays(gap.to, gap.from), 0) };
      });
  }, [properties, items, guests, valid, start.getTime(), end.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps

  const fullyFree = results.filter((result) => result.freeNights === nights);
  const partly = results.filter((result) => result.freeNights > 0 && result.freeNights < nights).sort((a, b) => b.freeNights - a.freeNights);
  const taken = results.filter((result) => result.freeNights === 0);
  const tooSmall = properties.length - results.length;

  function setStay(days: number) {
    setTo(iso(addDays(from ? parseISO(from) : today, days)));
  }

  return (
    <div className="space-y-5">
      {/* Paso 1 · fechas y personas */}
      <section className="space-y-3 rounded-2xl border border-border bg-card p-4">
        <h3 className="text-sm font-semibold">1 · ¿Qué fechas buscas?</h3>
        <DateRangePicker
          from={from}
          to={to}
          onChange={(nextFrom, nextTo) => {
            setFrom(nextFrom);
            setTo(nextTo);
          }}
        />
        <div className="grid grid-cols-4 gap-1.5 text-sm">
          {([
            ["1 sem.", 7],
            ["15 días", 15],
            ["1 mes", 30],
            ["3 meses", 90],
          ] as const).map(([label, days]) => (
            <button
              key={label}
              type="button"
              onClick={() => setStay(days)}
              className={`h-9 whitespace-nowrap rounded-full border px-1 ${nights === days ? "border-foreground bg-foreground text-background" : "border-border"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center justify-between border-t border-border pt-3">
          <span className="text-sm">Personas</span>
          <div className="flex items-center gap-3">
            <button type="button" aria-label="Una persona menos" onClick={() => setGuests((g) => Math.max(1, g - 1))} className="grid size-9 place-items-center rounded-full border border-border">
              <Minus className="size-4" />
            </button>
            <span className="w-5 text-center text-lg font-semibold tabular-nums">{guests}</span>
            <button type="button" aria-label="Una persona más" onClick={() => setGuests((g) => Math.min(6, g + 1))} className="grid size-9 place-items-center rounded-full border border-border">
              <Plus className="size-4" />
            </button>
          </div>
        </div>
      </section>

      {!valid ? (
        <p className="text-center text-sm text-muted-foreground">La salida tiene que ser después de la entrada.</p>
      ) : loading ? (
        <p className="py-8 text-center text-sm text-muted-foreground">Buscando pisos libres…</p>
      ) : (
        <>
          {/* Resumen */}
          <section className="rounded-2xl bg-foreground p-4 text-background">
            <p className="text-sm opacity-80">
              Del <b>{short(start)}</b> al <b>{short(end)}</b> · {noches(nights)} · {guests} {guests === 1 ? "persona" : "personas"}
            </p>
            <p className="mt-1 text-2xl font-semibold">
              {fullyFree.length === 0 ? "Ningún piso libre entero" : `${fullyFree.length} ${fullyFree.length === 1 ? "piso libre" : "pisos libres"}`}
            </p>
            <div className="mt-3 flex flex-wrap gap-2 text-xs">
              {partly.length ? (
                <button type="button" onClick={() => partialRef.current?.scrollIntoView({ behavior: "smooth", block: "start" })} className="rounded-full bg-background/15 px-3 py-1.5">
                  {partly.length} libre{partly.length === 1 ? "" : "s"} a medias ↓
                </button>
              ) : null}
              {taken.length ? (
                <button
                  type="button"
                  onClick={() => {
                    setShowBusy(true);
                    setTimeout(() => busyRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
                  }}
                  className="rounded-full bg-background/15 px-3 py-1.5"
                >
                  {taken.length} ocupado{taken.length === 1 ? "" : "s"} ↓
                </button>
              ) : null}
            </div>
            <p className="mt-2 text-xs opacity-60">Ya cuenta 1 día de limpieza entre reservas.</p>
            {tooSmall > 0 ? <p className="mt-2 text-xs opacity-60">No salen {tooSmall} pisos que son para menos de {guests} personas.</p> : null}
          </section>

          {/* Paso 2 · libres enteros */}
          <section className="space-y-3">
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold">2 · Elige piso y pulsa «Reservar»</h3>
              <Legend />
            </div>
            {fullyFree.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">
                Ninguno está libre todas las noches. Mira abajo los que están libres una parte, o prueba otras fechas.
              </p>
            ) : null}
            {fullyFree.map((result) => (
              <ApartmentCard key={result.property.id} result={result} nights={nights}>
                {result.around.length ? (
                  <Timeline start={start} end={end} around={result.around} />
                ) : (
                  <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400">
                    <Check className="size-4" /> Libre las {noches(nights)}, sin reservas cerca
                  </p>
                )}
                <div className="flex gap-2">
                  <Button className="h-11 min-w-0 flex-1 text-[15px]" onClick={() => onBook(result.property.id, start, end, guests)}>
                    <CalendarPlus className="mr-1.5 size-4 shrink-0" /> <span className="truncate">Reservar {short(start)} – {short(end)}</span>
                  </Button>
                  <Button variant="outline" className="h-11 shrink-0 px-3" aria-label="Bloquear estas fechas sin huésped" title="Bloquear sin huésped" onClick={() => onBlock(result.property.id, start, end)}>
                    <Lock className="size-4" />
                  </Button>
                </div>
              </ApartmentCard>
            ))}
          </section>

          {/* Libres solo algunas noches */}
          {partly.length ? (
            <section ref={partialRef} className="scroll-mt-20 space-y-3">
              <h3 className="text-sm font-semibold">Libres solo algunas noches</h3>
              {partly.map((result) => (
                <ApartmentCard
                  key={result.property.id}
                  result={result}
                  nights={nights}
                  badge={<span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300">{result.freeNights}/{nights} noches</span>}
                >
                  <Timeline start={start} end={end} around={result.around} />
                  <div className="space-y-2">
                    {result.free.map((gap) => (
                      <Button key={gap.from.toISOString()} variant="outline" className="h-11 w-full justify-between" onClick={() => onBook(result.property.id, gap.from, gap.to, guests)}>
                        <span className="flex items-center gap-1.5"><CalendarPlus className="size-4" /> Reservar {short(gap.from)} – {short(gap.to)}</span>
                        <span className="text-xs text-muted-foreground">{noches(differenceInCalendarDays(gap.to, gap.from))}</span>
                      </Button>
                    ))}
                  </div>
                  <ul className="space-y-0.5 text-xs text-muted-foreground">
                    {result.busy.map(({ item }) => (
                      <li key={item.key}>
                        Ocupado {short(item.start)} – {short(item.end)} · {item.label}
                      </li>
                    ))}
                  </ul>
                </ApartmentCard>
              ))}
            </section>
          ) : null}

          {/* Ocupados */}
          {taken.length ? (
            <section ref={busyRef} className="scroll-mt-20 rounded-2xl border border-border">
              <button type="button" onClick={() => setShowBusy((current) => !current)} className="flex w-full items-center justify-between px-4 py-3 text-sm">
                <span className="font-medium">
                  Ocupados todas las noches <span className="font-normal text-muted-foreground">({taken.length})</span>
                </span>
                <ChevronDown className={`size-4 transition-transform ${showBusy ? "rotate-180" : ""}`} />
              </button>
              {showBusy ? (
                <ul className="divide-y divide-border border-t border-border text-sm">
                  {taken.map(({ property, busy }) => {
                    const names = shortPropertyName(property);
                    return (
                      <li key={property.id} className="px-4 py-2.5">
                        <p className="font-medium">{property.title}</p>
                        <p className="text-xs text-muted-foreground">{names.unit} · {names.building}</p>
                        {busy.map(({ item }) => (
                          <p key={item.key} className="text-xs text-muted-foreground">
                            {item.label} · del {short(item.start)} al {short(item.end)}
                            {KIND_LABEL[item.kind] && KIND_LABEL[item.kind] !== item.label ? ` (${KIND_LABEL[item.kind]})` : ""}
                          </p>
                        ))}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

/** Ficha del piso: foto, nombre, capacidad y tarifa para esa duración. */
function ApartmentCard({ result, nights, badge, children }: { result: Result; nights: number; badge?: React.ReactNode; children: React.ReactNode }) {
  const { property } = result;
  const names = shortPropertyName(property);
  const image = mainImage(property);
  const price = tariff(property, nights);
  return (
    <article className="space-y-3 rounded-2xl border border-border bg-card p-3">
      <div className="flex items-center gap-3">
        {image ? <img src={image} alt="" className="size-14 shrink-0 rounded-xl object-cover" loading="lazy" /> : null}
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="min-w-0 truncate text-[15px] font-semibold">{property.title}</p>
            {badge}
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {names.unit} · {names.building} · hasta {property.max_guests} pers.
          </p>
          {price ? <p className="mt-0.5 text-sm font-medium">{price}</p> : null}
        </div>
      </div>
      {children}
    </article>
  );
}

/** Leyenda única de la línea de tiempo (se muestra una vez, no en cada piso). */
function Legend() {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground">
      <span className="inline-flex items-center gap-1"><span className="inline-block h-2.5 w-4 rounded-sm bg-slate-600" /> Reserva</span>
      <span className="inline-flex items-center gap-1"><Sparkles className="size-3 text-amber-600" /> Limpieza</span>
      <span className="inline-flex items-center gap-1"><span className="inline-block h-2.5 w-4 rounded-sm border-2 border-foreground" /> Tus fechas</span>
    </p>
  );
}

/**
 * Línea de tiempo del piso: unos días antes y después, tus fechas enmarcadas,
 * las reservas como barras con el nombre y los días de limpieza marcados.
 * Cabe entera en el ancho del móvil (sin scroll) hasta ~3 semanas.
 */
function Timeline({ start, end, around }: { start: Date; end: Date; around: PlannerItem[] }) {
  const nights = differenceInCalendarDays(end, start);
  if (nights > 45) return null;
  const context = nights > 14 ? 1 : nights > 9 ? 2 : CONTEXT_DAYS;
  const from = addDays(start, -context);
  const days = eachDayOfInterval({ start: from, end: addDays(end, context - 1) });
  const n = days.length;
  const fits = n <= 22;
  const pct = (c: number) => `${(c / n) * 100}%`;
  const col = (date: Date) => differenceInCalendarDays(date, from);
  const inSearch = (day: Date) => day >= start && day < end;
  const stays = around.map((item) => ({ item, a: Math.max(0, col(item.start)), b: Math.min(n, col(item.end)) })).filter(({ a, b }) => b > a);
  const cleaning = new Set<number>();
  for (const { item } of stays) {
    if (!NEEDS_CLEANING.has(item.kind)) continue;
    for (const c of [col(item.start) - 1, col(item.end)]) if (c >= 0 && c < n) cleaning.add(c);
  }
  for (const { a, b } of stays) for (let c = a; c < b; c++) cleaning.delete(c);
  const searchFrom = col(start);
  const showDay = (index: number) => n <= 16 || inSearch(days[index]) ? true : index % 2 === 0;

  return (
    <div className={fits ? "" : "-mx-3 overflow-x-auto px-3 [scrollbar-width:none]"}>
      <div className="relative" style={fits ? undefined : { width: n * 24 }}>
        {/* Fondo y marco de las fechas buscadas */}
        <div
          className="pointer-events-none absolute bottom-0 top-0 rounded-lg border-2 border-foreground bg-foreground/[0.04]"
          style={{ left: pct(searchFrom), width: pct(nights) }}
        />
        {/* Días */}
        <div className="grid pt-1" style={{ gridTemplateColumns: `repeat(${n}, minmax(0, 1fr))` }}>
          {days.map((day, index) => (
            <div key={day.toISOString()} className={`flex flex-col items-center text-[11px] leading-tight tabular-nums ${inSearch(day) ? "font-semibold" : "text-muted-foreground/70"}`}>
              <span className="text-[9px] uppercase opacity-70">{format(day, "EEEEE", { locale: es })}</span>
              <span>{showDay(index) ? format(day, "d") : "·"}</span>
            </div>
          ))}
        </div>
        {/* Ocupación */}
        <div className="relative mx-0 mb-1 mt-1 h-7">
          {[...cleaning].map((c) => (
            <div key={`c${c}`} className="absolute inset-y-0 grid place-items-center px-px" style={{ left: pct(c), width: pct(1) }} title="Día de limpieza">
              <div className="grid h-full w-full place-items-center rounded-md bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300">
                <Sparkles className="size-3" />
              </div>
            </div>
          ))}
          {stays.map(({ item, a, b }) => (
            <div key={item.key} className="absolute inset-y-0 px-px" style={{ left: pct(a), width: pct(b - a) }} title={`${item.label} · ${KIND_LABEL[item.kind] ?? ""}`}>
              <div className="flex h-full items-center overflow-hidden rounded-md bg-slate-600 px-1.5 text-[10px] font-medium text-white dark:bg-slate-500">
                <span className="truncate">{b - a >= 3 ? item.label : ""}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
      <p className="mt-0.5 text-center text-[10px] text-muted-foreground">
        {format(days[0], "d MMM", { locale: es }).replace(".", "")} – {format(days[n - 1], "d MMM", { locale: es }).replace(".", "")} · el recuadro son tus fechas
      </p>
    </div>
  );
}

/**
 * Selector de fechas a pantalla de móvil: dos casillas grandes (entrada y salida)
 * y un calendario donde se toca primero el día de entrada y luego el de salida.
 */
function DateRangePicker({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const today = startOfDay(new Date());
  const start = from ? parseISO(from) : today;
  const end = to ? parseISO(to) : addDays(start, 7);
  const [picking, setPicking] = useState<"start" | "end" | null>(null);
  const [month, setMonth] = useState(startOfMonth(start));
  const nights = differenceInCalendarDays(end, start);
  const long = (date: Date) => {
    const text = format(date, "EEE d MMM", { locale: es }).replace(".", "");
    return text.charAt(0).toUpperCase() + text.slice(1);
  };

  function open(target: "start" | "end") {
    if (picking === target) return setPicking(null);
    setPicking(target);
    setMonth(startOfMonth(target === "start" ? start : end));
  }

  function pick(day: Date) {
    if (picking === "start" || day <= start) {
      // Nueva entrada: se mantiene la duración y se pide la salida.
      onChange(iso(day), iso(addDays(day, Math.max(1, nights))));
      setPicking("end");
      return;
    }
    onChange(from, iso(day));
    setPicking(null);
  }

  const weeks = eachDayOfInterval({
    start: startOfWeek(startOfMonth(month), { weekStartsOn: 1 }),
    end: endOfWeek(endOfMonth(month), { weekStartsOn: 1 }),
  });

  const box = (target: "start" | "end") =>
    `flex min-w-0 flex-1 flex-col items-start rounded-xl border px-3 py-2 text-left transition ${
      picking === target ? "border-foreground ring-2 ring-foreground/15" : "border-border"
    }`;

  return (
    <div className="space-y-2">
      <div className="flex items-stretch gap-2">
        <button type="button" onClick={() => open("start")} className={box("start")}>
          <span className="text-[11px] text-muted-foreground">Entrada</span>
          <span className="truncate text-base font-semibold">{long(start)}</span>
        </button>
        <div className="flex shrink-0 flex-col items-center justify-center text-[11px] text-muted-foreground">
          <ArrowRight className="size-4" />
          {nights > 0 ? <span className="tabular-nums">{nights} n.</span> : null}
        </div>
        <button type="button" onClick={() => open("end")} className={box("end")}>
          <span className="text-[11px] text-muted-foreground">Salida</span>
          <span className="truncate text-base font-semibold">{long(end)}</span>
        </button>
      </div>

      {picking ? (
        <div className="rounded-xl border border-border bg-background p-2">
          <p className="pb-1 text-center text-sm font-medium">
            {picking === "start" ? "Toca el día de entrada" : "Ahora toca el día de salida"}
          </p>
          <div className="flex items-center justify-between px-1">
            <button
              type="button"
              aria-label="Mes anterior"
              disabled={month <= startOfMonth(today)}
              onClick={() => setMonth((m) => addMonths(m, -1))}
              className="grid size-10 place-items-center rounded-full disabled:opacity-30"
            >
              <ChevronLeft className="size-5" />
            </button>
            <span className="text-sm font-semibold capitalize">{format(month, "MMMM yyyy", { locale: es })}</span>
            <button type="button" aria-label="Mes siguiente" onClick={() => setMonth((m) => addMonths(m, 1))} className="grid size-10 place-items-center rounded-full">
              <ChevronRight className="size-5" />
            </button>
          </div>
          <div className="grid grid-cols-7 text-center text-[11px] uppercase text-muted-foreground">
            {["L", "M", "X", "J", "V", "S", "D"].map((d) => (
              <span key={d} className="py-1">{d}</span>
            ))}
          </div>
          <div className="grid grid-cols-7">
            {weeks.map((day) => {
              const outside = !isSameMonth(day, month);
              const past = day < today;
              const isStart = day.getTime() === start.getTime();
              const isEnd = day.getTime() === end.getTime();
              const between = day > start && day < end;
              if (outside) return <span key={day.toISOString()} />;
              return (
                <div
                  key={day.toISOString()}
                  className={`py-0.5 ${between ? "bg-foreground/10" : ""} ${isStart && nights > 0 ? "rounded-l-full bg-foreground/10" : ""} ${isEnd ? "rounded-r-full bg-foreground/10" : ""}`}
                >
                  <button
                    type="button"
                    disabled={past}
                    onClick={() => pick(day)}
                    className={`mx-auto grid size-10 place-items-center rounded-full text-sm tabular-nums disabled:text-muted-foreground/40 ${
                      isStart || isEnd ? "bg-foreground font-semibold text-background" : ""
                    } ${day.getTime() === today.getTime() && !isStart && !isEnd ? "underline underline-offset-4" : ""}`}
                  >
                    {format(day, "d")}
                  </button>
                </div>
              );
            })}
          </div>
          <button type="button" onClick={() => setPicking(null)} className="mt-1 w-full py-2 text-sm text-muted-foreground">
            Listo
          </button>
        </div>
      ) : null}
    </div>
  );
}
