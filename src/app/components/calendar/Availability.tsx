import { useMemo, useRef, useState } from "react";
import { addDays, differenceInCalendarDays, eachDayOfInterval, format, max as maxDate, min as minDate, parseISO, startOfDay } from "date-fns";
import { es } from "date-fns/locale";
import { CalendarPlus, Check, ChevronDown, Lock, Minus, Plus } from "lucide-react";

import { Button } from "@/app/components/ui/button";
import { useBookings } from "@/lib/hooks/useBookings";
import { useCalendarBlocks } from "@/lib/hooks/useCalendar";
import type { Booking, Property } from "@/types";
import { PLANNER_KINDS, buildPlannerItems, mainImage, shortPropertyName, type PlannerItem } from "./MultiPlanner";

const KIND_LABEL = Object.fromEntries(PLANNER_KINDS.map((kind) => [kind.key, kind.label])) as Record<string, string>;
const iso = (date: Date) => format(date, "yyyy-MM-dd");
const short = (date: Date) => format(date, "d MMM", { locale: es }).replace(".", "");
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

  const range = useMemo(() => ({ date_from: from, date_to: to, page_size: 500 }), [from, to]);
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
        const busy = items
          .filter((item) => item.propertyId === property.id && item.end > start && item.start < end)
          .map((item) => ({ item, start: maxDate([item.start, start]), end: minDate([item.end, end]) }))
          .sort((a, b) => a.start.getTime() - b.start.getTime());
        const free: Result["free"] = [];
        let cursor = start;
        for (const interval of busy) {
          if (interval.start > cursor) free.push({ from: cursor, to: interval.start });
          if (interval.end > cursor) cursor = interval.end;
        }
        if (cursor < end) free.push({ from: cursor, to: end });
        return { property, busy, free, freeNights: free.reduce((sum, gap) => sum + differenceInCalendarDays(gap.to, gap.from), 0) };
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
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Entrada</span>
            <input
              type="date"
              value={from}
              onChange={(event) => {
                const value = event.target.value;
                setFrom(value);
                if (value && to <= value) setTo(iso(addDays(parseISO(value), nights || 7)));
              }}
              className="h-12 w-full rounded-xl border border-border bg-background px-3 text-base"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Salida</span>
            <input
              type="date"
              value={to}
              min={from ? iso(addDays(parseISO(from), 1)) : undefined}
              onChange={(event) => setTo(event.target.value)}
              className="h-12 w-full rounded-xl border border-border bg-background px-3 text-base"
            />
          </label>
        </div>
        <div className="flex flex-wrap gap-1.5 text-sm">
          <span className="self-center pr-1 text-xs text-muted-foreground">Estancia:</span>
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
              className={`rounded-full border px-3 py-1.5 ${nights === days ? "border-foreground bg-foreground text-background" : "border-border"}`}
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
                  {partly.length} libres solo unas noches ↓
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
                  {taken.length} ocupados ↓
                </button>
              ) : null}
            </div>
            {tooSmall > 0 ? <p className="mt-2 text-xs opacity-60">No salen {tooSmall} pisos que son para menos de {guests} personas.</p> : null}
          </section>

          {/* Paso 2 · libres enteros */}
          <section className="space-y-3">
            <h3 className="text-sm font-semibold">2 · Elige piso y pulsa «Reservar»</h3>
            {fullyFree.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">
                Ninguno está libre todas las noches. Mira abajo los que están libres una parte, o prueba otras fechas.
              </p>
            ) : null}
            {fullyFree.map((result) => (
              <ApartmentCard key={result.property.id} result={result} nights={nights}>
                <p className="flex items-center gap-1.5 text-sm font-medium text-emerald-700 dark:text-emerald-400">
                  <Check className="size-4" /> Libre las {noches(nights)}
                </p>
                <Button className="h-12 w-full text-base" onClick={() => onBook(result.property.id, start, end, guests)}>
                  <CalendarPlus className="mr-2 size-5" /> Reservar del {short(start)} al {short(end)}
                </Button>
                <button type="button" onClick={() => onBlock(result.property.id, start, end)} className="flex w-full items-center justify-center gap-1.5 py-1 text-xs text-muted-foreground">
                  <Lock className="size-3.5" /> o bloquear estas fechas (sin huésped)
                </button>
              </ApartmentCard>
            ))}
          </section>

          {/* Libres solo algunas noches */}
          {partly.length ? (
            <section ref={partialRef} className="scroll-mt-20 space-y-3">
              <h3 className="text-sm font-semibold">Libres solo algunas noches</h3>
              {partly.map((result) => (
                <ApartmentCard key={result.property.id} result={result} nights={nights}>
                  <p className="text-sm font-medium text-amber-700 dark:text-amber-400">
                    Libre {result.freeNights} de {nights} noches
                  </p>
                  <Nights start={start} end={end} busy={result.busy} />
                  <div className="space-y-2">
                    {result.free.map((gap) => (
                      <Button key={gap.from.toISOString()} variant="outline" className="h-11 w-full justify-between" onClick={() => onBook(result.property.id, gap.from, gap.to, guests)}>
                        <span>Reservar del {short(gap.from)} al {short(gap.to)}</span>
                        <span className="text-xs text-muted-foreground">{noches(differenceInCalendarDays(gap.to, gap.from))}</span>
                      </Button>
                    ))}
                  </div>
                  <ul className="space-y-0.5 text-xs text-muted-foreground">
                    {result.busy.map(({ item }) => (
                      <li key={item.key}>
                        Ocupado del {short(item.start)} al {short(item.end)} · {item.label}
                        {KIND_LABEL[item.kind] && KIND_LABEL[item.kind] !== item.label ? ` (${KIND_LABEL[item.kind]})` : ""}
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
function ApartmentCard({ result, nights, children }: { result: Result; nights: number; children: React.ReactNode }) {
  const { property } = result;
  const names = shortPropertyName(property);
  const image = mainImage(property);
  const price = tariff(property, nights);
  return (
    <article className="space-y-3 rounded-2xl border border-border bg-card p-3">
      <div className="flex items-center gap-3">
        {image ? <img src={image} alt="" className="size-16 shrink-0 rounded-xl object-cover" loading="lazy" /> : null}
        <div className="min-w-0 flex-1">
          <p className="truncate text-base font-semibold">{property.title}</p>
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

/** Las noches una a una, con su día: con borde verde si está libre, gris y tachada si está ocupada. */
function Nights({ start, end, busy }: { start: Date; end: Date; busy: Result["busy"] }) {
  const days = eachDayOfInterval({ start, end: addDays(end, -1) });
  if (days.length > 31) return null;
  return (
    <div>
      <div className="flex flex-wrap gap-1">
        {days.map((day) => {
          const taken = busy.some(({ start: s, end: e }) => day >= s && day < e);
          return (
            <span
              key={day.toISOString()}
              className={`flex w-10 flex-col items-center rounded-lg border py-1 text-[11px] leading-tight ${
                taken
                  ? "border-transparent bg-muted text-muted-foreground line-through"
                  : "border-emerald-600/40 bg-emerald-50 font-medium text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
              }`}
              title={taken ? "Ocupada" : "Libre"}
            >
              <span className="text-[10px] uppercase opacity-70">{format(day, "EEEEE", { locale: es })}</span>
              {format(day, "d")}
            </span>
          );
        })}
      </div>
      <p className="mt-1.5 text-[11px] text-muted-foreground">Cada casilla es una noche. Borde verde: libre. Gris y tachada: ocupada.</p>
    </div>
  );
}
