import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgEnum,
  pgTable,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { diningTables } from "../tables/tables.schema.js";
import { users } from "../users/users.schema.js";
export const bookingStatus = pgEnum("reservation_status", [
  "confirmed",
  "pending",
  "seated",
  "completed",
  "cancelled",
  "no_show",
]);
export const bookingSource = pgEnum("reservation_source", [
  "online",
  "phone",
  "walk_in",
]);
export const reservations = pgTable(
  "reservations",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    restaurantId: integer("restaurant_id").notNull(),
    tableId: integer("table_id").notNull(),
    customerId: integer("customer_id").references(() => users.id),
    createdBy: integer("created_by")
      .notNull()
      .references(() => users.id),
    guestName: text("guest_name").notNull(),
    guestPhone: text("guest_phone"),
    partySize: integer("party_size").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    status: bookingStatus().notNull(),
    source: bookingSource().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => [
    foreignKey({
      columns: [t.tableId, t.restaurantId],
      foreignColumns: [diningTables.id, diningTables.restaurantId],
    }),
    check(
      "booking_window",
      sql`${t.endsAt} > ${t.startsAt} AND ${t.partySize} > 0`,
    ),
    check(
      "online_customer",
      sql`${t.source} <> 'online' OR ${t.customerId} IS NOT NULL`,
    ),
    index().on(t.restaurantId, t.startsAt),
    index().on(t.customerId, t.startsAt),
  ],
);
export const reservationEvents = pgTable("reservation_events", {
  id: integer().primaryKey().generatedAlwaysAsIdentity(),
  reservationId: integer("reservation_id")
    .notNull()
    .references(() => reservations.id),
  actorId: integer("actor_id")
    .notNull()
    .references(() => users.id),
  fromStatus: bookingStatus("from_status"),
  toStatus: bookingStatus("to_status").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .defaultNow()
    .notNull(),
});
