import type { Actor } from "../auth/auth.types.js";

export const canManageRestaurant = (actor: Actor): boolean =>
  actor.isActive && actor.platformRole === "admin";

export const canEditBusinessHours = (
  actor: Actor,
  isAssigned: boolean,
): boolean => actor.isActive && (actor.platformRole === "admin" || isAssigned);
