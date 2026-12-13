import { useMemo, useState } from "react";
import { AlertTriangle, CalendarSync, Check, Copy, ExternalLink, Link2, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import PageHeader from "@/components/ui/PageHeader";
import ReservationImport from "@/app/components/channels/ReservationImport";
import { formatDate } from "@/lib/formatters";
import { useChannelConnections, useCreateChannelConnection, useSyncIcal } from "@/lib/hooks/useIntegrations";
import { useProperties } from "@/lib/hooks/useProperties";

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "http://127.0.0.1:8000/api").replace(/\/$/, "");
const WEB_URL = "https://apartments-landing.vercel.app";

const CHANNELS = [
  { value: "AIRBNB", label: "Airbnb", help: "Airbnb → Calendario → Disponibilidad → Conectar calendarios → Exportar calendario" },
  { value: "BOOKING", label: "Booking.com", help: "Extranet → Tarifas y disponibilidad → Sincronizar calendarios → Exportar" },
  { value: "VRBO", label: "Vrbo", help: "Calendario → Importar/Exportar → Exportar calendario" },
  { value: "ICAL", label: "Otro calendario (iCal)", help: "Cualquier enlace que termine en .ics" },
] as const;

const channelLabel = (value: string) => CHANNELS.find((channel) => channel.value === value)?.label ?? value;
const exportUrl = (propertyId: number, channel: string) => `${API_BASE}/properties/${propertyId}/ical/?canal=${channel}`;

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      size="sm"
      variant="outline"
      onClick={async () => {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        toast.success("Enlace copiado");
        window.setTimeout(() => setCopied(false), 1800);
      }}
    >
      {copied ? <Check className="mr-1.5 size-3.5" /> : <Copy className="mr-1.5 size-3.5" />}
      {copied ? "Copiado" : "Copiar"}
    </Button>
  );
}

