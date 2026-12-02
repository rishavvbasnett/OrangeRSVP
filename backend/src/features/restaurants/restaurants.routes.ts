import { Router } from "express";
import authenticate from "../../shared/middleware/authenticate.js";
import loadActor from "../../shared/middleware/loadActor.js";
import { IdParamSchema } from "../../shared/shared.validation.js";
import {
  assignStaff,
  createRestaurant,
  getRestaurant,
  listRestaurants,
  removeStaff,
  replaceBusinessHours,
  updateRestaurantSettings,
} from "./restaurants.service.js";
import {
  businessHoursInputSchema,
  restaurantInputSchema,
  restaurantSettingsSchema,
} from "./restaurants.validation.js";
import z from "zod";

const restaurantRouter = Router();
const restaurantIdSchema = IdParamSchema.max(2147483647);
const hoursBodySchema = z.object({ businessHours: businessHoursInputSchema });
const staffBodySchema = z.object({
  userId: z.number().int().positive().max(2147483647),
});

restaurantRouter.get("/", async (_req, res) => {
  res.json(await listRestaurants());
});

restaurantRouter.get("/:id", async (req, res) => {
  res.json(await getRestaurant(restaurantIdSchema.parse(req.params.id)));
});

restaurantRouter.post("/", authenticate, loadActor, async (req, res) => {
  const input = restaurantInputSchema.parse(req.body);
  res.status(201).json(await createRestaurant(req.actor, input));
});

restaurantRouter.patch("/:id", authenticate, loadActor, async (req, res) => {
  const id = restaurantIdSchema.parse(req.params.id);
  const settings = restaurantSettingsSchema.parse(req.body);
  res.json(await updateRestaurantSettings(req.actor, id, settings));
});

restaurantRouter.put(
  "/:id/hours",
  authenticate,
  loadActor,
  async (req, res) => {
    const id = restaurantIdSchema.parse(req.params.id);
    const { businessHours } = hoursBodySchema.parse(req.body);
    res.json(await replaceBusinessHours(req.actor, id, businessHours));
  },
);

restaurantRouter.post(
  "/:id/staff",
  authenticate,
  loadActor,
  async (req, res) => {
    const restaurantId = restaurantIdSchema.parse(req.params.id);
    const { userId } = staffBodySchema.parse(req.body);
    res.status(201).json(await assignStaff(req.actor, restaurantId, userId));
  },
);

restaurantRouter.delete(
  "/:id/staff/:userId",
  authenticate,
  loadActor,
  async (req, res) => {
    const restaurantId = restaurantIdSchema.parse(req.params.id);
    const userId = restaurantIdSchema.parse(req.params.userId);
    await removeStaff(req.actor, restaurantId, userId);
    res.status(204).end();
  },
);

export default restaurantRouter;
