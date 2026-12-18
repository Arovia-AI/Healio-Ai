'use client';

import React, { useState } from 'react';
import { ExternalLink, ChevronDown, ChevronUp } from 'lucide-react';
import {
  BAIDYANATH_CATEGORIES,
  BaidyanathProduct,
} from '@/lib/ecommerce/catalog/baidyanathCatalog';

interface BaidyanathProductCardProps {
  product: BaidyanathProduct;
}

export const BaidyanathProductCard: React.FC<BaidyanathProductCardProps> = ({ product }) => {
  const [showDetails, setShowDetails] = useState(false);
  const [imgError, setImgError] = useState(false);

  const category = BAIDYANATH_CATEGORIES.find((c) => c.id === product.categoryId);
  const formattedPrice = product.priceInINR.toLocaleString('en-IN');

  return (
    <article className="flex flex-col rounded-xl bg-white border border-[#E5E2DA] hover:border-[#C9C4B8] transition-colors overflow-hidden">
      {product.imageUrl && !imgError && (
        <a
          href={product.productUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="block w-full aspect-[4/3] bg-[#FAF9F6] border-b border-[#EFECE6] p-4"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={product.imageUrl}
            alt={product.name}
            loading="lazy"
            onError={() => setImgError(true)}
            className="w-full h-full object-contain"
          />
        </a>
      )}

      <div className="p-5 flex-1 flex flex-col">
        <div className="flex items-center justify-between gap-2 text-[11px] text-[#6B6B6B]">
          <span className="font-medium truncate">
            {category?.label ?? 'Ayurvedic Formulation'}
          </span>
          <span className="shrink-0">{product.form}</span>
        </div>

        <a
          href={product.productUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-2 font-semibold text-base text-[#1A1A2E] leading-snug hover:text-[#0F6E56] transition-colors"
        >
          {product.name}
        </a>

        <p className="text-xs text-[#6B6B6B] mt-0.5">Pack of {product.packSize}</p>

        <p className="text-xs text-slate-600 mt-3 leading-relaxed line-clamp-2">
          {product.usesAndBenefits}
        </p>

        <button
          type="button"
          onClick={() => setShowDetails((prev) => !prev)}
          className="mt-3 self-start inline-flex items-center gap-1 text-xs font-medium text-[#0F6E56] hover:underline"
        >
          <span>{showDetails ? 'Hide ingredients & dosage' : 'Ingredients & dosage'}</span>
          {showDetails ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>

        {showDetails && (
          <div className="mt-2.5 p-3 rounded-lg bg-[#F7F6F2] border border-[#E5E2DA] text-xs space-y-1.5 text-slate-700">
            <p>
              <span className="font-semibold text-[#1A1A2E]">Ingredients: </span>
              {product.ingredients}
            </p>
            <p>
              <span className="font-semibold text-[#1A1A2E]">Dosage: </span>
              {product.dosage}
            </p>
          </div>
        )}

        <div className="mt-auto pt-4 border-t border-[#F0EDE6] flex items-center justify-between gap-3">
          <div>
            <span className="text-lg font-bold text-[#1A1A2E]">₹{formattedPrice}</span>
            <span className="block text-[11px] text-[#6B6B6B]">MRP · In Stock</span>
          </div>

          <a
            href={product.productUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#1A1A2E] hover:bg-[#0F6E56] text-white transition-colors"
          >
            <span>Buy on Baidyanath</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>
    </article>
  );
};
