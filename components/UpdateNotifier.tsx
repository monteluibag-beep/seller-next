'use client';
import { useEffect, useRef, useState } from 'react';

export default function UpdateNotifier() {
  const [show, setShow] = useState(false);
  const initialBuildId = useRef<string | null>(null);

  useEffect(() => {
    async function checkVersion() {
      try {
        const res = await fetch('/api/version', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        const current = data.buildId as string;
        if (!current) return;
        if (initialBuildId.current === null) {
          initialBuildId.current = current;
        } else if (initialBuildId.current !== current) {
          setShow(true);
        }
      } catch {}
    }

    checkVersion();
    const interval = setInterval(checkVersion, 2 * 60 * 1000); // her 2 dakikada bir
    return () => clearInterval(interval);
  }, []);

  if (!show) return null;

  return (
    <div style={{
      position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)',
      zIndex: 9999, background: '#1a1a2e', color: '#fff', borderRadius: 12,
      padding: '12px 20px', display: 'flex', alignItems: 'center', gap: 14,
      boxShadow: '0 4px 24px rgba(0,0,0,.35)', fontSize: 14, fontWeight: 600,
      whiteSpace: 'nowrap',
    }}>
      <span>🔄 Yeni güncelleme mevcut</span>
      <button
        onClick={() => window.location.reload()}
        style={{
          background: '#E85D04', color: '#fff', border: 'none', borderRadius: 8,
          padding: '6px 14px', cursor: 'pointer', fontWeight: 700, fontSize: 13,
        }}
      >
        Yenile
      </button>
      <button
        onClick={() => setShow(false)}
        style={{ background: 'rgba(255,255,255,.15)', border: 'none', borderRadius: 6, padding: '4px 10px', cursor: 'pointer', color: '#ccc', fontSize: 12 }}
      >
        Sonra
      </button>
    </div>
  );
}
