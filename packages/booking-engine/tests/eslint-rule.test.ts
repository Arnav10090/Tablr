import { Linter } from "eslint";
import { describe, expect, it } from "vitest";
import { tablrPlugin } from "../../../scripts/eslint-rules/no-direct-booking-status-update.mjs";

const linter = new Linter({ configType: "flat" });
const config = [
  {
    plugins: { tablr: tablrPlugin },
    rules: { "tablr/no-direct-booking-status-update": "error" as const },
  },
];

describe("no-direct-booking-status-update ESLint rule", () => {
  it("flags Prisma update, updateMany, and upsert changing Booking.status", () => {
    for (const snippet of [
      `db.booking.update({ where: { id: "1" }, data: { status: "CONFIRMED" } });`,
      `tx.booking.updateMany({ where: { id: "1" }, data: { status: "EXPIRED" } });`,
      `prisma.booking.upsert({ where: { id: "1" }, create: { status: "HELD" }, update: { status: "CONFIRMED" } });`,
      `booking.update({ where: { id: "1" }, data: { status } });`,
    ]) {
      const messages = linter.verify(snippet, config);
      expect(messages.length, snippet).toBe(1);
      expect(messages[0]?.ruleId).toBe("tablr/no-direct-booking-status-update");
    }
  });

  it("flags raw SQL updating Booking.status", () => {
    const quotedSql = [
      "UPDATE",
      '"Booking"',
      "SET",
      '"status"',
      "= 'CONFIRMED'",
    ].join(" ");
    const unquotedSql = [
      "UPDATE",
      "booking",
      "SET",
      "status",
      "= 'EXPIRED'",
    ].join(" ");
    const multiColSql = [
      "UPDATE",
      'public."Booking"',
      "SET",
      '"version" = 2,',
      '"status"',
      "= 'CONFIRMED'",
    ].join(" ");
    for (const sql of [quotedSql, unquotedSql, multiColSql]) {
      const snippet = `db.$executeRaw\`${sql} WHERE id = '1'\`;`;
      const messages = linter.verify(snippet, config);
      expect(messages.length, sql).toBe(1);
      expect(messages[0]?.messageId).toBe("noDirectStatusSql");
    }
  });

  it("allows non-status updates, booking.create, and WHERE status predicates", () => {
    const whereSql = [
      "UPDATE",
      '"Booking"',
      "SET",
      '"specialRequests"',
      "= 'quiet table'",
      "WHERE",
      '"status"',
      "= 'CONFIRMED'",
    ].join(" ");
    for (const snippet of [
      `db.booking.create({ data: { status: "HELD" } });`,
      `db.booking.update({ where: { id: "1" }, data: { specialRequests: "hi" } });`,
      `db.$executeRaw\`${whereSql}\`;`,
      `db.payment.update({ where: { id: "1" }, data: { status: "SUCCEEDED" } });`,
    ]) {
      const messages = linter.verify(snippet, config);
      expect(messages, snippet).toEqual([]);
    }
  });
});
