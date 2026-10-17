"use client";
import React, { useState } from "react";
import { AlignLeft, ChevronDown } from "lucide-react";
import { navItems } from "apps/user-ui/src/configs/constants";
import Link from "next/link";
import useUser from "apps/user-ui/src/hooks/useUser";
import ProfileIcon from "../../../assets/svgs/profile-icon";
import HeartIcon from "../../../assets/svgs/heart-icon";
import CartIcon from "../../../assets/svgs/cart-icon";
import { useStore } from "apps/user-ui/src/store";

function HeaderBottom({ isCompact }: { isCompact: boolean }) {
  const [show, setShow] = useState(false);
  const { user, isLoading } = useUser();
  const wishlist = useStore((state: any) => state.wishlist);
  const cart = useStore((state: any) => state.cart);
  const cartCount =
    cart?.reduce(
      (count: number, item: any) => count + (item.quantity ?? 1),
      0,
    ) ?? 0;

  if (isCompact) {
    return (
      <div className="sticky top-0 z-[90] w-full border-t border-slate-200 bg-[#f8fafc] shadow-[0_15px_35px_rgba(15,23,42,0.08)]">
        <div className="relative mx-auto flex h-[62px] w-[92%] max-w-[1280px] items-center justify-between gap-3 md:w-[80%]">
          <div className="relative shrink-0">
            <div
              className="flex h-[52px] w-[220px] cursor-pointer items-center justify-between rounded-[16px] bg-[#3489ff] px-4 text-white shadow-[0_16px_30px_rgba(52,137,255,0.25)] transition hover:bg-blue-600 md:w-[240px]"
              onClick={() => setShow(!show)}
            >
              <div className="flex items-center gap-2.5">
                <AlignLeft size={18} />
                <span className="text-sm font-semibold md:text-base">
                  All Departments
                </span>
              </div>
              <ChevronDown
                size={17}
                className={`${show ? "rotate-180" : ""} transition-transform`}
              />
            </div>

            {show && (
              <div className="absolute left-0 top-[58px] z-50 h-[320px] w-[220px] rounded-b-2xl border border-slate-200 bg-white shadow-[0_25px_60px_rgba(15,23,42,0.12)] md:w-[240px]">
                <div className="flex h-full flex-col divide-y divide-slate-100">
                  {[
                    "Electronics",
                    "Fashion",
                    "Home & Living",
                    "Beauty",
                    "Kids",
                    "Sports",
                  ].map((item) => (
                    <Link
                      key={item}
                      href="#"
                      className="flex items-center px-4 py-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
                    >
                      {item}
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1 overflow-x-auto">
            <nav className="flex min-w-max items-center justify-center gap-3 whitespace-nowrap md:gap-6">
              {navItems.map((item: NavItemsTypes, index: number) => (
                <Link
                  key={index}
                  href={item.href}
                  className="text-sm font-medium text-slate-700 transition hover:text-slate-900 md:text-[15px]"
                >
                  {item.title}
                </Link>
              ))}
            </nav>
          </div>

          <div className="hidden shrink-0 lg:block">
            <div className="flex items-center gap-3">
              {!isLoading && user ? (
                <Link
                  href="/profile"
                  className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-2 py-1.5 shadow-sm transition hover:border-slate-300"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100">
                    <ProfileIcon />
                  </span>
                  <span className="text-sm font-medium text-slate-700">
                    {user?.name?.split(" ")[0]}
                  </span>
                </Link>
              ) : (
                <Link
                  href="/login"
                  className="flex items-center gap-2 rounded-full border border-slate-200 bg-white px-2 py-1.5 shadow-sm transition hover:border-slate-300"
                >
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-slate-100">
                    <ProfileIcon />
                  </span>
                  <span className="text-sm font-medium text-slate-700">
                    {isLoading ? "..." : "Sign In"}
                  </span>
                </Link>
              )}

              <div className="flex items-center gap-3 pl-1">
                <Link href="/wishlist" className="relative">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-slate-200">
                    <HeartIcon />
                  </span>
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-semibold text-white">
                    {wishlist?.length}
                  </span>
                </Link>

                <Link href="/cart" className="relative">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white shadow-sm ring-1 ring-slate-200">
                    <CartIcon />
                  </span>
                  <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-semibold text-white">
                    {cartCount}
                  </span>
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full border-t border-slate-200 bg-[#f8fafc]">
      <div className="relative mx-auto flex h-[62px] w-[92%] max-w-[1280px] items-center justify-between gap-3 md:w-[80%]">
        <div className="relative shrink-0">
          <div
            className="flex h-[52px] w-[220px] cursor-pointer items-center justify-between rounded-[16px] bg-[#3489ff] px-4 text-white shadow-[0_16px_30px_rgba(52,137,255,0.25)] transition hover:bg-blue-600 md:w-[240px]"
            onClick={() => setShow(!show)}
          >
            <div className="flex items-center gap-2.5">
              <AlignLeft size={18} />
              <span className="text-sm font-semibold md:text-base">
                All Departments
              </span>
            </div>
            <ChevronDown
              size={17}
              className={`${show ? "rotate-180" : ""} transition-transform`}
            />
          </div>

          {show && (
            <div className="absolute left-0 top-[58px] z-50 h-[320px] w-[220px] rounded-b-2xl border border-slate-200 bg-white shadow-[0_25px_60px_rgba(15,23,42,0.12)] md:w-[240px]">
              <div className="flex h-full flex-col divide-y divide-slate-100">
                {[
                  "Electronics",
                  "Fashion",
                  "Home & Living",
                  "Beauty",
                  "Kids",
                  "Sports",
                ].map((item) => (
                  <Link
                    key={item}
                    href="#"
                    className="flex items-center px-4 py-3 text-sm font-medium text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
                  >
                    {item}
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="min-w-0 flex-1 overflow-x-auto">
          <nav className="flex min-w-max items-center justify-center gap-3 whitespace-nowrap md:gap-6">
            {navItems.map((item: NavItemsTypes, index: number) => (
              <Link
                key={index}
                href={item.href}
                className="text-sm font-medium text-slate-700 transition hover:text-slate-900 md:text-[15px]"
              >
                {item.title}
              </Link>
            ))}
          </nav>
        </div>
      </div>
    </div>
  );
}

export default HeaderBottom;
