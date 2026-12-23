import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileText,
  Newspaper,
  Scale,
  ShoppingBag,
  Sparkles,
  Star,
} from 'lucide-react';
import type {
  ChatPaperCard,
  ChatProductCard,
  ChatRichResult,
} from '../../types/jarvis';

interface RichResultCardsProps {
  richResult?: ChatRichResult | null;
  compact?: boolean;
  onFollowUpPrompt?: (prompt: string) => void;
}

function isSafeHttpUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function formatDateLabel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return null;
  return new Date(ts).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function publicationBadge(paper: ChatPaperCard): { label: string; className: string } {
  if (paper.publicationType === 'meta_analysis') {
    return { label: 'Meta-analysis · Peer-reviewed', className: 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300' };
  }
  if (paper.publicationType === 'review') {
    return { label: 'Systematic Review', className: 'border-sky-400/30 bg-sky-500/10 text-sky-300' };
  }
  if (paper.peerReviewed) {
    return { label: 'Peer-reviewed', className: 'border-emerald-400/25 bg-emerald-500/10 text-emerald-300' };
  }
  if (paper.publicationType === 'preprint') {
    return { label: 'Preprint (not peer-reviewed)', className: 'border-amber-400/30 bg-amber-500/10 text-amber-300' };
  }
  return { label: 'Scholarly record', className: 'border-white/10 bg-white/5 text-[#B9B3CC]' };
}

const ShoppingCardsSection: React.FC<{
  data: NonNullable<ChatRichResult['shopping']>;
  compact?: boolean;
}> = ({ data, compact }) => {
  const [merchantFilter, setMerchantFilter] = useState<string>('all');
  const [brandFilter, setBrandFilter] = useState<string>('all');
  const [materialFilter, setMaterialFilter] = useState<string>('all');
  const [colorFilter, setColorFilter] = useState<string>('all');
  const [styleFilter, setStyleFilter] = useState<string>('all');
  const [minRating, setMinRating] = useState<string>('all');
  const [maxPrice, setMaxPrice] = useState<string>(data.budgetInr ? String(data.budgetInr) : '');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [showCompare, setShowCompare] = useState(false);

  const safeProducts = useMemo(
    () => data.products.filter((p) => isSafeHttpUrl(p.url)),
    [data.products],
  );

  const merchants = useMemo(
    () => Array.from(new Set(safeProducts.map((p) => p.retailer))),
    [safeProducts],
  );
  const brands = useMemo(
    () => Array.from(new Set(safeProducts.map((p) => p.brand).filter((x): x is string => Boolean(x)))),
    [safeProducts],
  );
  const materials = useMemo(
    () => Array.from(new Set(safeProducts.map((p) => p.material).filter((x): x is string => Boolean(x)))),
    [safeProducts],
  );
  const colors = useMemo(
    () => Array.from(new Set(safeProducts.map((p) => p.color).filter((x): x is string => Boolean(x)))),
    [safeProducts],
  );
  const styles = useMemo(
    () => Array.from(new Set(safeProducts.map((p) => p.style).filter((x): x is string => Boolean(x)))),
    [safeProducts],
  );

  const filtered = useMemo(() => {
    const budgetCap = maxPrice.trim() ? Number(maxPrice) : null;
    const ratingCap = minRating !== 'all' ? Number(minRating) : null;
    return safeProducts.filter((p) => {
      if (merchantFilter !== 'all' && p.retailer !== merchantFilter) return false;
      if (brandFilter !== 'all' && p.brand !== brandFilter) return false;
      if (materialFilter !== 'all' && p.material !== materialFilter) return false;
      if (colorFilter !== 'all' && p.color !== colorFilter) return false;
      if (styleFilter !== 'all' && p.style !== styleFilter) return false;
      if (budgetCap && Number.isFinite(budgetCap) && p.priceInr !== null && p.priceInr > budgetCap) return false;
      if (ratingCap && (p.rating === null || p.rating === undefined || p.rating < ratingCap)) return false;
      return true;
    });
  }, [safeProducts, merchantFilter, brandFilter, materialFilter, colorFilter, styleFilter, minRating, maxPrice]);

  const compareItems: ChatProductCard[] = useMemo(
    () => safeProducts.filter((p) => selectedIds.includes(p.id)).slice(0, 3),
    [safeProducts, selectedIds],
  );

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : prev.length < 3 ? [...prev, id] : prev,
    );
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#B9B3CC]">
          <ShoppingBag className="h-3.5 w-3.5 text-violet-400" />
          <span>
            Shopping Results ({filtered.length})
            {data.budgetInr ? ` · Budget ≤ ₹${data.budgetInr.toLocaleString('en-IN')}` : ''}
          </span>
        </div>
        {selectedIds.length >= 2 && (
          <button
            type="button"
            onClick={() => setShowCompare((v) => !v)}
            className="inline-flex items-center gap-1 rounded-md border border-violet-400/35 bg-violet-500/15 px-2 py-1 text-[11px] font-medium text-violet-200 transition hover:bg-violet-500/25"
          >
            <Scale className="h-3 w-3" />
            <span>{showCompare ? 'Hide comparison' : `Compare selected (${selectedIds.length})`}</span>
          </button>
        )}
      </div>

      {!compact && safeProducts.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-white/[0.06] bg-white/[0.02] p-2 text-[11px]">
          <label className="inline-flex items-center gap-1 text-[#9B97AD]">
            <span>Max ₹</span>
            <input
              type="number"
              min={0}
              placeholder="Any"
              value={maxPrice}
              onChange={(e) => setMaxPrice(e.target.value)}
              className="w-20 rounded border border-white/10 bg-black/30 px-1.5 py-0.5 text-[11px] text-[#ECE9F5] outline-none focus:border-violet-400/50"
            />
          </label>
          {merchants.length > 1 && (
            <select
              aria-label="Filter by merchant"
              value={merchantFilter}
              onChange={(e) => setMerchantFilter(e.target.value)}
              className="rounded border border-white/10 bg-[#12111A] px-2 py-0.5 text-[11px] text-[#ECE9F5] outline-none"
            >
              <option value="all">All stores</option>
              {merchants.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          )}
          {brands.length > 0 && (
            <select
              aria-label="Filter by brand"
              value={brandFilter}
              onChange={(e) => setBrandFilter(e.target.value)}
              className="rounded border border-white/10 bg-[#12111A] px-2 py-0.5 text-[11px] text-[#ECE9F5] outline-none"
            >
              <option value="all">All brands</option>
              {brands.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          )}
          {materials.length > 0 && (
            <select
              aria-label="Filter by material"
              value={materialFilter}
              onChange={(e) => setMaterialFilter(e.target.value)}
              className="rounded border border-white/10 bg-[#12111A] px-2 py-0.5 text-[11px] text-[#ECE9F5] outline-none"
            >
              <option value="all">Any material</option>
              {materials.map((m) => <option key={m} value={m}>{m}</option>)}
            </select>
          )}
          {colors.length > 0 && (
            <select
              aria-label="Filter by colour"
              value={colorFilter}
              onChange={(e) => setColorFilter(e.target.value)}
              className="rounded border border-white/10 bg-[#12111A] px-2 py-0.5 text-[11px] text-[#ECE9F5] outline-none"
            >
              <option value="all">Any colour</option>
              {colors.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          )}
          {styles.length > 0 && (
            <select
              aria-label="Filter by style"
              value={styleFilter}
              onChange={(e) => setStyleFilter(e.target.value)}
              className="rounded border border-white/10 bg-[#12111A] px-2 py-0.5 text-[11px] text-[#ECE9F5] outline-none"
            >
              <option value="all">Any style</option>
              {styles.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
          <select
            aria-label="Filter by minimum rating"
            value={minRating}
            onChange={(e) => setMinRating(e.target.value)}
            className="rounded border border-white/10 bg-[#12111A] px-2 py-0.5 text-[11px] text-[#ECE9F5] outline-none"
          >
            <option value="all">Any rating</option>
            <option value="3.5">3.5★+</option>
            <option value="4">4.0★+</option>
            <option value="4.5">4.5★+</option>
          </select>
        </div>
      )}

      {showCompare && compareItems.length >= 2 && (
        <div className="overflow-x-auto rounded-lg border border-violet-400/25 bg-violet-950/15">
          <table className="w-full min-w-[380px] border-collapse text-left text-[11px]">
            <thead className="border-b border-white/[0.08] bg-white/[0.03]">
              <tr>
                <th className="px-2.5 py-1.5 font-semibold text-[#9B97AD]">Aspect</th>
                {compareItems.map((p) => (
                  <th key={p.id} className="px-2.5 py-1.5 font-semibold text-[#ECE9F5]">{p.title.slice(0, 40)}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-[#D8D8E0]">
              <tr>
                <td className="px-2.5 py-1.5 text-[#9B97AD]">Store</td>
                {compareItems.map((p) => <td key={p.id} className="px-2.5 py-1.5">{p.retailer}</td>)}
              </tr>
              <tr>
                <td className="px-2.5 py-1.5 text-[#9B97AD]">Brand</td>
                {compareItems.map((p) => <td key={p.id} className="px-2.5 py-1.5">{p.brand || '—'}</td>)}
              </tr>
              <tr>
                <td className="px-2.5 py-1.5 text-[#9B97AD]">Price</td>
                {compareItems.map((p) => <td key={p.id} className="px-2.5 py-1.5">{p.priceDisplay}</td>)}
              </tr>
              <tr>
                <td className="px-2.5 py-1.5 text-[#9B97AD]">Rating</td>
                {compareItems.map((p) => (
                  <td key={p.id} className="px-2.5 py-1.5">
                    {p.rating ? `${p.rating}/5${p.reviewCount ? ` (${p.reviewCount.toLocaleString('en-IN')})` : ''}` : 'Not listed'}
                  </td>
                ))}
              </tr>
              <tr>
                <td className="px-2.5 py-1.5 text-[#9B97AD]">Details</td>
                {compareItems.map((p) => (
                  <td key={p.id} className="px-2.5 py-1.5">
                    {[p.material, p.style, p.color].filter(Boolean).join(' · ') || 'Check store listing'}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {filtered.length > 0 && (
        <div className={compact ? 'space-y-1.5' : 'grid gap-2 sm:grid-cols-2'}>
          {filtered.map((p) => {
            const isSelected = selectedIds.includes(p.id);
            return (
              <div
                key={p.id}
                className={`flex flex-col gap-1.5 rounded-lg border p-2.5 transition ${
                  isSelected
                    ? 'border-violet-400/50 bg-violet-500/10'
                    : 'border-white/[0.08] bg-white/[0.025] hover:border-violet-400/35'
                }`}
              >
                <div className="flex items-start gap-2.5">
                  {p.imageUrl && isSafeHttpUrl(p.imageUrl) ? (
                    <img
                      src={p.imageUrl}
                      alt={p.title}
                      className="h-14 w-14 shrink-0 rounded-md border border-white/10 object-cover"
                    />
                  ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-white/[0.08] bg-white/[0.03] text-[#7E7A90]">
                      <ShoppingBag className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate rounded bg-white/[0.07] px-1.5 py-0.5 text-[10px] font-medium text-[#D8D4E6]">
                        {p.retailer}
                      </span>
                      {!compact && (
                        <button
                          type="button"
                          onClick={() => toggleSelect(p.id)}
                          className={`text-[10px] font-medium transition ${
                            isSelected ? 'text-violet-300' : 'text-[#8E8A9E] hover:text-[#ECE9F5]'
                          }`}
                        >
                          {isSelected ? 'Selected ✓' : 'Compare'}
                        </button>
                      )}
                    </div>
                    <a
                      href={p.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="line-clamp-2 block text-[12px] font-medium leading-snug text-[#ECE9F5] hover:text-violet-200"
                    >
                      {p.title}
                    </a>
                    {p.brand && (
                      <div className="text-[10px] text-[#9B97AD]">Brand: {p.brand}</div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                  <span className={p.priceInr !== null ? 'font-semibold text-emerald-300' : 'text-[#9B97AD]'}>
                    {p.priceDisplay}
                  </span>
                  {p.rating !== null && p.rating !== undefined && (
                    <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-300">
                      <Star className="h-3 w-3 fill-amber-300" />
                      {p.rating}
                      {p.reviewCount ? ` (${p.reviewCount.toLocaleString('en-IN')})` : ''}
                    </span>
                  )}
                </div>

                {(p.material || p.style || p.color) && (
                  <div className="flex flex-wrap gap-1 text-[10px] text-[#B9B3CC]">
                    {[p.material, p.style, p.color].filter(Boolean).map((tag) => (
                      <span key={tag} className="rounded bg-white/[0.05] px-1.5 py-0.5">
                        {tag}
                      </span>
                    ))}
                  </div>
                )}

                {!compact && p.snippet && (
                  <p className="line-clamp-2 text-[11px] leading-snug text-[#9B97AD]">{p.snippet}</p>
                )}

                <a
                  href={p.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-auto inline-flex items-center gap-1 self-start text-[11px] font-medium text-violet-300 hover:text-violet-200"
                >
                  <span>Open on {p.retailer}</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            );
          })}
        </div>
      )}

      {data.retailerLinks.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-white/[0.07] bg-white/[0.02] p-2.5">
          <div className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#9B97AD]">
            Direct Verified Store Search Links
          </div>
          <div className="flex flex-wrap gap-1.5">
            {data.retailerLinks
              .filter((l) => isSafeHttpUrl(l.url))
              .map((link) => (
                <a
                  key={link.id}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded-md border border-white/[0.1] bg-white/[0.03] px-2.5 py-1 text-[11px] font-medium text-[#ECE9F5] transition hover:border-violet-400/40 hover:bg-violet-500/10"
                >
                  <span>{link.name}</span>
                  <ExternalLink className="h-3 w-3 text-[#8E8A9E]" />
                </a>
              ))}
          </div>
          <p className="text-[10.5px] leading-snug text-[#9B97AD]">{data.honestyNote}</p>
        </div>
      )}
    </div>
  );
};

const NewsCardsSection: React.FC<{
  data: NonNullable<ChatRichResult['news']>;
  compact?: boolean;
}> = ({ data, compact }) => {
  const [catFilter, setCatFilter] = useState<string>('all');
  const safeItems = useMemo(
    () => data.items.filter((i) => isSafeHttpUrl(i.url)),
    [data.items],
  );
  const visible = useMemo(
    () => (catFilter === 'all' ? safeItems : safeItems.filter((i) => i.category === catFilter)),
    [safeItems, catFilter],
  );

  if (safeItems.length === 0) return null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#B9B3CC]">
          <Newspaper className="h-3.5 w-3.5 text-violet-400" />
          <span>{data.label} ({visible.length})</span>
        </div>
        {data.categories.length > 1 && (
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => setCatFilter('all')}
              className={`rounded px-2 py-0.5 text-[10px] font-medium transition ${
                catFilter === 'all'
                  ? 'bg-violet-500/25 text-violet-200'
                  : 'bg-white/[0.04] text-[#9B97AD] hover:text-[#ECE9F5]'
              }`}
            >
              All
            </button>
            {data.categories.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => setCatFilter(c.id)}
                className={`rounded px-2 py-0.5 text-[10px] font-medium transition ${
                  catFilter === c.id
                    ? 'bg-violet-500/25 text-violet-200'
                    : 'bg-white/[0.04] text-[#9B97AD] hover:text-[#ECE9F5]'
                }`}
              >
                {c.label} ({c.count})
              </button>
            ))}
          </div>
        )}
      </div>

      <div className={compact ? 'space-y-1.5' : 'grid gap-2 sm:grid-cols-2'}>
        {visible.map((item) => {
          const dt = formatDateLabel(item.publishedAt);
          return (
            <a
              key={item.id}
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="group flex flex-col gap-1 rounded-lg border border-white/[0.08] bg-white/[0.025] px-3 py-2 transition hover:border-violet-400/35 hover:bg-violet-500/[0.06]"
            >
              <div className="flex items-start justify-between gap-2">
                <span className="text-[10px] font-medium text-violet-300">{item.categoryLabel}</span>
                <ExternalLink className="h-3 w-3 shrink-0 text-[#7E7A90] group-hover:text-violet-300" />
              </div>
              <div className={`line-clamp-2 font-medium leading-snug text-[#ECE9F5] group-hover:text-violet-200 ${compact ? 'text-[11px]' : 'text-[12.5px]'}`}>
                {item.title}
              </div>
              <div className="flex flex-wrap items-center gap-x-1.5 text-[10px] text-[#9B97AD]">
                <span className="font-medium text-[#C8C2D8]">{item.publisher}</span>
                {dt && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{dt}</span>
                  </>
                )}
                {item.recency === 'recent' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-emerald-400">Recent</span>
                  </>
                )}
                {item.recency === 'older' && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-[#8E8A9E]">Older</span>
                  </>
                )}
              </div>
              {!compact && item.summary && (
                <p className="line-clamp-2 text-[11px] leading-snug text-[#9B97AD]">{item.summary}</p>
              )}
            </a>
          );
        })}
      </div>
    </div>
  );
};

const AcademicCardsSection: React.FC<{
  data: NonNullable<ChatRichResult['academic']>;
  compact?: boolean;
  onFollowUpPrompt?: (prompt: string) => void;
}> = ({ data, compact, onFollowUpPrompt }) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const safePapers = useMemo(
    () => data.papers.filter((p) => isSafeHttpUrl(p.url)),
    [data.papers],
  );
  if (safePapers.length === 0) return null;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#B9B3CC]">
        <span className="inline-flex items-center gap-1.5">
          <BookOpen className="h-3.5 w-3.5 text-violet-400" />
          <span>
            Scholarly Papers ({safePapers.length})
            {data.yearFrom || data.yearTo ? ` · ${data.yearFrom ?? ''}–${data.yearTo ?? ''}` : ''}
          </span>
        </span>
        <span className="font-normal normal-case tracking-normal text-[#9B97AD]">
          {data.peerReviewedCount} peer-reviewed · {data.reviewCount} reviews · {data.preprintCount} preprints
        </span>
      </div>

      <div className="space-y-2">
        {safePapers.map((paper, idx) => {
          const badge = publicationBadge(paper);
          const expanded = expandedId === paper.id;
          return (
            <div
              key={paper.id}
              className="rounded-lg border border-white/[0.08] bg-white/[0.025] px-3 py-2.5"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${badge.className}`}>
                      {badge.label}
                    </span>
                    {paper.openAccess && (
                      <span className="rounded border border-emerald-400/20 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] text-emerald-300">
                        Open Access
                      </span>
                    )}
                    {paper.citationCount !== null && (
                      <span className="text-[10px] text-[#9B97AD]">
                        {paper.citationCount.toLocaleString()} citations
                      </span>
                    )}
                  </div>
                  <a
                    href={paper.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`block font-medium leading-snug text-[#ECE9F5] hover:text-violet-200 ${
                      compact ? 'text-[11.5px]' : 'text-[12.5px]'
                    }`}
                  >
                    [{idx + 1}] {paper.title}
                  </a>
                  <div className="text-[10.5px] text-[#9B97AD]">
                    {paper.authors.length > 0 ? paper.authors.slice(0, 4).join(', ') + (paper.authors.length > 4 ? ' et al.' : '') : 'Authors not listed'}
                    {' · '}
                    <span className="text-[#C8C2D8]">{paper.venue}</span>
                    {paper.year ? ` (${paper.year})` : ''}
                  </div>
                </div>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[#7E7A90]" />
              </div>

              {paper.abstract && (
                <div className="mt-1.5">
                  <p className={`text-[11px] leading-relaxed text-[#A8A3BA] ${expanded ? '' : 'line-clamp-2'}`}>
                    {paper.abstract}
                  </p>
                  {paper.abstract.length > 160 && (
                    <button
                      type="button"
                      onClick={() => setExpandedId(expanded ? null : paper.id)}
                      className="mt-0.5 inline-flex items-center gap-0.5 text-[10.5px] font-medium text-violet-300 hover:text-violet-200"
                    >
                      <span>{expanded ? 'Show less' : 'Read abstract'}</span>
                      {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                    </button>
                  )}
                </div>
              )}

              <div className="mt-2 flex flex-wrap items-center gap-2 text-[10.5px]">
                <a
                  href={paper.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-violet-300 hover:text-violet-200"
                >
                  <span>{paper.doi ? `DOI: ${paper.doi}` : 'Original paper'}</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
                {paper.pdfUrl && isSafeHttpUrl(paper.pdfUrl) && (
                  <a
                    href={paper.pdfUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200"
                  >
                    <FileText className="h-3 w-3" />
                    <span>PDF</span>
                  </a>
                )}
                {!compact && onFollowUpPrompt && (
                  <button
                    type="button"
                    onClick={() => onFollowUpPrompt(`Explain paper ${idx + 1}`)}
                    className="ml-auto rounded border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10.5px] text-[#D8D4E6] transition hover:border-violet-400/40 hover:text-violet-200"
                  >
                    Explain paper
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {data.discoveryLinks.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10.5px]">
          <span className="text-[#8E8A9E]">More indexes:</span>
          {data.discoveryLinks
            .filter((l) => isSafeHttpUrl(l.url))
            .map((l) => (
              <a
                key={l.id}
                href={l.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded border border-white/[0.08] bg-white/[0.02] px-2 py-0.5 text-[#CFCBD9] hover:border-violet-400/35 hover:text-violet-200"
              >
                <span>{l.name}</span>
                <ExternalLink className="h-2.5 w-2.5" />
              </a>
            ))}
        </div>
      )}
    </div>
  );
};

export const RichResultCards: React.FC<RichResultCardsProps> = ({
  richResult,
  compact = false,
  onFollowUpPrompt,
}) => {
  const [showResearchMeta, setShowResearchMeta] = useState(false);

  if (!richResult) return null;

  return (
    <div className={compact ? 'mt-2 space-y-2' : 'mt-3 space-y-3'}>
      {richResult.deepResearch && (
        <div className="rounded-lg border border-violet-400/20 bg-violet-500/[0.045] px-3 py-2 text-[11px]">
          <button
            type="button"
            onClick={() => setShowResearchMeta((v) => !v)}
            className="flex w-full items-center justify-between gap-2 text-left"
          >
            <span className="inline-flex items-center gap-1.5 font-medium text-violet-200">
              <Sparkles className="h-3.5 w-3.5 text-violet-400" />
              <span>
                {richResult.modeLabel || 'Deep Research'} · {richResult.deepResearch.sourceCount} sources ·{' '}
                {richResult.deepResearch.uniqueDomains} domains · Confidence: {richResult.deepResearch.confidence}
              </span>
            </span>
            {showResearchMeta ? (
              <ChevronUp className="h-3.5 w-3.5 text-violet-300" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 text-violet-300" />
            )}
          </button>
          {showResearchMeta && (
            <div className="mt-2 space-y-1.5 border-t border-white/[0.06] pt-2 text-[#CFCBD9]">
              {richResult.deepResearch.subtopics.length > 0 && (
                <div>
                  <span className="font-semibold text-[#ECE9F5]">Subtopics: </span>
                  {richResult.deepResearch.subtopics.join(' · ')}
                </div>
              )}
              {richResult.deepResearch.limitations.length > 0 && (
                <div className="flex items-start gap-1.5 text-amber-200">
                  <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
                  <span>{richResult.deepResearch.limitations.join(' ')}</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {richResult.comparison && (
        <div className="overflow-x-auto rounded-lg border border-white/[0.08] bg-white/[0.02]">
          <div className="border-b border-white/[0.06] px-3 py-1.5 text-[11px] font-semibold text-[#ECE9F5]">
            {richResult.comparison.title}
          </div>
          <table className="w-full min-w-[360px] border-collapse text-left text-[11.5px]">
            <thead className="border-b border-white/[0.07] bg-white/[0.02]">
              <tr>
                <th className="px-3 py-2 font-semibold text-[#9B97AD]">Aspect</th>
                {richResult.comparison.columns.map((col, idx) => (
                  <th key={idx} className="px-3 py-2 font-semibold text-[#ECE9F5]">{col}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-[#D8D8E0]">
              {richResult.comparison.rows.map((r, ri) => (
                <tr key={ri}>
                  <td className="px-3 py-1.5 font-medium text-[#9B97AD]">{r.aspect}</td>
                  {r.values.map((v, vi) => (
                    <td key={vi} className="px-3 py-1.5">{v}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
          {richResult.comparison.recommendation && (
            <div className="border-t border-white/[0.06] px-3 py-2 text-[11px] text-[#B9B3CC]">
              {richResult.comparison.recommendation}
            </div>
          )}
        </div>
      )}

      {richResult.paperDetail && (
        <div className="space-y-1.5 rounded-lg border border-violet-400/25 bg-violet-500/[0.04] px-3 py-2.5 text-[11.5px] text-[#D8D8E0]">
          <div className="font-semibold text-[#F4F4F7]">{richResult.paperDetail.title}</div>
          <div className="text-[10.5px] text-[#9B97AD]">
            {richResult.paperDetail.venue}{richResult.paperDetail.year ? ` (${richResult.paperDetail.year})` : ''} ·{' '}
            {richResult.paperDetail.peerReviewed ? 'Peer-reviewed' : richResult.paperDetail.publicationType}
          </div>
          <div className="rounded bg-amber-950/30 px-2 py-1 text-[10.5px] text-amber-200">
            {richResult.paperDetail.accessNote}
          </div>
          <div><strong className="text-[#ECE9F5]">Research question:</strong> {richResult.paperDetail.researchQuestion}</div>
          <div><strong className="text-[#ECE9F5]">Methodology:</strong> {richResult.paperDetail.methodology}</div>
          {richResult.paperDetail.keyFindings.length > 0 && (
            <div>
              <strong className="text-[#ECE9F5]">Key findings:</strong>
              <ul className="mt-0.5 list-disc pl-4">
                {richResult.paperDetail.keyFindings.map((f, i) => <li key={i}>{f}</li>)}
              </ul>
            </div>
          )}
          {richResult.paperDetail.limitations.length > 0 && (
            <div>
              <strong className="text-[#ECE9F5]">Limitations:</strong>
              <ul className="mt-0.5 list-disc pl-4">
                {richResult.paperDetail.limitations.map((l, i) => <li key={i}>{l}</li>)}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap gap-3 pt-1 text-[11px]">
            {isSafeHttpUrl(richResult.paperDetail.url) && (
              <a
                href={richResult.paperDetail.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-violet-300 hover:text-violet-200"
              >
                <span>Original Paper</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
            {isSafeHttpUrl(richResult.paperDetail.pdfUrl) && (
              <a
                href={richResult.paperDetail.pdfUrl!}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-medium text-emerald-300 hover:text-emerald-200"
              >
                <FileText className="h-3 w-3" />
                <span>PDF</span>
              </a>
            )}
          </div>
        </div>
      )}

      {richResult.shopping && (
        <ShoppingCardsSection data={richResult.shopping} compact={compact} />
      )}
      {richResult.news && (
        <NewsCardsSection data={richResult.news} compact={compact} />
      )}
      {richResult.academic && (
        <AcademicCardsSection
          data={richResult.academic}
          compact={compact}
          onFollowUpPrompt={onFollowUpPrompt}
        />
      )}
    </div>
  );
};
