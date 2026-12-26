'use client';
import { useState, useEffect, useCallback } from 'react';
import {
  collection, getDocs, addDoc, serverTimestamp, query, where,
  Timestamp,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/hooks/useAuth';
import type { Sale, OnlineSale, ProductionOrder, HakedisPayment, AppUser } from '@/types';
import { IconPlus, IconX, IconChevronLeft, IconChevronRight } from '@tabler/icons-react';

function toDate(ts: unknown): Date | null {
  if (!ts) return null;
  if (ts instanceof Timestamp) return ts.toDate();
  if (ts instanceof Date) return ts;
  if (typeof ts === 'object' && ts !== null && 'seconds' in ts)
    return new Date((ts as { seconds: number }).seconds * 1000);
  return null;
}

function fmt(n: number) {
  return n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function monthLabel(y: number, m: number) {
  return new Date(y, m - 1, 1).toLocaleString('tr-TR', { month: 'long', year: 'numeric' });
}

type Row = {
  id: string;
  date: Date;
  source: 'toptan' | 'online' | 'uretim';
  label: string;
  revenue: number;
  cost: number;
  shipping: number;
  codComm: number;
  hakedis: number;
};

export default function HakedisPage() {
  const { role, user } = useAuth();
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);

  const [saticilar, setSaticilar] = useState<AppUser[]>([]);
  const [selectedSatici, setSelectedSatici] = useState<string>('');

  const [rows, setRows] = useState<Row[]>([]);
  const [payments, setPayments] = useState<HakedisPayment[]>([]);
  const [loading, setLoading] = useState(false);

  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState('');
  const [payNote, setPayNote] = useState('');
  const [paySaving, setPaySaving] = useState(false);

  const monthKey = `${year}-${String(month).padStart(2, '0')}`;

  useEffect(() => {
    if (role !== 'admin' && role !== 'mudur') return;
    getDocs(collection(db, 'users')).then(snap => {
      const list = snap.docs.map(d => ({ id: d.id, ...d.data() } as AppUser)).filter(u => u.role !== 'atolye' && u.active !== false);
      setSaticilar(list);
      if (list.length > 0) setSelectedSatici(list[0].id!);
    });
  }, [role]);

  const load = useCallback(async () => {
    if (!selectedSatici || (role !== 'admin' && role !== 'mudur')) return;
    setLoading(true);
    const start = new Date(year, month - 1, 1);
    const end = new Date(year, month, 1);

    const [salesSnap, onlineSnap, prodSnap, paySnap] = await Promise.all([
      getDocs(query(collection(db, 'sales'), where('saticiId', '==', selectedSatici))),
      getDocs(query(collection(db, 'online_sales'), where('saticiId', '==', selectedSatici))),
      getDocs(query(collection(db, 'production_orders'), where('saticiId', '==', selectedSatici))),
      getDocs(query(collection(db, 'hakedis_payments'), where('saticiId', '==', selectedSatici), where('month', '==', monthKey))),
    ]);

    const result: Row[] = [];

    for (const d of salesSnap.docs) {
      const s = { id: d.id, ...d.data() } as Sale & { items?: Array<{ qty: number; cost?: number }> };
      if (s.status !== 'completed') continue;
      const dt = toDate(s.date);
      if (!dt || dt < start || dt >= end) continue;
      const revenue = s.total || 0;
      const shipping = s.shippingCost || 0;
      const cost = (s.items || []).reduce((sum, i) => sum + (i.qty * (i.cost || 0)), 0);
      result.push({ id: d.id, date: dt, source: 'toptan', label: s.customer, revenue, cost, shipping, codComm: 0, hakedis: revenue - cost - shipping });
    }

    for (const d of onlineSnap.docs) {
      const s = { id: d.id, ...d.data() } as OnlineSale & { productCost?: number };
      const dt = toDate(s.date);
      if (!dt || dt < start || dt >= end) continue;
      const codComm = s.codCommission || 0;
      const revenue = s.baseAmount || 0;
      const cost = s.productCost || 0;
      result.push({ id: d.id, date: dt, source: 'online', label: `${s.buyerName} — ${s.productName}`, revenue, cost, shipping: s.shippingCost || 0, codComm, hakedis: revenue - cost - s.shippingCost - codComm });
    }

    for (const d of prodSnap.docs) {
      const o = { id: d.id, ...d.data() } as ProductionOrder;
      if (o.status !== 'shipped') continue;
      const dt = toDate(o.shippedAt ?? o.createdAt);
      if (!dt || dt < start || dt >= end) continue;
      const saleNet = o.saleAmount ?? 0;
      const cost = o.totalAmount ?? 0;
      const shipping = o.shippingCost || 0;
      if (saleNet === 0) continue;
      result.push({ id: d.id, date: dt, source: 'uretim', label: `#${o.orderNo} — ${o.customer}`, revenue: saleNet, cost, shipping, codComm: 0, hakedis: saleNet - cost - shipping });
    }

    result.sort((a, b) => b.date.getTime() - a.date.getTime());
    setRows(result);
    setPayments(paySnap.docs.map(d => ({ id: d.id, ...d.data() } as HakedisPayment)));
    setLoading(false);
  }, [selectedSatici, year, month, monthKey, role]);

  useEffect(() => { load(); }, [load]);

  async function savePayment() {
    const amt = parseFloat(payAmount);
    if (!amt || amt <= 0 || !selectedSatici) return;
    setPaySaving(true);
    const satici = saticilar.find(s => s.id === selectedSatici);
    try {
      await addDoc(collection(db, 'hakedis_payments'), {
        amount: amt,
        month: monthKey,
        saticiId: selectedSatici,
        saticiName: satici?.name || '',
        note: payNote.trim() || null,
        by: user?.email?.split('@')[0] || 'admin',
        date: serverTimestamp(),
      });
      setPayOpen(false);
      setPayAmount('');
      setPayNote('');
      await load();
    } finally {
      setPaySaving(false);
    }
  }

  function prevMonth() { if (month === 1) { setYear(y => y - 1); setMonth(12); } else setMonth(m => m - 1); }
  function nextMonth() { if (month === 12) { setYear(y => y + 1); setMonth(1); } else setMonth(m => m + 1); }

  if (role !== 'admin' && role !== 'mudur') {
    return <div style={{ padding: 32, color: 'var(--text-2)' }}>Bu sayfaya erişim yetkiniz yok.</div>;
  }

  const totalHakedis = rows.reduce((s, r) => s + r.hakedis, 0);
  const totalPaid = payments.reduce((s, p) => s + p.amount, 0);
  const kalan = totalHakedis - totalPaid;

  const srcLabel: Record<Row['source'], string> = { toptan: 'Toptan', online: 'Online', uretim: 'Üretim' };
  const srcColor: Record<Row['source'], string> = { toptan: 'rgba(16,185,129,.15)', online: 'rgba(99,102,241,.15)', uretim: 'rgba(232,93,4,.15)' };
  const srcTextColor: Record<Row['source'], string> = { toptan: '#10b981', online: '#6366f1', uretim: '#E85D04' };

  const selectedSaticiName = saticilar.find(s => s.id === selectedSatici)?.name || '';

  return (
    <div style={{ maxWidth: 960, margin: '0 auto', padding: '24px 16px' }}>
      <h1 style={{ fontSize: 20, fontWeight: 800, marginBottom: 20 }}>Hakediş Takibi</h1>

      {/* Satıcı + Ay seçici */}
      <div style={{ display: 'flex', gap: 12, marginBottom: 24, flexWrap: 'wrap', alignItems: 'flex-end' }}>
        <div style={{ flex: '1 1 200px' }}>
          <div style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: .5 }}>Satıcı</div>
          <select className="form-input" value={selectedSatici} onChange={e => setSelectedSatici(e.target.value)} style={{ fontWeight: 600 }}>
            {saticilar.map(s => <option key={s.id} value={s.id!}>{s.name}</option>)}
          </select>
        </div>
        <div>
          <div style={{ fontSize: 11, color: 'var(--text-3)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: .5 }}>Dönem</div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <button onClick={prevMonth} style={{ background: 'none', border: '1px solid var(--border)', borderRadius: 8, padding: '6px 10px', cursor: 'pointer', color: 'var(--text-1)' }}>
              <IconChevronLeft size={16} />
            </button>
            <span style={{ fontWeight: 700, fontSize: 15, minWidth: 140, textAlign: 'center' }}>{monthLabel(year, month)}</span>
            <button onClick={nextMonth} style={{ background: 'none', border: '1px solid var(--border)', borderRadius: 8, padding: '6px 10px', cursor: 'pointer', color: 'var(--text-1)' }}>
              <IconChevronRight size={16} />
            </button>
          </div>
        </div>
      </div>

      {/* Özet kartları */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12, marginBottom: 24 }}>
        {[
          { label: 'Toplam Hakediş', value: totalHakedis, color: '#E85D04' },
          { label: 'Ödenen', value: totalPaid, color: '#10b981' },
          { label: 'Kalan Bakiye', value: kalan, color: kalan > 0 ? '#f59e0b' : '#10b981' },
        ].map(card => (
          <div key={card.label} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: '16px 20px' }}>
            <div style={{ fontSize: 11, color: 'var(--text-3)', textTransform: 'uppercase', letterSpacing: .5, marginBottom: 6 }}>{card.label}</div>
            <div style={{ fontSize: 22, fontWeight: 800, color: card.color }}>₺{fmt(card.value)}</div>
          </div>
        ))}
      </div>

      {/* İşlemler tablosu */}
      <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, overflow: 'hidden', marginBottom: 20 }}>
        <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', fontWeight: 700, fontSize: 14 }}>
          {selectedSaticiName} — İşlemler ({rows.length})
        </div>
        {loading ? (
          <div style={{ padding: 32, textAlign: 'center', color: 'var(--text-3)' }}>Yükleniyor...</div>
        ) : rows.length === 0 ? (
          <div style={{ padding: 32, textAlign: 'center', color: 'var(--text-3)' }}>Bu dönem için kayıt yok.</div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr style={{ background: 'var(--surface-2)' }}>
                  <th style={{ padding: '10px 16px', textAlign: 'left', fontWeight: 600, color: 'var(--text-2)' }}>Tarih</th>
                  <th style={{ padding: '10px 16px', textAlign: 'left', fontWeight: 600, color: 'var(--text-2)' }}>Kayıt</th>
                  <th style={{ padding: '10px 16px', textAlign: 'left', fontWeight: 600, color: 'var(--text-2)' }}>Tür</th>
                  <th style={{ padding: '10px 16px', textAlign: 'right', fontWeight: 600, color: 'var(--text-2)' }}>Satış</th>
                  <th style={{ padding: '10px 16px', textAlign: 'right', fontWeight: 600, color: 'var(--text-2)' }}>Maliyet</th>
                  <th style={{ padding: '10px 16px', textAlign: 'right', fontWeight: 600, color: 'var(--text-2)' }}>Kargo</th>
                  <th style={{ padding: '10px 16px', textAlign: 'right', fontWeight: 600, color: 'var(--text-2)' }}>K.Ö. Kom.</th>
                  <th style={{ padding: '10px 16px', textAlign: 'right', fontWeight: 600, color: '#E85D04' }}>Hakediş</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={r.id + i} style={{ borderTop: '1px solid var(--border)' }}>
                    <td style={{ padding: '10px 16px', color: 'var(--text-3)', whiteSpace: 'nowrap' }}>
                      {r.date.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit' })}
                    </td>
                    <td style={{ padding: '10px 16px', color: 'var(--text-1)', maxWidth: 200 }}>
                      <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.label}</div>
                    </td>
                    <td style={{ padding: '10px 16px' }}>
                      <span style={{ fontSize: 11, background: srcColor[r.source], color: srcTextColor[r.source], borderRadius: 6, padding: '2px 8px', fontWeight: 700 }}>
                        {srcLabel[r.source]}
                      </span>
                    </td>
                    <td style={{ padding: '10px 16px', textAlign: 'right' }}>₺{fmt(r.revenue)}</td>
                    <td style={{ padding: '10px 16px', textAlign: 'right', color: r.cost > 0 ? '#DC2626' : 'var(--text-3)' }}>
                      {r.cost > 0 ? `−₺${fmt(r.cost)}` : '—'}
                    </td>
                    <td style={{ padding: '10px 16px', textAlign: 'right', color: r.shipping > 0 ? '#DC2626' : 'var(--text-3)' }}>
                      {r.shipping > 0 ? `−₺${fmt(r.shipping)}` : '—'}
                    </td>
                    <td style={{ padding: '10px 16px', textAlign: 'right', color: r.codComm > 0 ? '#DC2626' : 'var(--text-3)' }}>
                      {r.codComm > 0 ? `−₺${fmt(r.codComm)}` : '—'}
                    </td>
                    <td style={{ padding: '10px 16px', textAlign: 'right', fontWeight: 700, color: r.hakedis >= 0 ? '#10b981' : '#DC2626' }}>
                      ₺{fmt(r.hakedis)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr style={{ borderTop: '2px solid var(--border)', background: 'var(--surface-2)' }}>
                  <td colSpan={7} style={{ padding: '12px 16px', fontWeight: 700, fontSize: 13 }}>Toplam</td>
                  <td style={{ padding: '12px 16px', textAlign: 'right', fontWeight: 800, fontSize: 15, color: '#E85D04' }}>₺{fmt(totalHakedis)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>

      {/* Ödemeler */}
      <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, overflow: 'hidden' }}>
        <div style={{ padding: '14px 20px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span style={{ fontWeight: 700, fontSize: 14 }}>Alınan Ödemeler — {selectedSaticiName}</span>
          <button className="btn btn-primary btn-sm" onClick={() => setPayOpen(true)} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <IconPlus size={15} /> Ödeme Al
          </button>
        </div>
        {payments.length === 0 ? (
          <div style={{ padding: '24px', textAlign: 'center', color: 'var(--text-3)', fontSize: 13 }}>Henüz ödeme girilmedi.</div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
            <thead>
              <tr style={{ background: 'var(--surface-2)' }}>
                <th style={{ padding: '10px 16px', textAlign: 'left', fontWeight: 600, color: 'var(--text-2)' }}>Tarih</th>
                <th style={{ padding: '10px 16px', textAlign: 'left', fontWeight: 600, color: 'var(--text-2)' }}>Not</th>
                <th style={{ padding: '10px 16px', textAlign: 'right', fontWeight: 600, color: 'var(--text-2)' }}>Tutar</th>
              </tr>
            </thead>
            <tbody>
              {payments.map(p => (
                <tr key={p.id} style={{ borderTop: '1px solid var(--border)' }}>
                  <td style={{ padding: '10px 16px', color: 'var(--text-3)' }}>{toDate(p.date)?.toLocaleDateString('tr-TR') || '—'}</td>
                  <td style={{ padding: '10px 16px', color: 'var(--text-2)' }}>{p.note || '—'}</td>
                  <td style={{ padding: '10px 16px', textAlign: 'right', fontWeight: 700, color: '#10b981' }}>₺{fmt(p.amount)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr style={{ borderTop: '2px solid var(--border)', background: 'var(--surface-2)' }}>
                <td colSpan={2} style={{ padding: '10px 16px', fontWeight: 700 }}>Toplam Ödenen</td>
                <td style={{ padding: '10px 16px', textAlign: 'right', fontWeight: 800, color: '#10b981' }}>₺{fmt(totalPaid)}</td>
              </tr>
            </tfoot>
          </table>
        )}

        {totalHakedis > 0 && (
          <div style={{ padding: '12px 20px', background: kalan > 0 ? 'rgba(245,158,11,.08)' : 'rgba(16,185,129,.08)', borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontWeight: 600, fontSize: 13, color: kalan > 0 ? '#f59e0b' : '#10b981' }}>
              {kalan > 0 ? '⏳ Kalan Hakediş' : kalan < 0 ? '⚠️ Fazla Ödeme' : '✅ Tamamlandı'}
            </span>
            <span style={{ fontWeight: 800, fontSize: 16, color: kalan > 0 ? '#f59e0b' : '#10b981' }}>₺{fmt(Math.abs(kalan))}</span>
          </div>
        )}
      </div>

      {/* Ödeme Al Modalı */}
      {payOpen && (
        <div className="modal-overlay">
          <div className="modal-box" style={{ maxWidth: 400 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <h3 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>Ödeme Al — {selectedSaticiName}</h3>
              <button onClick={() => { setPayOpen(false); setPayAmount(''); setPayNote(''); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#aaa' }}>
                <IconX size={20} />
              </button>
            </div>
            <div style={{ background: 'var(--surface-2)', borderRadius: 10, padding: '12px 16px', marginBottom: 16, display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 13, color: 'var(--text-2)' }}>Kalan Bakiye</span>
              <span style={{ fontWeight: 800, color: '#f59e0b' }}>₺{fmt(kalan)}</span>
            </div>
            <div className="form-group">
              <label className="form-label">Alınan Tutar (₺) *</label>
              <input className="form-input" inputMode="decimal" value={payAmount}
                onChange={e => setPayAmount(e.target.value)}
                onFocus={e => e.target.select()}
                placeholder="0,00" />
            </div>
            <div className="form-group">
              <label className="form-label">Not</label>
              <input className="form-input" value={payNote} onChange={e => setPayNote(e.target.value)} placeholder="Opsiyonel" />
            </div>
            <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button className="btn btn-secondary" onClick={() => { setPayOpen(false); setPayAmount(''); setPayNote(''); }}>İptal</button>
              <button className="btn btn-primary" onClick={savePayment} disabled={paySaving || !(parseFloat(payAmount) > 0)}>
                {paySaving ? 'Kaydediliyor...' : 'Kaydet'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
