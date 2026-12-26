import { useMemo, useState } from "react";
import { addDays, addMonths, eachDayOfInterval, endOfMonth, format, startOfDay, startOfMonth } from "date-fns";
import { es } from "date-fns/locale";
import "./CalendarPage.css";
import { Link, useNavigate } from "react-router";
import { ArrowLeft, ChevronLeft, ChevronRight, Maximize2, MousePointerClick, Plus, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/app/components/ui/badge";
import { Button } from "@/app/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/app/components/ui/dialog";
import { Input } from "@/app/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/components/ui/select";
import FormModal from "@/components/ui/FormModal";
import PageHeader from "@/components/ui/PageHeader";
import { formatCurrency, formatDate } from "@/lib/formatters";
import { useBookings } from "@/lib/hooks/useBookings";
import { useCalendarBlocks, useCreateCalendarBlock, useDeleteCalendarBlock } from "@/lib/hooks/useCalendar";
import { useChannelConnections } from "@/lib/hooks/useIntegrations";
import { useProperties } from "@/lib/hooks/useProperties";
import {
  MultiPlanner,
  PLANNER_KINDS,
  buildPlannerItems,
  shortPropertyName,
  sortPlannerProperties,
  type PlannerDensity,
  type PlannerItem,
  type PlannerItemKind,
  type PlannerSelection,
} from "@/app/components/calendar/MultiPlanner";
import { FreeGaps } from "@/app/components/calendar/FreeGaps";
import { Availability } from "@/app/components/calendar/Availability";
import type { Booking, CalendarBlock } from "@/types";

const BLOCK_REASONS: Array<{ value: CalendarBlock["reason"]; label: string }> = [
  { value: "BLOCKED", label: "Bloqueado" },
  { value: "OWNER_USE", label: "Uso del propietario" },
  { value: "MAINTENANCE", label: "Mantenimiento" },
  { value: "CLEANING", label: "Limpieza" },
];

export default function CalendarPage({ fullscreen = false }: { fullscreen?: boolean }) {
  const isPhone = typeof window !== "undefined" && window.matchMedia("(max-width: 640px)").matches;
  const navigate = useNavigate();
  const [month, setMonth] = useState(startOfMonth(new Date()));
  const [density, setDensity] = useState<PlannerDensity>("month");
  // «Huecos libres»: solo lo que se puede reservar, desde hoy y los próximos meses.
  const [view, setView] = useState<"planner" | "gaps" | "search">(isPhone && !fullscreen ? "search" : "planner");
  const [gapMonths, setGapMonths] = useState(6);
  const today = useMemo(() => startOfDay(new Date()), []);
  const gapsTo = useMemo(() => addMonths(today, gapMonths), [today, gapMonths]);
  const step = density === "year" ? 12 : density === "quarter" ? 3 : 1;
  const [showDrafts, setShowDrafts] = useState(false);
  const [activeKinds, setActiveKinds] = useState<Set<PlannerItemKind>>(new Set(PLANNER_KINDS.map((kind) => kind.key)));
  const [selectedItem, setSelectedItem] = useState<PlannerItem | null>(null);
  const [open, setOpen] = useState(false);
  const [creatingBlocks, setCreatingBlocks] = useState(false);
  const [blockValues, setBlockValues] = useState({
    property: "",
    reason: "BLOCKED" as CalendarBlock["reason"],
    start_date: "",
    end_date: "",
    notes: "",
  });

  // Mes (más una semana del siguiente, para ver las llegadas de principios de mes), trimestre o año.
  const days = useMemo(
    () => view === "gaps" ? eachDayOfInterval({ start: today, end: gapsTo }) : eachDayOfInterval({
        start: month,
        // En pantalla completa el mes entero cabe sin scroll; en la página normal, una semana más del siguiente.
        end: density === "month" ? addDays(endOfMonth(month), fullscreen ? 0 : 7) : endOfMonth(addMonths(month, step - 1)),
      }),
    [month, density, step, fullscreen, view, today, gapsTo],
  );
  const rangeLabel =
    density === "month"
      ? format(month, "MMMM yyyy", { locale: es })
      : `${format(month, "MMM yyyy", { locale: es })} – ${format(addMonths(month, step - 1), "MMM yyyy", { locale: es })}`;
  const range = useMemo(
    () => ({ date_from: format(days[0], "yyyy-MM-dd"), date_to: format(days[days.length - 1], "yyyy-MM-dd"), page_size: 500 }),
    [days],
  );

  const propertiesQuery = useProperties();
  const bookingsQuery = useBookings(range);
  const blocksQuery = useCalendarBlocks(undefined, range);
  const connectionsQuery = useChannelConnections();
  const createBlock = useCreateCalendarBlock();
  const deleteBlock = useDeleteCalendarBlock();

  const channelById = useMemo(
    () => new Map((connectionsQuery.data?.results ?? []).map((connection) => [connection.id, connection.channel])),
    [connectionsQuery.data?.results],
  );
  const connectedIds = useMemo(
    () => new Set((connectionsQuery.data?.results ?? []).map((connection) => Number(connection.property))),
    [connectionsQuery.data?.results],
  );

  // Por defecto, los pisos publicados o conectados a un canal; los borradores sueltos, a petición.
  const properties = useMemo(() => {
    const all = (propertiesQuery.data?.results ?? []).filter((property) => property.is_active !== false);
    return sortPlannerProperties(showDrafts ? all : all.filter((property) => property.is_published || connectedIds.has(property.id)));
  }, [propertiesQuery.data?.results, showDrafts, connectedIds]);

  const items = useMemo(
    () => buildPlannerItems((bookingsQuery.data?.results ?? []) as Booking[], blocksQuery.data?.results ?? [], channelById),
    [bookingsQuery.data?.results, blocksQuery.data?.results, channelById],
  );

  function toggleKind(kind: PlannerItemKind) {
    setActiveKinds((current) => {
      const next = new Set(current);
      if (next.has(kind)) next.delete(kind);
      else next.add(kind);
      return next;
    });
  }

  function createBooking(selection: PlannerSelection) {
    const params = new URLSearchParams({
      apartment: String(selection.propertyIds[0]),
      check_in: format(selection.from, "yyyy-MM-dd"),
      check_out: format(addDays(selection.to, 1), "yyyy-MM-dd"),
    });
    navigate(`/bookings/new?${params}`);
  }

  async function createBlocks(selection: PlannerSelection, reason: "BLOCKED" | "OWNER_USE") {
    setCreatingBlocks(true);
    try {
      for (const propertyId of selection.propertyIds) {
        await createBlock.mutateAsync({
          property: propertyId,
          reason,
          start_date: format(selection.from, "yyyy-MM-dd"),
          end_date: format(selection.to, "yyyy-MM-dd"),
          booking: null,
          notes: "",
        });
      }
      await blocksQuery.refetch();
      return true;
    } catch {
      return false; // el hook ya muestra el error
    } finally {
      setCreatingBlocks(false);
    }
  }

  const occupiedToday = useMemo(() => {
    const today = format(new Date(), "yyyy-MM-dd");
    const busy = new Set(
      items
        .filter((item) => item.kind !== "CHANNEL_CLOSED" && format(item.start, "yyyy-MM-dd") <= today && format(item.end, "yyyy-MM-dd") > today)
        .map((item) => item.propertyId),
    );
    return properties.filter((property) => busy.has(property.id)).length;
  }, [items, properties]);

  const loading = propertiesQuery.isLoading || bookingsQuery.isLoading || blocksQuery.isLoading;
  const selectedBooking = selectedItem?.booking;
  const selectedBlock = selectedItem?.block;
  const selectedProperty = selectedItem ? properties.find((property) => property.id === selectedItem.propertyId) : undefined;

  const viewSwitch = (
    <div className="hidden rounded-lg border border-border p-0.5 sm:inline-flex" role="group" aria-label="Tipo de vista">
      <Button type="button" size="sm" variant={view === "planner" ? "default" : "ghost"} className="h-7 px-3" onClick={() => setView("planner")}>
        Ocupación
      </Button>
      <Button type="button" size="sm" variant={view === "gaps" ? "default" : "ghost"} className="h-7 px-3" onClick={() => setView("gaps")}>
        Huecos libres
      </Button>
    </div>
  );

  const navigation = view === "gaps" ? (
    <div className="flex flex-wrap items-center gap-2">
      {viewSwitch}
      <span className="ml-2 text-sm text-muted-foreground">Desde hoy y los próximos</span>
      <div className="inline-flex rounded-lg border border-border p-0.5">
        {[3, 6, 12].map((months) => (
          <Button key={months} type="button" size="sm" variant={gapMonths === months ? "default" : "ghost"} className="h-7 px-3" onClick={() => setGapMonths(months)}>
            {months} meses
          </Button>
        ))}
      </div>
    </div>
  ) : (
    <div className="flex flex-wrap items-center gap-2">
      {viewSwitch}
      <Button type="button" variant="outline" size="sm" onClick={() => setMonth((current) => addMonths(current, -step))} aria-label="Anterior">
        <ChevronLeft className="size-4" />
      </Button>
      <p className="min-w-32 text-center text-base font-semibold capitalize sm:min-w-44 sm:text-lg">{rangeLabel}</p>
      <Button type="button" variant="outline" size="sm" onClick={() => setMonth((current) => addMonths(current, step))} aria-label="Siguiente">
        <ChevronRight className="size-4" />
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setMonth(startOfMonth(new Date()))}>
        Hoy
      </Button>
      <div className="ml-1 inline-flex rounded-lg border border-border p-0.5" role="group" aria-label="Vista">
        {([
          ["month", "Mes"],
          ["quarter", "Trimestre"],
          ["year", "Año"],
        ] as const).map(([value, label]) => (
          <Button key={value} type="button" size="sm" variant={density === value ? "default" : "ghost"} className="h-7 px-3" onClick={() => setDensity(value)}>
            {label}
          </Button>
        ))}
      </div>
    </div>
  );

  const status = (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span className="text-muted-foreground">
        Ocupados hoy: <b className="text-foreground">{occupiedToday}</b> de {properties.length}
      </span>
      <label className="flex cursor-pointer items-center gap-2 text-muted-foreground">
        <input type="checkbox" checked={showDrafts} onChange={(event) => setShowDrafts(event.target.checked)} />
        Borradores
      </label>
    </div>
  );

  const legend = (
    <div className="flex flex-wrap items-center gap-1.5">
      {PLANNER_KINDS.map((kind) => {
        const active = activeKinds.has(kind.key);
        return (
          <button
            key={kind.key}
            type="button"
            onClick={() => toggleKind(kind.key)}
            title={active ? "Ocultar" : "Mostrar"}
            className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-opacity ${active ? "" : "opacity-40"}`}
            style={{ borderColor: kind.color }}
          >
            <span
              className="inline-block size-2.5 rounded-full"
              style={{
                backgroundColor: kind.color,
                backgroundImage: kind.striped ? "repeating-linear-gradient(135deg, rgba(255,255,255,.5) 0 2px, transparent 2px 4px)" : undefined,
              }}
            />
            {kind.label}
          </button>
        );
      })}
      <Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setActiveKinds(new Set(PLANNER_KINDS.map((kind) => kind.key)))}>
        <RotateCcw className="mr-1 size-3.5" />
        Todo
      </Button>
    </div>
  );

  const hint = (
    <span className="hidden items-center gap-1 text-xs text-muted-foreground lg:flex">
      <MousePointerClick className="size-3.5" />
      Arrastra hacia abajo para elegir días, a los lados para varios pisos · Esc cancela
    </span>
  );

  const planner = loading ? (
    <div className="flex h-64 items-center justify-center text-sm text-muted-foreground">Cargando calendario…</div>
  ) : view === "gaps" ? (
    <div className={fullscreen ? "min-h-0 flex-1 overflow-auto" : ""}>
      <FreeGaps
        properties={properties}
        items={items}
        from={today}
        to={gapsTo}
        onBook={(propertyId, from, checkOut) =>
          navigate(`/bookings/new?${new URLSearchParams({ apartment: String(propertyId), check_in: format(from, "yyyy-MM-dd"), check_out: format(checkOut, "yyyy-MM-dd") })}`)
        }
      />
    </div>
  ) : (
    <MultiPlanner
      days={days}
      density={density}
      properties={properties}
      items={items}
      activeKinds={activeKinds}
      onOpenItem={setSelectedItem}
      onCreateBooking={createBooking}
      onCreateBlocks={createBlocks}
      busy={creatingBlocks}
      columnMin={fullscreen ? 58 : isPhone ? 74 : 92}
      fitHeight={fullscreen}
    />
  );

  const dialogs = (
    <>
      {/* Detalle de una reserva o bloqueo */}
      <Dialog open={selectedItem !== null} onOpenChange={(isOpen) => { if (!isOpen) setSelectedItem(null); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{selectedItem?.label}</DialogTitle>
          </DialogHeader>
          {selectedItem ? (
            <div className="space-y-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge style={{ backgroundColor: PLANNER_KINDS.find((kind) => kind.key === selectedItem.kind)?.color, color: "#fff", borderColor: "transparent" }}>
                  {PLANNER_KINDS.find((kind) => kind.key === selectedItem.kind)?.label}
                </Badge>
                {selectedProperty ? (
                  <span className="text-muted-foreground">
                    {shortPropertyName(selectedProperty).building} {shortPropertyName(selectedProperty).unit} · {selectedProperty.title}
                  </span>
                ) : null}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div><p className="text-xs text-muted-foreground">{selectedBooking ? "Llegada" : "Desde"}</p><p>{formatDate(format(selectedItem.start, "yyyy-MM-dd"))}</p></div>
                <div><p className="text-xs text-muted-foreground">{selectedBooking ? "Salida" : "Hasta (incluido)"}</p><p>{formatDate(format(selectedBooking ? selectedItem.end : addDays(selectedItem.end, -1), "yyyy-MM-dd"))}</p></div>
                {selectedBooking ? (
                  <>
                    <div><p className="text-xs text-muted-foreground">Huéspedes</p><p>{selectedBooking.num_guests}</p></div>
                    <div><p className="text-xs text-muted-foreground">Total</p><p>{formatCurrency(selectedBooking.total_price)}</p></div>
                  </>
                ) : null}
              </div>
              {selectedItem.detail ? <p className="text-muted-foreground">{selectedItem.detail}</p> : null}
              <div className="flex justify-end gap-2">
                {selectedBooking ? (
                  <Button size="sm" onClick={() => { navigate(`/bookings/${selectedBooking.id}`); setSelectedItem(null); }}>
                    Ver reserva
                  </Button>
                ) : null}
                {selectedItem.kind === "ICAL_RESERVATION" ? (
                  <Button size="sm" variant="outline" onClick={() => { navigate("/channels"); setSelectedItem(null); }}>
                    Importar reservas del canal
                  </Button>
                ) : null}
                {selectedBlock && !selectedBlock.notes?.startsWith("iCal:") ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={deleteBlock.isPending}
                    onClick={async () => {
                      await deleteBlock.mutateAsync(selectedBlock.id);
                      await blocksQuery.refetch();
                      setSelectedItem(null);
                      toast.success("Fechas liberadas");
                    }}
                  >
                    Quitar bloqueo
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <FormModal title="Crear bloqueo" isOpen={open} onClose={() => setOpen(false)}>
        <div className="grid gap-4">
          <Select value={blockValues.property} onValueChange={(value) => setBlockValues((current) => ({ ...current, property: value }))}>
            <SelectTrigger><SelectValue placeholder="Apartamento" /></SelectTrigger>
            <SelectContent>
              {(propertiesQuery.data?.results ?? []).map((item) => (
                <SelectItem key={item.id} value={String(item.id)}>{item.title}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={blockValues.reason} onValueChange={(value) => setBlockValues((current) => ({ ...current, reason: value as CalendarBlock["reason"] }))}>
            <SelectTrigger><SelectValue /></SelectTrigger>
            <SelectContent>
              {BLOCK_REASONS.map((reason) => (
                <SelectItem key={reason.value} value={reason.value}>{reason.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Input
            type="date"
            value={blockValues.start_date}
            onChange={(event) => setBlockValues((current) => ({
              ...current,
              start_date: event.target.value,
              end_date: current.end_date && current.end_date < event.target.value ? event.target.value : current.end_date,
            }))}
          />
          <Input
            type="date"
            min={blockValues.start_date || undefined}
            value={blockValues.end_date}
            onChange={(event) => setBlockValues((current) => ({ ...current, end_date: event.target.value }))}
          />
          <Input placeholder="Notas" value={blockValues.notes} onChange={(event) => setBlockValues((current) => ({ ...current, notes: event.target.value }))} />
          <div className="flex justify-end">
            <Button
              disabled={!blockValues.property || !blockValues.start_date || !blockValues.end_date || blockValues.end_date < blockValues.start_date || createBlock.isPending}
              onClick={async () => {
                try {
                  await createBlock.mutateAsync({
                    property: Number(blockValues.property),
                    reason: blockValues.reason,
                    start_date: blockValues.start_date,
                    end_date: blockValues.end_date,
                    booking: null,
                    notes: blockValues.notes,
                  });
                  await blocksQuery.refetch();
                  setOpen(false);
                } catch {
                  // useCreateCalendarBlock ya muestra el error; el formulario sigue abierto.
                }
              }}
            >
              {createBlock.isPending ? "Guardando..." : "Guardar bloqueo"}
            </Button>
          </div>
        </div>
      </FormModal>
    </>
  );

  if (fullscreen) {
    // Vista de trabajo: sin menú lateral ni barra superior, el planner ocupa toda la pantalla.
    return (
      <div className="flex h-screen flex-col gap-2 bg-background p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3">
            <Button asChild variant="ghost" size="sm" className="px-2">
              <Link to="/calendar" title="Volver al CRM">
                <ArrowLeft className="mr-1 size-4" />
                CRM
              </Link>
            </Button>
            {navigation}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {status}
            <Button size="sm" onClick={() => setOpen(true)}>
              <Plus className="mr-1.5 size-4" />
              Bloqueo
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2">
          {view === "planner" && legend}
          {view === "planner" && hint}
        </div>
        <div className="min-h-0 flex-1">{planner}</div>
        {dialogs}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Calendario"
        subtitle="Todos los apartamentos de un vistazo. Arrastra hacia abajo sobre los días (y hacia los lados para varios pisos) para reservar o bloquear."
        action={
          <div className="flex gap-2">
            <Button variant="outline" className="hidden sm:inline-flex" onClick={() => navigate("/planner")}>
              <Maximize2 className="mr-2 size-4" />
              Pantalla completa
            </Button>
            <Button onClick={() => setOpen(true)}>
              <Plus className="mr-2 size-4" />
              Crear bloqueo
            </Button>
          </div>
        }
      />

      {isPhone ? (
        <div className="grid grid-cols-3 rounded-xl border border-border bg-card p-1 text-sm" role="group" aria-label="Tipo de vista">
          {([["search", "Buscar fechas"], ["gaps", "Huecos"], ["planner", "Planning"]] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setView(value)}
              className={`h-9 rounded-lg ${view === value ? "bg-foreground text-background" : "text-muted-foreground"}`}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}

      {view === "search" ? (
        <Availability
          properties={properties}
          channelById={channelById}
          onBook={(propertyId, from, checkOut, guests) =>
            navigate(`/bookings/new?${new URLSearchParams({ apartment: String(propertyId), check_in: format(from, "yyyy-MM-dd"), check_out: format(checkOut, "yyyy-MM-dd"), ...(guests ? { guests: String(guests) } : {}) })}`)
          }
          onBlock={(propertyId, from, checkOut) => {
            setBlockValues((current) => ({ ...current, property: String(propertyId), start_date: format(from, "yyyy-MM-dd"), end_date: format(addDays(checkOut, -1), "yyyy-MM-dd") }));
            setOpen(true);
          }}
        />
      ) : (
      <div className="-mx-2 rounded-lg border border-border bg-card p-2 shadow-sm sm:mx-0 sm:p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          {navigation}
          {status}
        </div>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {view === "planner" && legend}
          {view === "planner" && hint}
        </div>
        {planner}
      </div>
      )}
      {dialogs}
    </div>
  );
}
