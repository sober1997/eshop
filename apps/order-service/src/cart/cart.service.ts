import redis from '@packages/libs/redis';
import {
  ConflictError,
  NotFoundError,
  ValidationError,
} from '@packages/error-handler';
import { loadProducts, type CatalogProduct } from '../catalog';
import { toCents } from '../domain/pricing';
import { createCartStore, MAX_CART_LINES, type CartEntry } from './cart.store';

export const cartStore = createCartStore(redis);

export type CartProblem = 'UNAVAILABLE' | 'INSUFFICIENT_STOCK';

export type CartLineView = {
  productId: string;
  quantity: number;
  color: string | null;
  size: string | null;
  product: {
    title: string;
    slug: string;
    image: string | null;
    unitPriceCents: number;
    stock: number;
    shopId: string;
    shopName: string;
  } | null;
  lineTotalCents: number;
  // Set when the line cannot be bought as it is.
  problem: CartProblem | null;
};

const problemOf = (
  entry: CartEntry,
  product: CatalogProduct | undefined
): CartProblem | null => {
  if (!product || product.isDeleted) return 'UNAVAILABLE';
  if (product.stock < entry.quantity) return 'INSUFFICIENT_STOCK';
  return null;
};

// The cart with current prices and stock. The cart stores only ids and
// quantities, so prices are always today's and a deleted product shows
// up as unavailable instead of being sold.
export const viewCart = async (userId: string) => {
  const entries = await cartStore.list(userId);
  const products = await loadProducts(entries.map((e) => e.productId));
  const lines: CartLineView[] = entries.map((entry) => {
    const product = products.get(entry.productId);
    const problem = problemOf(entry, product);
    const unitPriceCents = product ? toCents(product.salePrice) : 0;
    return {
      productId: entry.productId,
      quantity: entry.quantity,
      color: entry.color ?? null,
      size: entry.size ?? null,
      product:
        product && !product.isDeleted
          ? {
              title: product.title,
              slug: product.slug,
              image: product.image,
              unitPriceCents,
              stock: product.stock,
              shopId: product.shopId,
              shopName: product.shopName,
            }
          : null,
      lineTotalCents:
        problem === 'UNAVAILABLE' ? 0 : unitPriceCents * entry.quantity,
      problem,
    };
  });
  return {
    lines,
    itemCount: lines.reduce((sum, l) => sum + l.quantity, 0),
    subtotalCents: lines.reduce((sum, l) => sum + l.lineTotalCents, 0),
    canCheckout: lines.length > 0 && lines.every((l) => l.problem === null),
  };
};

export const setCartLine = async (
  userId: string,
  line: { productId: string; quantity: number; color?: string; size?: string }
) => {
  const product = (await loadProducts([line.productId])).get(line.productId);
  if (!product || product.isDeleted)
    throw new NotFoundError('Product not found');
  if (product.stock < line.quantity) {
    throw new ConflictError(`Only ${product.stock} in stock`, {
      code: 'INSUFFICIENT_STOCK',
      available: product.stock,
    });
  }
  const result = await cartStore.set(userId, line);
  if (!result.ok) {
    throw new ValidationError(
      `A cart holds at most ${MAX_CART_LINES} products`
    );
  }
  return viewCart(userId);
};
