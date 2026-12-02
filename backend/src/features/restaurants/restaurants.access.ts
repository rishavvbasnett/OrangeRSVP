import { and, eq } from "drizzle-orm";
import db from "../../shared/config/db.js";
import type { Actor } from "../auth/auth.types.js";
import { restaurantStaff } from "./restaurants.schema.js";
import { canEditBusinessHours } from "./restaurants.policy.js";

export type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function canOperateRestaurant(
  actor: Actor,
  restaurantId: number,
  tx?: Transaction,
) {
  if (actor.platformRole === "admin") return actor.isActive;
  const query = (tx ?? db)
    .select({ id: restaurantStaff.userId })
    .from(restaurantStaff)
    .where(
      and(
        eq(restaurantStaff.userId, actor.id),
        eq(restaurantStaff.restaurantId, restaurantId),
      ),
    );
  const [membership] = await (tx ? query.for("share") : query);
  return canEditBusinessHours(actor, Boolean(membership));
}
