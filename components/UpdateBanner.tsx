'use client';
import { useEffect, useRef, useState } from 'react';

const POLL_MS = 5 * 60 * 1000; // 5 dakika

export default function UpdateBanner() {
  const [show, setShow] = useState(false);
  const currentVersion = useRef<string | null>(
    typeof window !== 'undefined' ? (window as unknown as Record<string, string>).APP_VERSION ?? null : null
  );

  async function checkVersion() {
    try {
      const res = await fetch('/api/version', { cache: 'no-store' });
      if (!res.ok) return;
      const { buildId } = await res.json();
      if (!buildId) return;
      if (currentVersion.current === null) {
        currentVersion.current = buildId;
        return;
      }
      if (buildId !== currentVersion.current) setShow(true);
    } catch {
      // ağ hatası — sessizce geç
    }
  }

  useEffect(() => {
    checkVersion();
    const interval = setInterval(checkVersion, POLL_MS);
    const onVisible = () => { if (document.visibilityState === 'visible') checkVersion(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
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
          onClick={() => location.reload()}
          style={{ height: 36, padding: '0 16px', borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: 'pointer', background: '#E85D04', border: 'none', color: '#fff' }}
        >
          Yenile
        </button>
      </div>
    </div>
  );
}
