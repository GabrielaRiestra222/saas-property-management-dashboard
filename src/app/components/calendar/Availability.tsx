import { useMemo, useState } from "react";
import { addDays, differenceInCalendarDays, eachDayOfInterval, format, max as maxDate, min as minDate, parseISO, startOfDay } from "date-fns";
import { es } from "date-fns/locale";
import { Ban, CalendarPlus, ChevronDown, Users } from "lucide-react";

import { Button } from "@/app/components/ui/button";
import { useBookings } from "@/lib/hooks/useBookings";
import { useCalendarBlocks } from "@/lib/hooks/useCalendar";
import type { Booking, Property } from "@/types";
import { PLANNER_KINDS, buildPlannerItems, mainImage, shortPropertyName, type PlannerItem } from "./MultiPlanner";

const KIND = Object.fromEntries(PLANNER_KINDS.map((kind) => [kind.key, kind]));
const iso = (date: Date) => format(date, "yyyy-MM-dd");
const short = (date: Date) => format(date, "d MMM", { locale: es }).replace(".", "");

type Result = {
  property: Property;
  /** Ocupación que pisa las fechas pedidas, recortada a ellas. */
  busy: Array<{ item: PlannerItem; start: Date; end: Date }>;
  freeNights: number;
  /** Tramos libres dentro de las fechas pedidas. */
  free: Array<{ from: Date; to: Date }>;
};

type Props = {
  properties: Property[];
  channelById: Map<number, string>;
  onBook: (propertyId: number, from: Date, checkOut: Date) => void;
  onBlock: (propertyId: number, from: Date, checkOut: Date) => void;
};

/**
 * Móvil: «¿qué está libre del 7 al 12?». Eliges llegada y salida y salen los pisos libres,
 * los libres solo en parte (con qué noches) y los ocupados (con quién), con botón para reservar.
 */