export default function ChannelManagerPage() {
  const propertiesQuery = useProperties();
  const connectionsQuery = useChannelConnections();
  const createConnection = useCreateChannelConnection();
  const syncIcal = useSyncIcal();
  const [syncingAll, setSyncingAll] = useState(false);
  const [form, setForm] = useState({ property: "", channel: "AIRBNB", ical_import_url: "" });

  const properties = propertiesQuery.data?.results ?? [];
  const connections = connectionsQuery.data?.results ?? [];
  const importable = connections.filter((connection) => connection.ical_import_url);
  const withErrors = connections.filter((connection) => connection.status === "ERROR");

  const byChannel = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const connection of connections) counts[connection.channel] = (counts[connection.channel] ?? 0) + 1;
    return counts;
  }, [connections]);

  const selectedChannel = CHANNELS.find((channel) => channel.value === form.channel) ?? CHANNELS[0];
  const validUrl = /^https?:\/\/.+/i.test(form.ical_import_url.trim());

  async function syncAll() {
    setSyncingAll(true);
    let ok = 0;
    for (const connection of importable) {
      try {
        await syncIcal.mutateAsync(connection.id);
        ok += 1;
      } catch {
        /* el error queda guardado en la conexión */
      }
    }
    setSyncingAll(false);
    toast.success(`Calendarios sincronizados: ${ok} de ${importable.length}`);
    void connectionsQuery.refetch();
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Canales y calendarios"
        subtitle="Une las reservas de Airbnb, Booking.com y la web en un solo calendario para no vender dos veces la misma fecha."
        action={
          <Button onClick={syncAll} disabled={!importable.length || syncingAll}>
            <CalendarSync className={`mr-2 size-4 ${syncingAll ? "animate-spin" : ""}`} />
            {syncingAll ? "Sincronizando…" : "Sincronizar todo"}
          </Button>
        }
      />

      <div className="grid gap-4 md:grid-cols-4">
        {CHANNELS.slice(0, 3).map((channel) => (
          <div key={channel.value} className="rounded-xl border border-border bg-card p-5 shadow-sm">
            <p className="text-sm text-muted-foreground">{channel.label}</p>
            <p className="mt-2 text-3xl font-semibold">{byChannel[channel.value] ?? 0}</p>
            <p className="mt-1 text-xs text-muted-foreground">{(byChannel[channel.value] ?? 0) === 1 ? "propiedad conectada" : "propiedades conectadas"}</p>
          </div>
        ))}
        <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
          <p className="text-sm text-muted-foreground">Web directa</p>
          <p className="mt-2 text-3xl font-semibold">{properties.filter((property) => property.is_published).length}</p>
          <a className="mt-1 inline-flex items-center gap-1 text-xs text-primary hover:underline" href={WEB_URL} target="_blank" rel="noreferrer">
            publicadas · ver web <ExternalLink className="size-3" />
          </a>
        </div>
      </div>

      {withErrors.length ? (
        <div className="flex items-start gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div>
            <p className="font-medium">{withErrors.length === 1 ? "Un calendario no se ha podido leer" : `${withErrors.length} calendarios no se han podido leer`}</p>
            <p className="mt-1">Revisa que el enlace siga activo en el canal. Mientras tanto se usan los últimos datos importados.</p>
          </div>
        </div>
      ) : null}

      <ReservationImport properties={properties} />

      <div className="grid gap-4 xl:grid-cols-[1fr_400px]">
        <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
          <h3 className="font-semibold">Calendarios conectados</h3>
          <p className="mt-1 text-sm text-muted-foreground">Se sincronizan solos cada día y, además, justo antes de cada presupuesto o reserva en la web.</p>
          <div className="mt-4 space-y-3">
            {connections.map((connection) => {
              const link = exportUrl(connection.property, connection.channel);
              return (
                <div key={connection.id} className="rounded-lg border border-border p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-medium">{connection.property_title} · {channelLabel(connection.channel)}</p>
                      <p className={`mt-0.5 text-xs ${connection.status === "ERROR" ? "text-amber-700" : "text-muted-foreground"}`}>
                        {connection.status === "ERROR"
                          ? `Error: ${connection.last_error || "no se pudo leer el calendario"}`
                          : connection.last_sync_at
                            ? `Sincronizado ${formatDate(connection.last_sync_at, "dd MMM yyyy, HH:mm")}`
                            : "Pendiente de la primera sincronización"}
                      </p>
                    </div>
                    {connection.ical_import_url ? (
                      <Button size="sm" variant="outline" disabled={syncIcal.isPending} onClick={() => syncIcal.mutate(connection.id)}>
                        <RefreshCw className="mr-1.5 size-3.5" /> Sincronizar
                      </Button>
                    ) : null}
                  </div>
                  <div className="mt-3 rounded-md bg-muted p-3">
                    <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                      <Link2 className="size-3.5" /> Pega este enlace en {channelLabel(connection.channel)} → «Importar calendario»
                    </p>
                    <div className="flex items-center gap-2">
                      <code className="min-w-0 flex-1 truncate text-xs">{link}</code>
                      <CopyButton text={link} />
                    </div>
                  </div>
                </div>
              );
            })}
            {!connections.length && !connectionsQuery.isLoading ? (
              <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                Aún no hay calendarios. Conecta el primero con el formulario de la derecha.
              </p>
            ) : null}
          </div>
        </div>

        <div className="h-fit rounded-xl border border-border bg-card p-5 shadow-sm">
          <h3 className="font-semibold">Conectar un calendario</h3>
          <ol className="mt-3 space-y-1.5 text-sm text-muted-foreground">
            <li><span className="font-medium text-foreground">1.</span> Copia el enlace de exportación del canal.</li>
            <li className="pl-4 text-xs">{selectedChannel.help}</li>
            <li><span className="font-medium text-foreground">2.</span> Pégalo aquí y guarda.</li>
            <li><span className="font-medium text-foreground">3.</span> Copia el enlace que aparece en la conexión y pégalo en el canal como «Importar calendario».</li>
          </ol>
          <div className="mt-4 grid gap-3">
            <select className="h-10 rounded-lg border border-input bg-input-background px-3 text-sm" value={form.property} onChange={(event) => setForm((current) => ({ ...current, property: event.target.value }))}>
              <option value="">Elige la propiedad</option>
              {properties.map((property) => <option key={property.id} value={property.id}>{property.title}</option>)}
            </select>
            <select className="h-10 rounded-lg border border-input bg-input-background px-3 text-sm" value={form.channel} onChange={(event) => setForm((current) => ({ ...current, channel: event.target.value }))}>
              {CHANNELS.map((channel) => <option key={channel.value} value={channel.value}>{channel.label}</option>)}
            </select>
            <Input placeholder="https://… .ics" value={form.ical_import_url} onChange={(event) => setForm((current) => ({ ...current, ical_import_url: event.target.value }))} />
            {form.ical_import_url && !validUrl ? <p className="text-xs text-amber-700">El enlace debe empezar por https://</p> : null}
            <Button
              disabled={!form.property || !validUrl || createConnection.isPending}
              onClick={() => createConnection.mutate(
                {
                  property: Number(form.property),
                  channel: form.channel,
                  ical_import_url: form.ical_import_url.trim(),
                  external_listing_id: `${form.channel.toLowerCase()}-${form.property}`,
                  status: "DRAFT",
                },
                {
                  onSuccess: (created) => {
                    setForm((current) => ({ ...current, ical_import_url: "" }));
                    syncIcal.mutate(created.id);
                  },
                },
              )}
            >
              Guardar y sincronizar
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
