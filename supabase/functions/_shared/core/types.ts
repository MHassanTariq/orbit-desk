// Shared domain types. Used by agent-api (Deno), the dashboard, the extension
// and the task commands. Pure TypeScript: no runtime dependencies.

export const PREPARATION = ["not_requested", "queued", "preparing", "needs_input", "ready", "error"] as const;
export const FORM = ["not_started", "partial", "filled"] as const;
export const SUBMISSION = ["not_submitted", "submitted", "unknown"] as const;
export const RESPONSE = ["none", "action_needed", "moved_ahead", "rejected"] as const;
export const EMAIL_TYPES = ["confirmation", "rejection", "next_step", "offer", "action_needed", "unrelated"] as const;
export const SITES = ["greenhouse", "ashby", "lever", "workable", "smartrecruiters", "recruitee", "personio", "teamtailor", "other"] as const;

export type Preparation = (typeof PREPARATION)[number];
export type Form = (typeof FORM)[number];
export type Submission = (typeof SUBMISSION)[number];
export type Response = (typeof RESPONSE)[number];
export type EmailType = (typeof EMAIL_TYPES)[number];
export type Site = (typeof SITES)[number];

export interface AppStatus {
  preparation_status: Preparation;
  form_status: Form;
  submission_status: Submission;
  response_status: Response;
  submission_manual?: boolean;
  response_manual?: boolean;
}
