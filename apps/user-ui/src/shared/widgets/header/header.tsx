"use client";
import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import HeartIcon from "../../../assets/svgs/heart-icon";
import CartIcon from "../../../assets/svgs/cart-icon";
import HeaderBottom from "./header-bottom";
import AccountMenu from "apps/user-ui/src/shared/components/account-menu";
import { useStore } from "apps/user-ui/src/store";

const Header = () => {
  const [isCompact, setIsCompact] = useState(false);
  const [query, setQuery] = useState("");
  const router = useRouter();
  const wishlist = useStore((state: any) => state.wishlist);
  const cart = useStore((state: any) => state.cart);
  const cartCount =
    cart?.reduce(
      (count: number, item: any) => count + (item.quantity ?? 1),
      0,
    ) ?? 0;

  useEffect(() => {
    const handleScroll = () => {
      const scrollY = window.scrollY;

      if (scrollY > 120) {
        setIsCompact(true);
        return;
      }

      if (scrollY < 40) {
        setIsCompact(false);
      }
    };

    handleScroll();
    window.addEventListener("scroll", handleScroll, { passive: true });
    return () => window.removeEventListener("scroll", handleScroll);
  }, []);

  if (isCompact) {
    return (
      <header className="sticky top-0 z-[100] w-full border-b border-slate-200 bg-white/95 shadow-[0_10px_30px_rgba(15,23,42,0.04)] backdrop-blur-xl">
        <HeaderBottom isCompact />
      </header>
    );
  }

  return (
    <header className="w-full border-b border-slate-200 bg-white/95 shadow-[0_10px_30px_rgba(15,23,42,0.04)] backdrop-blur-xl">
      <div className="mx-auto w-[92%] max-w-[1280px] py-4 md:w-[80%]">
        <div className="flex items-center gap-3 sm:gap-4">
          <Link href="/" className="inline-flex shrink-0 items-center">
            <span className="text-xl font-black tracking-tight text-slate-900 sm:text-2xl md:text-3xl">
              Eshop
            </span>
          </Link>

          <form
            role="search"
            className="relative min-w-0 flex-1"
            onSubmit={(event) => {
              event.preventDefault();
              const q = query.trim();
              if (q) router.push(`/search?q=${encodeURIComponent(q)}`);
            }}
          >
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder='Try "warm waterproof jacket under $100"'
              className="h-[42px] w-full rounded-full border border-slate-200 bg-slate-50 px-4 pr-12 text-xs text-slate-700 outline-none transition focus:border-blue-500 focus:bg-white focus:ring-4 focus:ring-blue-100 sm:h-[46px] md:h-[52px] md:text-sm"
            />
            <button
              type="submit"
              className="absolute right-1.5 top-1/2 flex h-[30px] w-[30px] -translate-y-1/2 items-center justify-center rounded-full bg-[#3489FF] text-white shadow-lg shadow-blue-500/20 transition hover:bg-blue-600 sm:h-[34px] sm:w-[34px] md:h-[42px] md:w-[42px]"
              aria-label="Search"
            >
              <Search size={16} className="md:h-[18px] md:w-[18px]" />
            </button>
          </form>

          <div className="flex shrink-0 items-center gap-2 sm:gap-3 md:gap-4">
            <AccountMenu />

            <Link href="/wishlist" className="relative">
              <span className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-slate-50 transition hover:bg-slate-100 sm:h-9 sm:w-9 md:h-10 md:w-10">
                <HeartIcon />
              </span>
              <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full border-2 border-white bg-red-500 px-1 text-[9px] font-semibold text-white md:h-5 md:min-w-[20px]">
                {wishlist?.length}
              </span>
            </Link>

            <Link href="/cart" className="relative">
              <span className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-200 bg-slate-50 transition hover:bg-slate-100 sm:h-9 sm:w-9 md:h-10 md:w-10">
                <CartIcon />
              </span>
              <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full border-2 border-white bg-red-500 px-1 text-[9px] font-semibold text-white md:h-5 md:min-w-[20px]">
                {cartCount}
              </span>
            </Link>
          </div>
        </div>
      </div>

      <HeaderBottom isCompact={false} />
    </header>
  );
};

export default Header;
