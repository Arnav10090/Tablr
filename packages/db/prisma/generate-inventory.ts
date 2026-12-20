import { PrismaClient } from "@prisma/client";
import { generateInventoryWindow } from "./slot-inventory-generator.js";

const db = new PrismaClient();
const days = Number(process.env.INVENTORY_WINDOW_DAYS ?? "30");
try {
  const created = await generateInventoryWindow(db, { days });
  process.stdout.write(
    `${JSON.stringify({
      event: "slot_inventory_generated",
      rowsCreated: created,
      days,
    })}\n`,
  );
} finally {
  await db.$disconnect();
}
