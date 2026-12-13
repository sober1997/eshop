import axiosInstance from "../utils/axiosInstance";
import type { Product } from "../store";

// The browser keeps a working copy of the cart (so guests can shop); the
// server's cart in Redis is the one checkout uses, re-priced and re-checked
// against stock. Before checkout the server cart is replaced with the
// browser's: one line per product (the server keeps one), quantities
// summed, the first chosen colour and size kept.
export const syncCartToServer = async (cart: Product[]) => {
  const lines = new Map<
    string,
    { quantity: number; color?: string; size?: string }
  >();
  for (const item of cart) {
    const line = lines.get(item.id) ?? {
      quantity: 0,
      color: item.selectedOptions?.color,
      size: item.selectedOptions?.size,
    };
    line.quantity += item.quantity ?? 1;
    lines.set(item.id, line);
  }
  await axiosInstance.delete("/api/v1/cart");
  for (const [productId, line] of lines) {
    await axiosInstance.put(`/api/v1/cart/items/${productId}`, {
      quantity: Math.min(line.quantity, 99),
      ...(line.color && { color: line.color }),
      ...(line.size && { size: line.size }),
    });
  }
};
