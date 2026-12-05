-- CreateEnum
CREATE TYPE "DeliveryCountry" AS ENUM ('GB', 'IE');

-- CreateEnum
CREATE TYPE "Currency" AS ENUM ('GBP', 'EUR');

-- CreateEnum
CREATE TYPE "ProductCategory" AS ENUM ('furniture', 'electronics');

-- CreateEnum
CREATE TYPE "CouponStatus" AS ENUM ('available', 'reserved', 'redeemed');

-- CreateEnum
CREATE TYPE "OrderStatus" AS ENUM ('pending', 'confirmed', 'cancelled', 'refunded');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('pending', 'failed', 'paid', 'expired', 'refunded');

-- CreateEnum
CREATE TYPE "PaymentOutcome" AS ENUM ('succeeded', 'failed');

-- CreateEnum
CREATE TYPE "EmailType" AS ENUM ('order_confirmation');

-- CreateEnum
CREATE TYPE "EmailStatus" AS ENUM ('pending', 'retrying', 'sent', 'failed');

-- CreateTable
CREATE TABLE "Customer" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "deliveryCountry" "DeliveryCountry" NOT NULL,
    "orderCurrency" "Currency" NOT NULL,
    "completedOrdersCount" INTEGER NOT NULL DEFAULT 0,
    "abandonedOrdersCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Customer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DiscountCoupon" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "expired" BOOLEAN NOT NULL,
    "discountPercentage" INTEGER NOT NULL,
    "category" "ProductCategory",
    "status" "CouponStatus" NOT NULL DEFAULT 'available',
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "DiscountCoupon_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Product" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "shortDescription" TEXT NOT NULL,
    "inStock" INTEGER NOT NULL,
    "allowSellingWhenOutOfStock" BOOLEAN NOT NULL,
    "category" "ProductCategory",
    "priceGbpMinor" INTEGER,
    "priceEurMinor" INTEGER,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Order" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "customerEmail" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "deliveryCountry" "DeliveryCountry" NOT NULL,
    "currency" "Currency" NOT NULL,
    "vatRateBps" INTEGER NOT NULL,
    "couponId" TEXT,
    "couponCode" TEXT,
    "discountPercentage" INTEGER,
    "couponCategory" "ProductCategory",
    "subtotalMinor" INTEGER NOT NULL,
    "discountMinor" INTEGER NOT NULL,
    "netMinor" INTEGER NOT NULL,
    "vatMinor" INTEGER NOT NULL,
    "totalMinor" INTEGER NOT NULL,
    "orderStatus" "OrderStatus" NOT NULL DEFAULT 'pending',
    "paymentStatus" "PaymentStatus" NOT NULL DEFAULT 'pending',
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "paidAt" TIMESTAMPTZ(3),
    "expiredAt" TIMESTAMPTZ(3),
    "refundedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "Order_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OrderItem" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "category" "ProductCategory",
    "quantity" INTEGER NOT NULL,
    "unitPriceMinor" INTEGER NOT NULL,
    "subtotalMinor" INTEGER NOT NULL,
    "discountMinor" INTEGER NOT NULL,
    "netMinor" INTEGER NOT NULL,
    "vatMinor" INTEGER NOT NULL,
    "totalMinor" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "OrderItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PaymentAttempt" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "outcome" "PaymentOutcome" NOT NULL,
    "failureReason" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "PaymentAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EmailNotificationLog" (
    "id" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "type" "EmailType" NOT NULL,
    "recipient" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "status" "EmailStatus" NOT NULL DEFAULT 'pending',
    "attemptCount" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "lastAttemptAt" TIMESTAMPTZ(3),
    "sentAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "EmailNotificationLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Customer_email_key" ON "Customer"("email");

-- CreateIndex
CREATE UNIQUE INDEX "DiscountCoupon_customerId_code_key" ON "DiscountCoupon"("customerId", "code");

-- CreateIndex
CREATE INDEX "Order_paymentStatus_expiresAt_idx" ON "Order"("paymentStatus", "expiresAt");

-- CreateIndex
CREATE INDEX "Order_customerId_createdAt_idx" ON "Order"("customerId", "createdAt");

-- CreateIndex
CREATE INDEX "Order_createdAt_id_idx" ON "Order"("createdAt", "id");

-- CreateIndex
CREATE INDEX "Order_couponId_idx" ON "Order"("couponId");

-- CreateIndex
CREATE UNIQUE INDEX "Order_customerId_idempotencyKey_key" ON "Order"("customerId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "OrderItem_productId_idx" ON "OrderItem"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "OrderItem_orderId_productId_key" ON "OrderItem"("orderId", "productId");

-- CreateIndex
CREATE INDEX "PaymentAttempt_orderId_createdAt_idx" ON "PaymentAttempt"("orderId", "createdAt");

-- CreateIndex
CREATE INDEX "EmailNotificationLog_status_updatedAt_idx" ON "EmailNotificationLog"("status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "EmailNotificationLog_orderId_type_key" ON "EmailNotificationLog"("orderId", "type");

-- AddForeignKey
ALTER TABLE "DiscountCoupon" ADD CONSTRAINT "DiscountCoupon_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Order" ADD CONSTRAINT "Order_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "DiscountCoupon"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OrderItem" ADD CONSTRAINT "OrderItem_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PaymentAttempt" ADD CONSTRAINT "PaymentAttempt_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EmailNotificationLog" ADD CONSTRAINT "EmailNotificationLog_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- DB-level guards (spec §6). Prisma cannot express CHECK constraints.
-- ---------------------------------------------------------------------------

-- Customers: counters never go negative (R-PAY-6).
ALTER TABLE "Customer"
  ADD CONSTRAINT "Customer_counters_nonnegative_check"
    CHECK ("completedOrdersCount" >= 0 AND "abandonedOrdersCount" >= 0),
  ADD CONSTRAINT "Customer_email_lowercase_check" CHECK ("email" = lower(btrim("email")));

-- Coupons: integer percentage 1..100 (R-CPN-7), upper-cased code (R-CPN-2).
ALTER TABLE "DiscountCoupon"
  ADD CONSTRAINT "DiscountCoupon_discountPercentage_check" CHECK ("discountPercentage" BETWEEN 1 AND 100),
  ADD CONSTRAINT "DiscountCoupon_code_uppercase_check" CHECK ("code" = upper(btrim("code")) AND "code" <> '');

-- Products: prices are non-negative minor units; at least one currency. inStock may be negative (R-STK-2),
-- but only for products that allow selling out of stock (R-STK-1, R-STK-4).
ALTER TABLE "Product"
  ADD CONSTRAINT "Product_prices_nonnegative_check"
    CHECK (("priceGbpMinor" IS NULL OR "priceGbpMinor" >= 0) AND ("priceEurMinor" IS NULL OR "priceEurMinor" >= 0)),
  ADD CONSTRAINT "Product_has_price_check" CHECK ("priceGbpMinor" IS NOT NULL OR "priceEurMinor" IS NOT NULL),
  ADD CONSTRAINT "Product_no_oversell_check" CHECK ("inStock" >= 0 OR "allowSellingWhenOutOfStock");

-- Orders: non-negative money, arithmetic invariants (§4), VAT rate in bps, coupon snapshot consistency (R-ORD-4).
ALTER TABLE "Order"
  ADD CONSTRAINT "Order_money_nonnegative_check"
    CHECK ("subtotalMinor" >= 0 AND "discountMinor" >= 0 AND "netMinor" >= 0 AND "vatMinor" >= 0 AND "totalMinor" >= 0),
  ADD CONSTRAINT "Order_discount_le_subtotal_check" CHECK ("discountMinor" <= "subtotalMinor"),
  ADD CONSTRAINT "Order_net_check" CHECK ("netMinor" = "subtotalMinor" - "discountMinor"),
  ADD CONSTRAINT "Order_total_check" CHECK ("totalMinor" = "netMinor" + "vatMinor"),
  ADD CONSTRAINT "Order_vatRateBps_check" CHECK ("vatRateBps" BETWEEN 0 AND 10000),
  ADD CONSTRAINT "Order_discountPercentage_check"
    CHECK ("discountPercentage" IS NULL OR "discountPercentage" BETWEEN 1 AND 100),
  ADD CONSTRAINT "Order_coupon_snapshot_check"
    CHECK (
      -- No coupon: every snapshot column is null (including couponCategory) and nothing is discounted.
      ("couponId" IS NULL AND "couponCode" IS NULL AND "discountPercentage" IS NULL AND "couponCategory" IS NULL
        AND "discountMinor" = 0)
      -- Coupon: id, code and percentage are set; couponCategory stays null for an all-products coupon.
      OR ("couponId" IS NOT NULL AND "couponCode" IS NOT NULL AND "discountPercentage" IS NOT NULL)
    ),
  -- Optional (§1.1 item 4): only the valid (paymentStatus, orderStatus) pairs from §5.
  ADD CONSTRAINT "Order_status_pair_check"
    CHECK (
      ("paymentStatus" IN ('pending', 'failed') AND "orderStatus" = 'pending')
      OR ("paymentStatus" = 'paid' AND "orderStatus" = 'confirmed')
      OR ("paymentStatus" = 'expired' AND "orderStatus" = 'cancelled')
      OR ("paymentStatus" = 'refunded' AND "orderStatus" = 'refunded')
    );

-- Order items: quantity 1..100 (R-ORD-1), non-negative money, arithmetic invariants (§4).
ALTER TABLE "OrderItem"
  ADD CONSTRAINT "OrderItem_quantity_check" CHECK ("quantity" BETWEEN 1 AND 100),
  ADD CONSTRAINT "OrderItem_money_nonnegative_check"
    CHECK ("unitPriceMinor" >= 0 AND "subtotalMinor" >= 0 AND "discountMinor" >= 0 AND "netMinor" >= 0
           AND "vatMinor" >= 0 AND "totalMinor" >= 0),
  ADD CONSTRAINT "OrderItem_subtotal_check" CHECK ("subtotalMinor"::bigint = "unitPriceMinor"::bigint * "quantity"),
  ADD CONSTRAINT "OrderItem_discount_le_subtotal_check" CHECK ("discountMinor" <= "subtotalMinor"),
  ADD CONSTRAINT "OrderItem_net_check" CHECK ("netMinor" = "subtotalMinor" - "discountMinor"),
  ADD CONSTRAINT "OrderItem_total_check" CHECK ("totalMinor" = "netMinor" + "vatMinor");

-- Email outbox: attempt counter never negative; `sent` rows carry sentAt.
ALTER TABLE "EmailNotificationLog"
  ADD CONSTRAINT "EmailNotificationLog_attemptCount_check" CHECK ("attemptCount" >= 0),
  ADD CONSTRAINT "EmailNotificationLog_sentAt_check" CHECK (("status" = 'sent') = ("sentAt" IS NOT NULL));
