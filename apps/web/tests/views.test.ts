import { describe, expect, it } from "vitest";
import { applyNow, daysWaiting, gmailLink, newAgentKey, responded, runWarnings, safeHttpUrl, type Row } from "../src/lib/views.ts";
import { createHash } from "node:crypto";

const row = (over: Partial<Row> & { job?: Partial<Row["job"]> } = {}): Row => ({
  id: Math.random().toString(), preparation_status: "not_requested", form_status: "not_started", submission_status: "not_submitted", response_status: "none",
  submitted_at: null, approved_at: null, requested_at: null, ...over,
  job: { id: "j", status: "open", dismissed: false, possible_duplicate_of: null, title: "Fake role", company_name: "Fakeco", ranking_score: 50, first_seen_at: "2026-01-01", ...(over.job || {}) },
});

describe("dashboard views", () => {
  it("Apply Now shows old and new unsubmitted jobs and filters", () => {
    const rows = [row({ preparation_status: "ready" }), row({ preparation_status: "needs_input" }), row(), row({ submission_status: "unknown" }), row({ submission_status: "submitted" }), row({ job: { dismissed: true } })];
    expect(applyNow(rows, "all").length).toBe(3);
    expect(applyNow(rows, "ready").length).toBe(1);
    expect(applyNow(rows, "needs_input").length).toBe(1);
    expect(applyNow(rows, "not_prepared").length).toBe(1);
  });
  it("unknown submissions never appear in Apply Now", () => {
    expect(applyNow([row({ submission_status: "unknown", preparation_status: "ready" })], "all")).toEqual([]);
  });
  it("Responded filters", () => {
    const rows = [row({ submission_status: "submitted", response_status: "rejected" }), row({ submission_status: "submitted", response_status: "moved_ahead" })];
    expect(responded(rows, "rejected").length).toBe(1);
    expect(responded(rows, "all").length).toBe(2);
  });
  it("warns when a task hasn't succeeded for 26 hours", () => {
    const now = new Date("2026-11-30T12:00:00Z");
    expect(runWarnings([{ task: "inbox", status: "succeeded", started_at: "2026-11-30T06:00:00Z", finished_at: "2026-11-30T06:10:00Z" }, { task: "jobs", status: "succeeded", started_at: "2026-11-29T09:00:00Z", finished_at: "2026-11-29T09:30:00Z" }], now))
      .toEqual(["The jobs task hasn't succeeded for 26 hours."]);
    expect(runWarnings([{ task: "jobs", status: "failed", started_at: "2026-11-30T09:00:00Z", finished_at: null }], now)).toContain("The jobs task has never succeeded.");
  });
  it("days waiting", () => expect(daysWaiting("2026-11-20T00:00:00Z", new Date("2026-11-30T12:00:00Z"))).toBe(10));
  it("only safe links", () => {
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(gmailLink("abc\"><script>")).toBeNull();
    expect(gmailLink("18c0ffee")).toBe("https://mail.google.com/mail/u/0/#all/18c0ffee");
  });
  it("task keys are random and only the sha-256 hash is kept", async () => {
    const a = await newAgentKey(), b = await newAgentKey();
    expect(a.key).not.toBe(b.key);
    expect(a.key.length).toBeGreaterThan(40);
    expect(a.hash).toBe(createHash("sha256").update(a.key).digest("hex"));
  });
});
