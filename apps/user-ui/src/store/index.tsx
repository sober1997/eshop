import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { sendKafkaEvent } from '../actions/track-user';

export type Product = {
  id: string;
  title?: string;
  price?: number;
  sale_price?: number;
  regular_price?: number;
  image?: string;
  images?: { url: string }[];
  quantity?: number;
  stock?: number;
  slug?: string;
  shopId?: string;
  colors?: string[];
  sizes?: string[];
  cartKey?: string;
  Shop?: { id?: string; name?: string };
  selectedOptions?: { color?: string; size?: string };
};

type UserLocation = {
  country: string;
  city: string;
  timestamp?: number;
} | null;

export const getCartItemKey = (product: Product) => {
  const color = encodeURIComponent(product.selectedOptions?.color ?? '');
  const size = encodeURIComponent(product.selectedOptions?.size ?? '');
  return `${product.id}::${color}::${size}`;
};

type Store = {
  cart: Product[];
  wishlist: Product[];
  addToCart: (
    product: Product,
    user: any,
    location: any,
    deviceInfo: any
  ) => void;
  removeFromCart: (
    cartKey: string,
    user: any,
    location: any,
    deviceInfo: any
  ) => void;
  updateCartQuantity: (id: string, quantity: number) => void;
  addToWishlist: (
    product: Product,
    user: any,
    location: any,
    deviceInfo: any
  ) => void;
  removeFromWishlist: (
    id: string,
    user: any,
    location: any,
    deviceInfo: any
  ) => void;
};

export const useStore = create<Store>()(
  persist(
    (set, get) => ({
      cart: [],
      wishlist: [],

      // Add to cart
      addToCart: (product, user, location, deviceInfo) => {
        set((state) => {
          const cartKey = getCartItemKey(product);
          const existing = state.cart?.find(
            (item) => getCartItemKey(item) === cartKey
          );
          const totalProductQuantity = state.cart
            .filter((item) => item.id === product.id)
            .reduce((total, item) => total + (item.quantity ?? 0), 0);
          const quantityToAdd = Math.max(1, Math.floor(product.quantity ?? 1));
          const requestedQuantity = (existing?.quantity ?? 0) + quantityToAdd;
          const maxLineQuantity =
            typeof product.stock === 'number'
              ? Math.max(
                  0,
                  product.stock -
                    totalProductQuantity +
                    (existing?.quantity ?? 0)
                )
              : requestedQuantity;
          const quantity = Math.min(requestedQuantity, maxLineQuantity);

          if (quantity <= (existing?.quantity ?? 0)) {
            return state;
          }

          if (existing) {
            return {
              cart: state.cart.map((item) =>
                getCartItemKey(item) === cartKey
                  ? {
                      ...item,
                      ...product,
                      cartKey,
                      quantity: (item.quantity ?? 1) + 1,
                    }
                  : item
              ),
            };
          }
          return {
            cart: [
              ...state.cart,
              { ...product, cartKey, quantity: product?.quantity },
            ],
          };
        });

        // send kafka event
        if (user?.id && location && deviceInfo) {
          sendKafkaEvent({
            userId: user?.id,
            productId: product?.id,
            shopId: product?.shopId,
            action: 'add_to_cart',
            country: location?.country || 'Unknown',
            city: location?.city || 'Unknown',
            device: deviceInfo || 'Unknown Device',
          });
        }
      },

      removeFromCart: (cartKey, user, location, deviceInfo) => {
        // find the product before calling set
        const removeProduct = get().cart.find(
          (item) => getCartItemKey(item) === cartKey
        );
        set((state) => ({
          cart: state.cart?.filter((item) => getCartItemKey(item) !== cartKey),
        }));

        // send kafka event
        if (user?.id && location && deviceInfo && removeProduct) {
          sendKafkaEvent({
            userId: user?.id,
            productId: removeProduct?.id,
            shopId: removeProduct?.shopId,
            action: 'remove_from_cart',
            country: location?.country || 'Unknown',
            city: location?.city || 'Unknown',
            device: deviceInfo || 'Unknown Device',
          });
        }
      },
      updateCartQuantity: (cartKey, requestedQuantity) => {
        set((state) => ({
          cart: state.cart.map((item) => {
            if (getCartItemKey(item) !== cartKey) {
              return item;
            }

            const otherVariantQuantity = state.cart
              .filter((cartItem) => cartItem.id === item.id)
              .filter((cartItem) => getCartItemKey(cartItem) !== cartKey)
              .reduce((total, cartItem) => total + (cartItem.quantity ?? 0), 0);
            const maxQuantity =
              typeof item.stock === 'number'
                ? Math.max(0, item.stock - otherVariantQuantity)
                : Number.POSITIVE_INFINITY;
            const requested = Math.max(1, Math.floor(requestedQuantity));
            if (requested > (item.quantity ?? 1) && requested > maxQuantity) {
              return item;
            }
            const quantity = Math.max(1, Math.min(maxQuantity, requested));
            return { ...item, quantity };
          }),
        }));
      },

      // Add to wishlist
      addToWishlist: (product, user, location, deviceInfo) => {
        set((state) => {
          if (state.wishlist.find((item) => item.id === product.id))
            return state;
          return { wishlist: [...state.wishlist, product] };
        });

        // send kafka event
        if (user?.id && location && deviceInfo) {
          sendKafkaEvent({
            userId: user?.id,
            productId: product?.id,
            shopId: product?.shopId,
            action: 'add_to_wishlist',
            country: location?.country || 'Unknown',
            city: location?.city || 'Unknown',
            device: deviceInfo || 'Unknown Device',
          });
        }
      },

      // Remove from wishlist
      removeFromWishlist: (id, user, location, deviceInfo) => {
        const removeProduct = get().wishlist.find((item) => item.id === id);
        set((state) => ({
          wishlist: state.wishlist.filter((item) => item.id !== id),
        }));

        // send kafka event
        if (user?.id && location && deviceInfo && removeProduct) {
          sendKafkaEvent({
            userId: user?.id,
            productId: removeProduct?.id,
            shopId: removeProduct?.shopId,
            action: 'remove_from_wishlist',
            country: location?.country || 'Unknown',
            city: location?.city || 'Unknown',
            device: deviceInfo || 'Unknown Device',
          });
        }
      },
    }),
    { name: 'store-storage' }
  )
);
