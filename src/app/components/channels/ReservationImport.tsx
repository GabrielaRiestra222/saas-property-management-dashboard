import { useMemo, useRef, useState } from "react";
import { FileUp, Users } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/app/components/ui/button";
import { formatDate } from "@/lib/formatters";
import { useImportReservations, type ReservationImportResult } from "@/lib/hooks/useIntegrations";

type PropertyOption = { id: number; title: string };

const RESULT_LABEL: Record<string, { label: string; tone: string }> = {
  created: { label: "Nueva", tone: "bg-emerald-50 text-emerald-700" },
  updated: { label: "Actualizada", tone: "bg-sky-50 text-sky-700" },
  cancelled: { label: "Cancelada", tone: "bg-zinc-100 text-zinc-600" },
  skipped: { label: "Omitida", tone: "bg-zinc-100 text-zinc-600" },
  unmatched: { label: "Sin apartamento", tone: "bg-amber-50 text-amber-800" },
  errors: { label: "Revisar", tone: "bg-red-50 text-red-700" },
};

const TEMPLATE =
  "Código de confirmación;Estado;Nombre del huésped;Contacto;Email;Nº de adultos;Fecha de inicio;Fecha de finalización;Anuncio;Ganancias\n" +
  "HMXXXXXXX;Confirmada;Nombre Apellido;+34 600 000 000;;2;18/12/2026;29/01/2027;SP 29-2ºA;1383,00\n";

