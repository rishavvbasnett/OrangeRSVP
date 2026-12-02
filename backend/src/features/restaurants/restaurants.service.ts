import { and, asc, eq } from "drizzle-orm";
import type z from "zod";
import db from "../../shared/config/db.js";
import {
  ForbiddenError,
  ResourceNotFoundError,
} from "../../shared/utils/errorClasses.js";
import type { Actor } from "../auth/auth.types.js";
import {
  canEditBusinessHours,
  canManageRestaurant,
} from "./restaurants.policy.js";
import {
  businessHours,
  restaurants,
  restaurantStaff,
} from "./restaurants.schema.js";
import { users } from "../users/users.schema.js";
import type {
  businessHoursInputSchema,
  restaurantInputSchema,
  restaurantSettingsSchema,
} from "./restaurants.validation.js";

type HoursInput = z.infer<typeof businessHoursInputSchema>;
type RestaurantInput = z.infer<typeof restaurantInputSchema>;
type Restaurant = typeof restaurants.$inferSelect & {
  businessHours: HoursInput;
};
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const hoursFields = {
  dayOfWeek: businessHours.dayOfWeek,
  opensAt: businessHours.opensAt,
  closesAt: businessHours.closesAt,
};

const selectRestaurants = (connection: typeof db | Transaction) =>
  connection
    .select({ restaurant: restaurants, hours: hoursFields })
    .from(restaurants)
    .leftJoin(businessHours, eq(restaurants.id, businessHours.restaurantId));

const groupRestaurants = (
  rows: Awaited<ReturnType<typeof selectRestaurants>>,
): Restaurant[] => {
  const grouped = new Map<number, Restaurant>();
  for (const { restaurant, hours } of rows) {
    let entry = grouped.get(restaurant.id);
    if (!entry) {
      entry = { ...restaurant, businessHours: [] };
      grouped.set(restaurant.id, entry);
    }
    if (hours) {
      entry.businessHours.push({
        dayOfWeek: hours.dayOfWeek,
        opensAt: hours.opensAt.slice(0, 5),
        closesAt: hours.closesAt.slice(0, 5),
      });
    }
  }
  return [...grouped.values()];
};

export const listRestaurants = async () =>
  groupRestaurants(
    await selectRestaurants(db).orderBy(
      asc(restaurants.id),
      asc(businessHours.dayOfWeek),
    ),
  );

export const getRestaurant = async (
  id: number,
  connection: typeof db | Transaction = db,
) => {
  const [restaurant] = groupRestaurants(
    await selectRestaurants(connection)
      .where(eq(restaurants.id, id))
      .orderBy(asc(businessHours.dayOfWeek)),
  );
  if (!restaurant) throw new ResourceNotFoundError("Restaurant not found");
  return restaurant;
};

const insertHours = async (
  tx: Transaction,
  restaurantId: number,
  hours: HoursInput,
) => {
  if (hours.length > 0) {
    await tx
      .insert(businessHours)
      .values(hours.map((day) => ({ ...day, restaurantId })));
  }
};

export const createRestaurant = async (
  actor: Actor,
  input: RestaurantInput,
) => {
  if (!canManageRestaurant(actor)) throw new ForbiddenError("Forbidden");
  const { businessHours: hours, ...settings } = input;
  return db.transaction(async (tx) => {
    const [restaurant] = await tx
      .insert(restaurants)
      .values(settings)
      .returning({ id: restaurants.id });
    await insertHours(tx, restaurant.id, hours);
    return getRestaurant(restaurant.id, tx);
  });
};

export const updateRestaurantSettings = async (
  actor: Actor,
  id: number,
  settings: z.infer<typeof restaurantSettingsSchema>,
) => {
  if (!canManageRestaurant(actor)) throw new ForbiddenError("Forbidden");
  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(restaurants)
      .set(settings)
      .where(eq(restaurants.id, id))
      .returning({ id: restaurants.id });
    if (!updated) throw new ResourceNotFoundError("Restaurant not found");
    return getRestaurant(id, tx);
  });
};

export const replaceBusinessHours = async (
  actor: Actor,
  id: number,
  hours: HoursInput,
) => {
  return db.transaction(async (tx) => {
    if (!canManageRestaurant(actor)) {
      // Hold the membership until the write commits, so removal and editing are ordered.
      const [membership] = await tx
        .select({ userId: restaurantStaff.userId })
        .from(restaurantStaff)
        .where(staffMembership(id, actor.id))
        .for("share");
      if (!canEditBusinessHours(actor, Boolean(membership)))
        throw new ForbiddenError("Forbidden");
    }
    // Serialize full replacements, including when the restaurant has no hours.
    const [restaurant] = await tx
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(eq(restaurants.id, id))
      .for("update");
    if (!restaurant) throw new ResourceNotFoundError("Restaurant not found");
    await tx.delete(businessHours).where(eq(businessHours.restaurantId, id));
    await insertHours(tx, id, hours);
    return getRestaurant(id, tx);
  });
};

const staffMembership = (restaurantId: number, userId: number) =>
  and(
    eq(restaurantStaff.restaurantId, restaurantId),
    eq(restaurantStaff.userId, userId),
  );

export const assignStaff = async (
  actor: Actor,
  restaurantId: number,
  userId: number,
) => {
  if (!canManageRestaurant(actor)) throw new ForbiddenError("Forbidden");
  return db.transaction(async (tx) => {
    const [restaurant] = await tx
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .for("key share");
    if (!restaurant) throw new ResourceNotFoundError("Restaurant not found");
    const [user] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .for("key share");
    if (!user) throw new ResourceNotFoundError("User not found");
    const [membership] = await tx
      .insert(restaurantStaff)
      .values({ restaurantId, userId })
      .returning();
    return membership;
  });
};

export const removeStaff = async (
  actor: Actor,
  restaurantId: number,
  userId: number,
) => {
  if (!canManageRestaurant(actor)) throw new ForbiddenError("Forbidden");
  const [membership] = await db
    .delete(restaurantStaff)
    .where(staffMembership(restaurantId, userId))
    .returning({ userId: restaurantStaff.userId });
  if (!membership)
    throw new ResourceNotFoundError("Staff membership not found");
};
