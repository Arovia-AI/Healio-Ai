import { describe, expect, it } from 'vitest';
import {
  BAIDYANATH_CATEGORIES,
  BAIDYANATH_TOP_50_CATALOG,
} from '../catalog/baidyanathCatalog';

describe('Baidyanath Top 50 Store Catalog', () => {
  it('contains exactly 50 unique in-stock flagship products', () => {
    expect(BAIDYANATH_TOP_50_CATALOG).toHaveLength(50);

    const ids = new Set(BAIDYANATH_TOP_50_CATALOG.map((p) => p.id));
    const names = new Set(BAIDYANATH_TOP_50_CATALOG.map((p) => p.name.toLowerCase()));
    const urls = new Set(BAIDYANATH_TOP_50_CATALOG.map((p) => p.productUrl));

    expect(ids.size).toBe(50);
    expect(names.size).toBe(50);
    expect(urls.size).toBe(50);
  });

  it('has valid pricing, SKU, official baidyanath.co.in links, and formulation metadata', () => {
    for (const product of BAIDYANATH_TOP_50_CATALOG) {
      expect(product.availability).toBe('InStock');
      expect(product.currency).toBe('INR');
      expect(product.priceInINR).toBeGreaterThan(0);
      expect(product.sku.trim().length).toBeGreaterThan(0);
      expect(product.productUrl.startsWith('https://baidyanath.co.in/products/')).toBe(true);
      expect(product.ingredients.trim().length).toBeGreaterThan(0);
      expect(product.usesAndBenefits.trim().length).toBeGreaterThan(0);
      expect(product.dosage.trim().length).toBeGreaterThan(0);
    }
  });

  it('populates every defined store category', () => {
    const nonAllCategories = BAIDYANATH_CATEGORIES.filter((c) => c.id !== 'ALL');
    const validIds = new Set(nonAllCategories.map((c) => c.id));

    for (const product of BAIDYANATH_TOP_50_CATALOG) {
      expect(validIds.has(product.categoryId)).toBe(true);
    }

    for (const category of nonAllCategories) {
      const count = BAIDYANATH_TOP_50_CATALOG.filter((p) => p.categoryId === category.id).length;
      expect(count).toBeGreaterThan(0);
    }
  });
});
