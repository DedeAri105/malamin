import { useEffect, useState } from "react";
import type { PlanRevision } from "@malamin/core";
import { api, ApiError } from "../api/client";
import { formatDateTimeInZone } from "../utils/time";

export interface PlanRevisionHistoryProps {
  timezone: string;
  refreshKey: string | null;
}

export function PlanRevisionHistory({ timezone, refreshKey }: PlanRevisionHistoryProps) {
  const [items, setItems] = useState<PlanRevision[]>([]);
  const [error, setError] = useState<ApiError | string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setError(null);
    api
      .listPlanRevisions({ limit: 6 })
      .then((page) => {
        if (!cancelled) setItems(page.items);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof ApiError ? err : "Gagal memuat riwayat rencana.");
      });
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  if (items.length <= 1 && !error) return null;

  return (
    <details className="rounded-xl border border-border bg-surface p-4 text-sm">
      <summary className="cursor-pointer font-semibold text-ink">Riwayat Rencana</summary>
      {error ? <p className="mt-2 text-xs text-ink-danger">{String(error)}</p> : null}
      <ul className="mt-2 space-y-1.5">
        {items.map((revision) => (
          <li
            key={revision.id}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-sand/50 px-2.5 py-2 text-xs"
          >
            <span className="font-medium text-ink">
              Rev #{revision.revision_number} · {revision.sessions.length} sesi
            </span>
            <span className="text-muted">
              {revision.status === "active" ? "Aktif" : "Digantikan"} ·{" "}
              {formatDateTimeInZone(revision.created_at, timezone)}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-xs text-muted">
        Rencana lama tetap tersimpan. Persetujuan lama tidak berlaku untuk revisi baru.
      </p>
    </details>
  );
}
