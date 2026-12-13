import { useMemo, useState } from "react";
import { addDays, differenceInCalendarDays, format, max as maxDate, min as minDate } from "date-fns";
import { es } from "date-fns/locale";
import { CalendarPlus } from "lucide-react";

import { Button } from "@/app/components/ui/button";
import type { Property } from "@/types";
import { MONTH_COLORS, shortPropertyName, type PlannerItem } from "./MultiPlanner";

export type FreeGap = { propertyId: number; from: Date; to: Date; nights: number; openEnded: boolean };

/** Noches libres de cada piso entre `from` y `to` (día de salida), descontando reservas y bloqueos. */
export function findFreeGaps(properties: Property[], items: PlannerItem[], from: Date, to: Date): FreeGap[] {
  const gaps: FreeGap[] = [];
  for (const property of properties) {
    const busy = items
      .filter((item) => item.propertyId === property.id && item.end > from && item.start < to)
      .map((item) => ({ start: maxDate([item.start, from]), end: minDate([item.end, to]) }))
      .sort((a, b) => a.start.getTime() - b.start.getTime());
    let cursor = from;
    for (const interval of busy) {
      if (interval.start > cursor) {
        gaps.push({ propertyId: property.id, from: cursor, to: interval.start, nights: differenceInCalendarDays(interval.start, cursor), openEnded: false });
      }
      if (interval.end > cursor) cursor = interval.end;
    }
    if (cursor < to) gaps.push({ propertyId: property.id, from: cursor, to, nights: differenceInCalendarDays(to, cursor), openEnded: true });
  }
  return gaps;
}

const MIN_OPTIONS = [
  { value: 1, label: "Cualquiera" },
  { value: 7, label: "1 semana+" },
  { value: 15, label: "15 noches+" },
  { value: 30, label: "1 mes+" },
];

type Props = {
  properties: Property[];
  items: PlannerItem[];
  from: Date;
  to: Date;
  onBook: (propertyId: number, from: Date, checkOut: Date) => void;
};

/** Vista «Huecos libres»: solo lo que se puede reservar, ordenado por fecha, con botón para reservar al momento. */
export function FreeGaps({ properties, items, from, to, onBook }: Props) {
  const [minNights, setMinNights] = useState(15);
  const [groupBy, setGroupBy] = useState<"date" | "apartment">("date");
  const totalDays = differenceInCalendarDays(to, from);

  const gaps = useMemo(
    () => findFreeGaps(properties, items, from, to).filter((gap) => gap.nights >= minNights),
    [properties, items, from, to, minNights],
  );
  const byId = useMemo(() => new Map(properties.map((property) => [property.id, property])), [properties]);
  const sorted = useMemo(() => {
    const list = [...gaps];
    if (groupBy === "date") list.sort((a, b) => a.from.getTime() - b.from.getTime() || b.nights - a.nights);
    else list.sort((a, b) => properties.findIndex((p) => p.id === a.propertyId) - properties.findIndex((p) => p.id === b.propertyId) || a.from.getTime() - b.from.getTime());
    return list;
  }, [gaps, groupBy, properties]);

  const freeNow = new Set(gaps.filter((gap) => gap.from <= from).map((gap) => gap.propertyId)).size;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Estancia mínima</span>
          <div className="inline-flex rounded-lg border border-border p-0.5">
            {MIN_OPTIONS.map((option) => (
              <Button key={option.value} type="button" size="sm" variant={minNights === option.value ? "default" : "ghost"} className="h-7 px-3" onClick={() => setMinNights(option.value)}>
                {option.label}
              </Button>
            ))}
          </div>
          <span className="ml-2 text-muted-foreground">Ordenar</span>
          <div className="inline-flex rounded-lg border border-border p-0.5">
            <Button type="button" size="sm" variant={groupBy === "date" ? "default" : "ghost"} className="h-7 px-3" onClick={() => setGroupBy("date")}>Por fecha</Button>
            <Button type="button" size="sm" variant={groupBy === "apartment" ? "default" : "ghost"} className="h-7 px-3" onClick={() => setGroupBy("apartment")}>Por piso</Button>
          </div>
        </div>
        <p className="text-sm text-muted-foreground">
          <b className="text-foreground">{sorted.length}</b> huecos · <b className="text-foreground">{freeNow}</b> pisos libres ya
        </p>
      </div>

      {sorted.length === 0 ? (
        <div className="rounded-lg border border-dashed border-border p-10 text-center text-sm text-muted-foreground">
          No hay huecos de {minNights} noches o más en estas fechas.
        </div>
      ) : (
        <div className="overflow-hidden rounded-lg border border-border">
          {sorted.map((gap) => {
            const property = byId.get(gap.propertyId);
            if (!property) return null;
            const names = shortPropertyName(property);
            const left = (differenceInCalendarDays(gap.from, from) / totalDays) * 100;
            const width = Math.max((gap.nights / totalDays) * 100, 1.2);
            return (
              <div key={`${gap.propertyId}-${gap.from.toISOString()}`} className="grid grid-cols-[minmax(150px,1.1fr)_minmax(190px,1.3fr)_minmax(160px,2fr)_auto] items-center gap-4 border-b border-border px-4 py-3 last:border-b-0 hover:bg-muted/50">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{names.building} {names.unit}</p>
                  <p className="truncate text-xs text-muted-foreground">{names.name}</p>
                </div>
                <div className="text-sm">
                  <p className="font-medium">
                    <span style={{ color: MONTH_COLORS[gap.from.getMonth()] }}>{format(gap.from, "EEE d MMM", { locale: es })}</span>
                    {" → "}
                    {gap.openEnded ? (
                      <span className="text-muted-foreground">en adelante</span>
                    ) : (
                      <span style={{ color: MONTH_COLORS[gap.to.getMonth()] }}>{format(gap.to, "EEE d MMM", { locale: es })}</span>
                    )}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {gap.openEnded ? `${gap.nights}+ noches libres` : `${gap.nights} noches libres`}
                  </p>
                </div>
                {/* Dónde cae el hueco dentro del periodo que se está mirando */}
                <div className="relative h-2 rounded-full bg-muted" title={`${format(from, "d MMM", { locale: es })} – ${format(to, "d MMM", { locale: es })}`}>
                  <span className="absolute inset-y-0 rounded-full bg-emerald-500/80" style={{ left: `${left}%`, width: `${width}%` }} />
                </div>
                <Button size="sm" onClick={() => onBook(gap.propertyId, gap.from, gap.openEnded ? addDays(gap.from, Math.max(minNights, 15)) : gap.to)}>
                  <CalendarPlus className="mr-1.5 size-4" />
                  Reservar
                </Button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
