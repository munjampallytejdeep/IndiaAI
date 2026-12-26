-- Standing permission to place ordinary orders without a confirmation. Off for everyone until they turn it on.
ALTER TABLE "profiles" ADD COLUMN "auto_order" BOOLEAN NOT NULL DEFAULT false;
