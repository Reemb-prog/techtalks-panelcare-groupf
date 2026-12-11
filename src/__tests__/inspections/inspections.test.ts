import { describe, expect, it, vi } from "vitest";
import { POST as uploadRoute } from "../../app/api/inspections/photos/[id]/upload/route";
import { createPhotoUploader } from "../../lib/services/inspections/client";
import { completeJob, createPhotoUpload, getChecklistTemplate, registerPhoto } from "../../lib/services/inspections/service";
import { mapError } from "../../lib/services/inspections/supabase";
import { getReport, getReportPhotoUrl, photoRedirect } from "../../lib/services/reports/service";

const SUPABASE = "https://test-project.supabase.co";
const env = { NEXT_PUBLIC_SUPABASE_URL: SUPABASE, NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-key" };
const TECH = "00000001-0000-4000-8000-000000000002";
const OTHER_TECH = "00000001-0000-4000-8000-000000000003";
const COORD = "00000001-0000-4000-8000-000000000001";
const JOB = "00000006-0000-4000-8000-000000000001";
const PHOTO = "00000007-0000-4000-8000-000000000001";
const REPORT = "00000008-0000-4000-8000-000000000001";
const KEY = "00000009-0000-4000-8000-000000000001";
const NOW = () => new Date("2026-12-11T10:00:00Z");

const token = (sub: string) => `h.${Buffer.from(JSON.stringify({ sub, exp: 4102444800 })).toString("base64url")}.s`;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const template = { version: 2, title: "Preventive visit", items: [
  { id: "panels_clean", label: "Panels clean", kind: "boolean", required: true },
  { id: "dc_voltage", label: "DC voltage", kind: "number", required: true, unit: "V", min: 0, max: 1500 },
] };
const answers = { panels_clean: true, dc_voltage: 640 };
const jobRow = (overrides: Record<string, unknown> = {}) => ({
  id: JOB, status: "in_progress", scheduled_date: "2026-12-11", technician_id: TECH, system_id: "s1",
  solar_systems: { id: "s1", label: "Roof A", capacity_kw: 8.5, sites: { id: "site1", label: "Main house", address_line1: "1 Cedar St", city: "Beirut", country: "LB", customers: { id: "c1", display_name: "Nour Haddad" } } },
  ...overrides,
});
const reportRow = { id: REPORT, job_id: JOB, inspection_id: "i1", generated_at: "2026-12-11T10:00:01Z", report_snapshot: { photos: [{ id: PHOTO, caption: "Inverter" }] } };

type Handler = (path: string, url: URL, init?: RequestInit) => Response | undefined;
function supabase(role: "technician" | "coordinator", handler: Handler) {
  return vi.fn<typeof fetch>(async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname;
    if (path.endsWith("/rest/v1/profiles")) return json([{ role, active: true, display_name: role === "technician" ? "Hadi (demo technician)" : "Maya" }]);
    return handler(path, url, init) ?? json({ message: "unexpected " + path }, 500);
  });
}
const req = (path: string, body?: unknown, as = TECH) =>
  new Request(`https://panelcare.test${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { cookie: `sb-access-token=${token(as)}`, "content-type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
const completion = (overrides: Record<string, unknown> = {}) => ({
  checklistVersion: 2, answers, notes: " Cleaned ", photoIds: [PHOTO], confirmation: { typedName: "Nour Haddad", acknowledged: true }, idempotencyKey: KEY, ...overrides,
});

describe("checklist template", () => {
  it("returns the latest version to any signed-in user and refuses anonymous callers", async () => {
    const fetchMock = supabase("coordinator", (path, url) => (path.endsWith("/checklist_templates") && url.searchParams.get("order") === "version.desc" ? json([template]) : undefined));
    expect(await getChecklistTemplate(req("/api/checklist-template", undefined, COORD), { env, fetch: fetchMock })).toMatchObject({ ok: true, data: { version: 2 } });
    expect(await getChecklistTemplate(new Request("https://panelcare.test/x"), { env, fetch: fetchMock })).toMatchObject({ status: 401 });
  });
});

describe("photo registration", () => {
  const meta = { jobId: JOB, fileName: "inverter.jpg", mimeType: "image/jpeg", sizeBytes: 900_000, caption: "Inverter" };

  it("registers on the technician's own open job, with a private path that is never returned", async () => {
    const fetchMock = supabase("technician", (path, _url, init) => {
      if (path.endsWith("/maintenance_jobs")) return json([{ id: JOB, status: "in_progress", technician_id: TECH }]);
      if (path.endsWith("/inspection_photos") && init?.method === "POST") {
        const body = JSON.parse(String(init.body));
        return json([{ id: body.id, job_id: JOB, caption: "Inverter", mime_type: "image/jpeg", size_bytes: 900000, uploaded_at: "2026-12-11T09:00:00Z", storage_path: body.storage_path }], 201);
      }
      return undefined;
    });
    const result = await registerPhoto(req("/api/photos", meta), { env, fetch: fetchMock });
    expect(result).toMatchObject({ ok: true, status: 201, data: { jobId: JOB, url: null } });
    expect(JSON.stringify(result)).not.toContain("storage_path");
    const inserted = JSON.parse(String(fetchMock.mock.calls[2][1]?.body));
    expect(inserted.storage_path).toMatch(new RegExp(`^${JOB}/[0-9a-f-]{36}\\.jpeg$`));
    expect(inserted.uploaded_by).toBe(TECH);
  });

  it("refuses coordinators, other technicians' jobs, closed jobs, the 11th photo and bad files", async () => {
    const coordinator = await registerPhoto(req("/api/photos", meta, COORD), { env, fetch: supabase("coordinator", () => undefined) });
    expect(coordinator).toMatchObject({ status: 403 });

    const otherJob = supabase("technician", (path) => (path.endsWith("/maintenance_jobs") ? json([{ id: JOB, status: "in_progress", technician_id: OTHER_TECH }]) : undefined));
    expect(await registerPhoto(req("/api/photos", meta), { env, fetch: otherJob })).toMatchObject({ status: 404 });

    const closed = supabase("technician", (path) => (path.endsWith("/maintenance_jobs") ? json([{ id: JOB, status: "completed", technician_id: TECH }]) : undefined));
    expect(await registerPhoto(req("/api/photos", meta), { env, fetch: closed })).toMatchObject({ status: 409 });

    const full = supabase("technician", (path, _u, init) => {
      if (path.endsWith("/maintenance_jobs")) return json([{ id: JOB, status: "in_progress", technician_id: TECH }]);
      if (init?.method === "POST") return json({ code: "PT409", message: "A visit can have at most 10 photos." }, 409);
      return undefined;
    });
    expect(await registerPhoto(req("/api/photos", meta), { env, fetch: full })).toMatchObject({ status: 409, error: { message: "A visit can have at most 10 photos." } });

    for (const bad of [{ ...meta, mimeType: "image/gif" }, { ...meta, sizeBytes: 6 * 1024 * 1024 }, { ...meta, sizeBytes: 0 }]) {
      const fetchMock = supabase("technician", () => undefined);
      expect(await registerPhoto(req("/api/photos", bad), { env, fetch: fetchMock })).toMatchObject({ status: 400 });
      expect(fetchMock).toHaveBeenCalledTimes(1); // profile only
    }
  });
});

describe("signed upload", () => {
  it("creates a one-time upload URL for the technician's own unsubmitted photo", async () => {
    const fetchMock = supabase("technician", (path) => {
      if (path.endsWith("/inspection_photos")) return json([{ id: PHOTO, storage_path: `${JOB}/${PHOTO}.jpeg`, uploaded_by: TECH, inspection_id: null }]);
      if (path.includes("/storage/v1/object/upload/sign/inspection-photos/")) return json({ url: `/object/upload/sign/inspection-photos/${JOB}/${PHOTO}.jpeg?token=t` });
      return undefined;
    });
    const result = await createPhotoUpload(req(`/x`, {}), PHOTO, { env, fetch: fetchMock });
    expect(result).toEqual({ ok: true, status: 200, data: { photoId: PHOTO, uploadUrl: `${SUPABASE}/storage/v1/object/upload/sign/inspection-photos/${JOB}/${PHOTO}.jpeg?token=t` } });
    expect(fetchMock.mock.calls[2][1]?.headers).toMatchObject({ Authorization: `Bearer ${token(TECH)}` });
  });

  it("refuses someone else's photo, a submitted photo, a storage refusal and an already uploaded file", async () => {
    const photo = (overrides: object) => supabase("technician", (path) => (path.endsWith("/inspection_photos") ? json([{ id: PHOTO, storage_path: `${JOB}/${PHOTO}.jpeg`, uploaded_by: TECH, inspection_id: null, ...overrides }]) : undefined));
    expect(await createPhotoUpload(req("/x", {}), PHOTO, { env, fetch: photo({ uploaded_by: OTHER_TECH }) })).toMatchObject({ status: 404 });
    expect(await createPhotoUpload(req("/x", {}), PHOTO, { env, fetch: photo({ inspection_id: "i1" }) })).toMatchObject({ status: 409 });
    const storage = (response: Response) => supabase("technician", (path) => (path.endsWith("/inspection_photos") ? json([{ id: PHOTO, storage_path: `${JOB}/${PHOTO}.jpeg`, uploaded_by: TECH, inspection_id: null }]) : response));
    expect(await createPhotoUpload(req("/x", {}), PHOTO, { env, fetch: storage(json({ statusCode: "403", message: "new row violates row-level security policy" }, 403)) })).toMatchObject({ status: 403 });
    expect(await createPhotoUpload(req("/x", {}), PHOTO, { env, fetch: storage(json({ statusCode: "409", message: "The resource already exists" }, 409)) })).toMatchObject({ status: 409, error: { message: "This photo is already uploaded." } });
    expect(await createPhotoUpload(req("/x", {}), "nope", { env, fetch: storage(json({})) })).toMatchObject({ status: 404 });
  });

  it("route answers 401 without a session", async () => {
    const response = await uploadRoute(new Request("https://panelcare.test/x", { method: "POST" }), { params: Promise.resolve({ id: PHOTO }) });
    expect(response.status).toBe(401);
  });
});

describe("completion", () => {
  function completing(overrides: { job?: Record<string, unknown>; objects?: string[]; photos?: object[]; rpc?: Response } = {}) {
    return supabase("technician", (path, _url, init) => {
      if (path.endsWith("/maintenance_jobs")) return json([jobRow(overrides.job)]);
      if (path.endsWith("/checklist_templates")) return json([template]);
      if (path.endsWith("/inspection_photos")) return json(overrides.photos ?? [{ id: PHOTO, caption: "Inverter", storage_path: `${JOB}/${PHOTO}.jpeg` }]);
      if (path.endsWith("/storage/v1/object/list/inspection-photos")) return json((overrides.objects ?? [`${PHOTO}.jpeg`]).map((name) => ({ name })));
      if (path.endsWith("/components")) return json([{ id: "k1", type: "inverter", manufacturer: "Acme", model: "X1", serial_number: "SN1" }]);
      if (path.endsWith("/rpc/complete_job")) return overrides.rpc ?? json({ ...reportRow, report_snapshot: JSON.parse(String(init?.body)).p_report_snapshot });
      return undefined;
    });
  }

  it("completes with a server-built snapshot and returns 201", async () => {
    const fetchMock = completing();
    const result = await completeJob(req(`/api/jobs/${JOB}/complete`, completion()), JOB, { env, fetch: fetchMock, now: NOW });
    expect(result).toMatchObject({ ok: true, status: 201, data: { id: REPORT, jobId: JOB } });
    const rpc = JSON.parse(String(fetchMock.mock.calls.find(([url]) => String(url).includes("complete_job"))?.[1]?.body));
    expect(rpc).toMatchObject({ p_job_id: JOB, p_checklist_version: 2, p_photo_ids: [PHOTO], p_typed_name: "Nour Haddad", p_idempotency_key: KEY });
    expect(rpc.p_report_snapshot).toMatchObject({
      customer: { displayName: "Nour Haddad" },
      site: { address: "1 Cedar St, Beirut, LB" },
      system: { label: "Roof A", capacityKw: 8.5 },
      components: [{ serialNumber: "SN1" }],
      job: { technicianId: TECH, technicianName: "Hadi (demo technician)", completedAt: "2026-12-11T10:00:00.000Z" },
      checklist: { version: 2, lines: [{ itemId: "panels_clean", value: true }, { itemId: "dc_voltage", unit: "V", value: 640 }] },
      notes: "Cleaned",
      photos: [{ id: PHOTO, caption: "Inverter" }],
      confirmation: { typedName: "Nour Haddad", acknowledged: true },
    });
  });

  it("blocks completion until every photo reached storage, and on unknown photos", async () => {
    const notUploaded = await completeJob(req("/x", completion()), JOB, { env, fetch: completing({ objects: [] }) });
    expect(notUploaded).toMatchObject({ status: 400, error: { message: "Some photos did not finish uploading." } });
    const unknown = await completeJob(req("/x", completion()), JOB, { env, fetch: completing({ photos: [] }) });
    expect(unknown).toMatchObject({ status: 400, error: { fieldErrors: { photoIds: ["Remove the missing photos and try again."] } } });
  });

  it("validates answers against the template and the checklist version, without calling complete_job", async () => {
    for (const body of [completion({ answers: { panels_clean: true } }), completion({ answers: { ...answers, dc_voltage: 9999 } }), completion({ answers: { ...answers, extra: 1 } })]) {
      const fetchMock = completing();
      expect(await completeJob(req("/x", body), JOB, { env, fetch: fetchMock })).toMatchObject({ status: 400, error: { code: "VALIDATION_FAILED" } });
      expect(fetchMock.mock.calls.some(([url]) => String(url).includes("complete_job"))).toBe(false);
    }
    expect(await completeJob(req("/x", completion({ checklistVersion: 1 })), JOB, { env, fetch: completing() })).toMatchObject({ status: 409 });
    expect(await completeJob(req("/x", completion({ confirmation: { typedName: "N", acknowledged: false } })), JOB, { env, fetch: completing() })).toMatchObject({ status: 400 });
  });

  it("refuses coordinators and other technicians' jobs", async () => {
    expect(await completeJob(req("/x", completion(), COORD), JOB, { env, fetch: supabase("coordinator", () => undefined) })).toMatchObject({ status: 403 });
    expect(await completeJob(req("/x", completion()), JOB, { env, fetch: completing({ job: { technician_id: OTHER_TECH } }) })).toMatchObject({ status: 404 });
  });

  it("replays a completed visit through the database: same key → same report (200), other key → 409", async () => {
    const replay = completing({ job: { status: "completed" }, rpc: json(reportRow) });
    expect(await completeJob(req("/x", completion()), JOB, { env, fetch: replay })).toMatchObject({ ok: true, status: 200, data: { id: REPORT } });
    expect(replay.mock.calls.some(([url]) => String(url).includes("/storage/"))).toBe(false);
    const other = completing({ job: { status: "completed" }, rpc: json({ code: "PT409", message: "This job is already completed." }, 409) });
    expect(await completeJob(req("/x", completion()), JOB, { env, fetch: other })).toMatchObject({ status: 409, error: { code: "CONFLICT" } });
  });

  it("maps a database outage to a safe 500", async () => {
    const down = completing({ rpc: json({ code: "XX000", message: "secret internals" }, 500) });
    const result = await completeJob(req("/x", completion()), JOB, { env, fetch: down });
    expect(result).toMatchObject({ status: 500 });
    expect(JSON.stringify(result)).not.toContain("secret");
  });
});

describe("reports and private photos", () => {
  it("returns a readable report and 404 when RLS hides it", async () => {
    const visible = supabase("coordinator", (path) => (path.endsWith("/service_reports") ? json([reportRow]) : undefined));
    expect(await getReport(req(`/api/reports/${REPORT}`, undefined, COORD), REPORT, { env, fetch: visible })).toMatchObject({ ok: true, data: { id: REPORT, jobId: JOB } });
    const hidden = supabase("technician", (path) => (path.endsWith("/service_reports") ? json([]) : undefined));
    expect(await getReport(req(`/api/reports/${REPORT}`), REPORT, { env, fetch: hidden })).toMatchObject({ status: 404 });
  });

  it("signs a 60-second URL only for photos that belong to the report", async () => {
    const fetchMock = supabase("coordinator", (path, _u, init) => {
      if (path.endsWith("/service_reports")) return json([reportRow]);
      if (path.endsWith("/inspection_photos")) return json([{ storage_path: `${JOB}/${PHOTO}.jpeg` }]);
      if (path.includes("/storage/v1/object/sign/")) {
        expect(JSON.parse(String(init?.body))).toEqual({ expiresIn: 60 });
        return json({ signedURL: `/object/sign/inspection-photos/${JOB}/${PHOTO}.jpeg?token=s` });
      }
      return undefined;
    });
    const result = await getReportPhotoUrl(req("/x", undefined, COORD), REPORT, PHOTO, { env, fetch: fetchMock });
    expect(result).toEqual({ ok: true, status: 200, data: { url: `${SUPABASE}/storage/v1/object/sign/inspection-photos/${JOB}/${PHOTO}.jpeg?token=s` } });
    const redirect = photoRedirect(result);
    expect(redirect.status).toBe(302);
    expect(redirect.headers.get("cache-control")).toBe("no-store");
    const other = await getReportPhotoUrl(req("/x", undefined, COORD), REPORT, "00000007-0000-4000-8000-000000000099", { env, fetch: fetchMock });
    expect(other).toMatchObject({ status: 404 });
  });

  it("does not leak database text", () => {
    expect(mapError({ status: 500, code: "XX000" })).toMatchObject({ error: { message: "Something went wrong on our side. Try again." } });
    expect(mapError({ status: 400, code: "PT404" }, "Job not found.")).toMatchObject({ status: 404 });
  });
});

describe("browser photo uploader", () => {
  const meta = { jobId: JOB, fileName: "a.jpg", mimeType: "image/jpeg" as const, sizeBytes: 3 };
  const photo = { id: PHOTO, jobId: JOB, caption: null, mimeType: "image/jpeg", sizeBytes: 3, url: null, uploadedAt: "x" };

  it("registers, uploads to the signed URL, and on retry only repeats the upload", async () => {
    let uploads = 0;
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === "/api/photos") return json(photo, 201);
      if (url.endsWith("/upload")) return json({ uploadUrl: `${SUPABASE}/storage/v1/object/upload/sign/x?token=t` });
      uploads += 1;
      expect(init?.method).toBe("PUT");
      return uploads === 1 ? new Response("{}", { status: 500 }) : new Response("{}", { status: 200 });
    });
    const upload = createPhotoUploader(fetchMock);
    const file = new Blob(["abc"], { type: "image/jpeg" });
    expect(await upload(meta, file)).toMatchObject({ ok: false, error: { message: "The photo upload failed. Retry to continue." } });
    expect(await upload(meta, file)).toMatchObject({ ok: true, data: { id: PHOTO } });
    expect(fetchMock.mock.calls.filter(([url]) => url === "/api/photos")).toHaveLength(1);
  });

  it("treats an already uploaded photo as done", async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) =>
      String(input) === "/api/photos" ? json(photo, 201) : json({ error: { code: "CONFLICT", message: "This photo is already uploaded." } }, 409),
    );
    expect(await createPhotoUploader(fetchMock)(meta, new Blob(["abc"]))).toMatchObject({ ok: true, data: { id: PHOTO } });
  });
});

describe("browser inspections adapter", () => {
  it("calls the contract routes the technician screens now use", async () => {
    const { createApiInspectionsAdapter } = await import("../../lib/services/inspections/client");
    const fetchMock = vi.fn<typeof fetch>(async () => json({}));
    const adapter = createApiInspectionsAdapter(fetchMock);
    await adapter.getChecklistTemplate();
    await adapter.completeJob(JOB, completion() as never);
    await adapter.getReport(REPORT);
    expect(adapter.source).toBe("api");
    expect(fetchMock.mock.calls.map(([url, init]) => `${init?.method ?? "GET"} ${String(url)}`)).toEqual([
      "GET /api/checklist-template",
      `POST /api/jobs/${JOB}/complete`,
      `GET /api/reports/${REPORT}`,
    ]);
  });
});
