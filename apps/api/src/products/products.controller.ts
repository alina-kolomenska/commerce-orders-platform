import { Controller, Get, Inject, Query } from '@nestjs/common';
import { type Product, ProductsQuery } from '@orders/shared';
import { type PrismaClient } from '../generated/prisma/client.js';
import { PRISMA } from '../infra/tokens.js';

@Controller('products')
export class ProductsController {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** R-CUR-2: `priceMinor` is the price excl. VAT in the requested currency, or null if not sold in it. */
  @Get()
  async list(@Query({ schema: ProductsQuery }) query: ProductsQuery): Promise<Product[]> {
    const rows = await this.prisma.product.findMany({ orderBy: { name: 'asc' } });
    return rows.map((p) => ({
      id: p.id,
      name: p.name,
      shortDescription: p.shortDescription,
      inStock: p.inStock,
      allowSellingWhenOutOfStock: p.allowSellingWhenOutOfStock,
      category: p.category,
      priceList: { gbpMinor: p.priceGbpMinor, eurMinor: p.priceEurMinor },
      priceMinor: query.currency === 'GBP' ? p.priceGbpMinor : p.priceEurMinor,
    }));
  }
}
