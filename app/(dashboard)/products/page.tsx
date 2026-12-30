'use client';
import { useState, useEffect, useRef, useMemo, useCallback, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import {
  collection, getDocs, addDoc, updateDoc, deleteDoc, doc, serverTimestamp, writeBatch,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import type { Product, Category, ProductVariant, ProductOption, MainSettings, DiscountTier } from '@/types';
import { getDoc } from 'firebase/firestore';
import {
  IconPlus, IconSearch, IconEdit, IconTrash, IconPhoto, IconCamera, IconX, IconRefresh,
  IconDownload, IconScan, IconCopy, IconUpload, IconTemplate, IconChevronDown, IconEye, IconEyeOff, IconTag,
} from '@tabler/icons-react';
import BarcodeScanner from '@/components/BarcodeScanner';
import { useRates } from '@/hooks/useRates';
import { useAuth } from '@/hooks/useAuth';
import * as XLSX from 'xlsx';
import Pagination from '@/components/Pagination';

const empty: Omit<Product, 'id'> = {
  name: '', code: '', barcode: '', cost: 0, costUsd: 0, list: 0, stock: 0, photo: '', catName: '', model: '', color: '', productOptions: [],
};

function generateBarcode(products: Product[]): string {
  const prefix = '8690001';
  const existing = products
    .map(p => p.barcode || '')
    .filter(b => b.startsWith(prefix) && b.length === 13)
    .map(b => parseInt(b.slice(7, 12)))
    .filter(n => !isNaN(n));
  const seq = existing.length > 0 ? Math.max(...existing) + 1 : 1;
  const body = prefix + seq.toString().padStart(5, '0');
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += parseInt(body[i]) * (i % 2 === 0 ? 1 : 3);
  const check = (10 - (sum % 10)) % 10;
  return body + check;
}

function toAsciiPrefix(str: string): string {
  return str
    .toUpperCase()
    .replace(/Ç/g, 'C').replace(/Ğ/g, 'G').replace(/İ/g, 'I')
    .replace(/Ö/g, 'O').replace(/Ş/g, 'S').replace(/Ü/g, 'U')
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 3);
}

function generateCode(prefix: string, products: Product[]): string {
  // Prefix'teki Türkçe karakterleri temizle
  const cleanPrefix = toAsciiPrefix(prefix);
  const year = new Date().getFullYear().toString().slice(-2);
  // Tüm ürünlerde global olarak benzersizliği kontrol et (kategori sınırı yok)
  const existing = products
    .map(p => p.code || '')
    .filter(c => c.startsWith(`${cleanPrefix}-${year}-`))
    .map(c => parseInt(c.split('-').pop() || '0'))
    .filter(n => !isNaN(n));
  const seq = (existing.length > 0 ? Math.max(...existing) + 1 : 1).toString().padStart(3, '0');
  return `${cleanPrefix}-${year}-${seq}`;
}

function generateCodeFromName(name: string, products: Product[]): string {
  const prefix = toAsciiPrefix(name);
  if (!prefix) return '';
  const year = new Date().getFullYear().toString().slice(-2);
  const existing = products.filter(p => p.code?.startsWith(`${prefix}-${year}-`));
  const seq = (existing.length + 1).toString().padStart(3, '0');
  return `${prefix}-${year}-${seq}`;
}

const selectAll = (e: React.FocusEvent<HTMLInputElement>) => e.target.select();

// İskonto kademeleri (offers sayfasıyla aynı)
const DISCOUNT_TIERS = [
  { qty: 1000, rate: 55 }, { qty: 500, rate: 50 }, { qty: 200, rate: 40 },
  { qty: 100, rate: 35 }, { qty:  50, rate: 30 }, { qty:  40, rate: 25 },
  { qty:  30, rate: 22 }, { qty:  20, rate: 18 }, { qty:  10, rate: 15 },
];
const MAX_DISCOUNT = DISCOUNT_TIERS[0].rate; // 1000+ adette %55
const MIN_MARGIN   = 10; // %10 minimum kâr

/**
 * 1000+ adette %10 kâr korunacak şekilde liste fiyatı:
 *   liste × (1 − maxDiscount/100) ≥ maliyet × (1 + minMargin/100)
 *   liste ≥ maliyet × (1 + minMargin/100) / (1 − maxDiscount/100)
 * Sonuç 5'in katına yuvarlanır (görsel netlik).
 */
function recommendedList(cost: number): number {
  if (!cost || cost <= 0) return 0;
  const raw = cost * (1 + MIN_MARGIN / 100) / (1 - MAX_DISCOUNT / 100);
  return Math.ceil(raw / 5) * 5;
}

type ScanTarget = 'search' | 'barcode' | 'add' | null;
type IE = { id: string; field: 'stock' | 'list' | 'costUsd'; value: string };

function InlineCell({ pid, field, ie, onStart, onSave, onCancel, onChange, children, fw, w }: {
  pid: string; field: IE['field']; ie: IE | null;
  onStart: (e: React.MouseEvent) => void;
  onSave: (ie: IE) => void;
  onCancel: () => void;
  onChange: (v: IE | null) => void;
  children: React.ReactNode;
  fw?: boolean; w?: number;
}) {
  const active = ie?.id === pid && ie.field === field;
  return (
    <td onClick={active ? undefined : onStart} style={{ cursor: 'text', fontWeight: fw ? 700 : undefined }}>
      {active ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }} onClick={e => e.stopPropagation()}>
          <input
            autoFocus
            inputMode="decimal"
            value={ie!.value}
            onChange={e => onChange({ ...ie!, value: e.target.value.replace('.', ',') })}
            onKeyDown={e => {
              if (e.key === '.' || e.key === ',') {
                e.preventDefault();
                const el = e.currentTarget;
                const s = el.selectionStart ?? el.value.length;
                const end = el.selectionEnd ?? s;
                const newVal = el.value.slice(0, s) + ',' + el.value.slice(end);
                onChange({ ...ie!, value: newVal });
                requestAnimationFrame(() => el.setSelectionRange(s + 1, s + 1));
                return;
              }
              if (e.key === 'Enter') onSave(ie!);
              if (e.key === 'Escape') onCancel();
            }}
            style={{ width: w ?? (fw ? 90 : 80), padding: '3px 7px', borderRadius: 6, border: '2px solid var(--or)', background: 'var(--surface-2)', color: 'var(--text-1)', fontSize: 13, fontWeight: fw ? 700 : undefined, outline: 'none' }}
          />
          <button onMouseDown={e => { e.preventDefault(); onSave(ie!); }}
            style={{ width: 26, height: 26, borderRadius: 6, border: 'none', background: '#22c55e', color: '#fff', cursor: 'pointer', fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>✓</button>
          <button onMouseDown={e => { e.preventDefault(); onCancel(); }}
            style={{ width: 26, height: 26, borderRadius: 6, border: 'none', background: 'var(--surface-2)', color: 'var(--text-3)', cursor: 'pointer', fontSize: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>✕</button>
        </div>
      ) : children}
    </td>
  );
}

function MobInline({ pid, field, ie, onStart, onSave, onCancel, onChange, label, w, color, children }: {
  pid: string; field: IE['field']; ie: IE | null; label: string; w: number; color?: string;
  onStart: (e: React.MouseEvent) => void; onSave: (ie: IE) => void;
  onCancel: () => void; onChange: (v: IE | null) => void; children: React.ReactNode;
}) {
  const active = ie?.id === pid && ie.field === field;
  return (
    <span style={{ color: 'var(--text-3)', fontSize: 11 }}>{label}:&nbsp;
      {active ? (
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }} onClick={e => e.stopPropagation()}>
          <input autoFocus inputMode="decimal" value={ie!.value}
            onChange={e => onChange({ ...ie!, value: e.target.value.replace('.', ',') })}
            onKeyDown={e => {
              if (e.key === '.' || e.key === ',') {
                e.preventDefault();
                const el = e.currentTarget;
                const s = el.selectionStart ?? el.value.length;
                const end = el.selectionEnd ?? s;
                onChange({ ...ie!, value: el.value.slice(0, s) + ',' + el.value.slice(end) });
                requestAnimationFrame(() => el.setSelectionRange(s + 1, s + 1));
                return;
              }
              if (e.key === 'Enter') onSave(ie!);
              if (e.key === 'Escape') onCancel();
            }}
            style={{ width: w, padding: '2px 6px', borderRadius: 5, border: '2px solid var(--or)', background: 'var(--surface-2)', color: 'var(--text-1)', fontSize: 12, outline: 'none' }} />
          <button onMouseDown={e => { e.preventDefault(); onSave(ie!); }}
            style={{ width: 24, height: 24, borderRadius: 5, border: 'none', background: '#22c55e', color: '#fff', cursor: 'pointer', fontSize: 13, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>✓</button>
          <button onMouseDown={e => { e.preventDefault(); onCancel(); }}
            style={{ width: 24, height: 24, borderRadius: 5, border: 'none', background: 'var(--surface-2)', color: 'var(--text-3)', cursor: 'pointer', fontSize: 13, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>✕</button>
        </span>
      ) : (
        <strong onClick={onStart} style={{ color: color ?? 'var(--text-1)', borderBottom: '1px dashed var(--border-2)', cursor: 'text' }}>
          {children}
        </strong>
      )}
    </span>
  );
}

function ProductsPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState<string>(''); // '' = Tümü
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 20;
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [form, setForm] = useState<Omit<Product, 'id'>>(empty);
  const [codeManual, setCodeManual] = useState(false);
  const [listManual, setListManual] = useState(false);
  const [costUsdInput, setCostUsdInput] = useState('');
  const [saving, setSaving] = useState(false);
  const [scanTarget, setScanTarget] = useState<ScanTarget>(null);
  const [barcodeError, setBarcodeError] = useState('');
  const [fabOpen, setFabOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [importing, setImporting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkType, setBulkType] = useState<'percent' | 'amount'>('percent');
  const [bulkField, setBulkField] = useState<'list' | 'cost'>('list');
  const [bulkValue, setBulkValue] = useState('');
  const [bulkSaving, setBulkSaving] = useState(false);
  // Ürün detay kartı
  const [detailProduct, setDetailProduct] = useState<Product | null>(null);
  // Stok ekle (barkod okutunca mevcut ürün)
  const [stockAddProduct, setStockAddProduct] = useState<Product | null>(null);
  const [stockAddQty, setStockAddQty] = useState('1');
  const [stockAddSaving, setStockAddSaving] = useState(false);
  // Yeni ürün ekle dropdown (desktop)
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  // Resim hover popup
  const [hoverImg, setHoverImg] = useState<{ src: string; x: number; y: number } | null>(null);
  // Global opsiyonlar (settings'ten)
  const [globalOptions, setGlobalOptions] = useState<ProductOption[]>([]);
  const [discountTiers, setDiscountTiers] = useState<DiscountTier[]>([]);
  const [productOptsOpen, setProductOptsOpen] = useState(false);
  const [showCost, setShowCost] = useState(false);
  // Inline hücre düzenleme
  const [inlineEdit, setInlineEdit] = useState<IE | null>(null);
  // Varyantlar
  const [variants, setVariants] = useState<ProductVariant[]>([]);
  const [varSize, setVarSize] = useState('');
  const [varColor, setVarColor] = useState('');
  const [varStock, setVarStock] = useState('');
  // --- Category mapping (import) ---
  type CatMapping = { importName: string; suggestion: string; selected: string };
  const [catMappingOpen, setCatMappingOpen] = useState(false);
  const [catMappings, setCatMappings] = useState<CatMapping[]>([]);
  const [pendingRows, setPendingRows] = useState<Record<string, unknown>[]>([]);
  const photoRef = useRef<HTMLInputElement>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const { rates } = useRates();
  const { role } = useAuth();
  const usdRate = rates.USD || 1;

  // Ürünün TL maliyetini hesapla (costUsd varsa kur ile çevir)
  function wholesaleAt100(listPrice: number): number | null {
    if (!listPrice || discountTiers.length === 0) return null;
    const sorted = [...discountTiers].sort((a, b) => b.qty - a.qty);
    const tier = sorted.find(t => t.qty <= 100);
    if (!tier) return null;
    return listPrice * (1 - tier.rate / 100);
  }

  function effectiveCost(p: Product): number {
    if (p.cost && p.cost > 0) return p.cost;
    if (p.costUsd && p.costUsd > 0) return p.costUsd * usdRate;
    return 0;
  }

  useEffect(() => { load(); loadCats(); loadGlobalOptions(); }, []);

  useEffect(() => {
    const barcode = searchParams.get('barcode');
    if (barcode && products.length > 0) openAdd(barcode);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, products.length]);

  useEffect(() => {
    const t = setTimeout(() => setSearch(searchInput), 150);
    return () => clearTimeout(t);
  }, [searchInput]);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  }

  async function load() {
    setLoading(true);
    const snap = await getDocs(collection(db, 'products'));
    setProducts(snap.docs.map(d => ({ id: d.id, ...d.data() } as Product)));
    setLoading(false);
  }

  async function loadCats() {
    const snap = await getDocs(collection(db, 'categories'));
    setCategories(snap.docs.map(d => ({ id: d.id, ...d.data() } as Category)));
  }

  async function loadGlobalOptions() {
    try {
      const snap = await getDoc(doc(db, 'settings', 'main'));
      if (snap.exists()) {
        const s = snap.data() as MainSettings;
        if (Array.isArray(s.options)) setGlobalOptions(s.options);
        if (Array.isArray(s.discounts)) setDiscountTiers(s.discounts);
      }
    } catch {}
  }

  const filtered = useMemo(() => products.filter(p => {
    if (catFilter && p.catName !== catFilter) return false;
    if (!search) return true;
    const q = search.toLowerCase();
    return (p.name || '').toLowerCase().includes(q) ||
           (p.code || '').toLowerCase().includes(q) ||
           (p.barcode || '').includes(search);
  }), [products, search, catFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  // search veya filtre değişince 1. sayfaya dön
  useEffect(() => { setPage(1); }, [search, catFilter]);

  // Kategorileri ürünlerde kullanılma sırasına göre listele
  const usedCatNames = [...new Set(products.map(p => p.catName).filter(Boolean))];

  function autoCode(catName: string, productName = '') {
    const cat = categories.find(c => c.name === catName);
    if (cat?.prefix) return generateCode(cat.prefix, products);
    if (productName) return generateCodeFromName(productName, products);
    return '';
  }

  function resetVariantInputs() { setVarSize(''); setVarColor(''); setVarStock(''); }

  function openAdd(prefillBarcode?: string) {
    setEditing(null);
    setBarcodeError('');
    setForm({ ...empty, barcode: prefillBarcode ?? generateBarcode(products) });
    setVariants([]);
    resetVariantInputs();
    setCodeManual(false);
    setListManual(false);
    setCostUsdInput('');
    setOpen(true);
    setFabOpen(false);
  }

  function exportCSV() {
    const rows = filtered.map(p => ({
      'Ürün Adı': p.name || '',
      'Kod': p.code || '',
      'Barkod': p.barcode || '',
      'Kategori': p.catName || '',
      'Maliyet (₺)': p.cost ?? 0,
      'Maliyet ($)': p.costUsd ?? 0,
      'Liste Fiyatı (₺)': p.list ?? 0,
      'Stok': p.stock ?? 0,
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Ürünler');
    XLSX.writeFile(wb, `urunler_${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  function downloadTemplate() {
    const example = [{
      'Ürün Adı *': 'Sırt Çantası M',
      'Kategori': 'Çanta',
      'Açıklama': 'Orta boy fermuarlı sırt çantası',
      'Stok Kodu (opsiyonel)': '',
      'Barkod EAN-13 (opsiyonel)': '',
      'Maliyet ($)': 150,
      'Liste Fiyatı (₺)': 0,
      'Liste Fiyatı ($)': 0,
      'Stok Adedi (opsiyonel)': '',
    }];
    const ws = XLSX.utils.json_to_sheet(example);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Ürünler');
    XLSX.writeFile(wb, 'urun_iceri_aktar_taslak.xlsx');
  }

  function getImportCol(row: Record<string, unknown>, keyword: string): string {
    const key = Object.keys(row).find(k => k.toLowerCase().includes(keyword.toLowerCase()));
    return key ? String(row[key] ?? '').trim() : '';
  }

  // Basit benzerlik skoru — ortak karakter sayısı / max uzunluk
  function similarityScore(a: string, b: string): number {
    const sa = a.toLowerCase(), sb = b.toLowerCase();
    if (sa === sb) return 1;
    let common = 0;
    for (const ch of sa) if (sb.includes(ch)) common++;
    return common / Math.max(sa.length, sb.length, 1);
  }

  function bestCatMatch(importName: string): string {
    if (!importName) return '';
    const exact = categories.find(c => c.name.toLowerCase() === importName.toLowerCase());
    if (exact) return exact.name;
    let best = '', bestScore = 0;
    for (const c of categories) {
      const score = similarityScore(importName, c.name);
      if (score > bestScore) { bestScore = score; best = c.name; }
    }
    return bestScore > 0.4 ? best : '';
  }

  async function handleImportCSV(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    setImporting(true);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });

      if (jsonRows.length === 0) { showToast('⚠️ Dosyada veri satırı bulunamadı'); return; }

      // Tanınmayan kategorileri tespit et
      const unknownCats = new Set<string>();
      for (const row of jsonRows) {
        const catName = getImportCol(row, 'kategori');
        if (!catName) continue;
        const exists = categories.some(c => c.name.toLowerCase() === catName.toLowerCase());
        if (!exists) unknownCats.add(catName);
      }

      if (unknownCats.size > 0) {
        // Öneri üret ve mapping modal'ı aç
        const mappings: CatMapping[] = Array.from(unknownCats).map(importName => ({
          importName,
          suggestion: bestCatMatch(importName),
          selected: bestCatMatch(importName) || '__new__',
        }));
        setPendingRows(jsonRows);
        setCatMappings(mappings);
        setCatMappingOpen(true);
        return; // doImport mapping onayı sonrası çağrılacak
      }

      await doImport(jsonRows, []);
    } catch {
      showToast('⚠️ Dosya okunamadı, lütfen taslak formatını kullanın');
    } finally {
      setImporting(false);
    }
  }

  async function doImport(jsonRows: Record<string, unknown>[], mappings: CatMapping[]) {
    let added = 0, skipped = 0;
    const currentProducts = [...products];

    for (const row of jsonRows) {
      const name = getImportCol(row, 'ürün adı') || getImportCol(row, 'ad');
      if (!name) { skipped++; continue; }

      let catName = getImportCol(row, 'kategori');
      // Eşleştirme uygula
      const mapping = mappings.find(m => m.importName.toLowerCase() === catName.toLowerCase());
      if (mapping) {
        catName = mapping.selected === '__new__' ? mapping.importName : mapping.selected;
      }

      const description = getImportCol(row, 'açıklama');
      let   code        = getImportCol(row, 'stok kodu') || getImportCol(row, 'kod');
      let   barcode     = getImportCol(row, 'barkod');
      const costUsd     = parseFloat(getImportCol(row, 'maliyet ($)') || getImportCol(row, 'maliyet') || '0') || 0;
      const listRaw     = parseFloat(getImportCol(row, 'liste fiyatı (₺)') || getImportCol(row, 'liste') || '0');
      const list        = listRaw > 0 ? listRaw : recommendedList(costUsd * usdRate);
      const listUsd     = parseFloat(getImportCol(row, 'liste fiyatı ($)') || '0') || 0;
      const stock       = parseInt(getImportCol(row, 'stok') || '0') || 0;

      if (!barcode || currentProducts.some(p => p.barcode === barcode)) {
        barcode = generateBarcode(currentProducts);
      }
      if (!code) {
        const cat = categories.find(c => c.name === catName);
        if (cat?.prefix) {
          code = generateCode(cat.prefix, currentProducts);
        } else {
          code = generateCodeFromName(name, currentProducts);
        }
      }

      const payload: Record<string, unknown> = {
        name, catName, code, barcode, cost: 0, list, stock, photo: '', createdAt: serverTimestamp(),
      };
      if (description) payload.description = description;
      if (costUsd > 0) payload.costUsd = costUsd;
      if (listUsd > 0) payload.listUsd = listUsd;

      const newDoc = await addDoc(collection(db, 'products'), payload);
      currentProducts.push({ id: newDoc.id, name, catName, code, barcode, cost: 0, costUsd, list, listUsd, stock, photo: '', description });
      added++;
    }

    setProducts([...currentProducts]);
    showToast(`✅ ${added} ürün eklendi${skipped > 0 ? `, ${skipped} satır atlandı` : ''}`);
  }

  function openEdit(p: Product) {
    setEditing(p);
    setBarcodeError('');
    setForm({
      name: p.name || '', code: p.code || '', barcode: p.barcode || '',
      cost: p.cost ?? 0, costUsd: p.costUsd ?? 0, list: p.list ?? 0, stock: p.stock ?? 0,
      photo: p.photo || '', catName: p.catName || '', model: p.model || '', color: p.color || '', productOptions: p.productOptions || [],
    });
    setVariants(p.variants ? [...p.variants] : []);
    resetVariantInputs();
    setCodeManual(true);
    setListManual(true);
    setCostUsdInput(String(p.costUsd ?? 0));
    setOpen(true);
  }

  function openCopy(p: Product) {
    setEditing(null);
    setBarcodeError('');
    const newBarcode = generateBarcode(products);
    const newCode = p.catName ? autoCode(p.catName) : '';
    setForm({
      name: p.name || '', code: newCode, barcode: newBarcode,
      cost: p.cost ?? 0, costUsd: p.costUsd ?? 0, list: p.list ?? 0, stock: 0,
      photo: p.photo || '', catName: p.catName || '', model: p.model || '', color: p.color || '', productOptions: p.productOptions || [],
    });
    setVariants(p.variants ? p.variants.map(v => ({ ...v })) : []);
    resetVariantInputs();
    setCodeManual(!newCode);
    setListManual(true);
    setCostUsdInput(String(p.costUsd ?? 0));
    setOpen(true);
  }

  function handleCatChange(catName: string) {
    if (!codeManual) {
      setForm(f => ({ ...f, catName, code: autoCode(catName) }));
    } else {
      setForm(f => ({ ...f, catName }));
    }
  }

  function regenerateCode() {
    if (form.catName) {
      setForm(f => ({ ...f, code: autoCode(f.catName) }));
      setCodeManual(false);
    }
  }

  function checkBarcodeDuplicate(barcode: string): Product | undefined {
    if (!barcode.trim()) return undefined;
    return products.find(p => p.barcode === barcode && p.id !== editing?.id);
  }

  async function save() {
    if (!form.name.trim()) return;
    // Barkod duplicate kontrolü
    const dup = checkBarcodeDuplicate(form.barcode);
    if (dup) {
      setBarcodeError(`Bu barkod zaten "${dup.name}" ürününe ait!`);
      return;
    }
    setBarcodeError('');
    // Stok kodu duplicate kontrolü
    if (form.code) {
      const codeDup = products.find(p => p.code === form.code && p.id !== editing?.id);
      if (codeDup) {
        if (!confirm(`"${form.code}" stok kodu zaten "${codeDup.name}" ürününde kullanılıyor. Yine de kaydet?`)) return;
      }
    }
    setSaving(true);
    try {
      // Varyant varsa stok = varyant stoklarının toplamı
      const totalStock = variants.length > 0
        ? variants.reduce((s, v) => s + (v.stock || 0), 0)
        : form.stock;
      const payload = { ...form, stock: totalStock, variants: variants.length > 0 ? variants : [] };
      if (editing?.id) {
        await updateDoc(doc(db, 'products', editing.id), payload);
        setProducts(prev => prev.map(p => p.id === editing.id ? { ...p, ...payload } : p));
      } else {
        const newDoc = await addDoc(collection(db, 'products'), { ...payload, createdAt: serverTimestamp() });
        setProducts(prev => [...prev, { id: newDoc.id, ...payload } as Product]);
      }
      setOpen(false);
    } finally {
      setSaving(false);
    }
  }

  async function saveInline(ie: IE) {
    const raw = ie.value.replace(',', '.');
    const num = parseFloat(raw);
    if (isNaN(num) || num < 0) { setInlineEdit(null); return; }
    const updates: Record<string, number> = {};
    if (ie.field === 'stock')   updates.stock   = Math.round(num);
    if (ie.field === 'list')    updates.list    = num;
    if (ie.field === 'costUsd') {
      updates.costUsd = num;
      // costUsd değişince liste fiyatını da güncelle
      const p = products.find(x => x.id === ie.id);
      if (p) updates.list = p.list > 0 ? p.list : recommendedList(num * usdRate);
    }
    setProducts(prev => prev.map(p => p.id === ie.id ? { ...p, ...updates } : p));
    setInlineEdit(null);
    await updateDoc(doc(db, 'products', ie.id), updates);
  }

  function startInline(e: React.MouseEvent, p: Product, field: IE['field']) {
    e.stopPropagation();
    if (field === 'list' && role !== 'admin') return;
    const cur = field === 'stock' ? String(p.stock ?? 0)
               : field === 'list' ? String(p.list ?? 0)
               : String(p.costUsd ?? 0);
    setInlineEdit({ id: p.id!, field, value: cur });
  }

  async function remove(id: string) {
    if (!confirm('Bu ürünü silmek istediğinize emin misiniz?')) return;
    setProducts(prev => prev.filter(p => p.id !== id));
    await deleteDoc(doc(db, 'products', id));
  }

  async function fixDuplicateCodes() {
    if (!confirm('Çakışan ve Türkçe karakterli stok kodları otomatik düzeltilecek. Devam?')) return;
    const snap = await import('firebase/firestore').then(({ getDocs, collection: col, writeBatch: wb, doc: d }) =>
      getDocs(col(db, 'products')).then(s => ({ snap: s, wb, d }))
    );
    const { writeBatch: wbFn, doc: docFn } = await import('firebase/firestore');
    const all: Array<{ id: string; code: string; name: string }> = [];
    snap.snap.docs.forEach(d => {
      const data = d.data();
      if (data.code) all.push({ id: d.id, code: data.code, name: data.name || '' });
    });

    const allCodes = new Set(all.map(p => p.code));
    const updates: Array<{ id: string; oldCode: string; newCode: string }> = [];

    // Türkçe karakterleri temizle
    for (const p of all) {
      const clean = p.code
        .replace(/Ç/gi, 'C').replace(/Ğ/gi, 'G').replace(/İ/gi, 'I')
        .replace(/Ö/gi, 'O').replace(/Ş/gi, 'S').replace(/Ü/gi, 'U')
        .replace(/ı/g, 'I')
        .toUpperCase();
      if (clean !== p.code) {
        allCodes.delete(p.code);
        // yeni kod çakışıyorsa sıra bul
        let candidate = clean;
        if (allCodes.has(candidate)) {
          const parts = clean.split('-');
          const prefix = parts[0]; const year = parts[1] || '26';
          let seq = 1;
          while (allCodes.has(`${prefix}-${year}-${String(seq).padStart(3, '0')}`)) seq++;
          candidate = `${prefix}-${year}-${String(seq).padStart(3, '0')}`;
        }
        allCodes.add(candidate);
        updates.push({ id: p.id, oldCode: p.code, newCode: candidate });
        p.code = candidate;
      }
    }

    // Çakışan kodları bul ve düzelt
    const codeMap: Record<string, typeof all> = {};
    for (const p of all) {
      if (!codeMap[p.code]) codeMap[p.code] = [];
      codeMap[p.code].push(p);
    }
    for (const [, arr] of Object.entries(codeMap)) {
      if (arr.length <= 1) continue;
      for (let i = 1; i < arr.length; i++) {
        const p = arr[i];
        const parts = p.code.split('-');
        const prefix = parts[0]; const year = parts[1] || '26';
        let seq = 1;
        while (allCodes.has(`${prefix}-${year}-${String(seq).padStart(3, '0')}`)) seq++;
        const newCode = `${prefix}-${year}-${String(seq).padStart(3, '0')}`;
        allCodes.add(newCode);
        updates.push({ id: p.id, oldCode: p.code, newCode });
        p.code = newCode;
      }
    }

    if (updates.length === 0) { showToast('Düzeltilecek kod yok.'); return; }

    // Batch güncelle
    const batch = wbFn(db);
    for (const u of updates) batch.update(docFn(db, 'products', u.id), { code: u.newCode });
    await batch.commit();
    showToast(`${updates.length} stok kodu düzeltildi.`);
    await load();
  }

  async function applyRecommendedPrices() {
    if (!confirm('Tüm ürünlerin liste fiyatı tavsiye edilen fiyat formülüyle güncellenecek. Devam?')) return;
    const { writeBatch: wbFn, doc: docFn, getDocs: gd, collection: col } = await import('firebase/firestore');
    const snap = await gd(col(db, 'products'));
    const batch = wbFn(db);
    let count = 0;
    for (const d of snap.docs) {
      const p = d.data();
      const costUsd = p.costUsd || 0;
      const costTRY = p.cost || 0;
      const baseCost = costUsd > 0 ? costUsd * usdRate : costTRY;
      const newList = recommendedList(baseCost);
      if (newList > 0) {
        batch.update(docFn(db, 'products', d.id), { list: newList });
        count++;
      }
    }
    await batch.commit();
    showToast(`${count} ürünün liste fiyatı güncellendi.`);
    await load();
  }

  // Seçim fonksiyonları
  function toggleSelect(id: string) {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (selected.size === filtered.length) {
      setSelected(new Set());
    } else {
      setSelected(new Set(filtered.map(p => p.id!)));
    }
  }

  async function bulkDelete() {
    if (!confirm(`${selected.size} ürünü silmek istediğinize emin misiniz?`)) return;
    const batch = writeBatch(db);
    selected.forEach(id => batch.delete(doc(db, 'products', id)));
    await batch.commit();
    setProducts(prev => prev.filter(p => !selected.has(p.id!)));
    setSelected(new Set());
  }

  async function bulkPriceUpdate() {
    const val = parseFloat(bulkValue);
    if (!val || val === 0) return;
    setBulkSaving(true);
    try {
      const batch = writeBatch(db);
      selected.forEach(id => {
        const p = products.find(x => x.id === id);
        if (!p) return;
        if (bulkField === 'cost') {
          // Maliyet ($) güncelle — sadece tutar olarak
          const currentCostUsd = p.costUsd ?? 0;
          const newCostUsd = Math.max(0, currentCostUsd + val);
          const newList = recommendedList(newCostUsd * usdRate);
          batch.update(doc(db, 'products', id), { costUsd: newCostUsd, list: newList });
        } else {
          // Liste fiyatı güncelle
          let newList: number;
          if (bulkType === 'percent') {
            newList = Math.round(p.list * (1 + val / 100));
          } else {
            newList = Math.round(p.list + val);
          }
          if (newList < 0) newList = 0;
          batch.update(doc(db, 'products', id), { list: newList });
        }
      });
      await batch.commit();
      // optimistic: apply computed updates to local state
      setProducts(prev => prev.map(p => {
        if (!selected.has(p.id!)) return p;
        if (bulkField === 'cost') {
          const newCostUsd = Math.max(0, (p.costUsd ?? 0) + val);
          const newList = recommendedList(newCostUsd * usdRate);
          return { ...p, costUsd: newCostUsd, list: newList };
        } else {
          let newList: number;
          if (bulkType === 'percent') newList = Math.round(p.list * (1 + val / 100));
          else newList = Math.round(p.list + val);
          if (newList < 0) newList = 0;
          return { ...p, list: newList };
        }
      }));
      const cnt = selected.size;
      setBulkOpen(false);
      setBulkValue('');
      setSelected(new Set());
      showToast(`✅ ${cnt} ürün güncellendi`);
    } finally {
      setBulkSaving(false);
    }
  }

  function handlePhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const img = new Image();
      img.onload = () => {
        const MAX = 800;
        let w = img.width, h = img.height;
        if (w > MAX || h > MAX) {
          if (w > h) { h = Math.round(h * MAX / w); w = MAX; }
          else { w = Math.round(w * MAX / h); h = MAX; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
        setForm(f => ({ ...f, photo: canvas.toDataURL('image/jpeg', 0.7) }));
      };
      img.src = ev.target?.result as string;
    };
    reader.readAsDataURL(file);
  }

  const set = (k: keyof Omit<Product, 'id'>, v: unknown) =>
    setForm(f => ({ ...f, [k]: v }));

  function handleScanDetect(val: string) {
    if (scanTarget === 'search') {
      setSearchInput(val);
      setSearch(val);
      setScanTarget(null);
    } else if (scanTarget === 'barcode') {
      const dup = checkBarcodeDuplicate(val);
      if (dup) {
        setBarcodeError(`Bu barkod zaten "${dup.name}" ürününe ait!`);
      } else {
        setBarcodeError('');
        set('barcode', val);
      }
      setScanTarget(null);
    } else if (scanTarget === 'add') {
      setScanTarget(null);
      const existing = products.find(p => p.barcode === val);
      if (existing) {
        // Ürün var → stok ekle modalını aç
        setStockAddProduct(existing);
        setStockAddQty('1');
      } else {
        // Yok → yeni ürün formunu barkodla aç
        openAdd(val);
      }
    }
  }

  const allSelected = filtered.length > 0 && selected.size === filtered.length;
  const someSelected = selected.size > 0;

  return (
    <>
      <div className="topbar">
        <div>
          <div className="page-title">Ürünler</div>
          <div className="page-sub">{products.length} ürün kayıtlı{someSelected && ` · ${selected.size} seçili`}</div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" onClick={exportCSV} title="Excel olarak dışa aktar">
            <IconDownload size={16} /> <span className="btn-label">Excel</span>
          </button>
          <button className="btn btn-secondary" onClick={downloadTemplate} title="İçeri aktarma taslağı indir">
            <IconTemplate size={16} /> <span className="btn-label">Taslak</span>
          </button>
          <button
            className="btn btn-secondary"
            onClick={() => importRef.current?.click()}
            disabled={importing}
            title="Excel ile içeri aktar"
            style={{ color: 'var(--or)', borderColor: 'rgba(232,93,4,.3)' }}
          >
            <IconUpload size={16} /> <span className="btn-label">{importing ? 'Aktarılıyor...' : 'İçeri Aktar'}</span>
          </button>
          <input ref={importRef} type="file" accept=".xlsx,.xls" style={{ display: 'none' }} onChange={handleImportCSV} />
          {role === 'admin' && (
            <button className="btn btn-secondary" onClick={fixDuplicateCodes} title="Çakışan/Türkçe kodları düzelt" style={{ color: '#f87171', borderColor: 'rgba(248,113,113,.3)' }}>
              <IconRefresh size={16} /> <span className="btn-label">Kodu Düzelt</span>
            </button>
          )}
          {role === 'admin' && (
            <button className="btn btn-secondary" onClick={applyRecommendedPrices} title="Tüm ürünlere tavsiye fiyat uygula" style={{ color: '#34d399', borderColor: 'rgba(52,211,153,.3)' }}>
              <IconRefresh size={16} /> <span className="btn-label">Tavsiye Fiyat Uygula</span>
            </button>
          )}
          <div style={{ position: 'relative' }}>
            {addMenuOpen && <div onClick={() => setAddMenuOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 99 }} />}
            <button className="btn btn-primary" onClick={() => setAddMenuOpen(v => !v)}>
              <IconPlus size={16} /> <span className="btn-label">Yeni Ürün</span>
            </button>
            {addMenuOpen && (
              <div style={{ position: 'absolute', top: '100%', right: 0, marginTop: 6, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10, boxShadow: '0 4px 20px rgba(0,0,0,.15)', zIndex: 100, minWidth: 180, overflow: 'hidden' }}>
                <button onClick={() => { setAddMenuOpen(false); setScanTarget('add'); }} style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '12px 16px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-1)', fontSize: 14, fontWeight: 600 }}>
                  <IconScan size={17} color="var(--or)" /> Barkod Okut
                </button>
                <div style={{ height: 1, background: 'var(--border)' }} />
                <button onClick={() => { setAddMenuOpen(false); openAdd(); }} style={{ display: 'flex', alignItems: 'center', gap: 10, width: '100%', padding: '12px 16px', background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-1)', fontSize: 14, fontWeight: 600 }}>
                  <IconPlus size={17} /> Manuel Giriş
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Seçili ürün action bar */}
      {someSelected && (
        <div style={{
          background: 'var(--or-tint)', borderBottom: '1px solid rgba(232,93,4,.25)',
          padding: '10px 24px', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap',
        }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--or)', flex: 1 }}>
            {selected.size} ürün seçildi
          </span>
          <button className="btn btn-secondary btn-sm" onClick={() => { setBulkOpen(true); setBulkValue(''); }}
            style={{ color: 'var(--or)', borderColor: 'rgba(232,93,4,.4)' }}>
            💰 Fiyat Güncelle
          </button>
          <button className="btn btn-sm" style={{ background: 'rgba(248,113,113,.12)', color: '#F87171' }}
            onClick={bulkDelete}>
            🗑 Sil ({selected.size})
          </button>
          <button className="btn btn-secondary btn-sm" onClick={() => setSelected(new Set())}>
            İptal
          </button>
        </div>
      )}

      <div className="page-content">
        <div className="card">
          <div className="card-header">
            <div style={{ position: 'relative', flex: 1, maxWidth: 380, display: 'flex', alignItems: 'center', gap: 6 }}>
              <div style={{ position: 'relative', flex: 1 }}>
                <IconSearch size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-3)' }} />
                <input
                  className="form-input"
                  style={{ paddingLeft: 32, paddingRight: 36, height: 36 }}
                  placeholder="İsim, kod veya barkod ara..."
                  value={searchInput}
                  onChange={e => setSearchInput(e.target.value)}
                />
              </div>
              <button
                title="Kamera ile barkod tara"
                onClick={() => setScanTarget('search')}
                style={{ background: 'var(--or-tint)', border: '1px solid rgba(232,93,4,.3)', borderRadius: 8, width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0, color: 'var(--or)' }}
              >
                <IconScan size={16} />
              </button>
            </div>
          </div>

          {/* Filtre çubuğu */}
          <div style={{ padding: '0 16px 12px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {usedCatNames.length > 0 && (
              <select
                className="form-input"
                value={catFilter}
                onChange={e => setCatFilter(e.target.value)}
                style={{ height: 36, fontSize: 13, minWidth: 0, flex: '1 1 180px', maxWidth: 320 }}
              >
                <option value="">Tüm Kategoriler ({products.length})</option>
                {usedCatNames.map(cat => (
                  <option key={cat} value={cat!}>
                    {cat} ({products.filter(p => p.catName === cat).length})
                  </option>
                ))}
              </select>
            )}
            {catFilter && (
              <button
                onClick={() => setCatFilter('')}
                style={{ height: 36, padding: '0 12px', borderRadius: 8, fontSize: 12, cursor: 'pointer', border: '1px solid var(--border)', background: 'none', color: 'var(--text-3)' }}
              >
                Filtreyi Temizle
              </button>
            )}
          </div>

          {/* Desktop table */}
          <div className="table-wrap mob-hide-table">
            {loading ? (
              <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-3)' }}>Yükleniyor...</div>
            ) : filtered.length === 0 ? (
              <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-3)' }}>Ürün bulunamadı</div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th style={{ width: 36 }}>
                      <input type="checkbox" checked={allSelected} onChange={toggleSelectAll}
                        style={{ cursor: 'pointer', width: 15, height: 15, accentColor: 'var(--or)' }} />
                    </th>
                    <th>Foto</th><th>Ürün Adı</th><th>Kod</th><th>Barkod</th>
                    <th>Kategori</th>
                    <th>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        Maliyet
                        <button onClick={() => setShowCost(v => !v)} title={showCost ? 'Gizle' : 'Göster'}
                          style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2, color: showCost ? 'var(--or)' : 'var(--text-3)', display: 'flex', alignItems: 'center' }}>
                          {showCost ? <IconEye size={13} /> : <IconEyeOff size={13} />}
                        </button>
                      </div>
                    </th>
                    <th>Liste / Toptan</th><th>Stok</th><th></th>
                  </tr>
                </thead>
                <tbody>
                  {paged.map(p => (
                    <tr key={p.id} onClick={() => setDetailProduct(p)} style={{ background: selected.has(p.id!) ? 'rgba(232,93,4,.06)' : undefined, cursor: 'pointer' }}>
                      <td style={{ width: 36 }}>
                        <input type="checkbox" checked={selected.has(p.id!)}
                          onClick={e => e.stopPropagation()}
                          onChange={() => toggleSelect(p.id!)}
                          style={{ cursor: 'pointer', width: 15, height: 15, accentColor: 'var(--or)' }} />
                      </td>
                      <td>
                        {p.photo
                          ? <img
                              src={p.photo} alt={p.name} className="prod-img-thumb"
                              onMouseEnter={e => setHoverImg({ src: p.photo!, x: e.clientX, y: e.clientY })}
                              onMouseMove={e => setHoverImg(h => h ? { ...h, x: e.clientX, y: e.clientY } : null)}
                              onMouseLeave={() => setHoverImg(null)}
                            />
                          : <div className="prod-img-empty"><IconPhoto size={28} color="var(--text-3)" /></div>
                        }
                      </td>
                      <td style={{ fontWeight: 600 }}>
                        {p.name}
                        {p.variants && p.variants.length > 0 && (
                          <span style={{ marginLeft: 6, fontSize: 10, background: 'rgba(139,92,246,.12)', color: '#8B5CF6', padding: '2px 7px', borderRadius: 5, fontWeight: 700, verticalAlign: 'middle' }}>
                            {p.variants.length} varyant
                          </span>
                        )}
                      </td>
                      <td>{p.code ? <code style={{ background: 'var(--surface-2)', padding: '2px 7px', borderRadius: 4, fontSize: 11, color: 'var(--text-2)', whiteSpace: 'nowrap' }}>{p.code}</code> : <span style={{ color: 'var(--text-3)' }}>—</span>}</td>
                      <td style={{ color: 'var(--text-3)', fontSize: 12 }}>{p.barcode || '—'}</td>
                      <td>{p.catName ? <span className="badge badge-blue">{p.catName}</span> : '—'}</td>
                      {/* Maliyet — inline edit, gizlenebilir */}
                      {showCost ? (
                        <InlineCell pid={p.id!} field="costUsd" ie={inlineEdit} onStart={e => startInline(e, p, 'costUsd')} onSave={saveInline} onCancel={() => setInlineEdit(null)} onChange={setInlineEdit}>
                          {p.costUsd && p.costUsd > 0 ? (
                            <span title="Tıkla ve düzenle" style={{ borderBottom: '1px dashed var(--border-2)', cursor: 'text' }}>
                              ₺{effectiveCost(p).toLocaleString('tr-TR', { maximumFractionDigits: 0 })}<span style={{ fontSize: 10, color: 'var(--text-3)', marginLeft: 4 }}>(${p.costUsd})</span>
                            </span>
                          ) : <span style={{ color: 'var(--text-3)', borderBottom: '1px dashed var(--border-2)', cursor: 'text' }}>—</span>}
                        </InlineCell>
                      ) : (
                        <td><span style={{ fontSize: 12, color: 'var(--text-3)' }}>••••</span></td>
                      )}
                      {/* Liste + Toptan */}
                      <InlineCell pid={p.id!} field="list" ie={inlineEdit} onStart={e => startInline(e, p, 'list')} onSave={saveInline} onCancel={() => setInlineEdit(null)} onChange={setInlineEdit} fw>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                          <span title={role === 'admin' ? 'Tıkla ve düzenle' : undefined} style={{ borderBottom: role === 'admin' ? '1px dashed var(--border-2)' : 'none', cursor: role === 'admin' ? 'text' : 'default' }}>₺{(p.list ?? 0).toLocaleString('tr-TR')}</span>
                          {(() => { const w = wholesaleAt100(p.list); return w ? <span style={{ fontSize: 10, color: '#34d399', fontWeight: 600 }}>₺{Math.round(w).toLocaleString('tr-TR')} toptan</span> : null; })()}
                        </div>
                      </InlineCell>
                      {/* Stok — inline edit */}
                      <InlineCell pid={p.id!} field="stock" ie={inlineEdit} onStart={e => startInline(e, p, 'stock')} onSave={saveInline} onCancel={() => setInlineEdit(null)} onChange={setInlineEdit} w={64}>
                        <span title="Tıkla ve düzenle" style={{ fontWeight: 700, color: p.stock <= 5 ? '#F87171' : p.stock <= 15 ? '#FCD34D' : '#4ADE80', borderBottom: '1px dashed var(--border-2)', cursor: 'text' }}>{p.stock}</span>
                      </InlineCell>
                      <td>
                        <div style={{ display: 'flex', gap: 6 }} onClick={e => e.stopPropagation()}>
                          <button className="btn btn-secondary btn-sm" onClick={() => openEdit(p)} title="Düzenle"><IconEdit size={13} /></button>
                          <button className="btn btn-secondary btn-sm" onClick={() => openCopy(p)} title="Kopyala" style={{ color: 'var(--or)' }}><IconCopy size={13} /></button>
                          {role === 'admin' && <button className="btn btn-sm" style={{ background: 'rgba(248,113,113,.1)', color: '#F87171' }} onClick={() => remove(p.id!)} title="Sil"><IconTrash size={13} /></button>}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Mobile card list */}
          <div className="mob-card-list" style={{ padding: '8px 0' }}>
            {loading ? (
              <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-3)' }}>Yükleniyor...</div>
            ) : filtered.length === 0 ? (
              <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-3)' }}>Ürün bulunamadı</div>
            ) : paged.map(p => (
              <div key={p.id} onClick={() => setDetailProduct(p)} style={{ display: 'flex', gap: 10, padding: '12px 14px', borderBottom: '1px solid var(--border)', alignItems: 'center', background: selected.has(p.id!) ? 'rgba(232,93,4,.06)' : undefined, cursor: 'pointer' }}>
                <input type="checkbox" checked={selected.has(p.id!)} onChange={() => toggleSelect(p.id!)}
                  style={{ cursor: 'pointer', width: 16, height: 16, flexShrink: 0, accentColor: 'var(--or)' }} />
                {p.photo
                  ? <img src={p.photo} alt={p.name} style={{ width: 68, height: 68, objectFit: 'contain', borderRadius: 10, flexShrink: 0, background: '#fff' }} />
                  : <div style={{ width: 68, height: 68, background: 'var(--surface-2)', borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><IconPhoto size={24} color="var(--text-3)" /></div>
                }
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-1)', marginBottom: 3 }}>{p.name}</div>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
                    {p.code && <code style={{ background: 'var(--surface-2)', padding: '1px 6px', borderRadius: 4, fontSize: 10, color: 'var(--text-2)' }}>{p.code}</code>}
                    {p.catName && <span className="badge badge-blue" style={{ fontSize: 10 }}>{p.catName}</span>}
                  </div>
                  <div style={{ display: 'flex', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                    {showCost && (
                      <MobInline pid={p.id!} field="costUsd" ie={inlineEdit} onStart={e => startInline(e, p, 'costUsd')} onSave={saveInline} onCancel={() => setInlineEdit(null)} onChange={setInlineEdit} label="$" w={64}>
                        {p.costUsd ? `$${p.costUsd}` : '—'}
                      </MobInline>
                    )}
                    <MobInline pid={p.id!} field="list" ie={inlineEdit} onStart={e => startInline(e, p, 'list')} onSave={saveInline} onCancel={() => setInlineEdit(null)} onChange={setInlineEdit} label="Liste" w={72}>
                      ₺{(p.list ?? 0).toLocaleString('tr-TR')}
                    </MobInline>
                    {(() => { const w = wholesaleAt100(p.list); return w ? <span style={{ fontSize: 11, color: '#34d399', fontWeight: 600 }}>₺{Math.round(w).toLocaleString('tr-TR')} T</span> : null; })()}
                    <MobInline pid={p.id!} field="stock" ie={inlineEdit} onStart={e => startInline(e, p, 'stock')} onSave={saveInline} onCancel={() => setInlineEdit(null)} onChange={setInlineEdit} label="Stok" w={52} color={p.stock <= 5 ? '#F87171' : p.stock <= 15 ? '#FCD34D' : '#4ADE80'}>
                      {p.stock}
                    </MobInline>
                  </div>
                  {p.variants && p.variants.length > 0 && (
                    <div style={{ display: 'flex', gap: 4, marginTop: 5, flexWrap: 'wrap' }}>
                      {p.variants.map((v, i) => (
                        <span key={i} style={{ fontSize: 10, background: 'var(--surface-2)', border: '1px solid var(--border)', padding: '2px 7px', borderRadius: 5, color: 'var(--text-2)', whiteSpace: 'nowrap' }}>
                          {v.size} · {v.color} <span style={{ color: 'var(--text-3)' }}>({v.stock})</span>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5, flexShrink: 0 }}>
                  <button className="btn btn-secondary btn-sm" onClick={() => openEdit(p)}><IconEdit size={13} /></button>
                  <button className="btn btn-secondary btn-sm" onClick={() => openCopy(p)} style={{ color: 'var(--or)' }}><IconCopy size={13} /></button>
                  {role === 'admin' && <button className="btn btn-sm" style={{ background: 'rgba(248,113,113,.1)', color: '#F87171' }} onClick={() => remove(p.id!)}><IconTrash size={13} /></button>}
                </div>
              </div>
            ))}
          </div>

          {/* Pagination */}
          <Pagination page={page} total={filtered.length} pageSize={PAGE_SIZE} onChange={p => { setPage(p); window.scrollTo(0,0); }} />
        </div>
      </div>

      {/* ── Mobil FAB (speed dial) ── */}
      {fabOpen && (
        <div onClick={() => setFabOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 199 }} />
      )}
      <div style={{ position: 'fixed', bottom: 'calc(var(--bottom-nav-h) + 16px)', right: 18, zIndex: 200, display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 10 }}
        className="mob-fab-group">
        {/* Sub buttons */}
        {fabOpen && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ background: 'rgba(0,0,0,.75)', color: '#fff', fontSize: 12, fontWeight: 600, padding: '4px 10px', borderRadius: 8, whiteSpace: 'nowrap' }}>Manuel Ekle</span>
              <button onClick={() => openAdd()} style={{ width: 46, height: 46, borderRadius: '50%', background: 'var(--card)', border: '1px solid var(--border)', color: 'var(--text-1)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', boxShadow: '0 2px 10px rgba(0,0,0,.3)' }}>
                <IconPlus size={20} />
              </button>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ background: 'rgba(0,0,0,.75)', color: '#fff', fontSize: 12, fontWeight: 600, padding: '4px 10px', borderRadius: 8, whiteSpace: 'nowrap' }}>Barkod ile Ekle</span>
              <button onClick={() => { setFabOpen(false); setScanTarget('add'); }} style={{ width: 46, height: 46, borderRadius: '50%', background: 'var(--card)', border: '1px solid var(--border)', color: 'var(--or)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', boxShadow: '0 2px 10px rgba(0,0,0,.3)' }}>
                <IconScan size={20} />
              </button>
            </div>
          </>
        )}
        {/* Ana FAB */}
        <button
          className="mob-fab"
          onClick={() => setFabOpen(v => !v)}
          style={{ transform: fabOpen ? 'rotate(45deg)' : 'none', transition: 'transform .2s' }}
        >
          <IconPlus size={22} />
        </button>
      </div>

      {/* Stok Ekle Modalı (barkod okutunca mevcut ürün) */}
      {stockAddProduct && (() => {
        const p = stockAddProduct;
        async function saveStockAdd() {
          const qty = parseInt(stockAddQty) || 0;
          if (qty <= 0) return;
          setStockAddSaving(true);
          try {
            const newStock = (p.stock || 0) + qty;
            await updateDoc(doc(db, 'products', p.id!), { stock: newStock });
            setProducts(prev => prev.map(x => x.id === p.id ? { ...x, stock: newStock } : x));
            showToast(`✅ "${p.name}" — ${qty} adet stok eklendi`);
            setStockAddProduct(null);
          } finally {
            setStockAddSaving(false);
          }
        }
        return (
          <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setStockAddProduct(null)}>
            <div className="modal-box" style={{ maxWidth: 400 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 18px 14px', borderBottom: '1px solid var(--border)' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>Stok Ekle</div>
                  <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>Barkod ile bulunan ürün</div>
                </div>
                <button onClick={() => setStockAddProduct(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)' }}><IconX size={18} /></button>
              </div>
              <div style={{ padding: '16px 18px' }}>
                {/* Ürün bilgisi */}
                <div style={{ display: 'flex', gap: 12, alignItems: 'center', padding: 12, background: 'var(--surface-2)', borderRadius: 10, marginBottom: 16 }}>
                  {p.photo && <img src={p.photo} alt="" style={{ width: 56, height: 56, objectFit: 'contain', borderRadius: 8, background: '#fff' }} />}
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-1)' }}>{p.name}</div>
                    {p.code && <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>{p.code}</div>}
                    <div style={{ fontSize: 12, color: 'var(--text-2)', marginTop: 4 }}>Mevcut stok: <strong>{p.stock ?? 0}</strong></div>
                  </div>
                </div>
                {/* Miktar */}
                <div style={{ marginBottom: 16 }}>
                  <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-2)', display: 'block', marginBottom: 6 }}>Eklenecek Miktar</label>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <button onClick={() => setStockAddQty(v => String(Math.max(1, (parseInt(v) || 1) - 1)))} style={{ width: 36, height: 36, borderRadius: 8, background: 'var(--surface-3)', border: '1px solid var(--border)', cursor: 'pointer', fontSize: 18, fontWeight: 700, color: 'var(--text-1)' }}>−</button>
                    <input type="number" min={1} value={stockAddQty} onChange={e => setStockAddQty(e.target.value)} style={{ flex: 1, textAlign: 'center', fontSize: 20, fontWeight: 800, padding: '8px 0', background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text-1)' }} />
                    <button onClick={() => setStockAddQty(v => String((parseInt(v) || 0) + 1))} style={{ width: 36, height: 36, borderRadius: 8, background: 'var(--surface-3)', border: '1px solid var(--border)', cursor: 'pointer', fontSize: 18, fontWeight: 700, color: 'var(--text-1)' }}>+</button>
                  </div>
                </div>
                <button className="btn btn-primary" style={{ width: '100%' }} onClick={saveStockAdd} disabled={stockAddSaving}>
                  {stockAddSaving ? 'Kaydediliyor...' : `Stok Ekle (+${stockAddQty || 0})`}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Toast */}
      {toast && (
        <div style={{ position: 'fixed', bottom: 'calc(var(--bottom-nav-h) + 80px)', left: '50%', transform: 'translateX(-50%)', background: '#1a1a1a', color: '#fff', padding: '10px 18px', borderRadius: 10, fontSize: 13, fontWeight: 600, zIndex: 999, boxShadow: '0 4px 20px rgba(0,0,0,.4)', border: '1px solid rgba(255,255,255,.1)', whiteSpace: 'nowrap', maxWidth: '90vw', textAlign: 'center' }}>
          {toast}
        </div>
      )}

      {/* Ürün Formu Modal */}
      {open && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setOpen(false)}>
          <div className="modal-box">

            {/* Header */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 18px 12px', borderBottom: '1px solid var(--border)' }}>
              <h3 style={{ fontSize: 16, fontWeight: 700 }}>{editing ? 'Ürünü Düzenle' : 'Yeni Ürün'}</h3>
              <button onClick={() => setOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)', padding: 4 }}><IconX size={20} /></button>
            </div>

            <div style={{ padding: '14px 18px 0' }}>
              {/* Photo */}
              <div style={{ textAlign: 'center', marginBottom: 14 }}>
                {form.photo
                  ? <img src={form.photo} alt="" style={{ width: 80, height: 80, objectFit: 'cover', borderRadius: 10, marginBottom: 8, display: 'block', margin: '0 auto 8px' }} />
                  : <div style={{ width: 80, height: 80, background: 'var(--surface-2)', borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 8px' }}><IconPhoto size={28} color="var(--text-3)" /></div>
                }
                <input ref={photoRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handlePhoto} />
                <button className="btn btn-secondary btn-sm" onClick={() => photoRef.current?.click()}>
                  <IconCamera size={13} /> Fotoğraf Seç
                </button>
              </div>

              {/* Kategori + Ürün Adı */}
              <div className="form-row-2">
                <div className="form-group">
                  <label className="form-label">Kategori</label>
                  <select className="form-input" value={form.catName} onChange={e => handleCatChange(e.target.value)}>
                    <option value="">Kategori Seç</option>
                    {categories.map(c => <option key={c.id} value={c.name}>{c.name}</option>)}
                  </select>
                </div>
                <div className="form-group">
                  <label className="form-label">Ürün Adı *</label>
                  <input className="form-input" value={form.name} onChange={e => set('name', e.target.value)} placeholder="Sırt Çantası M" />
                </div>
              </div>

              {/* Ürün Kodu + Barkod */}
              <div className="form-row-2">
                <div className="form-group">
                  <label className="form-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>Stok Kodu</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      {form.catName && (
                        <button type="button" onClick={regenerateCode} title="Yeniden üret"
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--or)', display: 'flex', alignItems: 'center', padding: 0 }}>
                          <IconRefresh size={12} />
                        </button>
                      )}
                      <label style={{ fontWeight: 400, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 3, fontSize: 10 }}>
                        <input type="checkbox" checked={codeManual} onChange={e => setCodeManual(e.target.checked)} />
                        Manuel
                      </label>
                    </div>
                  </label>
                  <input
                    className="form-input"
                    value={form.code}
                    onChange={e => { setCodeManual(true); set('code', e.target.value); }}
                    placeholder={form.catName ? autoCode(form.catName) || 'Otomatik' : 'Kategori seçin'}
                    style={{ fontFamily: 'monospace', background: codeManual ? undefined : 'rgba(232,93,4,.05)', borderColor: codeManual ? undefined : 'rgba(232,93,4,.3)' }}
                  />
                  {!codeManual && form.catName && (
                    <div style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 3 }}>Otomatik üretiliyor</div>
                  )}
                </div>

                <div className="form-group">
                  <label className="form-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>Barkod (EAN-13)</span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <button type="button" onClick={() => { setBarcodeError(''); setScanTarget('barcode'); }} title="Kamera ile tara"
                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--or)', display: 'flex', alignItems: 'center', padding: 0 }}>
                        <IconScan size={13} />
                      </button>
                      {!editing && (
                        <button type="button" onClick={() => { set('barcode', generateBarcode(products)); setBarcodeError(''); }} title="Yeni barkod üret"
                          style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--or)', display: 'flex', alignItems: 'center', padding: 0 }}>
                          <IconRefresh size={12} />
                        </button>
                      )}
                    </div>
                  </label>
                  <input
                    className="form-input"
                    value={form.barcode}
                    onChange={e => { set('barcode', e.target.value); if (barcodeError) setBarcodeError(''); }}
                    onBlur={e => {
                      const dup = checkBarcodeDuplicate(e.target.value);
                      setBarcodeError(dup ? `Bu barkod zaten "${dup.name}" ürününe ait!` : '');
                    }}
                    placeholder="8690000000000"
                    style={{ fontFamily: 'monospace', letterSpacing: 1, borderColor: barcodeError ? '#f87171' : undefined }}
                  />
                  {barcodeError
                    ? <div style={{ fontSize: 11, color: '#f87171', marginTop: 3, fontWeight: 600 }}>⚠️ {barcodeError}</div>
                    : !editing && form.barcode && <div style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 3 }}>EAN-13 otomatik üretildi</div>
                  }
                </div>
              </div>

              {/* Fiyat + Stok */}
              <div className="form-row-3">
                <div className="form-group">
                  <label className="form-label" style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                    <span style={{ color: 'var(--or)', fontWeight: 700 }}>Maliyet ($)</span>
                    <span style={{ fontSize: 10, background: 'var(--or-tint)', color: 'var(--or)', padding: '1px 6px', borderRadius: 4, fontWeight: 600 }}>Birincil</span>
                  </label>
                  <div style={{ position: 'relative' }}>
                    <input
                      className="form-input"
                      data-decimal-skip="true"
                      value={costUsdInput} onFocus={selectAll}
                      placeholder="0"
                      style={{ paddingRight: 30, borderColor: form.costUsd ? 'rgba(232,93,4,.4)' : undefined }}
                      onKeyDown={e => {
                        if (e.key === '.' || e.key === ',') {
                          e.preventDefault();
                          const el = e.currentTarget;
                          const s = el.selectionStart ?? el.value.length;
                          const end = el.selectionEnd ?? s;
                          if (el.value.includes(',')) return;
                          const next = el.value.slice(0, s) + ',' + el.value.slice(end);
                          setCostUsdInput(next);
                          const costUsd = parseFloat(next.replace(',', '.')) || 0;
                          setForm(f => ({ ...f, costUsd, list: listManual ? f.list : recommendedList(costUsd * usdRate || f.cost) }));
                          requestAnimationFrame(() => el.setSelectionRange(s + 1, s + 1));
                        }
                      }}
                      onChange={e => {
                        const val = e.target.value.replace(/[^0-9,]/g, '');
                        setCostUsdInput(val);
                        const costUsd = parseFloat(val.replace(',', '.')) || 0;
                        setForm(f => ({
                          ...f, costUsd,
                          list: listManual ? f.list : recommendedList(costUsd * usdRate || f.cost),
                        }));
                      }}
                    />
                    <span style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', fontSize: 12, color: 'var(--text-3)', fontWeight: 700 }}>$</span>
                  </div>
                  {(form.costUsd ?? 0) > 0 && (
                    <div style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 3 }}>
                      ≈ ₺{(form.costUsd! * usdRate).toLocaleString('tr-TR', { maximumFractionDigits: 0 })} · kur {usdRate.toFixed(2)}
                    </div>
                  )}
                </div>
                <div className="form-group">
                  <label className="form-label" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span>Liste Fiyatı (₺)</span>
                    {role === 'admin' && ((form.costUsd ?? 0) > 0 || form.cost > 0) && (
                      <button
                        type="button"
                        onClick={() => {
                          const base = (form.costUsd ?? 0) > 0 ? form.costUsd! * usdRate : form.cost;
                          setForm(f => ({ ...f, list: recommendedList(base) }));
                          setListManual(false);
                        }}
                        title="Tavsiye fiyatına sıfırla"
                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--or)', display: 'flex', alignItems: 'center', gap: 3, fontSize: 10, fontWeight: 600, padding: 0 }}
                      >
                        <IconRefresh size={11} /> Tavsiye
                      </button>
                    )}
                  </label>
                  <input
                    className="form-input" inputMode="decimal"
                    value={form.list || ''} onFocus={selectAll}
                    placeholder="0"
                    readOnly={role !== 'admin'}
                    onChange={role === 'admin' ? (e => { setListManual(true); set('list', parseFloat(e.target.value.replace(',', '.')) || 0); }) : undefined}
                    style={{
                      borderColor: !listManual && ((form.costUsd ?? 0) > 0 || form.cost > 0) ? 'rgba(232,93,4,.4)' : undefined,
                      background: role !== 'admin' ? 'var(--surface-2)' : (!listManual && ((form.costUsd ?? 0) > 0 || form.cost > 0) ? 'rgba(232,93,4,.04)' : undefined),
                      cursor: role !== 'admin' ? 'not-allowed' : undefined,
                    }}
                  />
                  {(() => {
                    const base = (form.costUsd ?? 0) > 0 ? form.costUsd! * usdRate : form.cost;
                    if (!base || base <= 0) return null;
                    const currentMargin = form.list > 0 ? ((form.list - base) / base * 100) : null;
                    const isLow = currentMargin !== null && currentMargin < MIN_MARGIN;
                    const isHigh = currentMargin !== null && currentMargin >= 30;
                    return (
                      <div style={{ marginTop: 4, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        {listManual && currentMargin !== null && (
                          <span style={{
                            fontSize: 11, fontWeight: 700, padding: '3px 8px', borderRadius: 6,
                            background: isLow ? 'rgba(248,113,113,.15)' : isHigh ? 'rgba(34,197,94,.15)' : 'rgba(232,93,4,.15)',
                            color: isLow ? '#f87171' : isHigh ? '#4ade80' : '#E85D04',
                            border: `1px solid ${isLow ? 'rgba(248,113,113,.35)' : isHigh ? 'rgba(34,197,94,.35)' : 'rgba(232,93,4,.35)'}`,
                          }}>
                            {isLow ? '⚠ ' : isHigh ? '✓ ' : ''}Mevcut kâr: %{currentMargin.toFixed(0)}
                          </span>
                        )}
                        <span style={{ fontSize: 10, color: 'var(--text-3)', lineHeight: 1.4 }}>
                          {listManual
                            ? `Tavsiye: ₺${recommendedList(base).toLocaleString('tr-TR')} · %${MIN_MARGIN} kâr`
                            : `%${MIN_MARGIN} kâr · %${MAX_DISCOUNT} iskonto sonrası ₺${(form.list * (1 - MAX_DISCOUNT / 100)).toFixed(0)}`
                          }
                        </span>
                      </div>
                    );
                  })()}
                </div>
              </div>
              {variants.length === 0 && (
                <div className="form-row-3" style={{ marginTop: 0 }}>
                  <div className="form-group">
                    <label className="form-label">Stok Adedi</label>
                    <input className="form-input" type="number" min={0} value={form.stock} onFocus={selectAll} onChange={e => set('stock', parseInt(e.target.value) || 0)} />
                  </div>
                </div>
              )}
              {/* Model + Renk */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 8 }}>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Model <span style={{ color: 'var(--text-3)', fontWeight: 400 }}>(opsiyonel)</span></label>
                  <input className="form-input" placeholder="örn: Classic, Sport, Premium…" value={form.model || ''} onChange={e => set('model', e.target.value)} />
                </div>
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Renk <span style={{ color: 'var(--text-3)', fontWeight: 400 }}>(opsiyonel)</span></label>
                  <input className="form-input" placeholder="örn: Lacivert, Kahverengi…" value={form.color || ''} onChange={e => set('color', e.target.value)} />
                </div>
              </div>

              {/* Opsiyonlar */}
              {globalOptions.length > 0 && (() => {
                const selectedCount = (form.productOptions || []).length;
                return (
                  <div style={{ marginTop: 14, border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden' }}>
                    <button
                      type="button"
                      onClick={() => setProductOptsOpen(v => !v)}
                      style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', background: 'var(--surface-2)', border: 'none', cursor: 'pointer', textAlign: 'left' }}
                    >
                      <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)' }}>
                        Opsiyonlar
                        {selectedCount > 0 && (
                          <span style={{ marginLeft: 8, fontSize: 11, background: 'rgba(232,93,4,.15)', color: '#E85D04', padding: '1px 8px', borderRadius: 10, fontWeight: 700 }}>
                            {selectedCount} seçili
                          </span>
                        )}
                      </span>
                      <IconChevronDown size={16} style={{ color: 'var(--text-3)', transform: productOptsOpen ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />
                    </button>
                    {productOptsOpen && (
                      <div style={{ padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {globalOptions.map(opt => {
                          const existing = (form.productOptions || []).find(po => po.optionId === opt.id);
                          const checked = !!existing;
                          return (
                            <div key={opt.id} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <input
                                type="checkbox"
                                id={`opt-${opt.id}`}
                                checked={checked}
                                onChange={e => {
                                  const cur = form.productOptions || [];
                                  if (e.target.checked) {
                                    set('productOptions', [...cur, { optionId: opt.id, price: opt.price }]);
                                  } else {
                                    set('productOptions', cur.filter(po => po.optionId !== opt.id));
                                  }
                                }}
                                style={{ width: 16, height: 16, accentColor: 'var(--or)', cursor: 'pointer', flexShrink: 0 }}
                              />
                              <label htmlFor={`opt-${opt.id}`} style={{ fontSize: 13, color: 'var(--text-1)', flex: 1, cursor: 'pointer' }}>{opt.name}</label>
                              {checked ? (
                                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                                  <input
                                    type="number"
                                    min={0}
                                    value={existing!.price}
                                    onChange={e => {
                                      const val = parseFloat(e.target.value) || 0;
                                      set('productOptions', (form.productOptions || []).map(po =>
                                        po.optionId === opt.id ? { ...po, price: val } : po
                                      ));
                                    }}
                                    style={{ width: 80, padding: '4px 8px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--surface)', color: 'var(--text-1)', fontSize: 13, outline: 'none' }}
                                  />
                                  <span style={{ fontSize: 12, color: 'var(--text-3)' }}>₺</span>
                                  {existing!.price !== opt.price && (
                                    <span style={{ fontSize: 10, color: 'var(--text-3)' }}>(def: ₺{opt.price})</span>
                                  )}
                                </div>
                              ) : (
                                <span style={{ fontSize: 12, color: 'var(--text-3)' }}>₺{opt.price}</span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Varyantlar */}
            <div style={{ borderTop: '1px solid var(--border)', padding: '14px 18px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <label className="form-label" style={{ margin: 0, fontWeight: 700 }}>
                  Beden / Renk Varyantları
                </label>
                {variants.length > 0 && (
                  <span style={{ fontSize: 11, color: 'var(--text-3)' }}>
                    Toplam stok: <strong style={{ color: 'var(--text-1)' }}>{variants.reduce((s, v) => s + (v.stock || 0), 0)}</strong>
                  </span>
                )}
              </div>

              {/* Varyant ekleme satırı */}
              <div style={{ display: 'flex', gap: 6, marginBottom: variants.length > 0 ? 10 : 0 }}>
                <input
                  className="form-input"
                  placeholder="Beden (S, M, L, 38…)"
                  value={varSize}
                  onChange={e => setVarSize(e.target.value)}
                  style={{ flex: 1, height: 36 }}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && varSize && varColor) {
                      e.preventDefault();
                      const stock = parseInt(varStock) || 0;
                      setVariants(v => [...v, { size: varSize.trim(), color: varColor.trim(), stock }]);
                      resetVariantInputs();
                    }
                  }}
                />
                <input
                  className="form-input"
                  placeholder="Renk (Siyah, Kırmızı…)"
                  value={varColor}
                  onChange={e => setVarColor(e.target.value)}
                  style={{ flex: 1, height: 36 }}
                  onKeyDown={e => {
                    if (e.key === 'Enter' && varSize && varColor) {
                      e.preventDefault();
                      const stock = parseInt(varStock) || 0;
                      setVariants(v => [...v, { size: varSize.trim(), color: varColor.trim(), stock }]);
                      resetVariantInputs();
                    }
                  }}
                />
                <input
                  className="form-input"
                  type="number" min={0}
                  placeholder="Stok"
                  value={varStock}
                  onChange={e => setVarStock(e.target.value)}
                  onFocus={selectAll}
                  style={{ width: 72, height: 36 }}
                />
                <button
                  type="button"
                  disabled={!varSize.trim() || !varColor.trim()}
                  onClick={() => {
                    const stock = parseInt(varStock) || 0;
                    setVariants(v => [...v, { size: varSize.trim(), color: varColor.trim(), stock }]);
                    resetVariantInputs();
                  }}
                  style={{
                    height: 36, padding: '0 14px', borderRadius: 8, border: 'none', cursor: 'pointer',
                    background: varSize.trim() && varColor.trim() ? 'var(--or)' : 'var(--surface-3)',
                    color: varSize.trim() && varColor.trim() ? '#fff' : 'var(--text-3)',
                    fontWeight: 700, fontSize: 18, flexShrink: 0, transition: 'all .15s',
                  }}
                >+</button>
              </div>

              {/* Varyant listesi */}
              {variants.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {variants.map((v, i) => (
                    <div key={i} style={{
                      display: 'flex', alignItems: 'center', gap: 8,
                      background: 'var(--surface-2)', borderRadius: 8, padding: '7px 10px',
                    }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-1)', minWidth: 60 }}>{v.size}</span>
                      <span style={{ fontSize: 12, color: 'var(--text-2)', flex: 1 }}>{v.color}</span>
                      <input
                        type="number" min={0}
                        value={v.stock}
                        onChange={e => setVariants(prev => prev.map((x, j) => j === i ? { ...x, stock: parseInt(e.target.value) || 0 } : x))}
                        onFocus={selectAll}
                        style={{
                          width: 64, padding: '4px 8px', borderRadius: 6, border: '1px solid var(--border-2)',
                          background: 'var(--surface-3)', color: 'var(--text-1)', fontSize: 13, textAlign: 'center',
                        }}
                      />
                      <span style={{ fontSize: 11, color: 'var(--text-3)' }}>adet</span>
                      <button
                        type="button"
                        onClick={() => setVariants(prev => prev.filter((_, j) => j !== i))}
                        style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#F87171', padding: 2 }}
                      >
                        <IconX size={14} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Footer */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10, padding: '8px 18px 12px' }}>
              <button className="btn btn-secondary" onClick={() => setOpen(false)} style={{ width: '100%' }}>İptal</button>
              <button className="btn btn-primary" onClick={save} disabled={saving || !form.name.trim() || !!barcodeError} style={{ width: '100%' }}>
                {saving ? 'Kaydediliyor...' : editing ? 'Güncelle' : 'Kaydet'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Toplu Fiyat Güncelleme Modalı */}
      {bulkOpen && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setBulkOpen(false)}>
          <div className="modal-box" style={{ maxWidth: 400 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 18px 14px', borderBottom: '1px solid var(--border)' }}>
              <h3 style={{ fontSize: 16, fontWeight: 700 }}>Toplu Fiyat Güncelle</h3>
              <button onClick={() => setBulkOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)' }}><IconX size={20} /></button>
            </div>
            <div style={{ padding: '16px 18px' }}>
              <div style={{ fontSize: 13, color: 'var(--text-3)', marginBottom: 14 }}>
                {selected.size} ürün güncellenecek
              </div>

              {/* Alan seçimi: Liste Fiyatı / Maliyet */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
                {([['list', '₺ Liste Fiyatı'], ['cost', '$ Maliyet']] as const).map(([f, label]) => (
                  <button key={f} onClick={() => { setBulkField(f); setBulkValue(''); }} style={{
                    padding: '9px', borderRadius: 8, cursor: 'pointer', fontWeight: 700, fontSize: 13,
                    border: `2px solid ${bulkField === f ? 'var(--or)' : 'var(--border-2)'}`,
                    background: bulkField === f ? 'var(--or-tint)' : 'transparent',
                    color: bulkField === f ? 'var(--or)' : 'var(--text-2)',
                  }}>{label}</button>
                ))}
              </div>

              {/* Yüzde / Tutar seçimi — sadece liste fiyatında */}
              {bulkField === 'list' && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
                  {(['percent', 'amount'] as const).map(t => (
                    <button key={t} onClick={() => setBulkType(t)} style={{
                      padding: '8px', borderRadius: 8, cursor: 'pointer', fontWeight: 600, fontSize: 12,
                      border: `1.5px solid ${bulkType === t ? 'var(--or)' : 'var(--border-2)'}`,
                      background: bulkType === t ? 'var(--or-tint)' : 'transparent',
                      color: bulkType === t ? 'var(--or)' : 'var(--text-2)',
                    }}>
                      {t === 'percent' ? '% Yüzde' : '₺ Tutar'}
                    </button>
                  ))}
                </div>
              )}

              <div className="form-group">
                <label className="form-label">
                  {bulkField === 'cost'
                    ? 'Dolar Değişim (+ artış, - azalma)'
                    : bulkType === 'percent' ? 'Yüzde Değişim (+ artış, - indirim)' : 'Tutar Değişim (+ artış, - indirim)'}
                </label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    className="form-input"
                    inputMode="decimal"
                    value={bulkValue}
                    onChange={e => setBulkValue(e.target.value.replace(',', '.'))}
                    placeholder={bulkField === 'cost' ? 'örn: 2 veya -1.5' : bulkType === 'percent' ? 'örn: 10 veya -5' : 'örn: 50 veya -20'}
                    style={{ fontSize: 20, fontWeight: 700, textAlign: 'center' }}
                    onFocus={e => e.target.select()}
                  />
                  <span style={{ fontSize: 22, fontWeight: 700, color: 'var(--text-3)', flexShrink: 0 }}>
                    {bulkField === 'cost' ? '$' : bulkType === 'percent' ? '%' : '₺'}
                  </span>
                </div>
              </div>

              {/* Önizleme */}
              {bulkValue && !isNaN(parseFloat(bulkValue)) && (
                <div style={{ background: 'var(--surface-2)', borderRadius: 8, padding: '10px 12px', fontSize: 12, color: 'var(--text-2)', marginBottom: 4 }}>
                  {bulkField === 'cost' ? (
                    <>
                      <strong>Örnek:</strong> $10 maliyet → <strong style={{ color: 'var(--or)' }}>${Math.max(0, 10 + parseFloat(bulkValue)).toFixed(2)}</strong>
                      {' '}· Liste: <strong style={{ color: 'var(--or)' }}>₺{recommendedList(Math.max(0, 10 + parseFloat(bulkValue)) * usdRate).toLocaleString('tr-TR')}</strong>
                    </>
                  ) : (
                    <>
                      <strong>Örnek:</strong> ₺100 liste fiyatı →{' '}
                      <strong style={{ color: 'var(--or)' }}>
                        ₺{bulkType === 'percent'
                          ? Math.round(100 * (1 + parseFloat(bulkValue) / 100))
                          : Math.round(100 + parseFloat(bulkValue))}
                      </strong>
                    </>
                  )}
                </div>
              )}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10, padding: '4px 18px 16px' }}>
              <button className="btn btn-secondary" onClick={() => setBulkOpen(false)}>İptal</button>
              <button className="btn btn-primary" onClick={bulkPriceUpdate}
                disabled={bulkSaving || !bulkValue || isNaN(parseFloat(bulkValue)) || parseFloat(bulkValue) === 0}>
                {bulkSaving ? 'Güncelleniyor...' : `${selected.size} Ürünü Güncelle`}
              </button>
            </div>
          </div>
        </div>
      )}

      {scanTarget && (
        <BarcodeScanner
          onDetect={handleScanDetect}
          onClose={() => setScanTarget(null)}
        />
      )}

      {/* Ürün Detay Kartı */}
      {detailProduct && (() => {
        const p = detailProduct;
        const cost = effectiveCost(p);
        const margin = cost > 0 && p.list > 0 ? (((p.list * 0.45) - cost) / cost * 100) : null;
        return (
          <div className="modal-overlay" onClick={() => setDetailProduct(null)}>
            <div className="modal-box" style={{ maxWidth: 480, padding: 0, overflow: 'hidden' }} onClick={e => e.stopPropagation()}>

              {/* Üst bant — turuncu aksan */}
              <div style={{ background: 'linear-gradient(135deg, rgba(232,93,4,.12) 0%, rgba(232,93,4,.03) 100%)', borderBottom: '1px solid var(--border)', padding: '18px 20px', display: 'flex', gap: 16, alignItems: 'flex-start' }}>
                {/* Resim */}
                <div style={{ flexShrink: 0 }}>
                  {p.photo
                    ? <img src={p.photo} alt={p.name} style={{ width: 90, height: 90, objectFit: 'contain', borderRadius: 12, background: '#fff', border: '1px solid var(--border)' }} />
                    : <div style={{ width: 90, height: 90, background: 'var(--surface-2)', borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid var(--border)' }}><IconPhoto size={32} color="var(--text-3)" /></div>
                  }
                </div>
                {/* İsim + meta */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 16, color: 'var(--text-1)', lineHeight: 1.3, marginBottom: 6 }}>{p.name}</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {p.catName && <span className="badge badge-blue">{p.catName}</span>}
                    {p.code && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <code style={{ fontSize: 10, background: 'var(--surface-3)', padding: '2px 7px', borderRadius: 4, color: 'var(--text-2)' }}>{p.code}</code>
                        <button title="Kopyala" onClick={() => navigator.clipboard.writeText(p.code || '')} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2, color: 'var(--text-3)', display: 'flex', alignItems: 'center' }}><IconCopy size={12} /></button>
                      </span>
                    )}
                    {p.variants && p.variants.length > 0 && (
                      <span style={{ fontSize: 10, background: 'rgba(139,92,246,.12)', color: '#8B5CF6', padding: '2px 7px', borderRadius: 5, fontWeight: 700 }}>{p.variants.length} varyant</span>
                    )}
                  </div>
                  {(p.model || p.color) && (
                    <div style={{ display: 'flex', gap: 5, marginTop: 5, flexWrap: 'wrap' }}>
                      {p.model && <span style={{ fontSize: 10, background: 'rgba(16,185,129,.1)', color: '#10b981', padding: '2px 7px', borderRadius: 5, fontWeight: 600 }}>Model: {p.model}</span>}
                      {p.color && <span style={{ fontSize: 10, background: 'rgba(139,92,246,.1)', color: '#8B5CF6', padding: '2px 7px', borderRadius: 5, fontWeight: 600 }}>Renk: {p.color}</span>}
                    </div>
                  )}
                  {p.description && <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 6, lineHeight: 1.4 }}>{p.description}</div>}
                </div>
                <button onClick={() => setDetailProduct(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)', flexShrink: 0, padding: 2 }}><IconX size={18} /></button>
              </div>

              {/* Fiyat + Stok satırı */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', borderBottom: '1px solid var(--border)' }}>
                {[
                  { label: 'Maliyet', value: cost > 0 ? `₺${cost.toLocaleString('tr-TR', { maximumFractionDigits: 0 })}` : '—', sub: p.costUsd ? `$${p.costUsd}` : undefined, color: 'var(--text-1)' },
                  { label: 'Liste Fiyatı', value: `₺${(p.list ?? 0).toLocaleString('tr-TR')}`, sub: undefined, color: 'var(--or)' },
                  { label: 'Stok', value: String(p.stock), sub: p.stock <= 5 ? 'Kritik' : p.stock <= 15 ? 'Düşük' : 'Yeterli', color: p.stock <= 5 ? '#F87171' : p.stock <= 15 ? '#FCD34D' : '#4ADE80' },
                ].map(item => (
                  <div key={item.label} style={{ padding: '14px 16px', textAlign: 'center', borderRight: '1px solid var(--border)' }}>
                    <div style={{ fontSize: 10, color: 'var(--text-3)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: .5, marginBottom: 4 }}>{item.label}</div>
                    <div style={{ fontSize: 18, fontWeight: 800, color: item.color }}>{item.value}</div>
                    {item.sub && <div style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 2 }}>{item.sub}</div>}
                  </div>
                ))}
              </div>

              {/* Kâr marjı */}
              {margin !== null && (
                <div style={{ padding: '10px 20px', background: 'var(--surface-2)', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 11, color: 'var(--text-3)' }}>%55 iskonto sonrası kâr marjı</span>
                  <span style={{ fontWeight: 700, fontSize: 13, color: margin >= 10 ? '#4ADE80' : '#F87171' }}>%{margin.toFixed(1)}</span>
                  {margin < 10 && <span style={{ fontSize: 10, color: '#F87171' }}>⚠ Minimum %10 altında</span>}
                </div>
              )}

              {/* Barkod */}
              {p.barcode && (
                <div style={{ padding: '10px 20px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontSize: 11, color: 'var(--text-3)' }}>Barkod</span>
                  <code style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)', letterSpacing: 1 }}>{p.barcode}</code>
                  <button title="Kopyala" onClick={() => navigator.clipboard.writeText(p.barcode || '')} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 2, color: 'var(--text-3)', display: 'flex', alignItems: 'center' }}><IconCopy size={13} /></button>
                </div>
              )}

              {/* Varyantlar */}
              {p.variants && p.variants.length > 0 && (
                <div style={{ padding: '12px 20px', borderBottom: '1px solid var(--border)' }}>
                  <div style={{ fontSize: 11, color: 'var(--text-3)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: .5, marginBottom: 8 }}>Varyantlar</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 6 }}>
                    {p.variants.map((v, i) => (
                      <div key={i} style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 10px' }}>
                        <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--text-1)' }}>{v.size}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-2)', marginTop: 1 }}>{v.color}</div>
                        <div style={{ fontSize: 12, fontWeight: 700, color: v.stock <= 0 ? '#F87171' : '#4ADE80', marginTop: 4 }}>{v.stock} adet</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Aksiyonlar */}
              <div style={{ display: 'flex', gap: 8, padding: '14px 20px', flexWrap: 'wrap' }}>
                <button className="btn btn-primary" style={{ flex: 1 }} onClick={() => { setDetailProduct(null); router.push('/?fiyatsor=' + p.id); }}>
                  <IconTag size={15} /> Fiyat Sor
                </button>
                <button className="btn btn-secondary" style={{ flex: 1 }} onClick={() => { setDetailProduct(null); openEdit(p); }}>
                  <IconEdit size={15} /> Düzenle
                </button>
                <button className="btn btn-secondary" style={{ flex: 1, color: 'var(--or)' }} onClick={() => { setDetailProduct(null); openCopy(p); }}>
                  <IconCopy size={15} /> Kopyala
                </button>
                {role === 'admin' && (
                  <button className="btn btn-sm" style={{ background: 'rgba(248,113,113,.1)', color: '#F87171', padding: '0 16px' }}
                    onClick={() => { setDetailProduct(null); remove(p.id!); }}>
                    <IconTrash size={15} />
                  </button>
                )}
              </div>

            </div>
          </div>
        );
      })()}

      {/* Kategori Eşleştirme Modalı */}
      {catMappingOpen && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setCatMappingOpen(false)}>
          <div className="modal-box" style={{ maxWidth: 500 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 18px 14px', borderBottom: '1px solid var(--border)' }}>
              <div>
                <h3 style={{ fontSize: 16, fontWeight: 700 }}>Kategori Eşleştirme</h3>
                <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>
                  Dosyada tanımadığım kategoriler var. Her biri için eşleştirme seçin.
                </div>
              </div>
              <button onClick={() => setCatMappingOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)' }}><IconX size={20} /></button>
            </div>
            <div style={{ padding: '16px 18px', display: 'flex', flexDirection: 'column', gap: 12 }}>
              {catMappings.map((m, i) => (
                <div key={m.importName} style={{ background: 'var(--surface-2)', borderRadius: 10, padding: '12px 14px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--or)', background: 'var(--or-tint)', padding: '2px 8px', borderRadius: 4 }}>
                      Dosyadan
                    </span>
                    <span style={{ fontWeight: 600, fontSize: 14, color: 'var(--text-1)' }}>{m.importName}</span>
                  </div>
                  <label style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 4, display: 'block' }}>Eşleştir →</label>
                  <select
                    className="form-input"
                    value={m.selected}
                    onChange={e => {
                      const updated = [...catMappings];
                      updated[i] = { ...updated[i], selected: e.target.value };
                      setCatMappings(updated);
                    }}
                    style={{ fontSize: 13 }}
                  >
                    <option value="__new__">➕ Yeni kategori olarak ekle ({m.importName})</option>
                    {categories.map(c => (
                      <option key={c.id} value={c.name}>
                        {c.name}{m.suggestion === c.name ? ' ✓ (önerilen)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 10, padding: '4px 18px 16px' }}>
              <button className="btn btn-secondary" onClick={() => setCatMappingOpen(false)}>İptal</button>
              <button
                className="btn btn-primary"
                onClick={async () => {
                  setCatMappingOpen(false);
                  setImporting(true);
                  try {
                    await doImport(pendingRows, catMappings);
                  } catch {
                    showToast('⚠️ Aktarım sırasında hata oluştu');
                  } finally {
                    setImporting(false);
                  }
                }}
              >
                Onayla &amp; Aktar ({pendingRows.length} ürün)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Resim hover popup — fixed, tüm kırpmalardan bağımsız */}
      {hoverImg && (
        <div style={{
          position: 'fixed',
          left: hoverImg.x + 16,
          top: hoverImg.y - 160,
          zIndex: 99999,
          background: 'var(--surface)',
          border: '1px solid var(--border-2)',
          borderRadius: 16,
          padding: 14,
          boxShadow: '0 16px 48px rgba(0,0,0,.6)',
          pointerEvents: 'none',
        }}>
          <img src={hoverImg.src} alt="" style={{ width: 300, height: 300, objectFit: 'contain', display: 'block', background: '#fff', borderRadius: 8 }} />
        </div>
      )}
    </>
  );
}

export default function ProductsPage() {
  return (
    <Suspense fallback={null}>
      <ProductsPageInner />
    </Suspense>
  );
}
