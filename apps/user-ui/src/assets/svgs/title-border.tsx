type TitleBorderProps = {
  className?: string;
  colorClassName?: string;
};

export function TitleBorder({
  className = "",
  colorClassName = "text-[#1f2937]",
}: TitleBorderProps) {
  return (
    <div
      className={`relative flex h-8 w-full max-w-[420px] items-center justify-center ${colorClassName} ${className}`}
    >
      <div className="absolute left-0 top-1/2 h-px w-[calc(50%-22px)] -translate-y-1/2 bg-current opacity-80" />
      <div className="absolute right-0 top-1/2 h-px w-[calc(50%-22px)] -translate-y-1/2 bg-current opacity-80" />

      <div className="relative z-10 flex h-3 w-3 rotate-45 items-center justify-center border border-current bg-white shadow-[0_0_0_2px_rgba(255,255,255,0.9)]">
        <div className="h-1.5 w-1.5 bg-current/90" />
      </div>
    </div>
  );
}
