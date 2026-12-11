"use client";

import Link from "next/link";
import { useCallback } from "react";
import { useAdapters } from "@/components/layout/adapters-provider";
import { useTechnicianAdapters } from "./data-adapters";
import { ReportContent } from "@/components/technician/report-content";
import { reportPhotoUrl } from "@/lib/services/inspections/client";
import type { ServiceReport as Report } from "@/types";
import { JobQuery } from "./job-query";

export function ServiceReport({ reportId }: { reportId: string }) {
  const { auth } = useAdapters();
  const { inspections } = useTechnicianAdapters();
  const load = useCallback(() => inspections.getReport(reportId), [inspections, reportId]);
  const coordinator = auth.status === "signed-in" && auth.session.role === "coordinator";

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <header>
        <Link href={coordinator ? "/dashboard" : "/technician"}
          className="inline-flex min-h-[var(--pc-control-min-height)] items-center rounded-pc-control font-semibold text-pc-primary underline">
          {coordinator ? "Back to dashboard" : "Back to My Jobs"}
        </Link>
        <h1 className="mt-2 text-[length:var(--pc-type-page)] leading-[var(--pc-line-page)] font-bold">Service Report</h1>
      </header>
      <JobQuery
        load={load}
        loadingMessage="Loading service report…"
        errorMessage="We couldn't load your service report. Check your connection and try again."
        deniedMessage="You don't have permission to view this report."
        unavailable={{ title: "Report unavailable", message: "This service report is currently unavailable." }}
      >
        {(report) => (
          <>
            <ReportContent snapshot={report.snapshot} />
            {inspections.source === "api" ? <ReportPhotos report={report} /> : null}
          </>
        )}
      </JobQuery>
    </div>
  );
}

/** Private photo evidence (PC-S2-07). Each image URL re-checks access and redirects to a 60-second signed URL. */
function ReportPhotos({ report }: { report: Report }) {
  const photos = report.snapshot.photos ?? [];
  if (!photos.length) return null;
  return (
    <section aria-labelledby="report-photo-images" className="rounded-pc-card border border-pc-control-border bg-pc-surface p-4">
      <h2 id="report-photo-images" className="text-lg font-semibold">Photos</h2>
      <ul className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {photos.map(({ id, caption }, index) => (
          <li key={id}>
            <a href={reportPhotoUrl(report.id, id)} target="_blank" rel="noopener noreferrer" className="block rounded-pc-control focus-visible:outline-2">
              {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URLs cannot go through next/image */}
              <img
                src={reportPhotoUrl(report.id, id)}
                alt={caption ? `Photo ${index + 1}: ${caption}` : `Photo ${index + 1}`}
                loading="lazy"
                referrerPolicy="no-referrer"
                className="aspect-[4/3] w-full rounded-pc-control bg-pc-accent object-cover"
              />
            </a>
            <p className="mt-1 text-[length:var(--pc-type-control)] text-pc-muted">{caption ?? `Photo ${index + 1}`}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
