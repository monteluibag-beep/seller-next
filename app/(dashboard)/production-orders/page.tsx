'use client';
import { useState, useEffect } from 'react';
import {
  collection, getDocs, addDoc, updateDoc, doc, serverTimestamp, orderBy, query, getDoc, deleteDoc, where,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/hooks/useAuth';
import { useRates } from '@/hooks/useRates';
import type { Product, ProductionOrder, ProductionOrderStatus, ProductionOrderItem, MainSettings, AppUser } from '@/types';
import {
  IconPlus, IconX, IconCheck, IconChevronRight, IconSearch, IconPackage, IconAlertTriangle, IconTrash, IconBuildingFactory2,
} from '@tabler/icons-react';

const STATUS_STEPS: { key: ProductionOrderStatus; label: string; color: string }[] = [
  { key: 'new',        label: 'Sipariş Alındı',   color: '#6366f1' },
  { key: 'confirmed',  label: 'Onaylandı',         color: '#E85D04' },
  { key: 'production', label: 'Üretimde',          color: '#f59e0b' },
  { key: 'quality',    label: 'Kalite Kontrol',    color: '#8b5cf6' },
  { key: 'ready',      label: 'Hazır',             color: '#16a34a' },
  { key: 'shipped',    label: 'Teslim Edildi',     color: '#0ea5e9' },
];

function statusIdx(s: ProductionOrderStatus) {
  return STATUS_STEPS.findIndex(x => x.key === s);
}

function statusMeta(s: ProductionOrderStatus) {
  return STATUS_STEPS.find(x => x.key === s)!;
}

function nextStatus(s: ProductionOrderStatus): ProductionOrderStatus | null {
  const idx = statusIdx(s);
  return idx < STATUS_STEPS.length - 1 ? STATUS_STEPS[idx + 1].key : null;
}

function formatDate(ts: unknown): string {
  if (!ts) return '—';
  const d = (ts as { toDate?: () => Date }).toDate?.() ?? new Date(ts as string);
  return d.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function genOrderNo(): string {
  const now = new Date();
  return `US-${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}-${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}`;
}

export default function ProductionOrdersPage() {
  const { user, role } = useAuth();
  const { rates } = useRates();
  const [orders, setOrders] = useState<ProductionOrder[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [workers, setWorkers] = useState<AppUser[]>([]);
  const [settings, setSettings] = useState<MainSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [canDelete, setCanDelete] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState<ProductionOrder | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Revize modal state
  const [revizeOpen, setRevizeOpen] = useState(false);
  const [revizeOrder, setRevizeOrder] = useState<ProductionOrder | null>(null);
  const [revizeItems, setRevizeItems] = useState<{ productId: string; actualQty: number }[]>([]);
  const [revizeSaleAmount, setRevizeSaleAmount] = useState('');
  const [revizeSaving, setRevizeSaving] = useState(false);

  // Atölye atama modal state
  const [assignOpen, setAssignOpen] = useState(false);
  const [assignOrder, setAssignOrder] = useState<ProductionOrder | null>(null);
  const [assignWorker, setAssignWorker] = useState('');
  const [assignQty, setAssignQty] = useState('');
  const [assignUnitPrice, setAssignUnitPrice] = useState('');
  const [assignDueDate, setAssignDueDate] = useState('');
  const [assignNote, setAssignNote] = useState('');
  const [assignSaving, setAssignSaving] = useState(false);

  // Form state
  const [customer, setCustomer] = useState('');
  const [firmName, setFirmName] = useState('');
  const [taxNo, setTaxNo] = useState('');
  const [note, setNote] = useState('');
  const [paidAmount, setPaidAmount] = useState('');
  const [saleAmount, setSaleAmount] = useState('');
  const [orderShipping, setOrderShipping] = useState('');
  const [orderSaticiId, setOrderSaticiId] = useState('');
  const [saticilar, setSaticilar] = useState<AppUser[]>([]);
  const [items, setItems] = useState<{ productId: string; productName: string; photo?: string; qty: number; printOption: string; printCost: number }[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [kdvRate, setKdvRate] = useState<number | null>(null);

  useEffect(() => {
    Promise.all([
      getDocs(query(collection(db, 'production_orders'), orderBy('createdAt', 'desc'))),
      getDocs(collection(db, 'products')),
      getDoc(doc(db, 'settings', 'main')),
      getDocs(query(collection(db, 'users'), where('role', '==', 'atolye'))),
    ]).then(([ordSnap, prodSnap, settSnap, workersSnap]) => {
      setOrders(ordSnap.docs.map(d => ({ id: d.id, ...d.data() } as ProductionOrder)));
      setProducts(prodSnap.docs.map(d => ({ id: d.id, ...d.data() } as Product)));
      if (settSnap.exists()) setSettings(settSnap.data() as MainSettings);
      setWorkers(workersSnap.docs.map(d => ({ id: d.id, ...d.data() } as AppUser)));
      getDocs(collection(db, 'users')).then(snap => {
        setSaticilar(snap.docs.map(d => ({ id: d.id, ...d.data() } as AppUser)).filter(u => u.role !== 'atolye' && u.active !== false));
      });
    }).finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!role) return;
    if (role === 'admin' || role === 'mudur') { setCanDelete(true); return; }
    getDoc(doc(db, 'settings', 'permissions')).then(snap => {
      if (!snap.exists()) { setCanDelete(false); return; }
      const data = snap.data() as Record<string, string[]>;
      const rolePerms: string[] = data[role || ''] || [];
      setCanDelete(rolePerms.includes('production-order-delete'));
    }).catch(() => setCanDelete(false));
  }, [role]);

  function resetForm() {
    setCustomer(''); setFirmName(''); setTaxNo(''); setNote(''); setPaidAmount(''); setSaleAmount(''); setOrderShipping(''); setOrderSaticiId(''); setItems([]); setProductSearch(''); setKdvRate(null);
  }

  const prepRate = settings?.prepaymentRate ?? 30;
  const saleAmountNum = parseFloat(saleAmount) || 0; // KDV hariç tutar (hakediş tabanı)
  const paidAmountNum = parseFloat(paidAmount) || 0;
  const kdvAmount = kdvRate !== null && kdvRate > 0 ? saleAmountNum * kdvRate / 100 : 0;
  const totalWithKdv = saleAmountNum + kdvAmount; // müşteriden alınacak toplam
  const remaining = totalWithKdv - paidAmountNum;
  const minPrepayment = totalWithKdv * prepRate / 100;
  const prepaymentWarning = saleAmountNum > 0 && paidAmountNum < minPrepayment;

  const optionsList = settings?.options || [];

  const productMatches = products.filter(p =>
    productSearch.length > 1 && (
      p.name.toLowerCase().includes(productSearch.toLowerCase()) ||
      (p.code || '').toLowerCase().includes(productSearch.toLowerCase())
    )
  ).slice(0, 6);

  function addItem(p: Product) {
    if (items.find(i => i.productId === p.id)) return;
    setItems(prev => [...prev, { productId: p.id!, productName: p.name, photo: p.photo, qty: 1, printOption: '', printCost: 0 }]);
    setProductSearch('');
  }

  function removeItem(productId: string) {
    setItems(prev => prev.filter(i => i.productId !== productId));
  }

  function updateItemQty(productId: string, qty: number) {
    setItems(prev => prev.map(i => i.productId === productId ? { ...i, qty: qty < 0 ? 0 : qty } : i));
  }

  function updateItemPrint(productId: string, optionName: string) {
    const opt = optionsList.find(o => o.name === optionName);
    setItems(prev => prev.map(i => i.productId === productId
      ? { ...i, printOption: optionName, printCost: opt?.price || 0 }
      : i));
  }

  async function save() {
    if (!customer.trim() || items.length === 0) return;
    setSaving(true);
    try {
      const orderItems: ProductionOrderItem[] = items.map(i => ({
        productId: i.productId,
        productName: i.productName,
        ...(i.photo ? { photo: i.photo } : {}),
        qty: i.qty,
        ...(i.printOption ? { printOption: i.printOption, printCost: i.printCost } : {}),
      }));
      const ref = await addDoc(collection(db, 'production_orders'), {
        orderNo: genOrderNo(),
        customer: customer.trim(),
        firmName: firmName.trim() || null,
        taxNo: taxNo.trim() || null,
        items: orderItems,
        totalAmount: items.reduce((s, i) => s + i.printCost, 0),
        saleAmount: saleAmountNum || null,
        saleAmountUSD: saleAmountNum && (rates['USD'] as number) > 0 ? parseFloat((saleAmountNum / (rates['USD'] as number)).toFixed(2)) : null,
        saleAmountEUR: saleAmountNum && (rates['EUR'] as number) > 0 ? parseFloat((saleAmountNum / (rates['EUR'] as number)).toFixed(2)) : null,
        rateUSD: (rates['USD'] as number) || null,
        rateEUR: (rates['EUR'] as number) || null,
        kdvRate: kdvRate || null,
        shippingCost: parseFloat(orderShipping) || null,
        saticiId: saticilar.find(s => s.id === orderSaticiId)?.id || null,
        saticiName: saticilar.find(s => s.id === orderSaticiId)?.name || null,
        paidAmount: paidAmountNum,
        status: 'new' as ProductionOrderStatus,
        note: note.trim() || null,
        createdBy: user?.displayName || user?.email || 'Bilinmiyor',
        createdAt: serverTimestamp(),
      });
      const snap = await getDocs(query(collection(db, 'production_orders'), orderBy('createdAt', 'desc')));
      setOrders(snap.docs.map(d => ({ id: d.id, ...d.data() } as ProductionOrder)));
      setOpen(false);
      resetForm();
      setDetailId(ref.id);
    } finally {
      setSaving(false);
    }
  }

  async function advanceStatus(order: ProductionOrder) {
    const next = nextStatus(order.status);
    if (!next) return;
    const tsField: Record<string, string> = {
      confirmed: 'confirmedAt', production: 'productionAt',
      quality: 'qualityAt', ready: 'readyAt', shipped: 'shippedAt',
    };
    await updateDoc(doc(db, 'production_orders', order.id!), {
      status: next,
      ...(tsField[next] ? { [tsField[next]]: serverTimestamp() } : {}),
    });
    setOrders(prev => prev.map(o => o.id === order.id ? { ...o, status: next } : o));
  }

  // revizeItems değişince satış tutarını birim fiyat × fiili adet olarak güncelle
  useEffect(() => {
    if (!revizeOrder || revizeItems.length === 0) return;
    const origQty = revizeOrder.items.reduce((s, i) => s + i.qty, 0);
    const origAmount = revizeOrder.saleAmount || revizeOrder.totalAmount || 0;
    const unitPrice = origQty > 0 ? origAmount / origQty : 0;
    if (unitPrice <= 0) return;
    const newQty = revizeItems.reduce((s, r) => s + r.actualQty, 0);
    setRevizeSaleAmount(String(Math.round(unitPrice * newQty)));
  }, [revizeItems]); // eslint-disable-line react-hooks/exhaustive-deps

  function openRevize(order: ProductionOrder) {
    const items = order.items.map(i => ({ productId: i.productId, actualQty: i.actualQty ?? i.qty }));
    const origQty = order.items.reduce((s, i) => s + i.qty, 0);
    const origAmount = order.saleAmount || order.totalAmount || 0;
    const unitPrice = origQty > 0 && origAmount > 0 ? origAmount / origQty : 0;
    const actualQty = items.reduce((s, i) => s + i.actualQty, 0);
    const initAmount = unitPrice > 0 ? Math.round(unitPrice * actualQty) : origAmount;
    setRevizeOrder(order);
    setRevizeItems(items);
    setRevizeSaleAmount(String(initAmount || ''));
    setRevizeOpen(true);
  }

  async function saveRevize() {
    if (!revizeOrder) return;
    setRevizeSaving(true);
    try {
      const updatedItems = revizeOrder.items.map(item => {
        const r = revizeItems.find(x => x.productId === item.productId);
        return r ? { ...item, actualQty: r.actualQty } : item;
      });
      const origQtyTotal = revizeOrder.items.reduce((s, i) => s + i.qty, 0);
      const origAmount = revizeOrder.saleAmount || revizeOrder.totalAmount || 0;
      const unitPrice = origQtyTotal > 0 && origAmount > 0 ? origAmount / origQtyTotal : 0;
      const newQtyTotal = revizeItems.reduce((s, r) => s + r.actualQty, 0);
      const calcAmount = unitPrice > 0 ? Math.round(unitPrice * newQtyTotal) : 0;
      const manualAmount = parseFloat(revizeSaleAmount);
      const finalSaleAmount = (manualAmount && manualAmount !== origAmount) ? manualAmount : (calcAmount || origAmount);
      // Üretim maliyetini de orantılı güncelle
      const origCost = revizeOrder.totalAmount || 0;
      const unitCost = origQtyTotal > 0 && origCost > 0 ? origCost / origQtyTotal : 0;
      const finalTotalAmount = unitCost > 0 ? Math.round(unitCost * newQtyTotal) : origCost;
      await updateDoc(doc(db, 'production_orders', revizeOrder.id!), {
        items: updatedItems,
        saleAmount: finalSaleAmount,
        totalAmount: finalTotalAmount,
      });
      setOrders(prev => prev.map(o => o.id === revizeOrder.id
        ? { ...o, items: updatedItems, saleAmount: finalSaleAmount, totalAmount: finalTotalAmount }
        : o
      ));
      setRevizeOpen(false);
      setRevizeOrder(null);
    } finally {
      setRevizeSaving(false);
    }
  }

  function openAssign(order: ProductionOrder) {
    setAssignOrder(order);
    const totalQty = order.items.reduce((s, i) => s + i.qty, 0);
    setAssignQty(String(totalQty));
    setAssignWorker('');
    setAssignUnitPrice('');
    setAssignDueDate('');
    setAssignNote('');
    setAssignOpen(true);
  }

  async function saveAssign() {
    if (!assignOrder || !assignWorker) return;
    setAssignSaving(true);
    const worker = workers.find(w => w.uid === assignWorker);
    const qty = parseInt(assignQty) || 1;
    const unitPrice = parseFloat(assignUnitPrice) || 0;
    try {
      await addDoc(collection(db, 'tasks'), {
        title: assignOrder.orderNo,
        description: assignOrder.items.map(i => `${i.actualQty ?? i.qty}× ${i.productName}`).join(', '),
        assignedTo: assignWorker,
        assignedToName: worker?.name || worker?.email || '',
        price: qty * unitPrice,
        qty,
        unitPrice,
        showPriceToWorkshop: false,
        status: 'todo',
        category: 'Üretim Siparişi',
        createdBy: user?.uid || '',
        createdByName: user?.displayName || user?.email || '',
        createdAt: serverTimestamp(),
        startedAt: null,
        completedAt: null,
        dueDate: assignDueDate || null,
        note: assignNote,
        productionOrderId: assignOrder.id,
        productionOrderNo: assignOrder.orderNo,
      });
      setAssignOpen(false);
      setAssignOrder(null);
    } finally {
      setAssignSaving(false);
    }
  }

  const detailOrder = orders.find(o => o.id === detailId);

  if (loading) return <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-3)' }}>Yükleniyor...</div>;

  const canAdvance = role === 'admin' || role === 'mudur';

  return (
    <>
      <div className="topbar">
        <div>
          <div className="page-title">Üretim Siparişleri</div>
          <div className="page-sub">{orders.length} sipariş</div>
        </div>
        {(role === 'admin' || role === 'mudur' || role === 'sales') && (
          <button className="btn btn-primary" onClick={() => { resetForm(); setOpen(true); }}>
            <IconPlus size={16} /> Yeni Sipariş
          </button>
        )}
      </div>

      {/* Mobil FAB */}
      {(role === 'admin' || role === 'mudur' || role === 'sales') && (
        <button
          onClick={() => { resetForm(); setOpen(true); }}
          className="mob-fab"
          aria-label="Yeni Sipariş"
        >
          <IconPlus size={22} />
        </button>
      )}

      <div className="page-content">
        {orders.length === 0 ? (
          <div className="card" style={{ padding: 48, textAlign: 'center', color: 'var(--text-3)' }}>
            <IconPackage size={40} style={{ opacity: .3, marginBottom: 12 }} />
            <div>Henüz üretim siparişi yok</div>
          </div>
        ) : (
          <div className="card">
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Sipariş No</th>
                    <th>Müşteri</th>
                    <th>Ürünler</th>
                    <th>Satış Tutarı</th>
                    <th>Ödenen</th>
                    <th>Kalan</th>
                    <th>Durum</th>
                    <th>Tarih</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {orders.map(o => {
                    const meta = statusMeta(o.status);
                    const sale = o.saleAmount || o.totalAmount;
                    const rem = sale - o.paidAmount;
                    const minPrep = sale * prepRate / 100;
                    const prepWarn = statusIdx(o.status) >= statusIdx('production') && sale > 0 && o.paidAmount < minPrep;
                    return (
                      <tr key={o.id} style={{ cursor: 'pointer', background: prepWarn ? 'rgba(220,38,38,.04)' : undefined }} onClick={() => setDetailId(o.id!)}>
                        <td style={{ fontWeight: 700, fontFamily: 'monospace', fontSize: 12 }}>{o.orderNo}</td>
                        <td>
                          <div style={{ fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
                            {o.customer}
                            {prepWarn && <IconAlertTriangle size={14} color="#DC2626" title="Ön ödeme alınmadan üretime girdi" />}
                          </div>
                          {o.firmName && (
                            <div style={{ fontSize: 11, color: 'var(--text-3)' }}>{o.firmName}</div>
                          )}
                        </td>
                        <td style={{ color: 'var(--text-3)', fontSize: 12 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            {o.items[0]?.photo && (
                              <img src={o.items[0].photo} alt="" style={{ width: 28, height: 28, borderRadius: 4, objectFit: 'cover', border: '1px solid var(--border)', flexShrink: 0 }} />
                            )}
                            <span>{o.items.map(i => `${i.actualQty ?? i.qty}× ${i.productName}`).join(', ')}</span>
                          </div>
                        </td>
                        <td style={{ fontWeight: 700 }}>₺{sale.toLocaleString('tr-TR')}</td>
                        <td style={{ color: '#16a34a', fontWeight: 600 }}>₺{o.paidAmount.toLocaleString('tr-TR')}</td>
                        <td style={{ color: rem > 0 ? '#f59e0b' : '#16a34a', fontWeight: 600 }}>
                          {rem > 0 ? `₺${rem.toLocaleString('tr-TR')}` : '✓ Tamam'}
                        </td>
                        <td>
                          <span style={{ background: meta.color + '22', color: meta.color, padding: '2px 10px', borderRadius: 20, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap' }}>
                            {meta.label}
                          </span>
                        </td>
                        <td style={{ fontSize: 12, color: 'var(--text-3)' }}>{formatDate(o.createdAt)}</td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                            {canDelete && (
                              <button
                                onClick={e => { e.stopPropagation(); setDeleteConfirm(o); }}
                                style={{ background: 'rgba(239,68,68,.1)', border: 'none', borderRadius: 6, padding: '4px 6px', cursor: 'pointer', color: '#DC2626', display: 'flex' }}
                                title="Siparişi Sil"
                              >
                                <IconTrash size={13} />
                              </button>
                            )}
                            <IconChevronRight size={15} color="var(--text-3)" />
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile cards */}
            <div className="mob-card-list" style={{ padding: '4px 0' }}>
              {orders.map(o => {
                const meta = statusMeta(o.status);
                const sale = o.saleAmount || o.totalAmount;
                const rem = sale - o.paidAmount;
                const minPrep = sale * prepRate / 100;
                const prepWarn = statusIdx(o.status) >= statusIdx('production') && sale > 0 && o.paidAmount < minPrep;
                return (
                  <div key={o.id} onClick={() => setDetailId(o.id!)} style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)', cursor: 'pointer', background: prepWarn ? 'rgba(220,38,38,.04)' : undefined }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 6 }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14, display: 'flex', alignItems: 'center', gap: 6 }}>
                          {o.customer}
                          {prepWarn && <IconAlertTriangle size={14} color="#DC2626" />}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-3)', fontFamily: 'monospace' }}>{o.orderNo}</div>
                      </div>
                      <span style={{ background: meta.color + '22', color: meta.color, padding: '3px 10px', borderRadius: 20, fontSize: 11, fontWeight: 700 }}>{meta.label}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{o.items.map(i => `${i.actualQty ?? i.qty}× ${i.productName}`).join(', ')}</div>
                    <div style={{ display: 'flex', gap: 12, marginTop: 6, fontSize: 13 }}>
                      <span>Toplam: <strong>₺{sale.toLocaleString('tr-TR')}</strong></span>
                      <span style={{ color: '#16a34a' }}>Ödenen: <strong>₺{o.paidAmount.toLocaleString('tr-TR')}</strong></span>
                      {rem > 0 && <span style={{ color: '#f59e0b' }}>Kalan: <strong>₺{rem.toLocaleString('tr-TR')}</strong></span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Yeni sipariş modalı */}
      {open && (
        <div className="modal-overlay">
          <div className="modal-box" style={{ maxWidth: 640 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700 }}>Yeni Üretim Siparişi</h3>
              <button onClick={() => setOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#aaa' }}><IconX size={20} /></button>
            </div>

            <div className="form-row-2" style={{ marginBottom: 12 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Müşteri Adı *</label>
                <input className="form-input" value={customer} onChange={e => setCustomer(e.target.value)} placeholder="Ad Soyad" />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Firma Adı</label>
                <input className="form-input" value={firmName} onChange={e => setFirmName(e.target.value)} placeholder="Opsiyonel" />
              </div>
            </div>
            <div className="form-group" style={{ marginBottom: 12 }}>
              <label className="form-label">Vergi No / TC</label>
              <input className="form-input" value={taxNo} onChange={e => setTaxNo(e.target.value)} placeholder="Opsiyonel" inputMode="numeric" />
            </div>

            {/* Ürün ara & ekle — ÜSTTE */}
            <div className="form-group" style={{ marginBottom: 8, position: 'relative' }}>
              <label className="form-label">Ürün Ekle *</label>
              <div style={{ position: 'relative' }}>
                <IconSearch size={15} style={{ position: 'absolute', left: 10, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-3)' }} />
                <input className="form-input" value={productSearch} onChange={e => setProductSearch(e.target.value)}
                  placeholder="Ürün adı veya kod ara" style={{ paddingLeft: 32 }} />
              </div>
              {productMatches.length > 0 && (
                <div style={{ position: 'absolute', zIndex: 50, left: 0, right: 0, top: '100%', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, boxShadow: '0 4px 16px rgba(0,0,0,.12)', overflow: 'hidden' }}>
                  {productMatches.map(p => (
                    <div key={p.id} onClick={() => addItem(p)} style={{ padding: '9px 14px', cursor: 'pointer', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', fontSize: 13 }}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-2)')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}>
                      <span style={{ fontWeight: 600 }}>{p.name}</span>
                      <span style={{ color: 'var(--text-3)' }}>{p.code && `#${p.code}`}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Eklenen ürünler */}
            {items.length > 0 && (
              <div style={{ marginBottom: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {items.map(item => (
                  <div key={item.productId} style={{ background: 'var(--surface-2)', borderRadius: 8, padding: '10px 12px', border: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {item.photo
                          ? <img src={item.photo} alt="" style={{ width: 36, height: 36, borderRadius: 6, objectFit: 'cover', border: '1px solid var(--border)' }} />
                          : <div style={{ width: 36, height: 36, borderRadius: 6, background: 'var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, color: 'var(--text-3)' }}>—</div>
                        }
                        <span style={{ fontWeight: 600, fontSize: 13 }}>{item.productName}</span>
                      </div>
                      <button onClick={() => removeItem(item.productId)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#F87171' }}><IconX size={14} /></button>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 2fr', gap: 8 }}>
                      <div>
                        <div style={{ fontSize: 10, color: 'var(--text-3)', marginBottom: 3 }}>ADET</div>
                        <input type="number" min={1} value={item.qty || ''}
                          onChange={e => updateItemQty(item.productId, parseInt(e.target.value) || 0)}
                          onBlur={e => { if (!parseInt(e.target.value)) updateItemQty(item.productId, 1); }}
                          onFocus={e => e.target.select()}
                          className="form-input" style={{ padding: '5px 10px', fontSize: 13 }} />
                      </div>
                      <div>
                        <div style={{ fontSize: 10, color: 'var(--text-3)', marginBottom: 3 }}>BASKI / OPSİYON</div>
                        <select className="form-input" value={item.printOption} onChange={e => updateItemPrint(item.productId, e.target.value)} style={{ padding: '5px 10px', fontSize: 13 }}>
                          <option value="">— Yok —</option>
                          {optionsList.map(o => (
                            <option key={o.id} value={o.name}>{o.name} (+₺{o.price.toLocaleString('tr-TR')})</option>
                          ))}
                        </select>
                      </div>
                    </div>
                    {item.printOption && (
                      <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 6 }}>
                        {item.printOption}: ₺{item.printCost.toLocaleString('tr-TR')} / adet
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}

            {/* Tutar bloğu */}
            <div className="form-row-2" style={{ marginBottom: 12 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Toplam Satış Tutarı — KDV Hariç (₺)</label>
                <input className="form-input" type="number" min={0} value={saleAmount} onChange={e => setSaleAmount(e.target.value)} placeholder="0,00" />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Kargo Ücreti (₺)</label>
                <input className="form-input" inputMode="decimal" value={orderShipping} onChange={e => setOrderShipping(e.target.value)} onFocus={e => e.target.select()} placeholder="0" />
              </div>
            </div>
            <div className="form-row-2" style={{ marginBottom: 12 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Alınan Ön Ödeme (₺)</label>
                <input className="form-input" type="number" min={0} value={paidAmount} onChange={e => setPaidAmount(e.target.value)} placeholder="0,00" />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Satıcı</label>
                <select className="form-input" value={orderSaticiId} onChange={e => setOrderSaticiId(e.target.value)}>
                  <option value="">— Seçiniz —</option>
                  {saticilar.map(s => <option key={s.id} value={s.id!}>{s.name}</option>)}
                </select>
              </div>
            </div>

            {/* KDV seçici — her zaman görünür */}
            <div className="form-group" style={{ marginBottom: 12 }}>
              <label className="form-label">KDV Oranı</label>
              <div style={{ display: 'flex', gap: 8 }}>
                {[null, 0, 1, 10, 20].map(r => (
                  <button key={String(r)} type="button" onClick={() => setKdvRate(r)} style={{
                    flex: 1, padding: '7px 0', borderRadius: 8, border: '1px solid', cursor: 'pointer', fontSize: 13, fontWeight: 700,
                    borderColor: kdvRate === r ? '#6366f1' : 'var(--border)',
                    background: kdvRate === r ? '#6366f115' : 'var(--surface-2)',
                    color: kdvRate === r ? '#6366f1' : 'var(--text-2)',
                  }}>{r === null ? 'Yok' : `%${r}`}</button>
                ))}
              </div>
            </div>

            {/* Tutar özeti + ön ödeme uyarısı */}
            {saleAmountNum > 0 && (
              <div style={{ marginBottom: 14 }}>
                {kdvRate !== null && kdvRate > 0 && (
                  <div style={{ display: 'flex', gap: 10, marginBottom: 8 }}>
                    <div style={{ flex: 1, background: '#6366f110', border: '1px solid #6366f130', borderRadius: 8, padding: '8px 12px', textAlign: 'center' }}>
                      <div style={{ fontSize: 10, color: '#6366f1', marginBottom: 2 }}>KDV TUTARI (%{kdvRate})</div>
                      <div style={{ fontWeight: 800, fontSize: 15, color: '#6366f1' }}>₺{kdvAmount.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</div>
                    </div>
                    <div style={{ flex: 1, background: 'var(--surface-2)', borderRadius: 8, padding: '8px 12px', textAlign: 'center' }}>
                      <div style={{ fontSize: 10, color: 'var(--text-3)', marginBottom: 2 }}>KDV DAHİL TOPLAM</div>
                      <div style={{ fontWeight: 800, fontSize: 15 }}>₺{totalWithKdv.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</div>
                    </div>
                  </div>
                )}
                <div style={{ display: 'flex', gap: 10, marginBottom: 8 }}>
                  <div style={{ flex: 1, background: 'var(--surface-2)', borderRadius: 8, padding: '8px 12px', textAlign: 'center' }}>
                    <div style={{ fontSize: 10, color: 'var(--text-3)', marginBottom: 2 }}>KALAN TUTAR</div>
                    <div style={{ fontWeight: 800, fontSize: 16, color: remaining > 0 ? '#f59e0b' : '#16a34a' }}>
                      {remaining > 0 ? `₺${remaining.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}` : '✓ Tahsil Edildi'}
                    </div>
                  </div>
                  <div style={{ flex: 1, background: 'var(--surface-2)', borderRadius: 8, padding: '8px 12px', textAlign: 'center' }}>
                    <div style={{ fontSize: 10, color: 'var(--text-3)', marginBottom: 2 }}>ÖNERİLEN ÖN ÖDEME (%{prepRate})</div>
                    <div style={{ fontWeight: 800, fontSize: 16, color: '#6366f1' }}>
                      ₺{minPrepayment.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}
                    </div>
                  </div>
                </div>
                {prepaymentWarning && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'rgba(245,158,11,.1)', border: '1px solid rgba(245,158,11,.3)', borderRadius: 8, padding: '8px 12px', fontSize: 12, color: '#d97706' }}>
                    <IconAlertTriangle size={15} />
                    Alınan ön ödeme (₺{paidAmountNum.toLocaleString('tr-TR')}), önerilen minimum ön ödemeden (₺{minPrepayment.toLocaleString('tr-TR', { maximumFractionDigits: 0 })}) düşük.
                  </div>
                )}
              </div>
            )}

            <div className="form-group">
              <label className="form-label">Not</label>
              <input className="form-input" value={note} onChange={e => setNote(e.target.value)} placeholder="Opsiyonel not" />
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" onClick={() => { setOpen(false); resetForm(); }}>İptal</button>
              <button className="btn btn-primary" onClick={save} disabled={saving || !customer.trim() || items.length === 0}>
                {saving ? 'Kaydediliyor...' : 'Siparişi Oluştur'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Detay / Durum modalı */}
      {detailOrder && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setDetailId(null)}>
          <div className="modal-box" style={{ maxWidth: 560 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <div>
                <div style={{ fontWeight: 800, fontSize: 15 }}>{detailOrder.customer}</div>
                {detailOrder.firmName && (
                  <div style={{ fontSize: 12, color: 'var(--text-2)' }}>{detailOrder.firmName}</div>
                )}
                {(detailOrder as ProductionOrder & { taxNo?: string }).taxNo && (
                  <div style={{ fontSize: 11, color: 'var(--text-3)' }}>VKN/TC: {(detailOrder as ProductionOrder & { taxNo?: string }).taxNo}</div>
                )}
                <div style={{ fontSize: 11, color: 'var(--text-3)', fontFamily: 'monospace' }}>{detailOrder.orderNo}</div>
              </div>
              <button onClick={() => setDetailId(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#aaa' }}><IconX size={20} /></button>
            </div>

            {/* Ön ödeme uyarısı */}
            {(() => {
              const sale = detailOrder.saleAmount || detailOrder.totalAmount;
              const minPrep = sale * prepRate / 100;
              const warn = statusIdx(detailOrder.status) >= statusIdx('production') && sale > 0 && detailOrder.paidAmount < minPrep;
              return warn ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'rgba(220,38,38,.08)', border: '1px solid rgba(220,38,38,.25)', borderRadius: 8, padding: '8px 12px', marginBottom: 14, fontSize: 12, color: '#DC2626', fontWeight: 600 }}>
                  <IconAlertTriangle size={15} />
                  Ön ödeme alınmadan üretime girdi! Beklenen minimum: ₺{minPrep.toLocaleString('tr-TR', { maximumFractionDigits: 0 })} · Alınan: ₺{detailOrder.paidAmount.toLocaleString('tr-TR')}
                </div>
              ) : null;
            })()}

            {/* Kargo tracking — durum adımları */}
            <div style={{ marginBottom: 20 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 0, marginBottom: 12 }}>
                {STATUS_STEPS.map((step, i) => {
                  const done = statusIdx(detailOrder.status) >= i;
                  const active = detailOrder.status === step.key;
                  return (
                    <div key={step.key} style={{ display: 'flex', alignItems: 'center', flex: i < STATUS_STEPS.length - 1 ? 1 : 'none' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, minWidth: 48 }}>
                        <div style={{
                          width: active ? 28 : 20, height: active ? 28 : 20,
                          borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                          background: done ? step.color : 'var(--border)',
                          border: active ? `3px solid ${step.color}` : 'none',
                          transition: 'all .2s',
                          boxShadow: active ? `0 0 0 4px ${step.color}22` : 'none',
                        }}>
                          {done && <IconCheck size={active ? 14 : 10} color="#fff" />}
                        </div>
                        <div style={{ fontSize: 9, fontWeight: active ? 700 : 500, color: done ? step.color : 'var(--text-3)', textAlign: 'center', lineHeight: 1.2, maxWidth: 52 }}>
                          {step.label}
                        </div>
                      </div>
                      {i < STATUS_STEPS.length - 1 && (
                        <div style={{ flex: 1, height: 2, background: statusIdx(detailOrder.status) > i ? step.color : 'var(--border)', marginBottom: 20, transition: 'background .3s' }} />
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Ürünler */}
            <div style={{ marginBottom: 16 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: .5, marginBottom: 8 }}>Ürünler</div>
              {detailOrder.items.map((item, i) => {
                const diff = item.actualQty != null ? item.actualQty - item.qty : 0;
                return (
                  <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 0', borderBottom: '1px solid var(--border)', fontSize: 13 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {item.photo
                        ? <img src={item.photo} alt="" style={{ width: 32, height: 32, borderRadius: 5, objectFit: 'cover', border: '1px solid var(--border)' }} />
                        : <div style={{ width: 32, height: 32, borderRadius: 5, background: 'var(--border)' }} />
                      }
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          <span>{item.qty}× {item.productName}</span>
                          {item.actualQty != null && item.actualQty !== item.qty && (
                            <span style={{
                              fontSize: 11, fontWeight: 700, padding: '1px 7px', borderRadius: 10,
                              background: diff > 0 ? 'rgba(16,185,129,.15)' : 'rgba(239,68,68,.12)',
                              color: diff > 0 ? '#10b981' : '#DC2626',
                            }}>
                              {diff > 0 ? `+${diff} fazla` : `${diff} eksik`}
                            </span>
                          )}
                        </div>
                        {item.actualQty != null && item.actualQty !== item.qty && (
                          <div style={{ fontSize: 11, color: 'var(--text-3)' }}>
                            Fiili: {item.actualQty} adet
                          </div>
                        )}
                      </div>
                    </div>
                    {item.printOption && <span style={{ color: 'var(--text-3)', fontSize: 12 }}>{item.printOption}{item.printCost ? ` +₺${item.printCost.toLocaleString('tr-TR')}` : ''}</span>}
                  </div>
                );
              })}
            </div>

            {/* Ödeme durumu kartı */}
            {(() => {
              const saleNet = detailOrder.saleAmount || detailOrder.totalAmount; // KDV hariç
              const kdv = detailOrder.kdvRate;
              const kdvAmt = (kdv && kdv > 0) ? saleNet * kdv / 100 : 0;
              const saleGross = saleNet + kdvAmt; // KDV dahil, müşteriden alınacak
              const paid = detailOrder.paidAmount || 0;
              const rem = saleGross - paid;
              const paidPct = saleGross > 0 ? Math.min(100, (paid / saleGross) * 100) : 0;
              return (
                <div style={{ border: '1px solid var(--border)', borderRadius: 12, overflow: 'hidden', marginBottom: 16 }}>
                  <div style={{ padding: '10px 14px', background: 'var(--surface-2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: .5 }}>Ödeme Durumu</span>
                    <select
                      value={kdv ?? ''}
                      onChange={async e => {
                        const val = e.target.value === '' ? null : Number(e.target.value);
                        await updateDoc(doc(db, 'production_orders', detailOrder.id!), { kdvRate: val ?? null });
                        setOrders(prev => prev.map(o => o.id === detailOrder.id ? { ...o, kdvRate: val ?? undefined } : o));
                      }}
                      className="form-input"
                      style={{ width: 'auto', fontSize: 12, padding: '3px 8px' }}
                    >
                      <option value="">KDV Yok</option>
                      <option value="1">%1 KDV</option>
                      <option value="10">%10 KDV</option>
                      <option value="20">%20 KDV</option>
                    </select>
                  </div>
                  <div style={{ padding: '12px 14px' }}>
                    {/* KDV hariç satış tutarı — düzenlenebilir */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, marginBottom: 6 }}>
                      <span style={{ color: 'var(--text-2)' }}>
                        Satış Tutarı (KDV Hariç)
                        {(() => {
                          const o = detailOrder as ProductionOrder & { saleAmountUSD?: number; saleAmountEUR?: number };
                          if (o.saleAmountUSD) return <span style={{ marginLeft: 6, fontSize: 11, color: 'var(--text-3)' }}>${o.saleAmountUSD.toLocaleString('en-US', { minimumFractionDigits: 2 })}</span>;
                          if (o.saleAmountEUR) return <span style={{ marginLeft: 6, fontSize: 11, color: 'var(--text-3)' }}>€{o.saleAmountEUR.toLocaleString('de-DE', { minimumFractionDigits: 2 })}</span>;
                          return null;
                        })()}
                      </span>
                      <input
                        key={saleNet}
                        type="number"
                        defaultValue={saleNet}
                        onBlur={async e => {
                          const val = parseFloat(e.target.value);
                          if (!val || val === saleNet) return;
                          await updateDoc(doc(db, 'production_orders', detailOrder.id!), { saleAmount: val });
                          setOrders(prev => prev.map(o => o.id === detailOrder.id ? { ...o, saleAmount: val } : o));
                        }}
                        style={{ width: 110, textAlign: 'right', fontWeight: 700, fontSize: 13, padding: '2px 6px', borderRadius: 6, border: '1px solid var(--border-2)', background: 'var(--surface-3)', color: 'var(--text-1)' }}
                      />
                    </div>
                    {/* KDV varsa göster */}
                    {kdvAmt > 0 && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6, color: '#6366f1' }}>
                        <span>KDV (%{kdv})</span>
                        <span>+ ₺{kdvAmt.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</span>
                      </div>
                    )}
                    {/* KDV dahil toplam */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 10, borderTop: kdvAmt > 0 ? '1px solid var(--border)' : 'none', paddingTop: kdvAmt > 0 ? 6 : 0 }}>
                      <span style={{ color: 'var(--text-2)', fontWeight: 600 }}>KDV Dahil Toplam</span>
                      <strong>₺{saleGross.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</strong>
                    </div>
                    {/* Üretim maliyeti — düzenlenebilir */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, marginBottom: 6, borderTop: '1px solid var(--border)', paddingTop: 8, marginTop: 4 }}>
                      <span style={{ color: 'var(--text-2)' }}>Üretim Maliyeti</span>
                      <input
                        key={detailOrder.totalAmount}
                        type="number"
                        defaultValue={detailOrder.totalAmount || ''}
                        placeholder="0"
                        onBlur={async e => {
                          const val = parseFloat(e.target.value) || 0;
                          if (val === detailOrder.totalAmount) return;
                          await updateDoc(doc(db, 'production_orders', detailOrder.id!), { totalAmount: val });
                          setOrders(prev => prev.map(o => o.id === detailOrder.id ? { ...o, totalAmount: val } : o));
                        }}
                        style={{ width: 110, textAlign: 'right', fontSize: 13, padding: '2px 6px', borderRadius: 6, border: '1px solid var(--border-2)', background: 'var(--surface-3)', color: 'var(--text-1)' }}
                      />
                    </div>
                    {/* Progress bar */}
                    <div style={{ height: 6, background: 'var(--border)', borderRadius: 99, marginBottom: 10, overflow: 'hidden' }}>
                      <div style={{ height: '100%', width: `${paidPct}%`, background: rem <= 0 ? '#16a34a' : '#f59e0b', borderRadius: 99, transition: 'width .4s' }} />
                    </div>
                    {/* Ödenen */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                      <span style={{ color: 'var(--text-2)' }}>Alınan Ödeme</span>
                      <strong style={{ color: '#16a34a' }}>₺{paid.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}</strong>
                    </div>
                    {/* Kalan */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14, borderTop: '1px solid var(--border)', paddingTop: 8, marginTop: 2 }}>
                      <span style={{ fontWeight: 700 }}>Kalan Tahsilat</span>
                      <strong style={{ color: rem > 0 ? '#f59e0b' : '#16a34a', fontSize: 16 }}>
                        {rem > 0 ? `₺${rem.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}` : '✓ Tahsil Edildi'}
                      </strong>
                    </div>
                  </div>
                </div>
              );
            })()}

            {detailOrder.note && (
              <div style={{ background: 'var(--surface-2)', borderRadius: 8, padding: '8px 12px', fontSize: 13, color: 'var(--text-2)', marginBottom: 16 }}>
                {detailOrder.note}
              </div>
            )}

            <div style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 8 }}>
              Oluşturan: {detailOrder.createdBy} · {formatDate(detailOrder.createdAt)}
            </div>

            {/* Satıcı atama */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 16 }}>
              <span style={{ fontSize: 11, color: 'var(--text-3)', whiteSpace: 'nowrap' }}>Satıcı:</span>
              <select
                value={detailOrder.saticiId ?? ''}
                onChange={async e => {
                  const satici = saticilar.find(s => s.id === e.target.value) || null;
                  await updateDoc(doc(db, 'production_orders', detailOrder.id!), {
                    saticiId: satici?.id ?? null,
                    saticiName: satici?.name ?? null,
                  });
                  setOrders(prev => prev.map(o => o.id === detailOrder.id
                    ? { ...o, saticiId: satici?.id, saticiName: satici?.name }
                    : o
                  ));
                }}
                className="form-input"
                style={{ fontSize: 12, padding: '3px 8px', width: 'auto' }}
              >
                <option value="">— Atanmadı —</option>
                {saticilar.map(s => <option key={s.id} value={s.id!}>{s.name}</option>)}
              </select>
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', alignItems: 'center', flexWrap: 'wrap' }}>
                <button className="btn btn-secondary" onClick={() => setDetailId(null)}>Kapat</button>
                {detailOrder.status === 'shipped' && (() => {
                  const saleNetWa = detailOrder.saleAmount || detailOrder.totalAmount;
                  const kdvWa = detailOrder.kdvRate;
                  const kdvAmtWa = (kdvWa && kdvWa > 0) ? saleNetWa * kdvWa / 100 : 0;
                  const saleGrossWa = saleNetWa + kdvAmtWa;
                  const itemsWa = detailOrder.items.map(i => `• ${i.productName} - ${i.actualQty ?? i.qty} adet`).join('\n');
                  const kdvLine = kdvAmtWa > 0
                    ? `\n🧾 KDV (%${kdvWa}): ₺${kdvAmtWa.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}\n✅ KDV Dahil Toplam: ₺${saleGrossWa.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}`
                    : `\n_(KDV uygulanmamıştır.)_`;
                  const taxNoWa = (detailOrder as ProductionOrder & { taxNo?: string }).taxNo;
                  const msg = `🏭 *Üretim Siparişi - Fatura Bilgisi*\n\n👤 Müşteri: ${detailOrder.customer}${detailOrder.firmName ? `\n🏢 Firma: ${detailOrder.firmName}` : ''}${taxNoWa ? `\n🔢 VKN/TC: ${taxNoWa}` : ''}\n📋 Sipariş No: ${detailOrder.orderNo}\n\n📦 Ürünler:\n${itemsWa}\n\n💰 KDV Hariç Tutar: ₺${saleNetWa.toLocaleString('tr-TR', { minimumFractionDigits: 2 })}${kdvLine}`;
                  return (
                    <button onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(msg)}`, '_blank')} style={{ background: '#25D366', border: 'none', borderRadius: 8, padding: '7px 14px', cursor: 'pointer', color: '#fff', fontWeight: 600, fontSize: 13 }}>
                      💬 Muhasebe
                    </button>
                  );
                })()}
                {canAdvance && (
                  <button
                    onClick={() => openRevize(detailOrder)}
                    style={{ background: 'rgba(16,185,129,.1)', border: '1px solid rgba(16,185,129,.25)', borderRadius: 8, padding: '7px 14px', cursor: 'pointer', color: '#10b981', fontWeight: 600, fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}
                  >
                    ✂️ Revize Et
                  </button>
                )}
                {canAdvance && workers.length > 0 && (
                  <button
                    onClick={() => openAssign(detailOrder)}
                    style={{ background: 'rgba(59,130,246,.12)', border: '1px solid rgba(59,130,246,.25)', borderRadius: 8, padding: '7px 14px', cursor: 'pointer', color: '#3b82f6', fontWeight: 600, fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}
                  >
                    <IconBuildingFactory2 size={14} /> Atölye Ata
                  </button>
                )}
                {canAdvance && nextStatus(detailOrder.status) && (
                  <button className="btn btn-primary" onClick={() => advanceStatus(detailOrder)}>
                    → {statusMeta(nextStatus(detailOrder.status)!).label}
                  </button>
                )}
            </div>
          </div>
        </div>
      )}

      {/* Revize modal */}
      {revizeOpen && revizeOrder && (
        <div className="modal-overlay">
          <div className="modal-box" style={{ maxWidth: 480 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
              <div>
                <h3 style={{ fontSize: 16, fontWeight: 700 }}>Üretim Revizyonu</h3>
                <div style={{ fontSize: 12, color: 'var(--text-3)', fontFamily: 'monospace', marginTop: 2 }}>{revizeOrder.orderNo}</div>
              </div>
              <button onClick={() => setRevizeOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#aaa' }}><IconX size={20} /></button>
            </div>

            <div style={{ fontSize: 12, color: 'var(--text-3)', marginBottom: 14 }}>
              Kumaş kesiminden fazla çıkan adetleri girin. Sipariş adedinden fazla veya eksik üretim varsa kaydedilir.
            </div>

            {/* Her ürün için fiili adet */}
            <div style={{ marginBottom: 16 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: '6px 10px', alignItems: 'center', marginBottom: 8 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-3)', textTransform: 'uppercase' }}>Ürün</div>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-3)', textTransform: 'uppercase', textAlign: 'center' }}>Sipariş</div>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-3)', textTransform: 'uppercase', textAlign: 'center' }}>Fiili Adet</div>
              </div>
              {revizeOrder.items.map((item, i) => {
                const r = revizeItems.find(x => x.productId === item.productId);
                const actual = r?.actualQty ?? item.qty;
                const diff = actual - item.qty;
                return (
                  <div key={i} style={{ display: 'grid', gridTemplateColumns: '1fr auto auto', gap: '6px 10px', alignItems: 'center', padding: '8px 0', borderBottom: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                      {item.photo && <img src={item.photo} alt="" style={{ width: 28, height: 28, borderRadius: 4, objectFit: 'cover', border: '1px solid var(--border)', flexShrink: 0 }} />}
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.productName}</div>
                        {diff !== 0 && (
                          <div style={{ fontSize: 11, fontWeight: 700, color: diff > 0 ? '#10b981' : '#DC2626' }}>
                            {diff > 0 ? `+${diff} fazla` : `${diff} eksik`}
                          </div>
                        )}
                      </div>
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--text-3)', textAlign: 'center', minWidth: 36 }}>
                      {item.qty}
                    </div>
                    <input
                      type="number" min={0}
                      value={actual}
                      onFocus={e => e.target.select()}
                      onChange={e => {
                        const newQty = parseInt(e.target.value) || 0;
                        setRevizeItems(prev => {
                          const updated = prev.map(x =>
                            x.productId === item.productId ? { ...x, actualQty: newQty } : x
                          );
                          // birim fiyat = mevcut tutar / sipariş adedi, yeni toplam = birim fiyat × fiili adet
                          const origTotal = revizeOrder.items.reduce((s, i) => s + i.qty, 0);
                          const origAmount = revizeOrder.saleAmount || revizeOrder.totalAmount || 0;
                          const unitPrice = origTotal > 0 ? origAmount / origTotal : 0;
                          const newTotal = updated.reduce((s, r) => s + r.actualQty, 0);
                          if (unitPrice > 0) setRevizeSaleAmount(String(Math.round(unitPrice * newTotal)));
                          return updated;
                        });
                      }}
                      style={{
                        width: 64, height: 36, border: `2px solid ${diff > 0 ? '#10b981' : diff < 0 ? '#DC2626' : 'var(--border)'}`,
                        borderRadius: 8, background: 'var(--bg)', color: 'var(--text-1)',
                        fontSize: 15, fontWeight: 700, textAlign: 'center', outline: 'none',
                        transition: 'border-color .15s',
                      }}
                    />
                  </div>
                );
              })}
            </div>

            {/* Toplam özet */}
            {(() => {
              const orderedTotal = revizeOrder.items.reduce((s, i) => s + i.qty, 0);
              const actualTotal = revizeItems.reduce((s, r) => s + r.actualQty, 0);
              const totalDiff = actualTotal - orderedTotal;
              return totalDiff !== 0 ? (
                <div style={{ background: totalDiff > 0 ? 'rgba(16,185,129,.08)' : 'rgba(239,68,68,.07)', border: `1px solid ${totalDiff > 0 ? 'rgba(16,185,129,.25)' : 'rgba(239,68,68,.2)'}`, borderRadius: 8, padding: '8px 14px', marginBottom: 14, display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 600, color: totalDiff > 0 ? '#10b981' : '#DC2626' }}>
                  <span>Toplam fark</span>
                  <span>{totalDiff > 0 ? `+${totalDiff}` : totalDiff} adet</span>
                </div>
              ) : null;
            })()}

            {/* Revize satış tutarı */}
            <div className="form-group" style={{ marginBottom: 18 }}>
              <label className="form-label">Revize Satış Tutarı (₺)</label>
              <input
                className="form-input"
                type="number" min={0} step="0.01"
                value={revizeSaleAmount}
                onChange={e => setRevizeSaleAmount(e.target.value)}
                placeholder="Yeni toplam tutar"
              />
              <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 4 }}>
                Mevcut: ₺{(revizeOrder.saleAmount || revizeOrder.totalAmount || 0).toLocaleString('tr-TR')}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" onClick={() => setRevizeOpen(false)} disabled={revizeSaving}>İptal</button>
              <button className="btn btn-primary" onClick={saveRevize} disabled={revizeSaving}>
                {revizeSaving ? 'Kaydediliyor...' : 'Revizyonu Kaydet'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Atölye atama modalı */}
      {assignOpen && assignOrder && (
        <div className="modal-overlay">
          <div className="modal-box" style={{ maxWidth: 480 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 }}>
              <div>
                <h3 style={{ fontSize: 16, fontWeight: 700 }}>Atölye Ata</h3>
                <div style={{ fontSize: 12, color: 'var(--text-3)', fontFamily: 'monospace', marginTop: 2 }}>{assignOrder.orderNo}</div>
              </div>
              <button onClick={() => setAssignOpen(false)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#aaa' }}><IconX size={20} /></button>
            </div>

            {/* Sipariş özeti */}
            <div style={{ background: 'var(--surface-2)', borderRadius: 8, padding: '8px 12px', marginBottom: 16, fontSize: 12, color: 'var(--text-2)' }}>
              <strong style={{ color: 'var(--text-1)' }}>{assignOrder.customer}</strong>
              {assignOrder.firmName && ` · ${assignOrder.firmName}`}
              <div style={{ marginTop: 4, color: 'var(--text-3)' }}>
                {assignOrder.items.map(i => `${i.actualQty ?? i.qty}× ${i.productName}`).join(', ')}
              </div>
            </div>

            <div className="form-group">
              <label className="form-label">Atölye / Fason Üretici *</label>
              <select className="form-input" value={assignWorker} onChange={e => setAssignWorker(e.target.value)}>
                <option value="">Atölye Seç</option>
                {workers.map(w => <option key={w.uid} value={w.uid}>{w.name || w.email}</option>)}
              </select>
            </div>

            <div className="form-row-2">
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Üretilecek Adet</label>
                <input className="form-input" type="number" min={1} value={assignQty}
                  onChange={e => setAssignQty(e.target.value)} placeholder="Toplam adet" />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Birim Fiyat (₺)</label>
                <input className="form-input" type="number" min={0} step="0.01" value={assignUnitPrice}
                  onChange={e => setAssignUnitPrice(e.target.value)} placeholder="0.00" />
              </div>
            </div>

            {assignQty && assignUnitPrice && (
              <div style={{ background: 'rgba(232,93,4,.06)', border: '1px solid rgba(232,93,4,.2)', borderRadius: 8, padding: '8px 14px', margin: '10px 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13 }}>
                <span style={{ color: 'var(--text-2)' }}>{assignQty} adet × ₺{assignUnitPrice}</span>
                <strong style={{ color: '#E85D04', fontSize: 15 }}>= ₺{((parseInt(assignQty)||0) * (parseFloat(assignUnitPrice)||0)).toLocaleString('tr-TR')}</strong>
              </div>
            )}

            <div className="form-row-2" style={{ marginTop: 10 }}>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Bitiş Tarihi</label>
                <input className="form-input" type="date" value={assignDueDate} onChange={e => setAssignDueDate(e.target.value)} />
              </div>
              <div className="form-group" style={{ marginBottom: 0 }}>
                <label className="form-label">Not</label>
                <input className="form-input" value={assignNote} onChange={e => setAssignNote(e.target.value)} placeholder="Opsiyonel" />
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 18 }}>
              <button className="btn btn-secondary" onClick={() => setAssignOpen(false)} disabled={assignSaving}>İptal</button>
              <button className="btn btn-primary" onClick={saveAssign}
                disabled={assignSaving || !assignWorker || !assignQty}
                style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <IconBuildingFactory2 size={14} />
                {assignSaving ? 'Kaydediliyor...' : 'Fason Görevi Oluştur'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Silme onay modalı */}
      {deleteConfirm && (
        <div className="modal-overlay">
          <div className="modal-box" style={{ maxWidth: 400 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, color: '#DC2626' }}>Siparişi Sil</h3>
              <button onClick={() => setDeleteConfirm(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#aaa' }}><IconX size={20} /></button>
            </div>
            <div style={{ fontSize: 14, marginBottom: 20, color: 'var(--text-2)' }}>
              <strong style={{ color: 'var(--text-1)' }}>{deleteConfirm.orderNo}</strong> numaralı siparişi silmek istediğinize emin misiniz?<br />
              <span style={{ fontSize: 13, color: '#DC2626', marginTop: 8, display: 'block' }}>Bu işlem geri alınamaz.</span>
            </div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" onClick={() => setDeleteConfirm(null)} disabled={deleting}>İptal</button>
              <button
                disabled={deleting}
                onClick={async () => {
                  if (!deleteConfirm.id) return;
                  setDeleting(true);
                  try {
                    await deleteDoc(doc(db, 'production_orders', deleteConfirm.id));
                    setOrders(prev => prev.filter(o => o.id !== deleteConfirm.id));
                    if (detailId === deleteConfirm.id) setDetailId(null);
                    setDeleteConfirm(null);
                  } finally {
                    setDeleting(false);
                  }
                }}
                style={{ background: '#DC2626', color: '#fff', border: 'none', borderRadius: 8, padding: '8px 18px', fontWeight: 600, fontSize: 14, cursor: deleting ? 'not-allowed' : 'pointer', opacity: deleting ? .6 : 1 }}
              >
                {deleting ? 'Siliniyor...' : 'Evet, Sil'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
