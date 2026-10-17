"use client";

import {
  Check,
  Heart,
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
  X,
} from "lucide-react";
import { createPortal } from "react-dom";
import { useEffect, useRef, useState } from "react";

type DialogMode =
  | "add-to-cart"
  | "remove-from-cart"
  | "remove-from-wishlist"
  | "wishlist-added";

type ProductActionDialogProps = {
  mode: DialogMode;
  productName: string;
  stock: number;
  cartQuantity?: number;
  initialQuantity?: number;
  colors?: string[];
  sizes?: string[];
  initialOptions?: { color?: string; size?: string };
  onConfirm: (
    quantity: number,
    selectedOptions: { color?: string; size?: string },
  ) => void;
  onClose: () => void;
};

const ProductActionDialog = ({
  mode,
  productName,
  stock,
  cartQuantity = 0,
  initialQuantity = 1,
  colors = [],
  sizes = [],
  initialOptions,
  onConfirm,
  onClose,
}: ProductActionDialogProps) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const maxAvailable = Math.max(0, stock - cartQuantity);
  const [quantity, setQuantity] = useState(
    Math.max(1, Math.min(initialQuantity, maxAvailable || 1)),
  );
  const [selectedColor, setSelectedColor] = useState(
    initialOptions?.color && colors.includes(initialOptions.color)
      ? initialOptions.color
      : "",
  );
  const [selectedSize, setSelectedSize] = useState(
    initialOptions?.size && sizes.includes(initialOptions.size)
      ? initialOptions.size
      : "",
  );
  const [completed, setCompleted] = useState(false);

  useEffect(() => {
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialogRef.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
        return;
      }

      if (event.key !== "Tab" || !dialogRef.current) {
        return;
      }

      const focusableElements = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select:not([disabled])',
        ),
      );
      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];

      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement?.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement?.focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
      if (previousFocus instanceof HTMLElement) {
        previousFocus.focus();
      }
    };
  }, [onClose]);

  if (typeof document === "undefined") {
    return null;
  }

  const isAddToCart = mode === "add-to-cart";
  const isRemoval =
    mode === "remove-from-wishlist" || mode === "remove-from-cart";
  const title = completed
    ? "Added to your cart"
    : isAddToCart
      ? "Choose a quantity"
      : isRemoval
        ? mode === "remove-from-cart"
          ? "Remove from cart?"
          : "Remove from wishlist?"
        : "Added to your wishlist";
  const selectedVariantDescription = [
    selectedColor && `Color: ${selectedColor}`,
    selectedSize && `Size: ${selectedSize}`,
  ]
    .filter(Boolean)
    .join(" · ");
  const description = completed
    ? `${quantity} ${quantity === 1 ? "item" : "items"} added to your cart.${
        selectedVariantDescription ? ` ${selectedVariantDescription}.` : ""
      }`
    : isAddToCart
      ? `Choose how many ${productName} you want to add.`
      : isRemoval
        ? `Are you sure you want to remove ${productName} from your ${
            mode === "remove-from-cart" ? "cart" : "wishlist"
          }?`
        : `${productName} is now saved to your wishlist.`;

  const handleConfirm = () => {
    onConfirm(quantity, {
      ...(selectedColor ? { color: selectedColor } : {}),
      ...(selectedSize ? { size: selectedSize } : {}),
    });
    if (isAddToCart) {
      setCompleted(true);
    } else {
      onClose();
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
      onClick={(event) => event.stopPropagation()}
    >
      <div
        ref={dialogRef}
        data-product-action-dialog
        role={isRemoval ? "alertdialog" : "dialog"}
        aria-modal="true"
        aria-labelledby="product-action-title"
        aria-describedby="product-action-description"
        className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl sm:p-7"
      >
        <div className="flex items-start gap-4">
          <span
            className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full ${
              isRemoval
                ? "bg-red-50 text-red-600"
                : "bg-emerald-50 text-emerald-700"
            }`}
          >
            {isAddToCart ? (
              completed ? (
                <Check size={23} aria-hidden="true" />
              ) : (
                <ShoppingBag size={23} aria-hidden="true" />
              )
            ) : isRemoval ? (
              mode === "remove-from-cart" ? (
                <Trash2 size={23} aria-hidden="true" />
              ) : (
                <Heart size={23} aria-hidden="true" />
              )
            ) : (
              <Check size={23} aria-hidden="true" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <h2
              id="product-action-title"
              className="pr-7 text-lg font-semibold text-slate-900"
            >
              {title}
            </h2>
            <p
              id="product-action-description"
              className="mt-1 text-sm leading-6 text-slate-600"
            >
              {description}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close dialog"
            className="-mr-2 -mt-2 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-slate-500 transition hover:bg-slate-100 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"
            onClick={onClose}
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>

        {isAddToCart && !completed && (
          <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4">
            {(colors.length > 0 || sizes.length > 0) && (
              <div className="mb-4 space-y-3">
                {colors.length > 0 && (
                  <fieldset>
                    <legend className="text-sm font-semibold text-slate-800">
                      Color
                      <span className="ml-2 font-normal text-slate-500">
                        {selectedColor || "Choose one"}
                      </span>
                    </legend>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {colors.map((color) => (
                        <button
                          key={color}
                          type="button"
                          aria-label={`Select color ${color}`}
                          aria-pressed={selectedColor === color}
                          className={`inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 py-2 text-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 ${
                            selectedColor === color
                              ? "border-blue-600 bg-blue-50 text-slate-900"
                              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                          }`}
                          onClick={() => setSelectedColor(color)}
                        >
                          <span
                            aria-hidden="true"
                            className="h-4 w-4 rounded-full border border-slate-300"
                            style={{ backgroundColor: color }}
                          />
                          {color}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                )}
                {sizes.length > 0 && (
                  <fieldset>
                    <legend className="text-sm font-semibold text-slate-800">
                      Size
                      <span className="ml-2 font-normal text-slate-500">
                        {selectedSize || "Choose one"}
                      </span>
                    </legend>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {sizes.map((size) => (
                        <button
                          key={size}
                          type="button"
                          aria-pressed={selectedSize === size}
                          className={`min-h-10 min-w-12 rounded-lg border px-3 py-2 text-sm font-medium transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 ${
                            selectedSize === size
                              ? "border-slate-900 bg-slate-900 text-white"
                              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                          }`}
                          onClick={() => setSelectedSize(size)}
                        >
                          {size}
                        </button>
                      ))}
                    </div>
                  </fieldset>
                )}
              </div>
            )}
            <div className="flex items-center justify-between gap-3 text-sm">
              <span className="text-slate-600">Current stock</span>
              <span className="font-semibold text-slate-900">
                {stock} {stock === 1 ? "unit" : "units"}
              </span>
            </div>
            {cartQuantity > 0 && (
              <div className="mt-1 flex items-center justify-between gap-3 text-sm">
                <span className="text-slate-600">Already in your cart</span>
                <span className="font-medium text-slate-800">
                  {cartQuantity}
                </span>
              </div>
            )}
            <div className="mt-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold text-slate-800">
                  Quantity
                </p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {maxAvailable > 0
                    ? `${maxAvailable} more ${
                        maxAvailable === 1 ? "unit" : "units"
                      } available`
                    : "No additional stock available"}
                </p>
              </div>
              <div className="flex h-11 items-center rounded-lg border border-slate-300 bg-white">
                <button
                  type="button"
                  aria-label="Decrease quantity"
                  disabled={quantity <= 1}
                  className="flex h-10 w-10 items-center justify-center rounded-l-lg text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                  onClick={() =>
                    setQuantity((current) => Math.max(1, current - 1))
                  }
                >
                  <Minus size={16} aria-hidden="true" />
                </button>
                <input
                  data-autofocus
                  aria-label="Quantity to add"
                  type="number"
                  min={1}
                  max={maxAvailable}
                  value={quantity}
                  className="w-12 border-0 bg-transparent p-0 text-center text-sm font-semibold text-slate-900 outline-none focus:ring-0"
                  onChange={(event) => {
                    const parsed = Number(event.target.value);
                    if (Number.isFinite(parsed)) {
                      setQuantity(
                        Math.max(1, Math.min(maxAvailable || 1, Math.floor(parsed))),
                      );
                    }
                  }}
                />
                <button
                  type="button"
                  aria-label="Increase quantity"
                  disabled={quantity >= maxAvailable}
                  className="flex h-10 w-10 items-center justify-center rounded-r-lg text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                  onClick={() =>
                    setQuantity((current) =>
                      Math.min(maxAvailable, current + 1),
                    )
                  }
                >
                  <Plus size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          {(isAddToCart && completed) || mode === "wishlist-added" ? (
            <button
              type="button"
              data-autofocus
              className="min-h-11 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-slate-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-slate-900"
              onClick={onClose}
            >
              Done
            </button>
          ) : (
            <>
              <button
                type="button"
                data-autofocus={!isAddToCart ? true : undefined}
                className="min-h-11 rounded-lg border border-slate-300 px-5 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                onClick={onClose}
              >
                Cancel
              </button>
              <button
                type="button"
                className={`min-h-11 rounded-lg px-5 py-2.5 text-sm font-semibold text-white transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ${
                  isRemoval
                    ? "bg-red-600 hover:bg-red-700 focus-visible:outline-red-600"
                    : "bg-blue-600 hover:bg-blue-700 focus-visible:outline-blue-600"
                } disabled:cursor-not-allowed disabled:opacity-50`}
                disabled={
                  isAddToCart &&
                  (maxAvailable <= 0 ||
                    (colors.length > 0 && !selectedColor) ||
                    (sizes.length > 0 && !selectedSize))
                }
                onClick={handleConfirm}
              >
                {isRemoval
                  ? "Yes, remove"
                  : `Add ${quantity} to cart`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default ProductActionDialog;
