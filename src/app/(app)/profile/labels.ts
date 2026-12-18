import type { CONTACT_METHOD_VISIBILITIES } from "@/lib/contact-methods";
import type { MemberLanguageLevel } from "@/lib/member-languages";

// Shared by the profile summary and the screens that edit each part of it,
// so a value reads the same in both places.

export const LANGUAGE_LEVEL_LABELS: Record<MemberLanguageLevel, string> = {
  basic: "Basic",
  conversational: "Conversational",
  fluent: "Fluent",
  native: "Native",
};

export const CONTACT_VISIBILITY_LABELS: Record<(typeof CONTACT_METHOD_VISIBILITIES)[number], string> = {
  everyone: "Everyone in the community",
  task_or_group_mates: "People I share a task or group with",
  emergency_only: "Emergency only",
};

export const DATE_DISPLAY_LABELS: Record<"inherit" | "exact" | "period", string> = {
  inherit: "Use the Community default",
  exact: "Exact calendar dates",
  period: "Period name + weekday when available",
};

export const PROFILE_BACK = { href: "/profile", label: "Profile" };
