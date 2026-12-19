import type { UserActivity } from '@packages/libs/events';
import type { Tx } from '@packages/libs/prisma/transaction';

// Storefront behaviour (views, cart and wishlist changes) into per-user
// and per-product analytics. Runs inside processOnce: the event id is
// recorded in the same transaction, so a redelivery changes nothing.
//
// updateUserAnalytics reads, changes and writes a user's action list. That
// is safe without a lock because events are keyed by user id: one user's
// events share a partition, which one consumer handles one at a time.

type AnalyticsAction = UserActivity['action'];
export type AnalyticsEvent = UserActivity;

const activeActionForEvent: Partial<
  Record<AnalyticsAction, 'add_to_cart' | 'add_to_wishlist'>
> = {
  add_to_cart: 'add_to_cart',
  remove_from_cart: 'add_to_cart',
  add_to_wishlist: 'add_to_wishlist',
  remove_from_wishlist: 'add_to_wishlist',
};

export const updateUserAnalytics = async (
  tx: Tx,
  event: AnalyticsEvent
): Promise<boolean> => {
  const activeAction = activeActionForEvent[event.action];
  if (!event.userId) return Boolean(activeAction && event.productId);

  const now = new Date();
  const existingData = await tx.userAnalytics.findUnique({
    where: { userId: event.userId },
    select: { actions: true },
  });
  let updatedActions = [...(existingData?.actions ?? [])];
  let activeActionChanged = false;

  if (event.productId && event.action === 'product_view') {
    updatedActions.push({
      productId: event.productId,
      shopId: event.shopId ?? null,
      action: event.action,
      timestamp: now,
    });
  } else if (
    event.productId &&
    (event.action === 'add_to_cart' || event.action === 'add_to_wishlist')
  ) {
    const alreadyTracked = updatedActions.some(
      (entry) =>
        entry.productId === event.productId && entry.action === event.action
    );

    if (!alreadyTracked) {
      updatedActions.push({
        productId: event.productId,
        shopId: event.shopId ?? null,
        action: event.action,
        timestamp: now,
      });
      activeActionChanged = true;
    }
  } else if (
    event.productId &&
    (event.action === 'remove_from_cart' ||
      event.action === 'remove_from_wishlist')
  ) {
    const actionToRemove =
      event.action === 'remove_from_cart' ? 'add_to_cart' : 'add_to_wishlist';
    const remainingActions = updatedActions.filter(
      (entry) =>
        entry.productId !== event.productId || entry.action !== actionToRemove
    );
    activeActionChanged = remainingActions.length !== updatedActions.length;
    updatedActions = remainingActions;
  }

  updatedActions = updatedActions.slice(-100);

  const locationFields: {
    country?: string;
    city?: string;
    device?: string;
  } = {};
  if (event.country) locationFields.country = event.country;
  if (event.city) locationFields.city = event.city;
  if (event.device) locationFields.device = event.device;

  await tx.userAnalytics.upsert({
    where: { userId: event.userId },
    update: {
      lastVisited: now,
      actions: updatedActions,
      ...locationFields,
    },
    create: {
      userId: event.userId,
      lastVisited: now,
      actions: updatedActions,
      ...locationFields,
    },
  });

  return activeActionChanged;
};

export const updatedProductAnalytics = async (
  tx: Tx,
  event: AnalyticsEvent,
  activeActionChanged: boolean
) => {
  if (!event.productId) return;

  const baseData = {
    productId: event.productId,
    shopId: event.shopId ?? null,
    views: 0,
    cartAdds: 0,
    wishListAdds: 0,
    purchases: 0,
  };
  const where = { productId: event.productId };
  const now = new Date();

  switch (event.action) {
    case 'shop_visit':
      return;
    case 'product_view':
      await tx.productAnalytics.upsert({
        where,
        update: { views: { increment: 1 }, lastViewedAt: now },
        create: { ...baseData, views: 1, lastViewedAt: now },
      });
      return;
    case 'add_to_cart':
      if (activeActionChanged) {
        await tx.productAnalytics.upsert({
          where,
          update: { cartAdds: { increment: 1 } },
          create: { ...baseData, cartAdds: 1 },
        });
      }
      return;
    case 'remove_from_cart': {
      if (!activeActionChanged) return;
      const result = await tx.productAnalytics.updateMany({
        where: { ...where, cartAdds: { gt: 0 } },
        data: { cartAdds: { decrement: 1 } },
      });
      if (result.count === 0) {
        await tx.productAnalytics.upsert({
          where,
          update: {},
          create: baseData,
        });
      }
      return;
    }
    case 'add_to_wishlist':
      if (activeActionChanged) {
        await tx.productAnalytics.upsert({
          where,
          update: { wishListAdds: { increment: 1 } },
          create: { ...baseData, wishListAdds: 1 },
        });
      }
      return;
    case 'remove_from_wishlist': {
      if (!activeActionChanged) return;
      const result = await tx.productAnalytics.updateMany({
        where: { ...where, wishListAdds: { gt: 0 } },
        data: { wishListAdds: { decrement: 1 } },
      });
      if (result.count === 0) {
        await tx.productAnalytics.upsert({
          where,
          update: {},
          create: baseData,
        });
      }
      return;
    }
    case 'purchase':
      // Purchases are counted from OrderPaid (see sales.ts), which the
      // server emits once per paid order; a browser event can be missing,
      // repeated or forged.
      return;
  }
};

export const recordActivity = async (tx: Tx, event: AnalyticsEvent) => {
  const activeActionChanged = await updateUserAnalytics(tx, event);
  await updatedProductAnalytics(tx, event, activeActionChanged);
};
