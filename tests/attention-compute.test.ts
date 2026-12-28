import { describe, expect, it } from "vitest";
import {
  attentionReasonText,
  computeAttention,
  visibleAttention,
  type TaskAttentionInput,
  type TaskDueDate,
} from "@/lib/attention/compute";

const NOW = new Date("2026-06-15T12:00:00Z");
const THRESHOLDS = { softDays: 7, hardDays: 14 };
const DAY = 24 * 60 * 60 * 1000;

const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);
const daysAhead = (days: number) => daysAgo(-days);

const unclaimed: TaskAttentionInput = {
  status: "unclaimed",
  critical: false,
  statusChangedAt: NOW,
  browsePeriodEnd: null,
  nextCheckinAt: null,
  unblocked: true,
  due: null,
  phaseStart: null,
};
const held: TaskAttentionInput = { ...unclaimed, status: "claimed", statusChangedAt: daysAgo(365) };

const dueOver = (at: Date): TaskDueDate => ({ source: "deadline", label: "Deposit", date: "2026-06-01", overAt: at });
const startsAt = (at: Date) => ({ label: "Build", date: at.toISOString().slice(0, 10), startsAt: at });
const level = (input: TaskAttentionInput) => computeAttention(input, THRESHOLDS, NOW).level;

describe("computeAttention", () => {
  it("never flags a done or a blocked task", () => {
    expect(level({ ...held, status: "done", due: dueOver(daysAgo(90)) })).toBe("ok");
    expect(level({ ...held, unblocked: false, due: dueOver(daysAgo(90)) })).toBe("ok");
    expect(level({ ...unclaimed, unblocked: false, statusChangedAt: daysAgo(90) })).toBe("ok");
  });

  describe("a held task", () => {
    it("stays quiet for good when it has no date, critical or not", () => {
      expect(computeAttention(held, THRESHOLDS, NOW)).toEqual({ level: "ok", reason: null });
      expect(level({ ...held, critical: true })).toBe("ok");
    });

    it("is quiet until its date is over", () => {
      expect(level({ ...held, due: dueOver(new Date(NOW.getTime() + 1)) })).toBe("ok");
      expect(level({ ...held, due: dueOver(NOW) })).toBe("soft");
    });

    it("is soft for the grace, then hard, and says which date", () => {
      expect(level({ ...held, due: dueOver(daysAgo(6)) })).toBe("soft");
      expect(computeAttention({ ...held, due: dueOver(daysAgo(7)) }, THRESHOLDS, NOW)).toEqual({
        level: "hard",
        reason: { kind: "date_passed", source: "deadline", label: "Deposit", date: "2026-06-01" },
      });
    });

    it("skips the private step when critical", () => {
      expect(level({ ...held, critical: true, due: dueOver(NOW) })).toBe("hard");
    });

    it("gives somebody who has just taken an overdue task the same grace", () => {
      expect(level({ ...held, statusChangedAt: daysAgo(1), due: dueOver(daysAgo(60)) })).toBe("soft");
    });
  });

  describe("a parked task", () => {
    it("answers only to the check-in date, not to a passed one of its own", () => {
      const parked: TaskAttentionInput = { ...held, status: "waiting", due: dueOver(daysAgo(60)) };
      expect(level(parked)).toBe("ok");
      expect(level({ ...parked, nextCheckinAt: daysAhead(1) })).toBe("ok");
      expect(level({ ...parked, nextCheckinAt: daysAgo(2) })).toBe("soft");
      expect(level({ ...parked, nextCheckinAt: daysAgo(10) })).toBe("hard");
    });
  });

  describe("a task nobody holds", () => {
    it("goes soft, then hard, by how long it has been available", () => {
      expect(level({ ...unclaimed, statusChangedAt: daysAgo(3) })).toBe("ok");
      expect(level({ ...unclaimed, statusChangedAt: daysAgo(8) })).toBe("soft");
      expect(level({ ...unclaimed, statusChangedAt: daysAgo(15) })).toBe("hard");
    });

    it("counts from the end of a browse period, when nobody could claim it before", () => {
      expect(level({ ...unclaimed, statusChangedAt: daysAgo(30), browsePeriodEnd: daysAgo(2) })).toBe("ok");
    });

    it("skips soft when critical", () => {
      expect(level({ ...unclaimed, critical: true, statusChangedAt: daysAgo(10) })).toBe("ok");
      expect(level({ ...unclaimed, critical: true, statusChangedAt: daysAgo(15) })).toBe("hard");
    });

    it("is hard at once when its own date is over", () => {
      expect(level({ ...unclaimed, due: dueOver(daysAgo(1)) })).toBe("hard");
    });

    it("waits for its phase to come near, however old it is", () => {
      const old = { ...unclaimed, statusChangedAt: daysAgo(200) };
      expect(level({ ...old, phaseStart: startsAt(daysAhead(15)) })).toBe("ok");
      expect(level({ ...old, phaseStart: startsAt(daysAhead(14)) })).toBe("soft");
      expect(level({ ...old, phaseStart: startsAt(daysAhead(7)) })).toBe("hard");
      expect(level({ ...old, phaseStart: startsAt(daysAgo(3)) })).toBe("hard");
      expect(level({ ...old, critical: true, phaseStart: startsAt(daysAhead(14)) })).toBe("hard");
    });

    it("gets a week before its phase counts against it", () => {
      expect(level({ ...unclaimed, statusChangedAt: daysAgo(6), phaseStart: startsAt(daysAgo(3)) })).toBe("ok");
    });
  });
});

describe("visibleAttention", () => {
  const flag = { attentionReason: { kind: "parked" } as const };
  it("keeps a held task's soft flag to its holders", () => {
    for (const status of ["claimed", "waiting"]) {
      const t = { ...flag, status, attentionLevel: "soft" as const };
      expect(visibleAttention(t, true)).toBe(t);
      expect(visibleAttention(t, false)).toEqual({ status, attentionLevel: "ok", attentionReason: null });
    }
  });
  it("shows everyone the rest", () => {
    for (const [status, attentionLevel] of [["unclaimed", "soft"], ["claimed", "hard"], ["claimed", "escalated"]] as const) {
      const t = { ...flag, status, attentionLevel };
      expect(visibleAttention(t, false)).toBe(t);
    }
  });
});

describe("attentionReasonText", () => {
  const day = (d: string) => `<${d}>`;
  const text = (attentionReason: Parameters<typeof attentionReasonText>[0]["attentionReason"], attentionLevel = "hard") =>
    attentionReasonText({ attentionLevel, attentionReason }, day, NOW);

  it("names what is behind the flag", () => {
    expect(text({ kind: "date_passed", source: "deadline", label: "Deposit", date: "2026-06-01" })).toBe(
      "Deposit was due <2026-06-01>",
    );
    expect(text({ kind: "date_passed", source: "phase", label: "Build", date: "2026-06-01" })).toBe(
      "Its phase, Build, ended <2026-06-01>",
    );
    expect(text({ kind: "unclaimed", since: daysAgo(15).toISOString() })).toBe("Nobody has taken it in 15 days");
    expect(text({ kind: "phase_near", label: "Build", date: "2026-06-20" })).toContain("starts <2026-06-20>");
    expect(text({ kind: "phase_near", label: "Build", date: "2026-06-10" })).toContain("started <2026-06-10>");
  });

  it("ignores a reason left behind by a cleared or escalated level", () => {
    expect(text({ kind: "parked" }, "ok")).toBeNull();
    expect(text({ kind: "parked" }, "escalated")).toBeNull();
    expect(text(null)).toBeNull();
  });
});
