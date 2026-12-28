'use client';
import { useEffect, useState } from 'react';

// Bundle'a build sırasında sabitlenen değer
const CLIENT_BUILD = process.env.NEXT_PUBLIC_BUILD_ID ?? '';
const POLL_MS = 2 * 60 * 1000;

export default function UpdateBanner() {
  const [show, setShow] = useState(false);

  async function check() {
    try {
      const res = await fetch('/api/version', { cache: 'no-store' });
      if (!res.ok) return;
      const { buildId } = await res.json();
      if (buildId && CLIENT_BUILD && buildId !== CLIENT_BUILD) setShow(true);
    } catch { /* ağ hatası */ }
  }

  useEffect(() => {
    check();
    const t = setInterval(check, POLL_MS);
    const onVisibility = () => { if (document.visibilityState === 'visible') check(); };
    const onFocus = () => check();
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  if (!show) return null;

  return (
    <div style={{
      position: 'fixed',
      bottom: 'var(--bottom-nav-h, 0px)',
      left: 0, right: 0, zIndex: 9999,
      background: '#1a1a1a',
      borderTop: '2px solid #E85D04',
      padding: '10px 16px',
      display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10,
      boxShadow: '0 -4px 20px rgba(0,0,0,.5)',
      flexWrap: 'wrap',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 180px' }}>
        <span style={{ fontSize: 18, flexShrink: 0 }}>🔄</span>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: '#fff', whiteSpace: 'nowrap' }}>Yeni güncelleme mevcut</div>
          <div style={{ fontSize: 11, color: 'rgba(255,255,255,.5)' }}>En güncel sürümü görmek için yenileyin.</div>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
        <button
          onClick={() => setShow(false)}
          style={{ height: 36, padding: '0 12px', borderRadius: 8, fontSize: 13, cursor: 'pointer', background: 'none', border: '1px solid rgba(255,255,255,.2)', color: 'rgba(255,255,255,.6)' }}
        >
          Sonra
        </button>
        <button
          onClick={() => { localStorage.removeItem('app-build-id'); location.reload(); }}
          style={{ height: 36, padding: '0 16px', borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer', background: '#E85D04', border: 'none', color: '#fff' }}
        >
          Yenile
        </button>
      </div>
    </div>
  );
}
