CREATE TABLE "business_hours" (
	"restaurant_id" integer NOT NULL,
	"day_of_week" smallint NOT NULL,
	"opens_at" time NOT NULL,
	"closes_at" time NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_hours_restaurant_id_day_of_week_pk" PRIMARY KEY("restaurant_id","day_of_week"),
	CONSTRAINT "business_hours_day_range" CHECK ("business_hours"."day_of_week" BETWEEN 0 AND 6),
	CONSTRAINT "business_hours_time_order" CHECK ("business_hours"."closes_at" > "business_hours"."opens_at")
);
--> statement-breakpoint
CREATE TABLE "restaurants" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "restaurants_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"address" text NOT NULL,
	"timezone" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"slot_interval_minutes" smallint DEFAULT 15 NOT NULL,
	"default_duration_minutes" smallint DEFAULT 90 NOT NULL,
	"max_party_size" smallint DEFAULT 8 NOT NULL,
	"booking_horizon_days" smallint DEFAULT 30 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "restaurants_slot_interval_positive" CHECK ("restaurants"."slot_interval_minutes" > 0),
	CONSTRAINT "restaurants_default_duration_positive" CHECK ("restaurants"."default_duration_minutes" > 0),
	CONSTRAINT "restaurants_max_party_size_positive" CHECK ("restaurants"."max_party_size" >= 1),
	CONSTRAINT "restaurants_booking_horizon_positive" CHECK ("restaurants"."booking_horizon_days" > 0)
);
--> statement-breakpoint
ALTER TABLE "business_hours" ADD CONSTRAINT "business_hours_restaurant_id_restaurants_id_fk" FOREIGN KEY ("restaurant_id") REFERENCES "public"."restaurants"("id") ON DELETE cascade ON UPDATE no action;