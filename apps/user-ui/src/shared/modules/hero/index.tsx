"use client";
import { MoveRight } from "lucide-react";
import { useRouter } from "next/navigation";
import React from "react";

const Hero = () => {
  const router = useRouter();

  return (
    <div className="w-full bg-[radial-gradient(circle_at_top_left,_rgba(148,163,184,0.2),_transparent_35%),linear-gradient(135deg,_#113c4d_0%,_#0b2332_100%)]">
      <div className="mx-auto flex min-h-[70vh] w-full flex-col justify-center gap-8 px-5 py-10 md:min-h-[85vh] md:max-w-[1280px] md:w-[80%] md:flex-row md:items-center md:gap-10 md:px-0">
        <div className="flex w-full items-center md:w-1/2 md:py-0">
          <div className="w-full max-w-xl text-center md:text-left">
            <p className="font-Roboto text-base font-medium tracking-[0.2em] text-white/80 md:text-xl">
              Starting from $40
            </p>
            <h1 className="mt-4 text-4xl font-extrabold leading-tight text-white sm:text-5xl lg:text-6xl">
              The best watch
              <span className="mt-2 block">Collection 2026</span>
            </h1>
            <p className="mt-4 font-Oregano text-2xl text-white md:text-3xl">
              Exclusive offer <span className="text-yellow-400">10%</span> this
              week
            </p>

            <button
              onClick={() => router.push("/products")}
              className="mt-7 inline-flex h-[46px] items-center justify-center gap-2 rounded-full border border-white/20 bg-white/10 px-5 font-semibold text-white shadow-lg shadow-black/10 backdrop-blur-sm transition-all duration-300 hover:bg-white/20 hover:shadow-xl"
            >
              <span>Shop Now</span>
              <MoveRight size={18} />
            </button>
          </div>
        </div>

        <div className="hidden w-full items-center justify-center md:flex md:w-1/2">
          <div className="relative flex h-[420px] w-full max-w-[520px] items-center justify-center">
            {/* Background glow */}
            <div
              className="
        absolute
        h-[320px]
        w-[320px]
        rounded-full
        bg-white/20
        blur-3xl
      "
            />

            {/* Watch */}
            <img
              src="https://ik.imagekit.io/soberdavid/ChatGPT%20Image%20Oct%206,%202026,%2011_29_04%20PM.png"
              alt="Premium Watch"
              className="
        relative
        z-10
        h-[340px]
        w-auto
        object-contain
        drop-shadow-[0_30px_35px_rgba(15,23,42,0.45)]
        transition-transform
        duration-500
        hover:scale-105
      "
            />
          </div>
        </div>
      </div>
    </div>
  );
};

export default Hero;
