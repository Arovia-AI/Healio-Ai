'use client';

import React, { useMemo, useState } from 'react';
import { Search, ExternalLink, X, SlidersHorizontal } from 'lucide-react';
import {
  BAIDYANATH_CATEGORIES,
  BAIDYANATH_TOP_50_CATALOG,
  BaidyanathCategoryId,
} from '@/lib/ecommerce/catalog/baidyanathCatalog';
import { BaidyanathProductCard } from '@/components/ecommerce/BaidyanathProductCard';

type SortKey = 'default' | 'price_asc' | 'price_desc' | 'name';

const SORT_OPTIONS: { value: SortKey; label: string }[] = [
  { value: 'default', label: 'Category Order' },
  { value: 'price_asc', label: 'Price: Low to High' },
  { value: 'price_desc', label: 'Price: High to Low' },
  { value: 'name', label: 'Name: A–Z' },
];

export default function StorefrontPage() {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState<BaidyanathCategoryId>('ALL');
  const [sortKey, setSortKey] = useState<SortKey>('default');
  const [showSortMenu, setShowSortMenu] = useState(false);

  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: BAIDYANATH_TOP_50_CATALOG.length };
    for (const item of BAIDYANATH_TOP_50_CATALOG) {
      counts[item.categoryId] = (counts[item.categoryId] ?? 0) + 1;
    }
    return counts;
  }, []);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    let list = BAIDYANATH_TOP_50_CATALOG.filter((product) => {
      const matchesCategory =
        activeCategory === 'ALL' || product.categoryId === activeCategory;

      const matchesSearch =
        !q ||
        product.name.toLowerCase().includes(q) ||
        product.sku.toLowerCase().includes(q) ||
        product.ingredients.toLowerCase().includes(q) ||
        product.usesAndBenefits.toLowerCase().includes(q) ||
        product.tags.some((t) => t.toLowerCase().includes(q));

      return matchesCategory && matchesSearch;
    });

    switch (sortKey) {
      case 'price_asc':
        list = [...list].sort((a, b) => a.priceInINR - b.priceInINR);
        break;
      case 'price_desc':
        list = [...list].sort((a, b) => b.priceInINR - a.priceInINR);
        break;
      case 'name':
        list = [...list].sort((a, b) => a.name.localeCompare(b.name));
        break;
    }
    return list;
  }, [searchQuery, activeCategory, sortKey]);

  const groupedSections = useMemo(() => {
    return BAIDYANATH_CATEGORIES.filter((cat) => cat.id !== 'ALL')
      .map((category) => ({
        category,
        items: filteredProducts.filter((p) => p.categoryId === category.id),
      }))
      .filter((section) => section.items.length > 0);
  }, [filteredProducts]);

  const showGroupedView = activeCategory === 'ALL' && sortKey === 'default' && !searchQuery.trim();
  const activeSortLabel = SORT_OPTIONS.find((o) => o.value === sortKey)?.label ?? 'Category Order';

  return (
    <div className="min-h-screen pb-16 bg-[#F7F6F2]">
      {/* ── Editorial Store Header ───────────────────────────────────── */}
      <header className="mb-6 pb-6 border-b border-[#E5E2DA]">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#0F6E56]">
              Baidyanath Jhansi · Official Store Links
            </p>
            <h1
              style={{ fontFamily: 'var(--font-dm-serif), serif', fontWeight: 400 }}
              className="text-3xl text-[#1A1A2E] mt-1 tracking-tight"
            >
              Ayurvedic Pharmacy Store
            </h1>
            <p className="text-sm text-[#6B6B6B] mt-1 max-w-2xl">
              Browse Baidyanath formulations by health category with current MRP pricing. Selecting
              any item opens its official product page on baidyanath.co.in.
            </p>
          </div>

          <a
            href="https://baidyanath.co.in/"
            target="_blank"
            rel="noopener noreferrer"
            className="self-start md:self-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-white border border-[#DAD7CF] text-[#1A1A2E] hover:border-[#0F6E56] hover:text-[#0F6E56] transition-colors"
          >
            <span>baidyanath.co.in</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>

        {/* Search & Sort Controls */}
        <div className="mt-5 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-[#9CA3AF]" />
            <input
              type="text"
              placeholder="Search formulations, herbs, or uses…"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-9 py-2 text-sm rounded-lg bg-white border border-[#DAD7CF] text-[#1A1A2E] placeholder:text-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#0F6E56]/20 focus:border-[#0F6E56] transition"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                aria-label="Clear search"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="relative self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setShowSortMenu((prev) => !prev)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium text-[#1A1A2E] bg-white border border-[#DAD7CF] hover:border-[#0F6E56] transition"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#6B6B6B]" />
              <span>{activeSortLabel}</span>
            </button>
            {showSortMenu && (
              <div className="absolute right-0 top-10 z-20 w-44 bg-white rounded-xl shadow-lg border border-[#E5E2DA] overflow-hidden">
                {SORT_OPTIONS.map((opt) => (
                  <button
                    type="button"
                    key={opt.value}
                    onClick={() => {
                      setSortKey(opt.value);
                      setShowSortMenu(false);
                    }}
                    className={`w-full text-left px-3.5 py-2 text-xs transition hover:bg-[#F7F6F2] ${
                      sortKey === opt.value
                        ? 'text-[#0F6E56] font-semibold bg-[#EAF4EF]'
                        : 'text-[#1A1A2E]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div className="mt-4 flex flex-wrap gap-2">
          {BAIDYANATH_CATEGORIES.map((category) => {
            const isActive = activeCategory === category.id;
            const count = categoryCounts[category.id] ?? 0;

            return (
              <button
                type="button"
                key={category.id}
                onClick={() => setActiveCategory(category.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                  isActive
                    ? 'bg-[#1A1A2E] text-white border-[#1A1A2E]'
                    : 'bg-white text-[#4A4A5A] border-[#DAD7CF] hover:border-[#1A1A2E]/40 hover:text-[#1A1A2E]'
                }`}
              >
                <span>{category.label}</span>
                <span
                  className={`text-[11px] ${
                    isActive ? 'text-white/75' : 'text-[#8C8C98]'
                  }`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      {/* ── Product Listing ──────────────────────────────────────────── */}
      {filteredProducts.length === 0 ? (
        <div className="py-16 text-center bg-white rounded-xl border border-[#E5E2DA]">
          <p className="text-sm font-medium text-[#1A1A2E]">No formulations matched your search.</p>
          <p className="text-xs text-[#6B6B6B] mt-1">
            Try searching another herb or clear the active filter.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              setActiveCategory('ALL');
            }}
            className="mt-4 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#1A1A2E] hover:bg-[#0F6E56] transition-colors"
          >
            Reset Filters
          </button>
        </div>
      ) : showGroupedView ? (
        <div className="space-y-10">
          {groupedSections.map(({ category, items }) => (
            <section key={category.id} className="space-y-4">
              <div className="flex items-baseline justify-between gap-2 pb-2 border-b border-[#E5E2DA]">
                <div>
                  <h2 className="text-lg font-semibold text-[#1A1A2E]">{category.label}</h2>
                  <p className="text-xs text-[#6B6B6B]">{category.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveCategory(category.id)}
                  className="text-xs font-medium text-[#0F6E56] hover:underline shrink-0"
                >
                  View all ({items.length})
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {items.map((product) => (
                  <BaidyanathProductCard key={product.id} product={product} />
                ))}
              </div>
            </section>
          ))}
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-xs text-[#6B6B6B]">
            Showing {filteredProducts.length} product{filteredProducts.length !== 1 ? 's' : ''}
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredProducts.map((product) => (
              <BaidyanathProductCard key={product.id} product={product} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
