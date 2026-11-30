import type { AppStatus, EmailType, Response, Submission } from "./types.ts";

// What an email of a given type does to an application. Applied only when
// the match is confident; otherwise the email goes to Needs checking.
export interface StatusUpdate {
  submission_status?: Submission;
  response_status?: Response;
}

export function updateForEmail(type: EmailType): StatusUpdate {
  switch (type) {
    case "confirmation":
      return { submission_status: "submitted" }; // stays in Applied
    case "rejection":
      return { submission_status: "submitted", response_status: "rejected" };
    case "next_step":
    case "offer":
      return { submission_status: "submitted", response_status: "moved_ahead" };
    case "action_needed":
      return { response_status: "action_needed" };
    case "unrelated":
      return {};
  }
}

// Manual corrections always win: automatic updates never touch a field the
// owner set by hand. A rejection never downgrades a later "moved ahead" that
// arrived after it, so responses only move forward by date (caller orders).
export function applyAutomatic(current: AppStatus, upd: StatusUpdate): { next: AppStatus; changed: (keyof StatusUpdate)[] } {
  const next = { ...current };
  const changed: (keyof StatusUpdate)[] = [];
  if (upd.submission_status && !current.submission_manual && current.submission_status !== upd.submission_status) {
    // Evidence of submission upgrades not_submitted/unknown to submitted, never the reverse.
    if (upd.submission_status === "submitted") {
      next.submission_status = "submitted";
      changed.push("submission_status");
    }
  }
  if (upd.response_status && !current.response_manual && current.response_status !== upd.response_status) {
    next.response_status = upd.response_status;
    changed.push("response_status");
  }
  return { next, changed };
}

export type Tab = "apply_now" | "applied" | "responded" | "needs_checking" | "hidden";

export interface TabInput extends AppStatus {
  job_status: "open" | "closed";
  dismissed: boolean;
  possible_duplicate?: boolean;
}

// Unknown submissions never appear in Apply Now; they go to Needs checking.
export function tabFor(a: TabInput): Tab {
  if (a.submission_status === "unknown") return "needs_checking";
  if (a.response_status !== "none") return "responded";
  if (a.submission_status === "submitted") return "applied";
  if (a.dismissed || a.job_status === "closed") return "hidden";
  if (a.possible_duplicate) return "needs_checking";
  return "apply_now";
}

// Jobs eligible to be offered for preparation: open, not dismissed, not
// submitted and not unknown.
export function offerable(a: TabInput): boolean {
  return a.job_status === "open" && !a.dismissed && a.submission_status === "not_submitted";
}
