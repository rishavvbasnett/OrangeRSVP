import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  integer,
  pgTable,
  text,
  unique,
} from "drizzle-orm/pg-core";
import { restaurants } from "../restaurants/restaurants.schema.js";
export const diningTables = pgTable(
  "dining_tables",
  {
    id: integer().primaryKey().generatedAlwaysAsIdentity(),
    restaurantId: integer("restaurant_id")
      .notNull()
      .references(() => restaurants.id),
    name: text().notNull(),
    minCapacity: integer("min_capacity").notNull().default(1),
    maxCapacity: integer("max_capacity").notNull(),
    isActive: boolean("is_active").notNull().default(true),
  },
  (t) => [
    unique().on(t.restaurantId, t.name),
    unique().on(t.id, t.restaurantId),
    check(
      "table_capacity",
      sql`${t.minCapacity} > 0 AND ${t.maxCapacity} >= ${t.minCapacity}`,
    ),
  ],
);
