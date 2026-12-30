'use client';
import { useState, useEffect } from 'react';
import { collection, getDocs, doc, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import type { Product } from '@/types';
import { IconBook2, IconDownload, IconCheck, IconChevronDown, IconChevronRight } from '@tabler/icons-react';
import type { FirmInfo } from '@/lib/offerPdf';
import { useRates } from '@/hooks/useRates';
import { useAuth } from '@/hooks/useAuth';

type Currency = 'TRY' | 'USD' | 'EUR';
type PriceMode = 'list' | 'discountQty' | 'cost';
const DISCOUNT_QTY_OPTIONS = [50, 100, 200, 500, 1000];

const DISCOUNTS = [
  { qty: 1000, rate: 55 }, { qty: 500, rate: 50 }, { qty: 200, rate: 40 },
  { qty: 100, rate: 35 }, { qty: 50, rate: 30 }, { qty: 40, rate: 25 },
  { qty: 30, rate: 22 }, { qty: 20, rate: 18 }, { qty: 10, rate: 15 },
];

function getDiscount(qty: number): number {
  return DISCOUNTS.find(d => qty >= d.qty)?.rate ?? 0;
}

interface Settings {
  firmName?: string; firmAddress?: string; firmPhone?: string;
  firmEmail?: string; firmTerms?: string; firmBank?: string;
  firmInvoice?: string; logoUrl?: string;
}

function esc(s: string) {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function generateCatalogHtml(
  selectedCats: string[],
  productsByCat: Record<string, Product[]>,
  firm: FirmInfo,
  showPrice: boolean,
  showCode: boolean,
  currency: Currency,
  priceMode: PriceMode,
  discountQty: number,
  rates: { USD: number; EUR: number },
  photoCache: Record<string, string> = {},
  ozelQty: number = 200,
): string {
  const currSymbol = currency === 'TRY' ? '₺' : currency === 'USD' ? '$' : '€';
  const rate = currency === 'TRY' ? 1 : rates[currency];
  const discRate = getDiscount(discountQty);
  const ozelMargin = ozelQty >= 500 ? 1.10 : ozelQty >= 200 ? 1.20 : 1.25;

  function getBasePrice(p: Product): number {
    if (priceMode === 'cost') {
      const costTRY = (p.costUsd && p.costUsd > 0) ? p.costUsd * rates.USD : (p.cost || 0);
      return costTRY * ozelMargin;
    }
    return p.list || 0;
  }

  function getEffectivePrice(p: Product): number {
    const base = getBasePrice(p);
    if (priceMode === 'discountQty') return base * (1 - discRate / 100);
    return base;
  }

  function fmtPrice(p: Product): string {
    const listTry = p.list || 0;
    const effTry = getEffectivePrice(p);
    const eff = effTry / rate;
    const discAmt = (listTry - effTry) / rate;

    if (priceMode === 'discountQty') {
      const list = listTry / rate;
      return `
        <div style="font-size:9.5px;color:#9ca3af;text-decoration:line-through;white-space:nowrap;">${currSymbol}${list.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        <div style="font-size:11px;font-weight:800;color:#E85D04;white-space:nowrap;">${currSymbol}${eff.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span style="font-size:9px;background:#dcfce7;color:#16a34a;padding:1px 5px;border-radius:4px;font-weight:700;">-%${discRate}</span></div>
        <div style="font-size:9px;color:#6b7280;white-space:nowrap;">${discountQty} ad. toplam: ${currSymbol}${(eff * discountQty).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
        <div style="font-size:9px;color:#16a34a;white-space:nowrap;">Tasarruf: ${currSymbol}${(discAmt * discountQty).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>
      `;
    }
    if (priceMode === 'cost') {
      return `<div style="font-size:11px;font-weight:800;color:#7c3aed;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${currSymbol}${eff.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} <span style="font-size:9px;color:#9ca3af;">(×${ozelMargin.toFixed(2).replace('.', ',')})</span></div>`;
    }
    return `<div style="font-size:11px;font-weight:800;color:#E85D04;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${currSymbol}${eff.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</div>`;
  }

  const logoHtml = firm.logoDataUrl
    ? `<img src="${firm.logoDataUrl}" alt="${esc(firm.name)}" style="height:48px;object-fit:contain;">`
    : `<div style="font-size:22px;font-weight:900;color:#E85D04;letter-spacing:-1px;">${esc(firm.name)}</div>`;

  const PRODUCTS_PER_PAGE = 12;

  let globalPageNum = 0;
  const categoryPages = selectedCats.flatMap((cat) => {
    const prods = productsByCat[cat] || [];
    const chunks: Product[][] = [];
    for (let i = 0; i < Math.max(prods.length, 1); i += PRODUCTS_PER_PAGE) {
      chunks.push(prods.slice(i, i + PRODUCTS_PER_PAGE));
    }

    return chunks.map((chunk, chunkIdx) => {
      globalPageNum++;
      const pageNum = globalPageNum;
      const isFirstChunk = chunkIdx === 0;

      const productCards = chunk.map(p => `
        <div style="background:#fff;border-radius:6px;border:1px solid #e5e7eb;overflow:hidden;display:flex;flex-direction:column;height:100%;">
          <div style="flex-shrink:0;height:135px;background:#fafafa;display:flex;align-items:center;justify-content:center;padding:6px;border-bottom:1px solid #efefef;position:relative;">
            ${p.photo
              ? `<img src="${esc(photoCache[p.photo] || p.photo)}" alt="${esc(p.name)}" style="max-width:100%;max-height:123px;object-fit:contain;display:block;">`
              : `<svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#d1d5db" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>`
            }
            ${showCode && p.code ? `<div style="position:absolute;top:5px;right:5px;font-size:8px;color:#9ca3af;font-family:monospace;background:rgba(255,255,255,.9);padding:1px 5px;border-radius:4px;border:1px solid #e5e7eb;max-width:76px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(p.code)}</div>` : ''}
          </div>
          <div style="flex:1;min-height:0;padding:7px 9px;display:flex;flex-direction:column;justify-content:space-between;background:#fff;">
            <div style="min-height:2.7em;overflow:hidden;">
              <div style="font-size:10.5px;font-weight:700;color:#111;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;">${esc(p.name)}</div>
            </div>
            ${showPrice && getBasePrice(p) > 0 ? `<div style="margin-top:4px;">${fmtPrice(p)}</div>` : ''}
          </div>
        </div>
      `).join('');

      return `
        <div class="page cat-page">
          <div style="height:68px;flex-shrink:0;padding:0 36px;border-bottom:3px solid #E85D04;display:flex;align-items:center;justify-content:space-between;box-sizing:border-box;">
            <div>
              <div style="font-size:9px;font-weight:700;color:#E85D04;text-transform:uppercase;letter-spacing:2px;margin-bottom:3px;">Ürün Kataloğu${priceMode === 'discountQty' ? ` · ${discountQty} Adet Fiyatı` : priceMode === 'cost' ? ' · Özel Fiyat' : ''}</div>
              <div style="font-size:17px;font-weight:900;color:#111;line-height:1;">${esc(cat)}${chunks.length > 1 ? ` <span style="font-size:11px;font-weight:500;color:#9ca3af;">(${chunkIdx+1}/${chunks.length})</span>` : ''}</div>
            </div>
            <div style="display:flex;align-items:center;gap:12px;">
              ${isFirstChunk ? `<span style="font-size:10px;color:#9ca3af;">${prods.length} ürün</span>` : ''}
              ${logoHtml}
            </div>
          </div>
          <div style="padding:10px 36px 48px;box-sizing:border-box;">
            <div style="display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(4,minmax(0,1fr));gap:8px;height:calc(277mm - 126px);">
              ${productCards}
            </div>
          </div>
          <div style="position:absolute;bottom:0;left:0;right:0;height:40px;padding:0 36px;border-top:1px solid #e5e7eb;display:flex;justify-content:space-between;align-items:center;background:#fff;">
            <div style="font-size:10px;color:#c0bdb8;letter-spacing:.3px;">${esc(firm.name)}${firm.phone ? ' · ' + esc(firm.phone) : ''}</div>
            <div style="display:flex;align-items:center;gap:8px;">
              <div style="font-size:10px;color:#c0bdb8;letter-spacing:.3px;">${esc(cat)}</div>
              <div style="width:1px;height:12px;background:#e5e7eb;"></div>
              <div style="font-size:11px;font-weight:700;color:#E85D04;">${pageNum}</div>
            </div>
          </div>
        </div>
      `;
    });
  }).join('');

  return `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=794, initial-scale=1.0">
<title>Katalog — ${esc(firm.name)}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { background: #fff; color: #111; width: 794px; }
  @page { size: A4 portrait; margin: 10mm 12mm; }
  .page {
    width: 100%;
    font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    page-break-after: always;
    break-after: page;
    page-break-inside: avoid;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .cover-page {
    position: relative;
    height: 277mm;
    overflow: hidden;
  }
  .cat-page {
    position: relative;
    height: 277mm;
    overflow: hidden;
    display: flex;
    flex-direction: column;
  }
  @media print {
    html, body { width: 794px; }
    body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .cover-page { height: 100vh; }
    .cat-page { height: 100vh; }
  }
</style>
</head>
<body>

<div class="page cover-page">
  <div style="position:absolute;inset:0;z-index:0;opacity:.22;display:grid;grid-template-columns:repeat(10,1fr);align-content:start;gap:0;">
    ${(() => {
      const icons = [
        `<svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#E85D04" stroke-width="1.4"><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>`,
        `<svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#E85D04" stroke-width="1.4"><path d="M17 8H7L4.5 18a2 2 0 0 0 2 2.5h11a2 2 0 0 0 2-2.5L17 8Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/></svg>`,
        `<svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#E85D04" stroke-width="1.4"><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-2V5a5 5 0 0 0-10 0v1H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2z"/><path d="M12 2v4"/><path d="M8 14h8"/></svg>`,
        `<svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#E85D04" stroke-width="1.4"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><line x1="12" y1="12" x2="12" y2="16"/><line x1="10" y1="14" x2="14" y2="14"/></svg>`,
        `<svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="#E85D04" stroke-width="1.4"><rect x="5" y="2" width="14" height="17" rx="2"/><path d="M8 2v2M16 2v2"/><line x1="9" y1="21" x2="9.01" y2="21"/><line x1="15" y1="21" x2="15.01" y2="21"/><path d="M5 8h14"/></svg>`,
      ];
      let html = '';
      for (let i = 0; i < 150; i++) {
        html += `<div style="display:flex;align-items:center;justify-content:center;width:79px;height:79px;">${icons[i % icons.length]}</div>`;
      }
      return html;
    })()}
  </div>
  <div style="position:absolute;inset:0;z-index:1;background:radial-gradient(ellipse at 50% 50%, rgba(255,255,255,.88) 20%, rgba(255,255,255,.60) 55%, rgba(255,255,255,.20) 100%);"></div>
  <div style="position:relative;z-index:2;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:40px 60px;box-sizing:border-box;">
    ${firm.logoDataUrl ? `<div style="margin-bottom:32px;"><img src="${firm.logoDataUrl}" alt="${esc(firm.name)}" style="height:56px;object-fit:contain;"></div>` : ''}
    <div style="display:flex;align-items:center;justify-content:center;gap:10px;margin-bottom:14px;">
      <div style="width:24px;height:2px;background:#E85D04;border-radius:1px;"></div>
      <span style="font-size:10px;font-weight:800;color:#E85D04;text-transform:uppercase;letter-spacing:4px;">Ürün Kataloğu</span>
      <div style="width:24px;height:2px;background:#E85D04;border-radius:1px;"></div>
    </div>
    <div style="font-size:36px;font-weight:900;color:#1a1a1a;letter-spacing:-1px;line-height:1.15;max-width:560px;margin-bottom:32px;">${esc(firm.name)}</div>
    <div style="display:flex;gap:12px;justify-content:center;margin-bottom:28px;">
      <div style="background:#E85D04;border-radius:12px;padding:12px 24px;min-width:80px;">
        <div style="font-size:24px;font-weight:900;color:#fff;line-height:1;">${selectedCats.length}</div>
        <div style="font-size:10px;color:rgba(255,255,255,.75);margin-top:3px;text-transform:uppercase;letter-spacing:1px;">Kategori</div>
      </div>
      <div style="background:#f5f5f5;border:1.5px solid #e5e5e5;border-radius:12px;padding:12px 24px;min-width:80px;">
        <div style="font-size:24px;font-weight:900;color:#1a1a1a;line-height:1;">${selectedCats.reduce((s, c) => s + (productsByCat[c]?.length || 0), 0)}</div>
        <div style="font-size:10px;color:#999;margin-top:3px;text-transform:uppercase;letter-spacing:1px;">Ürün</div>
      </div>
    </div>
    <div style="display:flex;flex-wrap:wrap;gap:8px;justify-content:center;max-width:480px;margin-bottom:48px;">
      ${selectedCats.map(c => `
        <div style="display:flex;align-items:center;gap:6px;padding:5px 14px;border-radius:8px;background:#f5f5f5;border:1px solid #e5e5e5;font-size:11px;font-weight:600;color:#444;">
          <span style="width:5px;height:5px;border-radius:50%;background:#E85D04;flex-shrink:0;display:inline-block;"></span>
          ${esc(c)}
        </div>
      `).join('')}
    </div>
    <div style="border-top:1px solid #eee;padding-top:20px;width:100%;">
      <span style="font-size:11px;color:#aaa;font-weight:500;">${new Date().toLocaleDateString('tr-TR', { year: 'numeric', month: 'long' })}</span>
    </div>
  </div>
</div>

${categoryPages}

</body>
</html>`;
}

export default function CatalogPage() {
  const { role } = useAuth();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<Settings>({});
  const [selectedCats, setSelectedCats] = useState<Set<string>>(new Set());
  const [selectedProducts, setSelectedProducts] = useState<Set<string>>(new Set());
  const [expandedCats, setExpandedCats] = useState<Set<string>>(new Set());
  const [showPrice, setShowPrice] = useState(true);
  const [showCode, setShowCode] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [currency, setCurrency] = useState<Currency>('TRY');
  const [priceMode, setPriceMode] = useState<PriceMode>('list');
  const [discountQty, setDiscountQty] = useState<number>(100);
  const [ozelQty, setOzelQty] = useState<number>(200);
  const { rates } = useRates();

  useEffect(() => {
    Promise.all([
      getDocs(collection(db, 'products')),
      getDoc(doc(db, 'settings', 'main')),
    ]).then(([prodSnap, settSnap]) => {
      setProducts(prodSnap.docs.map(d => ({ id: d.id, ...d.data() } as Product)));
      if (settSnap.exists()) setSettings(settSnap.data() as Settings);
    }).finally(() => setLoading(false));
  }, []);

  const cats = [...new Set(products.map(p => p.catName).filter(Boolean))].sort();
  const productsByCat: Record<string, Product[]> = {};
  cats.forEach(cat => {
    productsByCat[cat] = products.filter(p => p.catName === cat);
  });

  function toggleCat(cat: string) {
    const catProds = productsByCat[cat] || [];
    const allSelected = catProds.every(p => selectedProducts.has(p.id!));
    setSelectedProducts(prev => {
      const next = new Set(prev);
      if (allSelected) catProds.forEach(p => next.delete(p.id!));
      else catProds.forEach(p => next.add(p.id!));
      return next;
    });
    setSelectedCats(prev => {
      const next = new Set(prev);
      allSelected ? next.delete(cat) : next.add(cat);
      return next;
    });
  }

  function toggleProduct(cat: string, productId: string) {
    const catProds = productsByCat[cat] || [];
    setSelectedProducts(prev => {
      const next = new Set(prev);
      next.has(productId) ? next.delete(productId) : next.add(productId);
      const anySelected = catProds.some(p => next.has(p.id!));
      setSelectedCats(cats2 => {
        const nextCats = new Set(cats2);
        anySelected ? nextCats.add(cat) : nextCats.delete(cat);
        return nextCats;
      });
      return next;
    });
  }

  function toggleExpand(cat: string) {
    setExpandedCats(prev => {
      const next = new Set(prev);
      next.has(cat) ? next.delete(cat) : next.add(cat);
      return next;
    });
  }

  function selectAll() {
    setSelectedCats(new Set(cats));
    setSelectedProducts(new Set(products.map(p => p.id!)));
  }

  function clearAll() {
    setSelectedCats(new Set());
    setSelectedProducts(new Set());
  }

  async function generateCatalog() {
    if (selectedCats.size === 0) return;
    setGenerating(true);
    try {
      let logoDataUrl: string | undefined;
      if (settings.logoUrl) {
        try {
          const res = await fetch(settings.logoUrl);
          const blob = await res.blob();
          logoDataUrl = await new Promise<string>(resolve => {
            const reader = new FileReader();
            reader.onload = e => resolve(e.target?.result as string);
            reader.readAsDataURL(blob);
          });
        } catch {}
      }

      const firm: FirmInfo = {
        name: settings.firmName || 'Çalışkan Çanta',
        address: settings.firmAddress || '',
        phone: settings.firmPhone || '',
        email: settings.firmEmail || '',
        terms: settings.firmTerms || '',
        bankInfo: settings.firmBank,
        invoiceInfo: settings.firmInvoice,
        logoDataUrl,
      };

      const orderedCats = cats.filter(c => selectedCats.has(c));
      const filteredByCat: Record<string, Product[]> = {};
      orderedCats.forEach(c => {
        const catProds = productsByCat[c] || [];
        const allSelected = catProds.every(p => selectedProducts.has(p.id!));
        filteredByCat[c] = allSelected ? catProds : catProds.filter(p => selectedProducts.has(p.id!));
      });

      const photoCache: Record<string, string> = {};
      const allPhotoUrls = [...new Set(
        orderedCats.flatMap(c => (filteredByCat[c] || []).map(p => p.photo).filter((u): u is string => !!u))
      )];
      await Promise.allSettled(allPhotoUrls.map(async url => {
        try {
          const res = await fetch(url);
          const blob = await res.blob();
          photoCache[url] = await new Promise<string>(resolve => {
            const reader = new FileReader();
            reader.onload = e => resolve(e.target?.result as string);
            reader.readAsDataURL(blob);
          });
        } catch {}
      }));

      const html = generateCatalogHtml(orderedCats, filteredByCat, firm, showPrice, showCode, currency, priceMode, discountQty, rates, photoCache, ozelQty);
      const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const w = window.open(url, '_blank', 'width=1000,height=800');
      if (w) w.addEventListener('load', () => setTimeout(() => w.print(), 500));
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } finally {
      setGenerating(false);
    }
  }

  if (loading) return (
    <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-3)' }}>Yükleniyor...</div>
  );

  const orderedSelected = cats.filter(c => selectedCats.has(c));
  const totalProducts = orderedSelected.reduce((s, c) => {
    const catProds = productsByCat[c] || [];
    const selCount = catProds.filter(p => selectedProducts.has(p.id!)).length;
    return s + (selCount || catProds.length);
  }, 0);

  const activeDiscRate = getDiscount(discountQty);

  return (
    <>
      <div className="topbar">
        <div>
          <div className="page-title">Katalog</div>
          <div className="page-sub">Kategorilere göre PDF katalog oluştur</div>
        </div>
        <button className="btn btn-primary" onClick={generateCatalog} disabled={selectedCats.size === 0 || generating}>
          <IconDownload size={16} />
          {generating ? 'Oluşturuluyor...' : `Katalog Oluştur (${selectedCats.size} kategori)`}
        </button>
      </div>

      <div className="page-content">
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'start' }}>

          {/* Kategori seçimi */}
          <div className="card" style={{ flex: '1 1 300px', minWidth: 0 }}>
            <div className="card-header">
              <div className="card-title">Kategoriler</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button className="btn btn-secondary btn-sm" onClick={selectAll}>Tümünü Seç</button>
                <button className="btn btn-secondary btn-sm" onClick={clearAll}>Temizle</button>
              </div>
            </div>
            <div style={{ padding: '8px 0' }}>
              {cats.map(cat => {
                const catProds = productsByCat[cat] || [];
                const selCount = catProds.filter(p => selectedProducts.has(p.id!)).length;
                const allSel = selCount === catProds.length && catProds.length > 0;
                const partSel = selCount > 0 && selCount < catProds.length;
                const expanded = expandedCats.has(cat);
                return (
                  <div key={cat}>
                    <div style={{
                      display: 'flex', alignItems: 'center', gap: 10,
                      padding: '9px 16px', cursor: 'pointer',
                      background: allSel ? 'var(--or-tint)' : partSel ? 'var(--surface-2)' : 'transparent',
                      borderLeft: allSel ? '3px solid var(--or)' : partSel ? '3px solid var(--or)' : '3px solid transparent',
                    }}>
                      <div onClick={() => toggleCat(cat)} style={{
                        width: 18, height: 18, borderRadius: 4, flexShrink: 0, cursor: 'pointer',
                        border: allSel ? 'none' : partSel ? '2px solid var(--or)' : '1.5px solid var(--border-2)',
                        background: allSel ? 'var(--or)' : 'transparent',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}>
                        {allSel && <IconCheck size={11} color="#fff" />}
                        {partSel && <div style={{ width: 8, height: 2, background: 'var(--or)', borderRadius: 1 }} />}
                      </div>
                      <span onClick={() => toggleCat(cat)} style={{ flex: 1, fontSize: 13, fontWeight: 600, color: 'var(--text-1)', cursor: 'pointer' }}>{cat}</span>
                      <span style={{ fontSize: 11, color: selCount > 0 ? 'var(--or)' : 'var(--text-3)', fontWeight: 600, minWidth: 28, textAlign: 'right' }}>
                        {selCount > 0 ? `${selCount}/${catProds.length}` : catProds.length}
                      </span>
                      <div onClick={() => toggleExpand(cat)} style={{ color: 'var(--text-3)', cursor: 'pointer', padding: '0 2px' }}>
                        {expanded ? <IconChevronDown size={15} /> : <IconChevronRight size={15} />}
                      </div>
                    </div>

                    {expanded && (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 8, padding: '8px 16px 12px' }}>
                        {catProds.map(p => {
                          const pSel = selectedProducts.has(p.id!);
                          return (
                            <div key={p.id} onClick={() => toggleProduct(cat, p.id!)} style={{
                              display: 'flex', flexDirection: 'column', cursor: 'pointer',
                              borderRadius: 10, overflow: 'hidden',
                              border: pSel ? '2px solid var(--or)' : '1.5px solid var(--border)',
                              background: pSel ? 'var(--or-tint)' : 'var(--surface-2)',
                              transition: 'border-color .12s, background .12s',
                              position: 'relative',
                            }}>
                              <div style={{
                                position: 'absolute', top: 6, right: 6,
                                width: 18, height: 18, borderRadius: 5, zIndex: 1,
                                border: pSel ? 'none' : '1.5px solid var(--border-2)',
                                background: pSel ? 'var(--or)' : 'rgba(var(--surface-rgb,255,255,255),.85)',
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                boxShadow: '0 1px 3px rgba(0,0,0,.15)',
                              }}>
                                {pSel && <IconCheck size={11} color="#fff" />}
                              </div>
                              <div style={{ height: 90, display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--surface)', padding: 6 }}>
                                {p.photo
                                  ? <img src={p.photo} alt={p.name} style={{ maxHeight: 78, maxWidth: '100%', objectFit: 'contain', borderRadius: 4 }} />
                                  : <div style={{ width: 40, height: 40, borderRadius: 8, background: 'var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--text-3)" strokeWidth="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>
                                    </div>
                                }
                              </div>
                              <div style={{ padding: '6px 8px 8px', borderTop: '1px solid var(--border)' }}>
                                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-1)', lineHeight: 1.3, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{p.name}</div>
                                {p.code && <div style={{ fontSize: 10, color: 'var(--text-3)', fontFamily: 'monospace', marginTop: 2 }}>{p.code}</div>}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Ayarlar & Özet */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16, flex: '1 1 280px', minWidth: 0 }}>
            <div className="card">
              <div className="card-header"><div className="card-title">Katalog Seçenekleri</div></div>
              <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                  <input type="checkbox" checked={showPrice} onChange={e => setShowPrice(e.target.checked)}
                    style={{ width: 16, height: 16, accentColor: 'var(--or)', cursor: 'pointer' }} />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>Fiyat göster</div>
                    <div style={{ fontSize: 11, color: 'var(--text-3)' }}>Ürün kartında fiyat görünsün</div>
                  </div>
                </label>

                {showPrice && (
                  <>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-2)' }}>Fiyat Türü</div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {/* Liste fiyatı */}
                        <button onClick={() => setPriceMode('list')} style={{
                          padding: '8px 12px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                          border: priceMode === 'list' ? '2px solid var(--or)' : '1px solid var(--border)',
                          background: priceMode === 'list' ? 'var(--or-tint)' : 'var(--surface-2)',
                          color: priceMode === 'list' ? 'var(--or)' : 'var(--text-2)',
                          cursor: 'pointer', textAlign: 'left',
                        }}>
                          <div>Liste Fiyatı</div>
                          <div style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 2, fontWeight: 400 }}>Perakende satış fiyatı</div>
                        </button>

                        {/* İskonto kademesi */}
                        <button onClick={() => setPriceMode('discountQty')} style={{
                          padding: '8px 12px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                          border: priceMode === 'discountQty' ? '2px solid #16a34a' : '1px solid var(--border)',
                          background: priceMode === 'discountQty' ? 'rgba(22,163,74,.08)' : 'var(--surface-2)',
                          color: priceMode === 'discountQty' ? '#16a34a' : 'var(--text-2)',
                          cursor: 'pointer', textAlign: 'left',
                        }}>
                          <div>Adet İskontosu {priceMode === 'discountQty' && <span style={{ fontSize: 10, background: 'rgba(22,163,74,.15)', color: '#16a34a', padding: '1px 6px', borderRadius: 4, marginLeft: 4 }}>-%{activeDiscRate}</span>}</div>
                          <div style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 2, fontWeight: 400 }}>İskonto kademesinden birim fiyat hesapla</div>
                        </button>

                        {priceMode === 'discountQty' && (
                          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', paddingLeft: 4 }}>
                            {DISCOUNT_QTY_OPTIONS.map(n => {
                              const r = getDiscount(n);
                              const active = discountQty === n;
                              return (
                                <button key={n} onClick={() => setDiscountQty(n)} style={{
                                  padding: '5px 10px', borderRadius: 7, fontSize: 12, fontWeight: 700,
                                  border: active ? '2px solid #16a34a' : '1px solid var(--border)',
                                  background: active ? 'rgba(22,163,74,.12)' : 'var(--surface-2)',
                                  color: active ? '#16a34a' : 'var(--text-2)',
                                  cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1,
                                }}>
                                  <span>{n} ad.</span>
                                  <span style={{ fontSize: 10, fontWeight: 600, color: active ? '#16a34a' : 'var(--text-3)' }}>-%{r}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* Admin: özel fiyat */}
                        {role === 'admin' && (
                          <button onClick={() => setPriceMode('cost')} style={{
                            padding: '8px 12px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                            border: priceMode === 'cost' ? '2px solid #7c3aed' : '1px solid var(--border)',
                            background: priceMode === 'cost' ? 'rgba(124,58,237,.08)' : 'var(--surface-2)',
                            color: priceMode === 'cost' ? '#7c3aed' : 'var(--text-2)',
                            cursor: 'pointer', textAlign: 'left',
                          }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span style={{ fontSize: 10, background: 'rgba(124,58,237,.15)', color: '#7c3aed', padding: '1px 6px', borderRadius: 4, fontWeight: 700 }}>ADMİN</span>
                              Özel Fiyat
                            </div>
                            <div style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 2, fontWeight: 400 }}>Maliyet fiyatı gösterilir</div>
                          </button>
                        )}
                        {/* Özel fiyat adet girişi */}
                        {role === 'admin' && priceMode === 'cost' && (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <div style={{ fontSize: 11, color: 'var(--text-3)' }}>Özel fiyat adedi</div>
                            <div style={{ display: 'flex', gap: 4 }}>
                              {[100, 200, 500].map(n => {
                                const margin = n >= 500 ? 1.10 : n >= 200 ? 1.20 : 1.25;
                                const active = ozelQty === n;
                                return (
                                  <button key={n} onClick={() => setOzelQty(n)} style={{
                                    flex: 1, padding: '5px 4px', borderRadius: 6, fontSize: 11, fontWeight: 600,
                                    border: active ? '2px solid #7c3aed' : '1px solid var(--border)',
                                    background: active ? 'rgba(124,58,237,.12)' : 'var(--surface-2)',
                                    color: active ? '#7c3aed' : 'var(--text-2)',
                                    cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1,
                                  }}>
                                    <span>{n} ad.</span>
                                    <span style={{ fontSize: 9, fontWeight: 600, color: active ? '#7c3aed' : 'var(--text-3)' }}>×{margin.toFixed(2).replace('.', ',')}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-2)' }}>Para Birimi</div>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {(['TRY', 'USD', 'EUR'] as Currency[]).map(c => (
                          <button key={c} onClick={() => setCurrency(c)} style={{
                            flex: 1, padding: '6px 0', borderRadius: 8, fontSize: 12, fontWeight: 700,
                            border: currency === c ? '2px solid var(--or)' : '1px solid var(--border)',
                            background: currency === c ? 'var(--or-tint)' : 'var(--surface-2)',
                            color: currency === c ? 'var(--or)' : 'var(--text-2)',
                            cursor: 'pointer',
                          }}>
                            {c === 'TRY' ? '₺ TRY' : c === 'USD' ? '$ USD' : '€ EUR'}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }}>
                  <input type="checkbox" checked={showCode} onChange={e => setShowCode(e.target.checked)}
                    style={{ width: 16, height: 16, accentColor: 'var(--or)', cursor: 'pointer' }} />
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>Ürün kodu göster</div>
                    <div style={{ fontSize: 11, color: 'var(--text-3)' }}>Stok kodu kartın altında görünür</div>
                  </div>
                </label>
              </div>
            </div>

            <div className="card">
              <div className="card-header"><div className="card-title">Özet</div></div>
              <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <span style={{ color: 'var(--text-3)' }}>Seçili kategori</span>
                  <span style={{ fontWeight: 700 }}>{selectedCats.size}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <span style={{ color: 'var(--text-3)' }}>Seçili ürün</span>
                  <span style={{ fontWeight: 700 }}>{totalProducts}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <span style={{ color: 'var(--text-3)' }}>Fiyat türü</span>
                  <span style={{ fontWeight: 700, color: priceMode === 'discountQty' ? '#16a34a' : priceMode === 'cost' ? '#7c3aed' : 'var(--text-1)' }}>
                    {priceMode === 'list' ? 'Liste' : priceMode === 'discountQty' ? `${discountQty} ad. -%${activeDiscRate}` : `Özel ${ozelQty} ad. ×${(ozelQty >= 500 ? 1.10 : ozelQty >= 200 ? 1.20 : 1.25).toFixed(2).replace('.', ',')}`}
                  </span>
                </div>
                {selectedCats.size > 0 && (
                  <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 6 }}>Sıra:</div>
                    {orderedSelected.map((cat, i) => (
                      <div key={cat} style={{ fontSize: 12, color: 'var(--text-2)', padding: '3px 0', display: 'flex', gap: 8 }}>
                        <span style={{ color: 'var(--text-3)' }}>{i + 1}.</span> {cat}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <button
              className="btn btn-primary"
              onClick={generateCatalog}
              disabled={selectedCats.size === 0 || generating}
              style={{ width: '100%', justifyContent: 'center', padding: '12px' }}
            >
              <IconBook2 size={18} />
              {generating ? 'Oluşturuluyor...' : 'Katalog Oluştur'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
