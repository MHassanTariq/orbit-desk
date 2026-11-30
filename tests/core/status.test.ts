import { describe, expect, it } from "vitest";
import { applyAutomatic, offerable, tabFor, updateForEmail, type AppStatus, EMAIL_TYPES } from "../../supabase/functions/_shared/core/index.ts";

const base: AppStatus = { preparation_status: "ready", form_status: "filled", submission_status: "not_submitted", response_status: "none" };

describe("status", () => {
  it("maps every email type", () => {
    const out = Object.fromEntries(EMAIL_TYPES.map((t) => [t, updateForEmail(t)]));
    expect(out).toEqual({
      confirmation: { submission_status: "submitted" },
      rejection: { submission_status: "submitted", response_status: "rejected" },
      next_step: { submission_status: "submitted", response_status: "moved_ahead" },
      offer: { submission_status: "submitted", response_status: "moved_ahead" },
      action_needed: { response_status: "action_needed" },
      unrelated: {},
    });
  });
  it("a confirmation keeps the job in Applied", () => {
    const { next } = applyAutomatic(base, updateForEmail("confirmation"));
    expect(tabFor({ ...next, job_status: "open", dismissed: false })).toBe("applied");
  });
  it("manual corrections override automatic updates", () => {
    const manual = { ...base, submission_status: "submitted" as const, response_status: "moved_ahead" as const, response_manual: true };
    const { next, changed } = applyAutomatic(manual, updateForEmail("rejection"));
    expect(next.response_status).toBe("moved_ahead");
    expect(changed).toEqual([]);
  });
  it("never downgrades submitted", () => {
    const { next } = applyAutomatic({ ...base, submission_status: "submitted" }, { submission_status: "not_submitted" });
    expect(next.submission_status).toBe("submitted");
  });
  it("unknown submissions are never offered and go to Needs checking", () => {
    const a = { ...base, submission_status: "unknown" as const, job_status: "open" as const, dismissed: false };
    expect(offerable(a)).toBe(false);
    expect(tabFor(a)).toBe("needs_checking");
    expect(offerable({ ...base, submission_status: "submitted", job_status: "open", dismissed: false })).toBe(false);
    expect(offerable({ ...base, job_status: "open", dismissed: true })).toBe(false);
    expect(offerable({ ...base, job_status: "open", dismissed: false })).toBe(true);
  });
});