export function Availability({ properties, channelById, onBook, onBlock }: Props) {
  const today = startOfDay(new Date());
  const [from, setFrom] = useState(iso(today));
  const [to, setTo] = useState(iso(addDays(today, 7)));
  const [guests, setGuests] = useState(0);
  const [showBusy, setShowBusy] = useState(false);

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
      .filter((property) => !guests || (property.max_guests ?? 0) >= guests)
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
        const freeNights = free.reduce((sum, gap) => sum + differenceInCalendarDays(gap.to, gap.from), 0);
        return { property, busy, free, freeNights };
      });
  }, [properties, items, guests, valid, start.getTime(), end.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps

  const fullyFree = results.filter((result) => result.freeNights === nights);
  const partly = results.filter((result) => result.freeNights > 0 && result.freeNights < nights).sort((a, b) => b.freeNights - a.freeNights);
  const taken = results.filter((result) => result.freeNights === 0);

  function quick(days: number, offset = 0) {
    const arrival = addDays(today, offset);
    setFrom(iso(arrival));
    setTo(iso(addDays(arrival, days)));
  }

  return (
    <div className="space-y-4">
      {/* Fechas */}
      <div className="space-y-3 rounded-xl border border-border bg-card p-3">
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Llegada</span>
            <input
              type="date"
              value={from}
              onChange={(event) => {
                setFrom(event.target.value);
                if (event.target.value && to <= event.target.value) setTo(iso(addDays(parseISO(event.target.value), 1)));
              }}
              className="h-11 w-full rounded-lg border border-border bg-background px-2 text-base"
            />
          </label>
          <label className="space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Salida</span>
            <input
              type="date"
              value={to}
              min={from ? iso(addDays(parseISO(from), 1)) : undefined}
              onChange={(event) => setTo(event.target.value)}
              className="h-11 w-full rounded-lg border border-border bg-background px-2 text-base"
            />
          </label>
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-0.5 text-sm [scrollbar-width:none]">
          {[
            { label: "1 semana", days: 7 },
            { label: "15 días", days: 15 },
            { label: "1 mes", days: 30 },
            { label: "3 meses", days: 90 },
          ].map((option) => (
            <button
              key={option.label}
              type="button"
              onClick={() => quick(option.days, from ? differenceInCalendarDays(parseISO(from), today) : 0)}
              className={`shrink-0 rounded-full border px-3 py-1.5 ${nights === option.days ? "border-foreground bg-foreground text-background" : "border-border"}`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2 text-sm">
          <Users className="size-4 text-muted-foreground" />
          <span className="text-muted-foreground">Huéspedes</span>
          <div className="ml-auto inline-flex rounded-lg border border-border p-0.5">
            {[0, 1, 2, 3, 4].map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setGuests(value)}
                className={`h-8 min-w-9 rounded-md px-2 ${guests === value ? "bg-foreground text-background" : ""}`}
              >
                {value === 0 ? "Todos" : value}
              </button>
            ))}
          </div>
        </div>
      </div>

      {!valid ? (
        <p className="text-center text-sm text-muted-foreground">Elige una salida posterior a la llegada.</p>
      ) : loading ? (
        <p className="py-8 text-center text-sm text-muted-foreground">Buscando…</p>
      ) : (
        <>
          <div className="rounded-xl bg-foreground px-4 py-3 text-background">
            <p className="text-xs uppercase tracking-[0.18em] opacity-70">
              {short(start)} → {short(end)} · {nights} {nights === 1 ? "noche" : "noches"}
            </p>
            <p className="mt-1 font-display text-2xl">
              {fullyFree.length} {fullyFree.length === 1 ? "piso libre" : "pisos libres"}
              <span className="text-base opacity-70"> de {results.length}</span>
            </p>
            {partly.length ? <p className="text-sm opacity-80">{partly.length} más libres solo algunas noches</p> : null}
          </div>

          <Section title="Libres todas las noches" tone="free" count={fullyFree.length}>
            {fullyFree.length === 0 ? <Empty text="Ningún piso está libre todas esas noches." /> : null}
            {fullyFree.map((result) => (
              <ApartmentCard key={result.property.id} result={result} start={start} end={end}>
                <div className="flex gap-2">
                  <Button className="flex-1" onClick={() => onBook(result.property.id, start, end)}>
                    <CalendarPlus className="mr-1.5 size-4" /> Reservar
                  </Button>
                  <Button variant="outline" onClick={() => onBlock(result.property.id, start, end)} title="Bloquear estas fechas">
                    <Ban className="size-4" />
                  </Button>
                </div>
              </ApartmentCard>
            ))}
          </Section>

          {partly.length ? (
            <Section title="Libres solo algunas noches" tone="partial" count={partly.length}>
              {partly.map((result) => (
                <ApartmentCard key={result.property.id} result={result} start={start} end={end}>
                  <ul className="space-y-1 text-sm">
                    {result.free.map((gap) => (
                      <li key={gap.from.toISOString()} className="flex items-center justify-between gap-2">
                        <span>
                          <b className="font-medium text-[var(--success)]">Libre</b> {short(gap.from)} → {short(gap.to)}
                          <span className="text-muted-foreground"> · {differenceInCalendarDays(gap.to, gap.from)} n.</span>
                        </span>
                        <Button size="sm" variant="outline" className="h-8" onClick={() => onBook(result.property.id, gap.from, gap.to)}>
                          Reservar
                        </Button>
                      </li>
                    ))}
                    {result.busy.map(({ item, start: busyFrom, end: busyTo }) => (
                      <li key={item.key} className="text-muted-foreground">
                        Ocupado {short(busyFrom)} → {short(busyTo)} · {item.label}
                      </li>
                    ))}
                  </ul>
                </ApartmentCard>
              ))}
            </Section>
          ) : null}

          {taken.length ? (
            <div className="rounded-xl border border-border">
              <button type="button" onClick={() => setShowBusy((current) => !current)} className="flex w-full items-center justify-between px-4 py-3 text-sm">
                <span>
                  <b className="font-medium">Ocupados</b> <span className="text-muted-foreground">({taken.length})</span>
                </span>
                <ChevronDown className={`size-4 transition-transform ${showBusy ? "rotate-180" : ""}`} />
              </button>
              {showBusy ? (
                <ul className="divide-y divide-border border-t border-border text-sm">
                  {taken.map(({ property, busy }) => {
                    const names = shortPropertyName(property);
                    return (
                      <li key={property.id} className="px-4 py-2.5">
                        <p className="font-medium">
                          {names.unit} <span className="font-normal text-muted-foreground">· {names.building}</span>
                        </p>
                        {busy.map(({ item }) => (
                          <p key={item.key} className="text-muted-foreground">
                            {item.label} · {short(item.start)} → {short(item.end)}
                            {KIND[item.kind] ? ` · ${KIND[item.kind].label}` : ""}
                          </p>
                        ))}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}

function Section({ title, tone, count, children }: { title: string; tone: "free" | "partial"; count: number; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="flex items-center gap-2 text-sm font-medium">
        <span className={`size-2.5 rounded-full ${tone === "free" ? "bg-[var(--success)]" : "bg-[var(--warning)]"}`} />
        {title} <span className="text-muted-foreground">({count})</span>
      </h3>
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <p className="rounded-xl border border-dashed border-border px-4 py-5 text-center text-sm text-muted-foreground">{text}</p>;
}

/** Tarjeta de un piso con una tira de noches: verde libre, color de la reserva si está ocupada. */
function ApartmentCard({ result, start, end, children }: { result: Result; start: Date; end: Date; children: React.ReactNode }) {
  const { property, busy } = result;
  const names = shortPropertyName(property);
  const image = mainImage(property);
  const nights = eachDayOfInterval({ start, end: addDays(end, -1) });
  const showStrip = nights.length <= 62;

  return (
    <article className="space-y-3 rounded-xl border border-border bg-card p-3">
      <div className="flex items-center gap-3">
        {image ? <img src={image} alt="" className="size-12 shrink-0 rounded-lg object-cover" loading="lazy" /> : null}
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">
            {names.unit} <span className="font-normal text-muted-foreground">· {names.building}</span>
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {property.title} · hasta {property.max_guests} pers.
          </p>
        </div>
      </div>
      {showStrip ? (
        <div className="flex h-2.5 gap-px overflow-hidden rounded-full" aria-hidden="true">
          {nights.map((night) => {
            const hit = busy.find(({ start: s, end: e }) => night >= s && night < e);
            return (
              <span
                key={night.toISOString()}
                className="flex-1"
                style={{ background: hit ? KIND[hit.item.kind]?.color ?? "#94a3b8" : "var(--success)", opacity: hit ? 0.85 : 0.55 }}
              />
            );
          })}
        </div>
      ) : null}
      {children}
    </article>
  );
}
