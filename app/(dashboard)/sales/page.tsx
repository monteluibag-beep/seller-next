'use client';
import { useState, useEffect } from 'react';
import {
  collection, getDocs, addDoc, serverTimestamp, query, orderBy,
  doc, updateDoc, increment, deleteDoc,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import type { Sale, SaleItem, Product, OnlineSale, OnlinePaymentMethod, AppUser } from '@/types';
import { useAuth } from '@/hooks/useAuth';
import { IconPlus, IconX, IconTrash, IconSearch, IconChevronDown, IconScan, IconCheck } from '@tabler/icons-react';
import { useRates } from '@/hooks/useRates';
import Pagination from '@/components/Pagination';
import BarcodeScanner from '@/components/BarcodeScanner';

type Currency = 'TRY' | 'USD' | 'EUR' | 'GBP';
const CUR_SYMBOLS: Record<Currency, string> = { TRY: '₺', USD: '$', EUR: '€', GBP: '£' };
const CUR_FLAGS:   Record<Currency, string> = { TRY: '🇹🇷', USD: '🇺🇸', EUR: '🇪🇺', GBP: '🇬🇧' };

const DISCOUNTS = [
  { qty: 1000, rate: 55 }, { qty: 500, rate: 50 }, { qty: 200, rate: 40 },
  { qty: 100, rate: 35 }, { qty: 50, rate: 30 }, { qty: 40, rate: 25 },
  { qty: 30, rate: 22 }, { qty: 20, rate: 18 }, { qty: 10, rate: 15 },
];

function getDiscount(qty: number): number {
  return DISCOUNTS.find(d => qty >= d.qty)?.rate ?? 0;
}

interface CartItem extends SaleItem { cost: number; listPrice: number; }

const PAYMENT_LABELS: Record<OnlinePaymentMethod, string> = {
  kapida: 'Kapıda Ödeme',
  nakit: 'Nakit',
  havale: 'Havale / EFT',
};

export default function SalesPage() {
  const { user, role } = useAuth();
  const { rates } = useRates();
  const [activeTab, setActiveTab] = useState<'toptan' | 'online'>('toptan');
  const [sales, setSales] = useState<Sale[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  // Online satış state
  const [onlineSales, setOnlineSales] = useState<OnlineSale[]>([]);
  const [onlineLoading, setOnlineLoading] = useState(false);
  const [onlineOpen, setOnlineOpen] = useState(false);
  const [onlineSaving, setOnlineSaving] = useState(false);
  const [onlineDetailId, setOnlineDetailId] = useState<string | null>(null);
  const [onlBuyer, setOnlBuyer] = useState('');
  const [onlProduct, setOnlProduct] = useState('');
  const [onlProductId, setOnlProductId] = useState<string | null>(null);
  const [onlProductCost, setOnlProductCost] = useState<number>(0);
  const [onlPayment, setOnlPayment] = useState<OnlinePaymentMethod>('havale');
  const [onlShipping, setOnlShipping] = useState('');
  const [onlKdv, setOnlKdv] = useState<number>(20);
  const [onlBase, setOnlBase] = useState('');
  const [onlNote, setOnlNote] = useState('');
  const [onlTracking, setOnlTracking] = useState('');
  const [onlCodCommission, setOnlCodCommission] = useState('');
  const [onlSaticiId, setOnlSaticiId] = useState('');
  const [onlProductSearch, setOnlProductSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [customer, setCustomer] = useState('');
  const [note, setNote] = useState('');
  const [saleShipping, setSaleShipping] = useState('');
  const [saleSaticiId, setSaleSaticiId] = useState('');
  const [saticilar, setSaticilar] = useState<AppUser[]>([]);
  const [currency, setCurrency] = useState<Currency>('TRY');
  const [discountEnabled, setDiscountEnabled] = useState(false);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [salePage, setSalePage] = useState(1);
  const SALE_PAGE_SIZE = 20;
  const [irsaliyeMode, setIrsaliyeMode] = useState(false);
  const [detailKdv, setDetailKdv] = useState<number>(0);
  // Satış silme
  const [deleteConfirm, setDeleteConfirm] = useState<Sale | null>(null);
  const [restoreStock, setRestoreStock] = useState(true);
  const [deleting, setDeleting] = useState(false);
  // İrsaliye onay modalı
  const [irsaliyeSale, setIrsaliyeSale] = useState<Sale | null>(null);
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({}); // productId → confirmed
  const [irsaliyeScanner, setIrsaliyeScanner] = useState(false);
  const [irsaliyeSaving, setIrsaliyeSaving] = useState(false);

  // Kur: TRY → seçilen döviz
  const rate = currency === 'TRY' ? 1 : rates[currency as 'USD'|'EUR'|'GBP'];
  const toForeign = (tryAmt: number) => tryAmt / rate;
  const sym = CUR_SYMBOLS[currency];

  useEffect(() => {
    load(); loadProducts(); loadOnlineSales();
    getDocs(collection(db, 'users')).then(snap => {
      setSaticilar(snap.docs.map(d => ({ id: d.id, ...d.data() } as AppUser)).filter(u => u.role !== 'atolye' && u.active !== false));
    });
  }, []);

  async function loadOnlineSales() {
    setOnlineLoading(true);
    const snap = await getDocs(query(collection(db, 'online_sales'), orderBy('date', 'desc')));
    setOnlineSales(snap.docs.map(d => ({ id: d.id, ...d.data() } as OnlineSale)));
    setOnlineLoading(false);
  }

  function resetOnlineForm() {
    setOnlBuyer(''); setOnlProduct(''); setOnlProductId(null); setOnlProductCost(0); setOnlPayment('havale');
    setOnlShipping(''); setOnlKdv(20); setOnlBase(''); setOnlNote(''); setOnlTracking(''); setOnlCodCommission(''); setOnlSaticiId(''); setOnlProductSearch('');
  }

  const onlBaseNum = parseFloat(onlBase) || 0;
  const onlShippingNum = parseFloat(onlShipping) || 0;
  const onlKdvAmt = onlBaseNum * onlKdv / 100;
  const onlTotal = onlBaseNum + onlKdvAmt + onlShippingNum;

  async function saveOnlineSale() {
    if (!onlBuyer.trim() || !onlProduct.trim() || onlBaseNum <= 0) return;
    setOnlineSaving(true);
    try {
      const codComm = parseFloat(onlCodCommission) || 0;
      const onlSatici = saticilar.find(s => s.id === onlSaticiId);
      await addDoc(collection(db, 'online_sales'), {
        buyerName: onlBuyer.trim(),
        productName: onlProduct.trim(),
        productId: onlProductId || null,
        productCost: onlProductCost || null,
        paymentMethod: onlPayment,
        shippingCost: onlShippingNum,
        codCommission: codComm || null,
        kdvRate: onlKdv,
        baseAmount: onlBaseNum,
        kdvAmount: onlKdvAmt,
        total: onlTotal,
        note: onlNote.trim() || null,
        trackingNo: onlTracking.trim() || null,
        saticiId: onlSatici?.id || null,
        saticiName: onlSatici?.name || null,
        by: user?.displayName || user?.email?.split('@')[0] || 'admin',
        date: serverTimestamp(),
      });
      await loadOnlineSales();
      setOnlineOpen(false);
      resetOnlineForm();
    } finally {
      setOnlineSaving(false);
    }
  }

  async function load() {
    setLoading(true);
    const snap = await getDocs(query(collection(db, 'sales'), orderBy('date', 'desc')));
    setSales(snap.docs.map(d => ({ id: d.id, ...d.data() } as Sale)));
    setLoading(false);
  }

  async function loadProducts() {
    const snap = await getDocs(collection(db, 'products'));
    setProducts(snap.docs.map(d => ({ id: d.id, ...d.data() } as Product)));
  }

  const totalQty = cart.reduce((s, i) => s + i.qty, 0);
  const discountRate = discountEnabled ? getDiscount(totalQty) : 0;
  const subtotal = cart.reduce((s, i) => s + i.price * i.qty, 0);
  const discountAmt = subtotal * discountRate / 100;
  const total = subtotal - discountAmt;
  const profit = cart.reduce((s, i) => s + (i.price * (1 - discountRate / 100) - i.cost) * i.qty, 0);

  const filteredProducts = products.filter(p =>
    p.name.toLowerCase().includes(productSearch.toLowerCase()) ||
    p.code.toLowerCase().includes(productSearch.toLowerCase())
  );
  const pagedSales = sales.slice((salePage - 1) * SALE_PAGE_SIZE, salePage * SALE_PAGE_SIZE);

  function addToCart(p: Product) {
    setCart(c => {
      const existing = c.find(i => i.productId === p.id);
      if (existing) return c.map(i => i.productId === p.id ? { ...i, qty: i.qty + 1 } : i);
      const costTry = p.cost > 0 ? p.cost : (p.costUsd && rates?.USD ? p.costUsd * rates.USD : 0);
      return [...c, { productId: p.id!, name: p.name, qty: 1, price: p.list, cost: costTry, listPrice: p.list }];
    });
    setProductSearch('');
  }

  function removeFromCart(pid: string) {
    setCart(c => c.filter(i => i.productId !== pid));
  }

  function updateQty(pid: string, qty: number) {
    if (qty < 0) return;
    setCart(c => c.map(i => {
      if (i.productId !== pid) return i;
      // Toplam adet = bu ürünün yeni adedi + diğerlerinin adedi
      const otherQty = c.filter(x => x.productId !== pid).reduce((s, x) => s + x.qty, 0);
      const newTotal = otherQty + qty;
      const newDiscount = discountEnabled ? getDiscount(newTotal) : 0;
      const autoPrice = i.listPrice * (1 - newDiscount / 100);
      return { ...i, qty, price: autoPrice };
    }));
  }

  function updatePrice(pid: string, price: number) {
    setCart(c => c.map(i => i.productId === pid ? { ...i, price } : i));
  }

  async function save() {
    if (!customer.trim() || cart.length === 0) return;
    setSaving(true);
    try {
      const items = cart.map(i => ({
        productId: i.productId, name: i.name, qty: i.qty,
        price: parseFloat((i.price * (1 - discountRate / 100)).toFixed(2)),
        cost: i.cost || 0,
      }));
      const shippingNum = parseFloat(saleShipping) || 0;
      const saleSatici = saticilar.find(s => s.id === saleSaticiId);
      await addDoc(collection(db, 'sales'), {
        customer, items, total, note,
        discountRate, currency, exchangeRate: rate,
        shippingCost: shippingNum || null,
        saticiId: saleSatici?.id || null,
        saticiName: saleSatici?.name || null,
        by: user?.email?.split('@')[0] || 'admin',
        status: 'completed',
        irsaliye: irsaliyeMode ? 'pending' : 'none',
        date: serverTimestamp(),
      });
      if (!irsaliyeMode) {
        // Stoku hemen düş
        for (const item of cart) {
          const pid = item.productId;
          await updateDoc(doc(db, 'products', pid), { stock: increment(-item.qty) });
          await addDoc(collection(db, 'stock_moves'), {
            productId: pid, productName: item.name,
            type: 'out', qty: item.qty,
            note: `Satış: ${customer}`, date: serverTimestamp(),
          });
        }
      }
      setOpen(false);
      resetForm();
      load();
      loadProducts();
    } finally {
      setSaving(false);
    }
  }

  async function completeIrsaliye() {
    if (!irsaliyeSale?.id) return;
    setIrsaliyeSaving(true);
    try {
      for (const item of irsaliyeSale.items) {
        await updateDoc(doc(db, 'products', item.productId), { stock: increment(-item.qty) });
        await addDoc(collection(db, 'stock_moves'), {
          productId: item.productId, productName: item.name,
          type: 'out', qty: item.qty,
          note: `Sevk irsaliyesi: ${irsaliyeSale.customer}`, date: serverTimestamp(),
        });
      }
      await updateDoc(doc(db, 'sales', irsaliyeSale.id), { irsaliye: 'completed' });
      setSales(prev => prev.map(s => s.id === irsaliyeSale.id ? { ...s, irsaliye: 'completed' } as Sale : s));
      setIrsaliyeSale(null);
      setConfirmed({});
      loadProducts();
    } finally {
      setIrsaliyeSaving(false);
    }
  }

  async function deleteSale() {
    if (!deleteConfirm?.id) return;
    setDeleting(true);
    try {
      if (restoreStock && deleteConfirm.irsaliye !== 'pending') {
        for (const item of deleteConfirm.items) {
          await updateDoc(doc(db, 'products', item.productId), { stock: increment(item.qty) });
          await addDoc(collection(db, 'stock_moves'), {
            productId: item.productId, productName: item.name,
            type: 'in', qty: item.qty,
            note: `Satış silindi: ${deleteConfirm.customer}`, date: serverTimestamp(),
          });
        }
      }
      await deleteDoc(doc(db, 'sales', deleteConfirm.id));
      setSales(prev => prev.filter(s => s.id !== deleteConfirm.id));
      setDeleteConfirm(null);
    } finally {
      setDeleting(false);
    }
  }

  function resetForm() {
    setCustomer(''); setNote(''); setSaleShipping(''); setSaleSaticiId(''); setCart([]); setDiscountEnabled(false); setProductSearch(''); setCurrency('TRY'); setIrsaliyeMode(false);
  }

  function formatDate(ts: unknown) {
    if (!ts) return '—';
    const d = (ts as { toDate?: () => Date }).toDate?.() ?? new Date(ts as string);
    return d.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  const detailSale = sales.find(s => s.id === detailId);

  async function openIrsaliyePDF(sale: Sale) {
    let firmName = '', firmAddress = '', firmPhone = '', firmEmail = '', firmTaxNo = '';
    try {
      const { getDoc, doc: fDoc } = await import('firebase/firestore');
      const snap = await getDoc(fDoc(db, 'settings', 'main'));
      if (snap.exists()) {
        const d = snap.data();
        firmName    = d.firmName    || '';
        firmAddress = d.firmAddress || '';
        firmPhone   = d.firmPhone   || '';
        firmEmail   = d.firmEmail   || '';
        firmTaxNo   = d.firmTaxNo   || '';
      }
    } catch {}

    const irsNo   = 'İRS-' + (sale.id || '').slice(-8).toUpperCase();
    const saleNo  = '#' + (sale.id || '').slice(-6).toUpperCase();
    const dateStr = formatDate(sale.date);
    const now     = new Date();
    const printDate = now.toLocaleDateString('tr-TR', { day:'2-digit', month:'2-digit', year:'numeric', hour:'2-digit', minute:'2-digit' });
    const totalQtyDoc = sale.items.reduce((s, i) => s + i.qty, 0);

    const rows = sale.items.map((item, idx) => {
      const p = products.find(x => x.id === item.productId);
      const barcode = p?.barcode || '';
      const code    = p?.code    || '';
      return `
      <tr>
        <td style="text-align:center;color:#666;font-size:11px">${idx + 1}</td>
        <td>
          <div style="font-weight:600;font-size:13px">${item.name}</div>
          ${code ? `<div style="font-size:10px;color:#888;margin-top:1px">Kod: ${code}</div>` : ''}
          ${barcode ? `<div style="font-size:10px;color:#888;font-family:monospace">Barkod: ${barcode}</div>` : ''}
        </td>
        <td style="text-align:center;font-weight:700;font-size:15px">${item.qty}</td>
        <td style="text-align:center">
          <div style="display:inline-block;width:36px;height:36px;border:2px solid #ddd;border-radius:4px;"></div>
        </td>
      </tr>`;
    }).join('');

    const html = `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="UTF-8"/>
<title>Sevk İrsaliyesi ${irsNo}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, sans-serif; font-size: 12px; color: #1a1a1a; background: #fff; }
  @page { size: A4 portrait; margin: 0; }
  .page { width: 210mm; height: 297mm; padding: 12mm 15mm 10mm; margin: 0 auto; overflow: hidden; display: flex; flex-direction: column; }

  /* Header */
  .header { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 14px; border-bottom: 3px solid #1a1a2e; margin-bottom: 18px; }
  .header-left {}
  .firm-name { font-size: 20px; font-weight: 900; color: #1a1a2e; letter-spacing: -.3px; }
  .firm-sub  { font-size: 11px; color: #555; margin-top: 3px; line-height: 1.6; }
  .doc-badge { text-align: right; }
  .doc-type  { font-size: 22px; font-weight: 900; color: #E85D04; letter-spacing: 1px; text-transform: uppercase; }
  .doc-no    { font-size: 13px; font-weight: 700; color: #1a1a2e; margin-top: 4px; }
  .doc-date  { font-size: 11px; color: #666; margin-top: 2px; }

  /* Info boxes */
  .info-grid { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; margin-bottom: 20px; }
  .info-box  { border: 1px solid #ddd; border-radius: 6px; padding: 10px 12px; background: #fafafa; }
  .info-box-title { font-size: 9px; font-weight: 700; color: #E85D04; text-transform: uppercase; letter-spacing: .8px; margin-bottom: 5px; }
  .info-box-val   { font-size: 12px; font-weight: 600; color: #1a1a2e; line-height: 1.5; }

  /* Warning strip */
  .strip { background: #1a1a2e; color: #fff; padding: 7px 14px; border-radius: 6px; margin-bottom: 18px; display: flex; justify-content: space-between; align-items: center; }
  .strip-left  { font-size: 12px; font-weight: 700; }
  .strip-right { font-size: 11px; color: #aaa; }

  /* Table */
  table { width: 100%; border-collapse: collapse; margin-bottom: 20px; }
  thead tr { background: #1a1a2e; }
  th { color: #fff; padding: 9px 12px; text-align: left; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: .5px; }
  th:first-child { width: 32px; text-align: center; }
  td { padding: 9px 12px; border-bottom: 1px solid #eee; vertical-align: middle; }
  tr:nth-child(even) td { background: #f8f8f8; }
  .col-qty   { width: 60px; text-align: center; }
  .col-check { width: 70px; text-align: center; }
  .total-strip { background: #f0f0f0; border-top: 2px solid #1a1a2e; }
  .total-strip td { font-weight: 700; font-size: 13px; padding: 10px 12px; }

  /* Signatures */
  .sig-section { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; margin-top: 14px; }
  .sig-box { border: 1px solid #ccc; border-radius: 6px; padding: 10px 12px; }
  .sig-box-title { font-size: 9px; font-weight: 700; color: #666; text-transform: uppercase; letter-spacing: .7px; margin-bottom: 28px; }
  .sig-line { border-top: 1px solid #aaa; padding-top: 6px; font-size: 10px; color: #888; }

  /* Note */
  .note-box { border: 1px dashed #ccc; border-radius: 6px; padding: 8px 12px; margin-top: 12px; }
  .note-label { font-size: 9px; font-weight: 700; color: #888; text-transform: uppercase; letter-spacing: .7px; margin-bottom: 6px; }
  .note-lines { display: flex; flex-direction: column; gap: 8px; }
  .note-line { border-bottom: 1px solid #eee; height: 18px; }

  /* Footer */
  .content-grow { flex: 1; overflow: hidden; }
  .footer { margin-top: auto; display: flex; justify-content: space-between; align-items: center; border-top: 1px solid #ddd; padding-top: 6px; }
  .footer-left  { font-size: 10px; color: #888; }
  .footer-right { font-size: 10px; color: #888; }
  .orange { color: #E85D04; }

  /* Validity notice */
  .validity { text-align: center; margin-top: 18px; font-size: 10px; color: #999; font-style: italic; }

  @media print {
    body { print-color-adjust: exact; -webkit-print-color-adjust: exact; }
    .page { height: 100vh; }
  }
</style>
</head>
<body>
<div class="page">

  <!-- Header -->
  <div class="header">
    <div class="header-left">
      <div style="display:flex;align-items:center;gap:12px">
        <img src="/logo.png" alt="" style="height:52px;object-fit:contain" onerror="this.style.display='none'" />
        <div>
          <div class="firm-name">${firmName || 'FİRMA ADI'}</div>
          <div class="firm-sub">
            ${firmAddress ? firmAddress + '<br>' : ''}
            ${firmPhone   ? '☎ ' + firmPhone + '&nbsp;&nbsp;' : ''}
            ${firmEmail   ? '✉ ' + firmEmail : ''}
            ${firmTaxNo   ? '<br>VKN: ' + firmTaxNo : ''}
          </div>
        </div>
      </div>
    </div>
    <div class="doc-badge">
      <div class="doc-type">SEVKİYAT<br>İRSALİYESİ</div>
      <div class="doc-no">${irsNo}</div>
      <div class="doc-date">Tarih: ${dateStr}</div>
    </div>
  </div>

  <!-- Info boxes -->
  <div class="info-grid">
    <div class="info-box">
      <div class="info-box-title">🏢 Alıcı / Müşteri</div>
      <div class="info-box-val">${sale.customer}</div>
    </div>
    <div class="info-box">
      <div class="info-box-title">📋 Satış Referansı</div>
      <div class="info-box-val">${saleNo}<br><span style="font-size:11px;font-weight:400;color:#666">Hazırlayan: ${sale.by || '—'}</span></div>
    </div>
    <div class="info-box">
      <div class="info-box-title">📦 Toplam Kalem / Adet</div>
      <div class="info-box-val">${sale.items.length} kalem<br><span style="font-size:18px;font-weight:900;color:#E85D04">${totalQtyDoc} adet</span></div>
    </div>
  </div>

  <!-- Strip -->
  <div class="strip">
    <div class="strip-left">⚠ DEPOCU: Her ürünü kontrol edin, adet kutucuğunu işaretleyin, imzalayın.</div>
    <div class="strip-right">Çıktı: ${printDate}</div>
  </div>

  <!-- Table -->
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>Ürün Adı / Kodu</th>
        <th class="col-qty">Adet</th>
        <th class="col-check">✓ Kontrol</th>
      </tr>
    </thead>
    <tbody>
      ${rows}
      <tr class="total-strip">
        <td></td>
        <td style="text-align:right;font-size:12px">TOPLAM</td>
        <td style="text-align:center;font-size:16px;color:#E85D04">${totalQtyDoc}</td>
        <td></td>
      </tr>
    </tbody>
  </table>

  <!-- Note box -->
  <div class="note-box">
    <div class="note-label">📝 Notlar / Özel Talimatlar</div>
    ${sale.note ? `<div style="font-size:12px;font-weight:600;margin-bottom:6px">${sale.note}</div>` : ''}
    <div class="note-lines"><div class="note-line"></div><div class="note-line"></div></div>
  </div>

  <!-- Signatures -->
  <div class="sig-section">
    <div class="sig-box">
      <div class="sig-box-title">📤 Sevk Eden (Depocu)</div>
      <div class="sig-line">Ad Soyad / İmza</div>
    </div>
    <div class="sig-box">
      <div class="sig-box-title">🚚 Taşıyıcı / Kurye</div>
      <div class="sig-line">Ad Soyad / İmza</div>
    </div>
    <div class="sig-box">
      <div class="sig-box-title">📥 Teslim Alan</div>
      <div class="sig-line">Ad Soyad / İmza</div>
    </div>
  </div>

  <div class="validity">Bu belge resmi irsaliye yerine geçmez. Muhasebe kaydı için fatura ile birlikte kullanınız.</div>

  <!-- Footer -->
  <div class="footer">
    <div class="footer-left"><span class="orange">${firmName}</span> · Sevkiyat İrsaliyesi · ${irsNo}</div>
    <div class="footer-right">Çıktı: ${printDate}</div>
  </div>

</div>
<script>window.onload = function(){ window.print(); }</script>
</body>
</html>`;

    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); }
  }

  async function openSalePDF(sale: Sale) {
    let firmName = '', firmAddress = '', firmPhone = '', firmEmail = '', bankInfo = '';
    try {
      const { getDoc, doc: fDoc } = await import('firebase/firestore');
      const snap = await getDoc(fDoc(db, 'settings', 'main'));
      if (snap.exists()) {
        const d = snap.data();
        firmName = d.firmName || '';
        firmAddress = d.firmAddress || '';
        firmPhone = d.firmPhone || '';
        firmEmail = d.firmEmail || '';
        bankInfo = d.bankInfo || '';
      }
    } catch {}

    const saleNo = (sale.id || '').slice(-6).toUpperCase();
    const saleDate = formatDate(sale.date);
    const discRate = sale.discountRate ?? 0;
    const subtotalAmt = sale.items.reduce((s, i) => s + i.price * i.qty, 0);
    const discountAmt = discRate > 0 ? subtotalAmt * discRate / 100 : 0;

    const itemRows = sale.items.map(item => `
      <tr>
        <td>${item.name}</td>
        <td style="text-align:center">${item.qty}</td>
        <td style="text-align:right">₺${item.price.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</td>
        <td style="text-align:right">₺${(item.price * item.qty).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</td>
      </tr>`).join('');

    const discountRows = discRate > 0 ? `
      <tr style="color:#555">
        <td colspan="3" style="text-align:right;padding-top:6px">Ara Toplam:</td>
        <td style="text-align:right;padding-top:6px">₺${subtotalAmt.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</td>
      </tr>
      <tr style="color:#16A34A">
        <td colspan="3" style="text-align:right">İskonto (%${discRate}):</td>
        <td style="text-align:right">-₺${discountAmt.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</td>
      </tr>` : '';

    const html = `<!DOCTYPE html>
<html lang="tr">
<head>
<meta charset="UTF-8"/>
<title>Satış Özeti - ${saleNo}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, sans-serif; font-size: 13px; color: #222; background: #fff; }
  .page { width: 210mm; min-height: 297mm; padding: 16mm 18mm; margin: 0 auto; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 28px; border-bottom: 3px solid #E85D04; padding-bottom: 16px; }
  .logo img { height: 60px; object-fit: contain; }
  .firm-info { text-align: right; font-size: 12px; color: #444; line-height: 1.6; }
  .firm-name { font-size: 17px; font-weight: 700; color: #E85D04; }
  .sale-title { font-size: 22px; font-weight: 800; color: #E85D04; margin-bottom: 16px; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 8px 24px; margin-bottom: 24px; font-size: 13px; }
  .meta-item { display: flex; gap: 8px; }
  .meta-label { font-weight: 600; color: #555; min-width: 90px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
  th { background: #E85D04; color: #fff; padding: 9px 12px; text-align: left; font-size: 12px; }
  td { padding: 8px 12px; border-bottom: 1px solid #f0f0f0; font-size: 13px; }
  tr:nth-child(even) td { background: #fafafa; }
  .total-row td { font-weight: 800; font-size: 16px; color: #E85D04; border-top: 2px solid #E85D04; border-bottom: none; }
  .footer { margin-top: 32px; padding-top: 16px; border-top: 1px solid #ddd; font-size: 12px; color: #666; }
  .bank-info { background: #fff8f0; border: 1px solid #fcd9b0; border-radius: 6px; padding: 10px 14px; margin-top: 12px; font-size: 12px; white-space: pre-line; }
  @media print { body { print-color-adjust: exact; -webkit-print-color-adjust: exact; } }
</style>
</head>
<body>
<div class="page">
  <div class="header">
    <div class="logo"><img src="/logo.png" alt="Logo" onerror="this.style.display='none'" /></div>
    <div class="firm-info">
      <div class="firm-name">${firmName}</div>
      ${firmAddress ? `<div>${firmAddress}</div>` : ''}
      ${firmPhone ? `<div>${firmPhone}</div>` : ''}
      ${firmEmail ? `<div>${firmEmail}</div>` : ''}
    </div>
  </div>

  <div class="sale-title">SATIŞ FİŞİ</div>

  <div class="meta">
    <div class="meta-item"><span class="meta-label">Müşteri:</span><span>${sale.customer}</span></div>
    <div class="meta-item"><span class="meta-label">Fiş No:</span><span>#${saleNo}</span></div>
    <div class="meta-item"><span class="meta-label">Tarih:</span><span>${saleDate}</span></div>
    ${sale.by ? `<div class="meta-item"><span class="meta-label">Hazırlayan:</span><span>${sale.by}</span></div>` : ''}
    ${sale.note ? `<div class="meta-item"><span class="meta-label">Not:</span><span>${sale.note}</span></div>` : ''}
  </div>

  <table>
    <thead>
      <tr><th>Ürün Adı</th><th style="text-align:center">Adet</th><th style="text-align:right">Birim Fiyat</th><th style="text-align:right">Toplam</th></tr>
    </thead>
    <tbody>
      ${itemRows}
      ${discountRows}
      <tr class="total-row">
        <td colspan="3" style="text-align:right">GENEL TOPLAM</td>
        <td style="text-align:right">₺${sale.total.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</td>
      </tr>
    </tbody>
  </table>

  <div class="footer">
    ${bankInfo ? `<div><strong>Banka / Ödeme Bilgileri:</strong></div><div class="bank-info">${bankInfo}</div>` : ''}
    <div style="margin-top:16px;text-align:center;font-size:13px;color:#E85D04;font-weight:600">Teşekkür ederiz!</div>
  </div>
</div>
<script>window.onload = function(){ window.print(); }</script>
</body>
</html>`;

    const w = window.open('', '_blank');
    if (w) {
      w.document.write(html);
      w.document.close();
    }
  }

  const onlineDetail = onlineSales.find(s => s.id === onlineDetailId);

  return (
    <>
      <div className="topbar">
        <div>
          <div className="page-title">Satışlar</div>
          <div className="page-sub">{activeTab === 'toptan' ? `${sales.length} toptan kayıt` : `${onlineSales.length} online kayıt`}</div>
        </div>
        {activeTab === 'toptan'
          ? <button className="btn btn-primary" onClick={() => setOpen(true)}><IconPlus size={16} /> Yeni Satış</button>
          : <button className="btn btn-primary" onClick={() => { resetOnlineForm(); setOnlineOpen(true); }}><IconPlus size={16} /> Online Satış</button>
        }
      </div>
      <button className="mob-fab" onClick={() => activeTab === 'toptan' ? setOpen(true) : setOnlineOpen(true)} aria-label="Yeni Satış">
        <IconPlus size={22} />
      </button>

      {/* Tab switcher */}
      <div style={{ padding: '0 24px 0', display: 'flex', gap: 4, borderBottom: '1px solid var(--border)', background: 'var(--card)' }}>
        {(['toptan', 'online'] as const).map(tab => (
          <button key={tab} onClick={() => setActiveTab(tab)} style={{
            padding: '12px 20px', fontSize: 14, fontWeight: 700, background: 'none', border: 'none',
            cursor: 'pointer', borderBottom: activeTab === tab ? '2px solid var(--or)' : '2px solid transparent',
            color: activeTab === tab ? 'var(--or)' : 'var(--text-3)',
          }}>
            {tab === 'toptan' ? '🏭 Toptan Satış' : '🛒 Online Satış'}
          </button>
        ))}
      </div>

      <div className="page-content">

      {/* ── TOPTAN SATIŞ ── */}
      {activeTab === 'toptan' && <div className="card">
          {/* Desktop table */}
          <div className="table-wrap mob-hide-table">
            {loading ? (
              <div style={{ padding: 40, textAlign: 'center', color: '#aaa' }}>Yükleniyor...</div>
            ) : sales.length === 0 ? (
              <div style={{ padding: 40, textAlign: 'center', color: '#aaa' }}>Satış kaydı bulunamadı</div>
            ) : (
              <table>
                <thead>
                  <tr>
                    <th>Müşteri</th>
                    <th>Ürünler</th>
                    <th>Toplam</th>
                    <th>Durum</th>
                    <th>Tarih</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {pagedSales.map(s => (
                    <tr key={s.id}>
                      <td style={{ fontWeight: 600 }}>{s.customer}</td>
                      <td style={{ color: '#888' }}>{s.items.length} kalem, {s.items.reduce((a, i) => a + i.qty, 0)} adet</td>
                      <td style={{ fontWeight: 700 }}>₺{s.total.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</td>
                      <td>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                          {s.status === 'completed'
                            ? <span className="badge badge-green">Tamamlandı</span>
                            : s.status === 'pending'
                            ? <span className="badge badge-amber">Bekliyor</span>
                            : <span className="badge badge-red">İptal</span>
                          }
                          {s.irsaliye === 'pending' && (
                            <span className="badge badge-amber" style={{ background: 'rgba(234,179,8,.15)', color: '#ca8a04', border: '1px solid rgba(234,179,8,.3)' }}>📦 İrsaliye Bekliyor</span>
                          )}
                          {s.irsaliye === 'completed' && (
                            <span className="badge badge-green" style={{ fontSize: 10 }}>✓ İrsaliye Tamam</span>
                          )}
                        </div>
                      </td>
                      <td style={{ color: '#888', fontSize: 12 }}>{formatDate(s.date)}</td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button className="btn btn-secondary btn-sm" onClick={() => setDetailId(s.id!)}>Detay</button>
                          <button className="btn btn-secondary btn-sm" onClick={() => openSalePDF(s)} title="Satış fişi PDF" style={{ color: '#E85D04' }}>PDF</button>
                          <button className="btn btn-secondary btn-sm" onClick={() => openIrsaliyePDF(s)} title="Sevk irsaliyesi PDF">📦 İrsaliye</button>
                          {s.irsaliye === 'pending' && (
                            <button className="btn btn-primary btn-sm" onClick={() => { setIrsaliyeSale(s); setConfirmed({}); }} style={{ background: 'rgba(234,179,8,.2)', color: '#ca8a04', border: '1px solid rgba(234,179,8,.4)' }}>
                              <IconScan size={13} /> Sevki Onayla
                            </button>
                          )}
                          {(role === 'admin' || s.by === user?.email?.split('@')[0]) && (
                            <button className="btn btn-sm" onClick={() => { setDeleteConfirm(s); setRestoreStock(true); }} style={{ background: 'rgba(248,113,113,.1)', color: '#F87171', padding: '0 10px' }} title="Satışı sil">
                              <IconTrash size={13} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          {/* Mobile card list */}
          <div className="mob-card-list" style={{ padding: '4px 0' }}>
            {loading ? (
              <div style={{ padding: 40, textAlign: 'center', color: '#aaa' }}>Yükleniyor...</div>
            ) : sales.length === 0 ? (
              <div style={{ padding: 40, textAlign: 'center', color: '#aaa' }}>Satış kaydı bulunamadı</div>
            ) : pagedSales.map(s => (
              <div key={s.id} style={{
                padding: '14px 16px',
                borderBottom: '1px solid var(--border)',
                display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10,
              }}>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-1)', marginBottom: 4 }}>{s.customer}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-3)', marginBottom: 4 }}>{formatDate(s.date)}</div>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                    <span style={{ fontWeight: 700, fontSize: 15, color: 'var(--or)' }}>₺{s.total.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</span>
                    {s.status === 'completed'
                      ? <span className="badge badge-green">Tamamlandı</span>
                      : s.status === 'pending'
                      ? <span className="badge badge-amber">Bekliyor</span>
                      : <span className="badge badge-red">İptal</span>
                    }
                    {s.irsaliye === 'pending' && (
                      <span className="badge badge-amber" style={{ background: 'rgba(234,179,8,.15)', color: '#ca8a04' }}>📦 İrsaliye Bekliyor</span>
                    )}
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <button className="btn btn-secondary btn-sm" onClick={() => setDetailId(s.id!)}>Detay</button>
                  {s.irsaliye === 'pending' && (
                    <button className="btn btn-primary btn-sm" onClick={() => { setIrsaliyeSale(s); setConfirmed({}); }} style={{ background: 'rgba(234,179,8,.2)', color: '#ca8a04', border: '1px solid rgba(234,179,8,.4)', whiteSpace: 'nowrap' }}>
                      <IconScan size={13} /> Onayla
                    </button>
                  )}
                  {role === 'admin' && (
                    <button className="btn btn-sm" onClick={() => { setDeleteConfirm(s); setRestoreStock(true); }} style={{ background: 'rgba(248,113,113,.1)', color: '#F87171', padding: '0 10px' }} title="Satışı sil">
                      <IconTrash size={13} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
          <Pagination page={salePage} total={sales.length} pageSize={SALE_PAGE_SIZE} onChange={p => { setSalePage(p); window.scrollTo(0,0); }} />
        </div>}

      {/* ── ONLİNE SATIŞ ── */}
      {activeTab === 'online' && (
        <div className="card">
          {onlineLoading ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-3)' }}>Yükleniyor...</div>
          ) : onlineSales.length === 0 ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-3)' }}>Henüz online satış kaydı yok</div>
          ) : (
            <>
              <div className="table-wrap mob-hide-table">
                <table>
                  <thead>
                    <tr>
                      <th>Alıcı</th>
                      <th>Ürün</th>
                      <th>Ödeme</th>
                      <th>KDV (%)</th>
                      <th>Kargo</th>
                      <th>Toplam</th>
                      <th>Tarih</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    {onlineSales.map(s => (
                      <tr key={s.id} style={{ cursor: 'pointer' }} onClick={() => setOnlineDetailId(s.id!)}>
                        <td style={{ fontWeight: 600 }}>{s.buyerName}</td>
                        <td style={{ color: 'var(--text-2)' }}>{s.productName}</td>
                        <td><span style={{ fontSize: 12, background: 'var(--surface-2)', padding: '2px 8px', borderRadius: 20 }}>{PAYMENT_LABELS[s.paymentMethod]}</span></td>
                        <td style={{ color: 'var(--text-3)', fontSize: 12 }}>%{s.kdvRate}</td>
                        <td style={{ color: 'var(--text-3)', fontSize: 12 }}>₺{s.shippingCost.toLocaleString('tr-TR')}</td>
                        <td style={{ fontWeight: 700 }}>₺{s.total.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</td>
                        <td style={{ fontSize: 12, color: 'var(--text-3)' }}>{formatDate(s.date)}</td>
                        <td><IconChevronDown size={15} color="var(--text-3)" style={{ transform: 'rotate(-90deg)' }} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mob-card-list">
                {onlineSales.map(s => (
                  <div key={s.id} onClick={() => setOnlineDetailId(s.id!)} style={{ padding: '14px 16px', borderBottom: '1px solid var(--border)', cursor: 'pointer' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                      <span style={{ fontWeight: 700 }}>{s.buyerName}</span>
                      <span style={{ fontWeight: 700, color: 'var(--or)' }}>₺{s.total.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{s.productName} · {PAYMENT_LABELS[s.paymentMethod]} · {formatDate(s.date)}</div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      </div>

      {/* New Sale Modal */}
      {open && (
        <div className="modal-overlay">
          <div className="modal-box" style={{ maxWidth: 680 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700 }}>Yeni Satış</h3>
              <button onClick={() => { setOpen(false); resetForm(); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#aaa' }}><IconX size={20} /></button>
            </div>

            <div className="form-row-2" style={{ marginBottom: 12 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Müşteri Adı *</label>
                <input className="form-input" value={customer} onChange={e => setCustomer(e.target.value)} placeholder="Müşteri adı" />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Satıcı</label>
                <select className="form-input" value={saleSaticiId} onChange={e => setSaleSaticiId(e.target.value)}>
                  <option value="">— Seçiniz —</option>
                  {saticilar.map(s => <option key={s.id} value={s.id!}>{s.name}</option>)}
                </select>
              </div>
            </div>
            {/* Para Birimi */}
            <div className="form-group" style={{ marginBottom: 16 }}>
              <label className="form-label">Para Birimi</label>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {(['TRY','USD','EUR','GBP'] as Currency[]).map(c => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCurrency(c)}
                    style={{
                      padding: '7px 16px', borderRadius: 8, border: '1px solid',
                      cursor: 'pointer', fontSize: 13, fontWeight: 600,
                      borderColor: currency === c ? 'var(--or)' : 'var(--border)',
                      background: currency === c ? 'rgba(232,93,4,.1)' : 'var(--bg)',
                      color: currency === c ? 'var(--or)' : 'var(--text-2)',
                    }}
                  >
                    {CUR_FLAGS[c]} {c}
                  </button>
                ))}
                {currency !== 'TRY' && (
                  <span style={{ fontSize: 11, color: 'var(--text-3)', alignSelf: 'center', marginLeft: 4 }}>
                    1 {currency} = ₺{rate.toFixed(2)}
                  </span>
                )}
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">Ürün Ara</label>
              <div style={{ position: 'relative' }}>
                <IconSearch size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: '#aaa' }} />
                <input
                  className="form-input"
                  style={{ paddingLeft: 32 }}
                  value={productSearch}
                  onChange={e => setProductSearch(e.target.value)}
                  placeholder="Ürün adı veya kod..."
                />
              </div>
              {productSearch && filteredProducts.length > 0 && (
                <div style={{ border: '1px solid var(--border)', borderRadius: 8, marginTop: 4, maxHeight: 180, overflowY: 'auto', background: 'var(--card)' }}>
                  {filteredProducts.map(p => (
                    <div
                      key={p.id}
                      onClick={() => addToCart(p)}
                      style={{ padding: '10px 14px', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid var(--border)', fontSize: 13, color: 'var(--text-1)' }}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--bg)')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                    >
                      <span>{p.name} <code style={{ fontSize: 11, background: 'var(--bg)', padding: '1px 5px', borderRadius: 3, color: 'var(--text-3)' }}>{p.code}</code></span>
                      <span style={{ color: 'var(--text-3)', flexShrink: 0, marginLeft: 8 }}>₺{p.list.toLocaleString('tr-TR')} | Stok: {p.stock}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {cart.length > 0 && (
              <div style={{ border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden', marginBottom: 16 }}>
                {/* Desktop tablo */}
                <div className="mob-hide-table" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%' }}>
                    <thead>
                      <tr>
                        <th>Ürün</th>
                        <th style={{ width: 75, textAlign: 'center' }}>Adet</th>
                        <th style={{ width: 120, textAlign: 'right' }}>Birim ({sym})</th>
                        <th style={{ width: 110, textAlign: 'right' }}>Hakediş ({sym})</th>
                        <th style={{ width: 36 }}></th>
                      </tr>
                    </thead>
                    <tbody>
                      {cart.map(item => {
                        const unitForeign  = toForeign(item.price);
                        const totalForeign = toForeign(item.price * item.qty);
                        const itemProfit = (item.price - item.cost) * item.qty;
                        const itemProfitRate = item.price > 0 ? ((item.price - item.cost) / item.price * 100) : 0;
                        const suggestDisc = getDiscount(item.qty);
                        const suggestedPrice = item.listPrice * (1 - suggestDisc / 100);
                        return (
                          <tr key={item.productId}>
                            <td style={{ fontWeight: 500 }}>
                              {item.name}
                              {item.listPrice > 0 && <div style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 1 }}>Liste: ₺{item.listPrice.toLocaleString('tr-TR')}</div>}
                            </td>
                            <td style={{ textAlign: 'center' }}>
                              <input type="number" min={1} value={item.qty || ''}
                                onChange={e => updateQty(item.productId, parseInt(e.target.value) || 0)}
                                onBlur={e => { if (!parseInt(e.target.value)) updateQty(item.productId, 1); }}
                                onFocus={e => e.target.select()}
                                style={{ width: 65, padding: '4px 8px', border: '1px solid var(--border)', borderRadius: 6, fontSize: 13, background: 'var(--bg)', color: 'var(--text-1)', textAlign: 'center' }} />
                            </td>
                            <td style={{ textAlign: 'right' }}>
                              <input inputMode="decimal" min={0}
                                value={currency === 'TRY' ? item.price : parseFloat(unitForeign.toFixed(4))}
                                onChange={e => {
                                  const val = parseFloat(e.target.value.replace(',', '.')) || 0;
                                  updatePrice(item.productId, currency === 'TRY' ? val : val * rate);
                                }}
                                onFocus={e => e.target.select()}
                                style={{ width: 100, padding: '4px 8px', border: '1px solid var(--border)', borderRadius: 6, fontSize: 13, background: 'var(--bg)', color: 'var(--text-1)', textAlign: 'right' }} />
                              {suggestDisc > 0 && (
                                <div style={{ fontSize: 10, color: '#16a34a', marginTop: 2, cursor: 'pointer' }} onClick={() => updatePrice(item.productId, suggestedPrice)} title="Tavsiye fiyatı uygula">
                                  Tavsiye: ₺{suggestedPrice.toFixed(2)} (%{suggestDisc})
                                </div>
                              )}
                            </td>
                            <td style={{ textAlign: 'right', fontWeight: 700, color: '#E85D04' }}>
                              {sym}{totalForeign.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}
                              <div style={{ fontSize: 10, color: 'var(--text-3)', fontWeight: 400 }}>
                                {item.qty} × {sym}{unitForeign.toFixed(2)}
                              </div>
                              {role !== 'atolye' && item.cost > 0 && (
                                <div style={{ fontSize: 10, color: itemProfit >= 0 ? '#16a34a' : '#DC2626', fontWeight: 600, marginTop: 2 }}>
                                  Kar: {sym}{toForeign(itemProfit).toFixed(0)} (%{itemProfitRate.toFixed(0)})
                                </div>
                              )}
                            </td>
                            <td>
                              <button onClick={() => removeFromCart(item.productId)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#DC2626' }}>
                                <IconTrash size={14} />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {/* Mobil kart listesi */}
                <div className="mob-card-list" style={{ padding: 10 }}>
                  {cart.map(item => {
                    const unitForeign  = toForeign(item.price);
                    const totalForeign = toForeign(item.price * item.qty);
                    const itemProfit = (item.price - item.cost) * item.qty;
                    const itemProfitRate = item.price > 0 ? ((item.price - item.cost) / item.price * 100) : 0;
                    const mobSuggestDisc = getDiscount(item.qty);
                    const mobSuggestedPrice = item.listPrice * (1 - mobSuggestDisc / 100);
                    return (
                      <div key={item.productId} style={{ background: 'var(--bg)', borderRadius: 8, padding: '10px 12px', border: '1px solid var(--border)', marginBottom: 8 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 10 }}>
                          <div style={{ flex: 1, paddingRight: 8 }}>
                            <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-1)' }}>{item.name}</span>
                            {item.listPrice > 0 && <div style={{ fontSize: 10, color: 'var(--text-3)', marginTop: 1 }}>Liste: ₺{item.listPrice.toLocaleString('tr-TR')}</div>}
                          </div>
                          <button onClick={() => removeFromCart(item.productId)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#DC2626', flexShrink: 0 }}>
                            <IconTrash size={15} />
                          </button>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                          <div>
                            <div style={{ fontSize: 10, color: 'var(--text-3)', marginBottom: 3 }}>ADET</div>
                            <input type="number" min={1} value={item.qty || ''}
                              onChange={e => updateQty(item.productId, parseInt(e.target.value) || 0)}
                              onBlur={e => { if (!parseInt(e.target.value)) updateQty(item.productId, 1); }}
                              onFocus={e => e.target.select()}
                              className="form-input" style={{ padding: '6px 10px', fontSize: 14, textAlign: 'center' }} />
                          </div>
                          <div>
                            <div style={{ fontSize: 10, color: 'var(--text-3)', marginBottom: 3 }}>BİRİM ({sym})</div>
                            <input inputMode="decimal" min={0}
                              value={currency === 'TRY' ? item.price : parseFloat(unitForeign.toFixed(4))}
                              onChange={e => {
                                const val = parseFloat(e.target.value.replace(',', '.')) || 0;
                                updatePrice(item.productId, currency === 'TRY' ? val : val * rate);
                              }}
                              onFocus={e => e.target.select()}
                              className="form-input" style={{ padding: '6px 10px', fontSize: 14, textAlign: 'right' }} />
                            {mobSuggestDisc > 0 && (
                              <div style={{ fontSize: 10, color: '#16a34a', marginTop: 3, cursor: 'pointer', textAlign: 'right' }} onClick={() => updatePrice(item.productId, mobSuggestedPrice)}>
                                Tavsiye: ₺{mobSuggestedPrice.toFixed(2)} (%{mobSuggestDisc})
                              </div>
                            )}
                          </div>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
                          <span style={{ fontSize: 11, color: 'var(--text-3)' }}>
                            {item.qty} × {sym}{unitForeign.toFixed(2)}
                          </span>
                          <div style={{ textAlign: 'right' }}>
                            <span style={{ fontWeight: 700, color: '#E85D04', fontSize: 14 }}>
                              = {sym}{totalForeign.toFixed(2)}
                            </span>
                            {role !== 'atolye' && item.cost > 0 && (
                              <div style={{ fontSize: 11, color: itemProfit >= 0 ? '#16a34a' : '#DC2626', fontWeight: 600 }}>
                                Kar: {sym}{toForeign(itemProfit).toFixed(0)} (%{itemProfitRate.toFixed(0)})
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="form-row-2" style={{ marginBottom: 12 }}>
              {!irsaliyeMode && (
                <div className="form-group" style={{ marginBottom: 0 }}>
                  <label className="form-label">Not</label>
                  <input className="form-input" value={note} onChange={e => setNote(e.target.value)} placeholder="Opsiyonel not" />
                </div>
              )}
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Kargo Ücreti (₺)</label>
                <input className="form-input" inputMode="decimal" value={saleShipping}
                  onChange={e => setSaleShipping(e.target.value)}
                  onFocus={e => e.target.select()}
                  placeholder="0" />
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 13 }}>
                <input type="checkbox" checked={discountEnabled} onChange={e => setDiscountEnabled(e.target.checked)} />
                İskonto Uygula
                {discountEnabled && discountRate > 0 && (
                  <span className="badge badge-green">%{discountRate} ({totalQty} adet)</span>
                )}
              </label>
              <div style={{ textAlign: 'right', fontSize: 13 }}>
                {discountRate > 0 && (
                  <div style={{ color: '#888' }}>
                    Ara toplam: {sym}{toForeign(subtotal).toFixed(2)}
                    {currency !== 'TRY' && <span style={{ fontSize: 11, color: 'var(--text-3)' }}> (₺{subtotal.toFixed(2)})</span>}
                  </div>
                )}
                {discountRate > 0 && (
                  <div style={{ color: '#16A34A' }}>İskonto (%{discountRate}): -{sym}{toForeign(discountAmt).toFixed(2)}</div>
                )}
                <div style={{ fontWeight: 800, fontSize: 18 }}>
                  {sym}{toForeign(total).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}
                  {currency !== 'TRY' && <span style={{ fontSize: 12, color: 'var(--text-3)', fontWeight: 400, marginLeft: 6 }}>≈ ₺{total.toFixed(2)}</span>}
                </div>
                {role !== 'atolye' && <div style={{ fontSize: 11, color: profit >= 0 ? '#16A34A' : '#DC2626' }}>Kâr: {sym}{toForeign(profit).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</div>}
              </div>
            </div>

            {/* İrsaliye seçimi */}
            <div style={{ marginBottom: 14, padding: '12px 14px', background: 'var(--surface-2)', borderRadius: 10, border: '1px solid var(--border)' }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-2)', marginBottom: 10, textTransform: 'uppercase', letterSpacing: .5 }}>Stok Çıkışı</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  onClick={() => setIrsaliyeMode(false)}
                  className={irsaliyeMode ? 'btn btn-secondary' : 'btn btn-primary'}
                  style={{ flex: 1, fontSize: 13 }}
                >
                  Hemen Düş
                </button>
                <button
                  type="button"
                  onClick={() => setIrsaliyeMode(true)}
                  className={irsaliyeMode ? 'btn btn-primary' : 'btn btn-secondary'}
                  style={{ flex: 1, fontSize: 13 }}
                >
                  📦 Sevk İrsaliyesi
                </button>
              </div>
              {irsaliyeMode && (
                <>
                  <div style={{ marginTop: 8, fontSize: 12, color: '#ca8a04', background: 'rgba(234,179,8,.1)', padding: '6px 10px', borderRadius: 6 }}>
                    Stok, depocu irsaliyeyi onayladıktan sonra düşecek.
                  </div>
                  <div style={{ marginTop: 10 }}>
                    <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-2)', display: 'block', marginBottom: 4 }}>İrsaliye Notu</label>
                    <input
                      className="form-input"
                      value={note}
                      onChange={e => setNote(e.target.value)}
                      placeholder="Teslimat adresi, açıklama vb."
                      style={{ fontSize: 13 }}
                    />
                  </div>
                </>
              )}
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" onClick={() => { setOpen(false); resetForm(); }}>İptal</button>
              <button className="btn btn-primary" onClick={save} disabled={saving || !customer.trim() || cart.length === 0}>
                {saving ? 'Kaydediliyor...' : irsaliyeMode ? '📦 İrsaliye Oluştur' : 'Satışı Tamamla'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detail Modal */}
      {detailSale && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setDetailId(null)}>
          <div className="modal-box" style={{ maxWidth: 520 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700 }}>Satış Detayı</h3>
              <button onClick={() => setDetailId(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#aaa' }}><IconX size={20} /></button>
            </div>
            <div style={{ marginBottom: 12, fontSize: 13, color: '#555' }}>
              <strong>Müşteri:</strong> {detailSale.customer}<br />
              <strong>Tarih:</strong> {formatDate(detailSale.date)}<br />
              {detailSale.note && <><strong>Not:</strong> {detailSale.note}<br /></>}
            </div>
            <table style={{ width: '100%', marginBottom: 12 }}>
              <thead><tr><th>Ürün</th><th>Adet</th><th>Birim</th><th>Toplam</th></tr></thead>
              <tbody>
                {detailSale.items.map((item, i) => (
                  <tr key={i}>
                    <td>{item.name}</td>
                    <td>{item.qty}</td>
                    <td>₺{item.price.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</td>
                    <td style={{ fontWeight: 600 }}>₺{(item.price * item.qty).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {/* KDV hesaplama */}
            {(() => {
              const kdvAmt = detailKdv > 0 ? detailSale.total * detailKdv / 100 : 0;
              const gross = detailSale.total + kdvAmt;
              return (
                <div style={{ background: 'var(--surface-2)', borderRadius: 10, padding: '12px 14px', marginTop: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-2)' }}>KDV Hesapla</span>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {[0, 1, 10, 20].map(r => (
                        <button key={r} onClick={() => setDetailKdv(r)} style={{
                          padding: '4px 10px', borderRadius: 6, border: '1px solid', cursor: 'pointer', fontSize: 12, fontWeight: 700,
                          borderColor: detailKdv === r ? '#6366f1' : 'var(--border)',
                          background: detailKdv === r ? '#6366f115' : 'transparent',
                          color: detailKdv === r ? '#6366f1' : 'var(--text-3)',
                        }}>{r === 0 ? 'Yok' : `%${r}`}</button>
                      ))}
                    </div>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
                    <span style={{ color: 'var(--text-2)' }}>KDV Hariç</span>
                    <strong>₺{detailSale.total.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</strong>
                  </div>
                  {detailKdv > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 4 }}>
                      <span style={{ color: '#6366f1' }}>KDV (%{detailKdv})</span>
                      <strong style={{ color: '#6366f1' }}>+₺{kdvAmt.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</strong>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--border)', paddingTop: 8, marginTop: 4 }}>
                    <span style={{ fontWeight: 700 }}>KDV Dahil Toplam</span>
                    <strong style={{ fontSize: 16, color: 'var(--or)' }}>₺{gross.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</strong>
                  </div>
                </div>
              );
            })()}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16, flexWrap: 'wrap' }}>
              <button className="btn btn-secondary" onClick={() => setDetailId(null)}>Kapat</button>
              <button className="btn btn-secondary" onClick={() => openIrsaliyePDF(detailSale)}>
                📦 İrsaliye PDF
              </button>
              <button className="btn btn-secondary" onClick={() => {
                const lines = detailSale.items.map(i => `• ${i.name} - ${i.qty} adet × ₺${i.price.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} = ₺${(i.price * i.qty).toLocaleString('tr-TR', { minimumFractionDigits: 2 })}`).join('\n');
                const totalQtyWa = detailSale.items.reduce((s, i) => s + i.qty, 0);
                const kdvAmtWa = detailKdv > 0 ? detailSale.total * detailKdv / 100 : 0;
                const grossWa = detailSale.total + kdvAmtWa;
                const kdvLine = detailKdv > 0
                  ? `\n🧾 KDV (%${detailKdv}): ₺${kdvAmtWa.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}\n✅ KDV Dahil Toplam: ₺${grossWa.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}`
                  : `\n_(KDV uygulanmamıştır.)_`;
                const msg = `📋 *Toptan Satış - Fatura Bilgisi*\n\n👤 Müşteri: ${detailSale.customer}\n📅 Tarih: ${formatDate(detailSale.date)}\n\n📦 Ürünler:\n${lines}\n\n📊 Toplam Adet: ${totalQtyWa}\n\n💰 KDV Hariç Toplam: ₺${detailSale.total.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}${kdvLine}`;
                window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
              }} style={{ background: '#25D366', color: '#fff', border: 'none' }}>
                💬 Muhasebe
              </button>
              <button className="btn btn-primary" onClick={() => openSalePDF(detailSale)} style={{ background: '#E85D04' }}>
                Satış Fişi PDF
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Sevk İrsaliyesi Onay Modalı ─────────────────────────────────────── */}
      {irsaliyeSale && (() => {
        const sale = irsaliyeSale;
        const allConfirmed = sale.items.every(i => confirmed[i.productId]);

        function handleScan(val: string) {
          setIrsaliyeScanner(false);
          const matched = sale.items.find(i => {
            const p = products.find(x => x.id === i.productId);
            return p?.barcode === val;
          });
          if (matched) {
            setConfirmed(c => ({ ...c, [matched.productId]: true }));
          } else {
            // Tarattığı barkod bu irsaliyede yok — işaretle ama uyar
            alert(`⚠️ Bu barkod (${val}) bu irsaliyede yer almıyor.`);
          }
        }

        return (
          <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setIrsaliyeSale(null)}>
            <div className="modal-box" style={{ maxWidth: 520 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '18px 18px 14px', borderBottom: '1px solid var(--border)' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 16 }}>📦 Sevk İrsaliyesi Onayı</div>
                  <div style={{ fontSize: 12, color: 'var(--text-3)', marginTop: 2 }}>{sale.customer} · {sale.items.reduce((s, i) => s + i.qty, 0)} adet</div>
                </div>
                <button onClick={() => setIrsaliyeSale(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-3)' }}><IconX size={18} /></button>
              </div>

              <div style={{ padding: '14px 18px' }}>
                <div style={{ marginBottom: 12, fontSize: 12, color: 'var(--text-3)' }}>
                  Her ürünün barkoduну okutarak veya manuel olarak onaylayın. Tüm ürünler onaylandıktan sonra stok düşecek.
                </div>

                {/* Ürün listesi */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 16 }}>
                  {sale.items.map(item => {
                    const p = products.find(x => x.id === item.productId);
                    const isOk = confirmed[item.productId];
                    return (
                      <div key={item.productId} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', background: isOk ? 'rgba(74,222,128,.08)' : 'var(--surface-2)', border: `1px solid ${isOk ? 'rgba(74,222,128,.3)' : 'var(--border)'}`, borderRadius: 10, transition: 'all .15s' }}>
                        {p?.photo
                          ? <img src={p.photo} alt="" style={{ width: 44, height: 44, objectFit: 'contain', borderRadius: 7, background: '#fff', flexShrink: 0 }} />
                          : <div style={{ width: 44, height: 44, background: 'var(--surface-3)', borderRadius: 7, flexShrink: 0 }} />
                        }
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--text-1)' }}>{item.name}</div>
                          <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 1 }}>{p?.code || ''} · {item.qty} adet · ₺{item.price.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</div>
                          {p?.barcode && <div style={{ fontSize: 10, color: 'var(--text-3)', fontFamily: 'monospace' }}>Barkod: {p.barcode}</div>}
                        </div>
                        <button
                          onClick={() => setConfirmed(c => ({ ...c, [item.productId]: !isOk }))}
                          style={{ width: 36, height: 36, borderRadius: 8, border: `2px solid ${isOk ? '#4ADE80' : 'var(--border)'}`, background: isOk ? 'rgba(74,222,128,.15)' : 'transparent', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
                        >
                          {isOk ? <IconCheck size={18} color="#4ADE80" /> : <span style={{ width: 10, height: 10, borderRadius: '50%', background: 'var(--border)', display: 'block' }} />}
                        </button>
                      </div>
                    );
                  })}
                </div>

                {/* Barkod okut butonu */}
                <button
                  className="btn btn-secondary"
                  style={{ width: '100%', marginBottom: 12, gap: 8 }}
                  onClick={() => setIrsaliyeScanner(true)}
                >
                  <IconScan size={16} color="var(--or)" /> Barkod Okut (Otomatik Onayla)
                </button>

                <div style={{ display: 'flex', gap: 8 }}>
                  <button className="btn btn-secondary" style={{ flex: 1 }} onClick={() => setIrsaliyeSale(null)}>Vazgeç</button>
                  <button
                    className="btn btn-primary"
                    style={{ flex: 2 }}
                    disabled={!allConfirmed || irsaliyeSaving}
                    onClick={completeIrsaliye}
                  >
                    {irsaliyeSaving ? 'Kaydediliyor...' : !allConfirmed ? `${sale.items.filter(i => !confirmed[i.productId]).length} ürün kaldı` : '✓ Sevki Tamamla & Stok Düş'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {irsaliyeScanner && (
        <BarcodeScanner
          onDetect={val => {
            setIrsaliyeScanner(false);
            if (!irsaliyeSale) return;
            const matched = irsaliyeSale.items.find(i => {
              const p = products.find(x => x.id === i.productId);
              return p?.barcode === val;
            });
            if (matched) {
              setConfirmed(c => ({ ...c, [matched.productId]: true }));
            } else {
              alert(`⚠️ Bu barkod (${val}) bu irsaliyede yer almıyor.`);
            }
          }}
          onClose={() => setIrsaliyeScanner(false)}
        />
      )}

      {/* Delete Confirmation Modal */}
      {deleteConfirm && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && !deleting && setDeleteConfirm(null)}>
          <div className="modal-box" style={{ maxWidth: 420 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: '#DC2626' }}>Satışı Sil</h3>
              <button onClick={() => setDeleteConfirm(null)} disabled={deleting} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#aaa' }}><IconX size={20} /></button>
            </div>
            <p style={{ fontSize: 14, color: 'var(--text-2)', marginBottom: 16 }}>
              <strong>{deleteConfirm.customer}</strong> müşterisine ait bu satış kaydı silinecek. Bu işlem geri alınamaz.
            </p>
            {deleteConfirm.irsaliye === 'pending' ? (
              <div style={{ background: 'rgba(234,179,8,.1)', border: '1px solid rgba(234,179,8,.3)', borderRadius: 8, padding: '10px 14px', fontSize: 13, color: '#ca8a04', marginBottom: 16 }}>
                ℹ️ İrsaliye henüz onaylanmadı, stok zaten düşmedi.
              </div>
            ) : (
              <label style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer', fontSize: 14, marginBottom: 16 }}>
                <input type="checkbox" checked={restoreStock} onChange={e => setRestoreStock(e.target.checked)} />
                Stok geri yüklensin mi? ({deleteConfirm.items.reduce((s, i) => s + i.qty, 0)} adet ürün)
              </label>
            )}
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" onClick={() => setDeleteConfirm(null)} disabled={deleting}>İptal</button>
              <button className="btn" onClick={deleteSale} disabled={deleting}
                style={{ background: '#DC2626', color: '#fff', opacity: deleting ? 0.6 : 1 }}>
                {deleting ? 'Siliniyor…' : 'Sil'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ── ONLİNE SATIŞ FORMU ── */}
      {onlineOpen && (
        <div className="modal-overlay">
          <div className="modal-box" style={{ maxWidth: 560 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700 }}>Yeni Online Satış</h3>
              <button onClick={() => { setOnlineOpen(false); resetOnlineForm(); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#aaa' }}><IconX size={20} /></button>
            </div>

            <div className="form-group" style={{ marginBottom: 12 }}>
              <label className="form-label">Satıcı</label>
              <select className="form-input" value={onlSaticiId} onChange={e => setOnlSaticiId(e.target.value)}>
                <option value="">— Seçiniz —</option>
                {saticilar.map(s => <option key={s.id} value={s.id!}>{s.name}</option>)}
              </select>
            </div>

            <div className="form-row-2" style={{ marginBottom: 12 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Alıcı Adı Soyadı *</label>
                <input className="form-input" value={onlBuyer} onChange={e => setOnlBuyer(e.target.value)} placeholder="Ad Soyad" />
              </div>
              <div className="form-group" style={{ marginBottom: 0, position: 'relative' }}>
                <label className="form-label">Ürün *</label>
                {onlProduct ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 8, padding: '8px 12px' }}>
                    <span style={{ flex: 1, fontSize: 13, fontWeight: 600 }}>{onlProduct}</span>
                    <button onClick={() => { setOnlProduct(''); setOnlProductSearch(''); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#aaa', padding: 0 }}><IconX size={14} /></button>
                  </div>
                ) : (
                  <>
                    <div style={{ position: 'relative' }}>
                      <IconSearch size={14} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-3)' }} />
                      <input className="form-input" value={onlProductSearch} onChange={e => setOnlProductSearch(e.target.value)} placeholder="Ürün ara..." style={{ paddingLeft: 30 }} />
                    </div>
                    {onlProductSearch.length > 0 && (
                      <div style={{ position: 'absolute', zIndex: 60, left: 0, right: 0, top: '100%', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: '0 4px 16px rgba(0,0,0,.15)', maxHeight: 200, overflowY: 'auto' }}>
                        {products.filter(p => p.name.toLowerCase().includes(onlProductSearch.toLowerCase()) || p.code?.toLowerCase().includes(onlProductSearch.toLowerCase())).slice(0, 10).map(p => (
                          <div key={p.id} onClick={() => { setOnlProduct(p.name); setOnlProductId(p.id!); setOnlProductCost(p.cost > 0 ? p.cost : (p.costUsd && rates?.USD ? p.costUsd * rates.USD : 0)); setOnlProductSearch(''); }}
                            style={{ padding: '9px 14px', cursor: 'pointer', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', fontSize: 13 }}
                            onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-2)')}
                            onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
                            <span style={{ fontWeight: 600 }}>{p.name}</span>
                            <span style={{ color: 'var(--text-3)', fontSize: 11 }}>{p.code}</span>
                          </div>
                        ))}
                        {products.filter(p => p.name.toLowerCase().includes(onlProductSearch.toLowerCase()) || p.code?.toLowerCase().includes(onlProductSearch.toLowerCase())).length === 0 && (
                          <div onClick={() => { setOnlProduct(onlProductSearch); setOnlProductId(null); setOnlProductCost(0); setOnlProductSearch(''); }} style={{ padding: '9px 14px', cursor: 'pointer', fontSize: 13, color: 'var(--text-2)' }}>
                            &ldquo;{onlProductSearch}&rdquo; olarak kaydet
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">Ödeme Yöntemi</label>
              <div style={{ display: 'flex', gap: 8 }}>
                {(['havale', 'nakit', 'kapida'] as OnlinePaymentMethod[]).map(m => (
                  <button key={m} onClick={() => setOnlPayment(m)} style={{
                    flex: 1, padding: '8px 0', borderRadius: 8, border: '1px solid', cursor: 'pointer', fontSize: 12, fontWeight: 600,
                    borderColor: onlPayment === m ? 'var(--or)' : 'var(--border)',
                    background: onlPayment === m ? 'rgba(232,93,4,.1)' : 'var(--surface-2)',
                    color: onlPayment === m ? 'var(--or)' : 'var(--text-2)',
                  }}>{PAYMENT_LABELS[m]}</button>
                ))}
              </div>
            </div>

            <div className="form-row-2" style={{ marginBottom: 12 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Ürün Tutarı (KDV Hariç, ₺) *</label>
                <input className="form-input" type="number" min={0} value={onlBase} onChange={e => setOnlBase(e.target.value)} placeholder="0,00" />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Kargo Ücreti (₺)</label>
                <input className="form-input" type="number" min={0} value={onlShipping} onChange={e => setOnlShipping(e.target.value)} placeholder="0,00" />
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">KDV Oranı</label>
              <div style={{ display: 'flex', gap: 8 }}>
                {[1, 10, 20].map(r => (
                  <button key={r} onClick={() => setOnlKdv(r)} style={{
                    flex: 1, padding: '7px 0', borderRadius: 8, border: '1px solid', cursor: 'pointer', fontSize: 13, fontWeight: 700,
                    borderColor: onlKdv === r ? '#6366f1' : 'var(--border)',
                    background: onlKdv === r ? '#6366f115' : 'var(--surface-2)',
                    color: onlKdv === r ? '#6366f1' : 'var(--text-2)',
                  }}>%{r}</button>
                ))}
              </div>
            </div>

            {onlBaseNum > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 8, marginBottom: 14 }}>
                <div style={{ background: 'var(--surface-2)', borderRadius: 8, padding: '8px', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: 'var(--text-3)', marginBottom: 2 }}>KDV (%{onlKdv})</div>
                  <div style={{ fontWeight: 700, fontSize: 14, color: '#6366f1' }}>₺{onlKdvAmt.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</div>
                </div>
                <div style={{ background: 'var(--surface-2)', borderRadius: 8, padding: '8px', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: 'var(--text-3)', marginBottom: 2 }}>KARGO</div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>₺{onlShippingNum.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</div>
                </div>
                <div style={{ background: 'rgba(232,93,4,.08)', border: '1px solid rgba(232,93,4,.2)', borderRadius: 8, padding: '8px', textAlign: 'center' }}>
                  <div style={{ fontSize: 10, color: 'var(--or)', marginBottom: 2 }}>GENEL TOPLAM</div>
                  <div style={{ fontWeight: 800, fontSize: 16, color: 'var(--or)' }}>₺{onlTotal.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</div>
                </div>
              </div>
            )}

            {onlPayment === 'kapida' && (
              <div className="form-group" style={{ marginBottom: 12 }}>
                <label className="form-label">Kapıda Ödeme Komisyonu (₺)</label>
                <input className="form-input" inputMode="decimal" value={onlCodCommission}
                  onChange={e => setOnlCodCommission(e.target.value)}
                  onFocus={e => e.target.select()}
                  placeholder="0" />
              </div>
            )}

            <div className="form-row-2" style={{ marginBottom: 12 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Kargo Takip No</label>
                <input className="form-input" value={onlTracking} onChange={e => setOnlTracking(e.target.value)} placeholder="Opsiyonel" />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Not</label>
                <input className="form-input" value={onlNote} onChange={e => setOnlNote(e.target.value)} placeholder="Opsiyonel" />
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" onClick={() => { setOnlineOpen(false); resetOnlineForm(); }}>İptal</button>
              <button className="btn btn-primary" onClick={saveOnlineSale} disabled={onlineSaving || !onlBuyer.trim() || !onlProduct.trim() || onlBaseNum <= 0}>
                {onlineSaving ? 'Kaydediliyor...' : 'Kaydet'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── ONLİNE SATIŞ DETAY ── */}
      {onlineDetail && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setOnlineDetailId(null)}>
          <div className="modal-box" style={{ maxWidth: 460 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700 }}>{onlineDetail.buyerName}</h3>
              <button onClick={() => setOnlineDetailId(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#aaa' }}><IconX size={20} /></button>
            </div>
            <div style={{ fontSize: 13, color: 'var(--text-2)', marginBottom: 16 }}>
              <div style={{ marginBottom: 6 }}><strong>Ürün:</strong> {onlineDetail.productName}</div>
              <div style={{ marginBottom: 6 }}><strong>Ödeme:</strong> {PAYMENT_LABELS[onlineDetail.paymentMethod]}</div>
              {onlineDetail.trackingNo && <div style={{ marginBottom: 6 }}><strong>Kargo Takip:</strong> {onlineDetail.trackingNo}</div>}
              {onlineDetail.note && <div style={{ marginBottom: 6 }}><strong>Not:</strong> {onlineDetail.note}</div>}
              <div style={{ marginBottom: 6 }}><strong>Tarih:</strong> {formatDate(onlineDetail.date)}</div>
            </div>
            <div style={{ background: 'var(--surface-2)', borderRadius: 10, padding: '12px 14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                <span style={{ color: 'var(--text-2)' }}>Ürün Tutarı (KDV Hariç)</span>
                <strong>₺{onlineDetail.baseAmount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                <span style={{ color: 'var(--text-2)' }}>KDV (%{onlineDetail.kdvRate})</span>
                <strong style={{ color: '#6366f1' }}>₺{onlineDetail.kdvAmount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 10 }}>
                <span style={{ color: 'var(--text-2)' }}>Kargo</span>
                <strong>₺{onlineDetail.shippingCost.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--border)', paddingTop: 10 }}>
                <span style={{ fontWeight: 700 }}>Genel Toplam</span>
                <strong style={{ fontSize: 18, color: 'var(--or)' }}>₺{onlineDetail.total.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</strong>
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <button className="btn btn-secondary" onClick={() => setOnlineDetailId(null)}>Kapat</button>
              <button className="btn btn-secondary" onClick={() => {
                const msg = `🛒 *Online Satış - Fatura Bilgisi*\n\n👤 Alıcı: ${onlineDetail.buyerName}\n📦 Ürün: ${onlineDetail.productName}\n💳 Ödeme: ${PAYMENT_LABELS[onlineDetail.paymentMethod]}\n📅 Tarih: ${formatDate(onlineDetail.date)}\n\n💰 KDV Hariç Tutar: ₺${onlineDetail.baseAmount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}\n🧾 KDV (%${onlineDetail.kdvRate}): ₺${onlineDetail.kdvAmount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}\n🚚 Kargo: ₺${onlineDetail.shippingCost.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}\n\n✅ KDV Dahil Toplam: ₺${onlineDetail.total.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}`;
                window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank');
              }} style={{ background: '#25D366', color: '#fff', border: 'none' }}>
                💬 Muhasebe
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