export default function ReservationImport({ properties }: { properties: PropertyOption[] }) {
  const [channel, setChannel] = useState("AIRBNB");
  const [csv, setCsv] = useState("");
  const [fileName, setFileName] = useState("");
  const [mapping, setMapping] = useState<Record<string, number>>({});
  const [preview, setPreview] = useState<ReservationImportResult | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const importer = useImportReservations();

  const counts = preview?.summary;
  const ready = Boolean(preview && counts && counts.created + counts.updated + counts.cancelled > 0);
  const pendingLinks = useMemo(
    () => (preview?.unmatched_listings ?? []).filter((item) => !mapping[item.listing]),
    [preview, mapping],
  );

  function run(dryRun: boolean, nextMapping = mapping) {
    if (!csv.trim()) return;
    importer.mutate(
      { channel, csv, mapping: nextMapping, dry_run: dryRun },
      {
        onSuccess: (data) => {
          setPreview(data);
          if (!dryRun) {
            const done = data.summary.created + data.summary.updated + data.summary.cancelled;
            toast.success(`Importadas ${done} reservas: ${data.summary.created} nuevas, ${data.summary.updated} actualizadas`);
          }
        },
        onError: (error: unknown) => {
          const detail = (error as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
          toast.error(detail ?? "No se pudo leer el archivo");
        },
      },
    );
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    const text = await file.text();
    setCsv(text);
    setFileName(file.name);
    setPreview(null);
  }

  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-semibold"><Users className="size-4" /> Importar reservas con huésped</h3>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            El calendario iCal solo trae fechas. Aquí entran también quién llega, su teléfono, cuántos son y el importe.
            Se crean el cliente y la reserva confirmada (con su limpieza e ingreso); si ya existía, se actualiza.
          </p>
        </div>
        <select className="h-9 rounded-lg border border-input bg-input-background px-3 text-sm" value={channel} onChange={(event) => { setChannel(event.target.value); setPreview(null); }}>
          <option value="AIRBNB">Airbnb</option>
          <option value="BOOKING">Booking.com</option>
          <option value="VRBO">Vrbo</option>
          <option value="DIRECT">Directa / otra</option>
        </select>
      </div>

      <div className="mt-4 grid gap-3 lg:grid-cols-[280px_1fr]">
        <div className="space-y-2">
          <input ref={fileInput} type="file" accept=".csv,.tsv,.txt,text/csv" className="hidden" onChange={(event) => void onFile(event.target.files?.[0])} />
          <Button variant="outline" className="w-full" onClick={() => fileInput.current?.click()}>
            <FileUp className="mr-2 size-4" /> {fileName || "Subir CSV"}
          </Button>
          <p className="text-xs text-muted-foreground">
            Sirve el CSV del canal (Booking: Extranet → Reservas → Descargar) o una hoja propia guardada como CSV.
            También puedes pegar las filas copiadas de una hoja de cálculo.
          </p>
          <button
            type="button"
            className="text-xs text-primary hover:underline"
            onClick={() => { setCsv(TEMPLATE); setFileName(""); setPreview(null); }}
          >
            Usar la plantilla de columnas
          </button>
        </div>
        <textarea
          className="min-h-28 w-full rounded-lg border border-input bg-input-background p-3 font-mono text-xs"
          placeholder="Código;Nombre del huésped;Contacto;Fecha de inicio;Fecha de finalización;Anuncio;Ganancias…"
          value={csv}
          onChange={(event) => { setCsv(event.target.value); setPreview(null); }}
        />
      </div>

      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" disabled={!csv.trim() || importer.isPending} onClick={() => run(true)}>
          {importer.isPending && importer.variables?.dry_run ? "Revisando…" : "Revisar"}
        </Button>
        <Button disabled={!ready || pendingLinks.length > 0 || importer.isPending || !preview?.dry_run} onClick={() => run(false)}>
          {importer.isPending && !importer.variables?.dry_run ? "Importando…" : "Importar al CRM"}
        </Button>
      </div>

      {preview?.unmatched_listings.length ? (
        <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-medium text-amber-900">¿A qué apartamento corresponde cada anuncio? Se recordará para la próxima vez.</p>
          <div className="mt-3 grid gap-2">
            {preview.unmatched_listings.map((item) => (
              <label key={item.listing} className="grid items-center gap-2 text-sm sm:grid-cols-[1fr_260px]">
                <span className="truncate">{item.listing || "(sin nombre de anuncio)"} <span className="text-xs text-muted-foreground">· {item.rows} {item.rows === 1 ? "reserva" : "reservas"}</span></span>
                <select
                  className="h-9 rounded-lg border border-input bg-white px-2 text-sm"
                  value={mapping[item.listing] ?? ""}
                  onChange={(event) => {
                    const next = { ...mapping, [item.listing]: Number(event.target.value) };
                    setMapping(next);
                    if (preview.unmatched_listings.every((entry) => next[entry.listing])) run(true, next);
                  }}
                >
                  <option value="">Elige apartamento</option>
                  {properties.map((property) => <option key={property.id} value={property.id}>{property.title}</option>)}
                </select>
              </label>
            ))}
          </div>
        </div>
      ) : null}

      {preview ? (
        <div className="mt-4">
          <p className="text-sm text-muted-foreground">
            {preview.dry_run ? "Vista previa (aún no se ha guardado nada): " : "Resultado: "}
            {preview.summary.created} nuevas · {preview.summary.updated} actualizadas · {preview.summary.cancelled} canceladas
            {preview.summary.unmatched ? ` · ${preview.summary.unmatched} sin apartamento` : ""}
            {preview.summary.errors ? ` · ${preview.summary.errors} por revisar` : ""}
          </p>
          <div className="mt-2 max-h-80 overflow-auto rounded-lg border border-border">
            <table className="w-full text-left text-sm">
              <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                <tr><th className="p-2">Huésped</th><th className="p-2">Fechas</th><th className="p-2">Apartamento</th><th className="p-2">Estado</th></tr>
              </thead>
              <tbody>
                {preview.results.map((row) => (
                  <tr key={row.row} className="border-t border-border">
                    <td className="p-2"><p className="font-medium">{row.name || "—"}</p><p className="text-xs text-muted-foreground">{row.code}</p></td>
                    <td className="p-2 whitespace-nowrap">{row.check_in ? `${formatDate(row.check_in, "dd MMM yy")} → ${formatDate(row.check_out ?? "", "dd MMM yy")}` : "—"}</td>
                    <td className="p-2">{row.property ?? <span className="text-xs text-muted-foreground">{row.listing}</span>}</td>
                    <td className="p-2">
                      <span className={`rounded-full px-2 py-0.5 text-xs ${RESULT_LABEL[row.result]?.tone ?? ""}`}>{RESULT_LABEL[row.result]?.label ?? row.result}</span>
                      {row.result === "errors" ? <p className="mt-1 text-xs text-red-700">{row.message}</p> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
