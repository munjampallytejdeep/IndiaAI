-- Payment after delivery. Simulated: no money moves and no card or bank details are stored.
ALTER TABLE "orders" ADD COLUMN "payment_method" TEXT;
ALTER TABLE "orders" ADD COLUMN "payment_reference" TEXT;
ALTER TABLE "orders" ADD COLUMN "paid_at" TIMESTAMPTZ(3);
ALTER TABLE "orders" ADD CONSTRAINT "orders_payment_check" CHECK (
  ("paid_at" IS NULL AND "payment_method" IS NULL AND "payment_reference" IS NULL)
  OR ("paid_at" IS NOT NULL AND "payment_method" IN ('upi', 'card', 'cash') AND "payment_reference" IS NOT NULL AND "status" = 'DELIVERED')
);
