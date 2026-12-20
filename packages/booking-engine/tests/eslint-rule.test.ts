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

describe("no-direct-booking-status-update ESLint rule (lint aid)", () => {
  it("flags Prisma update, updateMany, upsert, and createMany setting Booking.status", () => {
    for (const snippet of [
      `db.booking.update({ where: { id: "1" }, data: { status: "CONFIRMED" } });`,
      `tx.booking.updateMany({ where: { id: "1" }, data: { status: "EXPIRED" } });`,
      `tx.booking.updateManyAndReturn({ where: { id: "1" }, data: { status: "EXPIRED" } });`,
      `prisma.booking.upsert({ where: { id: "1" }, create: { status: "HELD" }, update: { status: "CONFIRMED" } });`,
      `db.booking.createMany({ data: [{ status: "CONFIRMED" }] });`,
      `db.booking.createMany({ data: { status: "EXPIRED" } });`,
      `db.booking.createManyAndReturn({ data: [{ status: "NO_SHOW" }] });`,
      `booking.update({ where: { id: "1" }, data: { status } });`,
    ]) {
      const messages = linter.verify(snippet, config);
      expect(messages.length, snippet).toBe(1);
      expect(messages[0]?.ruleId).toBe("tablr/no-direct-booking-status-update");
    }
  });

  it("flags nested Prisma writes that mutate Booking.status", () => {
    for (const snippet of [
      `db.user.update({ where: { id: "u1" }, data: { bookings: { update: { where: { id: "b1" }, data: { status: "CONFIRMED" } } } } });`,
      `db.user.update({ where: { id: "u1" }, data: { bookings: { updateMany: { where: {}, data: { status: "EXPIRED" } } } } });`,
      `db.user.update({ where: { id: "u1" }, data: { bookings: { upsert: { where: { id: "b1" }, create: {}, update: { status: "CONFIRMED" } } } } });`,
      `db.user.update({ where: { id: "u1" }, data: { bookings: { createMany: { data: [{ status: "CONFIRMED" }] } } } });`,
      `db.payment.update({ where: { id: "p1" }, data: { booking: { update: { status: "CANCELLED_BY_DINER" } } } });`,
      `db.payment.update({ where: { id: "p1" }, data: { rebookedBooking: { update: { data: { status: "CONFIRMED" } } } } });`,
      `db.restaurant.update({ where: { id: "r1" }, data: { outlets: { update: { where: { id: "o1" }, data: { bookings: { updateMany: { where: {}, data: { status: "CANCELLED_BY_RESTAURANT" } } } } } } } });`,
    ]) {
      const messages = linter.verify(snippet, config);
      expect(messages.length, snippet).toBe(1);
      expect(messages[0]?.messageId).toBe("noDirectStatusNestedPrisma");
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

  it("allows non-status updates, booking.create, where predicates, and non-Booking status updates", () => {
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
      `db.user.update({ where: { id: "u1", bookings: { some: { status: "HELD" } } }, data: { name: "A" } });`,
      `db.user.update({ where: { id: "u1" }, data: { bookings: { updateMany: { where: { status: "HELD" }, data: { specialRequests: "hi" } } } } });`,
      `db.$executeRaw\`${whereSql}\`;`,
      `db.payment.update({ where: { id: "1" }, data: { status: "SUCCEEDED" } });`,
    ]) {
      const messages = linter.verify(snippet, config);
      expect(messages, snippet).toEqual([]);
    }
  });
});
