import bcrypt from "bcrypt";
import { and, eq, inArray, sql } from "drizzle-orm";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import db from "../config/db.js";
import { users } from "../../features/users/users.schema.js";
import { businessHours, restaurants, restaurantStaff } from "../../features/restaurants/restaurants.schema.js";
import { diningTables } from "../../features/tables/tables.schema.js";
import { reservations, reservationEvents } from "../../features/reservations/reservations.schema.js";

const locations = [
  { name: "Nur Thai Astoria", timezone: "America/New_York" },
  { name: "Nur Thai Woodhaven", timezone: "America/Chicago" },
  { name: "Prime Korean BBQ", timezone: "America/Denver" },
  { name: "Biryani Plaza", timezone: "America/Los_Angeles" },
  { name: "Budda Bar", timezone: "Pacific/Honolulu" },
];

async function seed() {
  const result = await db.execute(sql`select current_database() as name`);
  if (!String(result.rows[0]?.name).endsWith("_demo")) {
    throw new Error("Seed requires a dedicated PostgreSQL database ending in _demo");
  }
  await migrate(db, { migrationsFolder: "./drizzle" });
  const [customerHash, managerHash] = await Promise.all([
    bcrypt.hash("demoCustomer1", 10),
    bcrypt.hash("demoManager1", 10),
  ]);

  await db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(1869767027)`);

    const oldNames = ["Copper Fig", "Juniper Room", "Marigold Terrace", "Cedar & Salt"];
    for (const [index, name] of oldNames.entries()) {
      const [oldRestaurant] = await tx.select({ id: restaurants.id }).from(restaurants)
        .where(and(eq(restaurants.name, name), eq(restaurants.address, `${index + 1} Demo Street`)));
      if (!oldRestaurant) continue;
      const oldBookings = tx.select({ id: reservations.id }).from(reservations)
        .where(eq(reservations.restaurantId, oldRestaurant.id));
      await tx.delete(reservationEvents).where(inArray(reservationEvents.reservationId, oldBookings));
      await tx.delete(reservations).where(eq(reservations.restaurantId, oldRestaurant.id));
      await tx.delete(diningTables).where(eq(diningTables.restaurantId, oldRestaurant.id));
      await tx.delete(restaurants).where(eq(restaurants.id, oldRestaurant.id));
    }
    await tx.delete(users).where(inArray(users.email, [
      "admin@example.test", "guest@example.test",
      ...Array.from({ length: 4 }, (_, index) => `host${index + 1}@example.test`),
    ]));

    let managerId: number | undefined;
    for (const account of [
      { name: "Demo Customer", email: "democustomer1@gmail.com", passwordHash: customerHash },
      { name: "Demo Manager", email: "demomanager1@gmail.com", passwordHash: managerHash },
    ]) {
      const [user] = await tx.insert(users).values(account)
        .onConflictDoUpdate({
          target: users.email,
          set: { ...account, platformRole: "customer", isActive: true },
        })
        .returning({ id: users.id });
      if (account.email === "demomanager1@gmail.com") managerId = user.id;
    }
    if (managerId === undefined) throw new Error("Demo manager was not provisioned");

    for (const [index, location] of locations.entries()) {
      const address = `${index + 1} Demo Street`;
      const settings = { timezone: location.timezone, slotIntervalMinutes: 15 };
      const [existing] = await tx.select({ id: restaurants.id }).from(restaurants)
        .where(and(eq(restaurants.name, location.name), eq(restaurants.address, address)));
      const [restaurant] = existing
        ? await tx.update(restaurants).set(settings).where(eq(restaurants.id, existing.id)).returning()
        : await tx.insert(restaurants).values({ name: location.name, address, ...settings }).returning();

      await tx.insert(restaurantStaff)
        .values({ restaurantId: restaurant.id, userId: managerId }).onConflictDoNothing();
      await tx.insert(businessHours).values(
        Array.from({ length: 7 }, (_, dayOfWeek) => ({
          restaurantId: restaurant.id, dayOfWeek, opensAt: "12:00", closesAt: "23:00",
        })),
      ).onConflictDoNothing();
      await tx.insert(diningTables).values(
        [2, 4, 6].map((maxCapacity, tableIndex) => ({
          restaurantId: restaurant.id, name: `T${tableIndex + 1}`, maxCapacity,
        })),
      ).onConflictDoNothing();
    }
  });
  console.log("Seeded two demo accounts and five restaurants.");
}

try {
  await seed();
} finally {
  await db.$client.end();
}
