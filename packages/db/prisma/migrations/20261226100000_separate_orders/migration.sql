-- One customer may fill carts at several restaurants. Each becomes its own order.
ALTER TABLE "carts" ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;
DROP INDEX "carts_user_id_key";
CREATE UNIQUE INDEX "carts_one_active_per_user" ON "carts"("user_id") WHERE "active";
CREATE UNIQUE INDEX "carts_user_id_restaurant_id_key" ON "carts"("user_id", "restaurant_id");
