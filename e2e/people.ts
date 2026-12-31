// Who is in the seeded community (e2e/seed.ts). One member per test that signs
// in, so tests can run at the same time.
export const MEMBERS = {
  login: { name: "Lena Login", email: "lena@example.com" },
  claimer: { name: "Clara Claimer", email: "clara@example.com" },
  shifts: { name: "Sami Shifts", email: "sami@example.com" },
  plain: { name: "Pia Plain", email: "pia@example.com" },
  admin: { name: "Ada Admin", email: "ada@example.com" },
} as const;

export const TASK_TITLE = "Water the trees";
export const SHIFT_TITLE = "Dish duty";
