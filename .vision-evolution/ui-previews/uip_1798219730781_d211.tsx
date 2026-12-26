import React from 'react';

export const AcceptanceStatusBadge: React.FC<{ title?: string; subtitle?: string }> = ({
  title = "AcceptanceStatusBadge",
  subtitle = "Minimal obsidian card with crimson accent",
}) => {
  return (
    <section
      className="rounded-2xl border border-white/[0.1] bg-[#0B0A12] p-5 text-[#F4F3F8]"
      style={{ boxShadow: '0 0 0 1px #DC262633' }}
    >
      <div className="flex items-center gap-2">
        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: '#DC2626' }} />
        <h3 className="text-[15px] font-semibold tracking-tight">{title}</h3>
      </div>
      <p className="mt-2 text-[12.5px] leading-relaxed text-[#9893AB]">{subtitle}</p>
    </section>
  );
};
