import z from "zod";

const timezones = new Set(["UTC", ...Intl.supportedValuesOf("timeZone")]);
const clockTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:mm");
const positiveSmallint = z.number().int().min(1).max(32767);

const businessDaySchema = z
  .object({
    dayOfWeek: z.number().int().min(0).max(6),
    opensAt: clockTime,
    closesAt: clockTime,
  })
  .refine(({ opensAt, closesAt }) => closesAt > opensAt, {
    path: ["closesAt"],
    message: "Closing time must be after opening time",
  });

export const businessHoursInputSchema = z
  .array(businessDaySchema)
  .max(7)
  .refine(
    (hours) => new Set(hours.map((day) => day.dayOfWeek)).size === hours.length,
    {
      message: "Business hours must contain at most one entry per day",
    },
  );

export const restaurantInputSchema = z.object({
  name: z.string().trim().min(1),
  address: z.string().trim().min(1),
  timezone: z
    .string()
    .refine((zone) => timezones.has(zone), "Expected an IANA timezone"),
  isActive: z.boolean().optional(),
  slotIntervalMinutes: positiveSmallint.optional(),
  defaultDurationMinutes: positiveSmallint.optional(),
  maxPartySize: positiveSmallint.optional(),
  bookingHorizonDays: positiveSmallint.optional(),
  businessHours: businessHoursInputSchema,
});

export const restaurantSettingsSchema = restaurantInputSchema
  .omit({ businessHours: true })
  .partial()
  .strict()
  .refine(
    (settings) => Object.values(settings).some((value) => value !== undefined),
    {
      message: "Provide at least one restaurant setting",
    },
  );
