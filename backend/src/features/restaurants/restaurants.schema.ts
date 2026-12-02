import { sql } from "drizzle-orm";
import { index } from "drizzle-orm/pg-core";
import { users } from "../users/users.schema.js";
import {
  boolean,
  check,
  integer,
  pgTable,
  primaryKey,
  smallint,
  text,
  time,
  timestamp,
} from "drizzle-orm/pg-core";

export const restaurants = pgTable(
  "restaurants",
  {
    id: integer("id").primaryKey().generatedAlwaysAsIdentity(),
    name: text("name").notNull(),
    address: text("address").notNull(),
    timezone: text("timezone").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    slotIntervalMinutes: smallint("slot_interval_minutes")
      .notNull()
      .default(15),
    defaultDurationMinutes: smallint("default_duration_minutes")
      .notNull()
      .default(90),
    maxPartySize: smallint("max_party_size").notNull().default(8),
    bookingHorizonDays: smallint("booking_horizon_days").notNull().default(30),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    check(
      "restaurants_slot_interval_positive",
      sql`${table.slotIntervalMinutes} > 0`,
    ),
    check(
      "restaurants_default_duration_positive",
      sql`${table.defaultDurationMinutes} > 0`,
    ),
    check(
      "restaurants_max_party_size_positive",
      sql`${table.maxPartySize} >= 1`,
    ),
    check(
      "restaurants_booking_horizon_positive",
      sql`${table.bookingHorizonDays} > 0`,
    ),
  ],
);

export const businessHours = pgTable(
  "business_hours",
  {
    restaurantId: integer("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    dayOfWeek: smallint("day_of_week").notNull(),
    opensAt: time("opens_at").notNull(),
    closesAt: time("closes_at").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    primaryKey({ columns: [table.restaurantId, table.dayOfWeek] }),
    check("business_hours_day_range", sql`${table.dayOfWeek} BETWEEN 0 AND 6`),
    check(
      "business_hours_time_order",
      sql`${table.closesAt} > ${table.opensAt}`,
    ),
  ],
);

export const restaurantStaff = pgTable(
  "restaurant_staff",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    restaurantId: integer("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.userId, table.restaurantId] }),
    index("restaurant_staff_restaurant_id_idx").on(table.restaurantId),
  ],
);
