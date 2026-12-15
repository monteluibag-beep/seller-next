'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';
import {
  IconLayoutDashboard, IconPackage,
  IconFileText, IconReceipt, IconDots, IconClipboardList, IconTruckDelivery
} from '@tabler/icons-react';
import Drawer from './Drawer';
import { useAuth } from '@/hooks/useAuth';

const ALL_ITEMS = [
  { href: '/', label: 'Ana', icon: IconLayoutDashboard, roles: ['admin', 'sales', 'mudur'] },
  { href: '/products', label: 'Ürünler', icon: IconPackage, roles: ['admin', 'sales', 'mudur'] },
  { href: '/offers', label: 'Teklifler', icon: IconFileText, roles: ['admin', 'sales', 'mudur'] },
  { href: '/sales', label: 'Satışlar', icon: IconReceipt, roles: ['admin', 'sales', 'mudur'] },
  { href: '/production-orders', label: 'Üretim', icon: IconTruckDelivery, roles: ['admin', 'mudur', 'sales', 'atolye'] },
  { href: '/fason', label: 'Fason', icon: IconClipboardList, roles: ['atolye'] },
];

export default function BottomNav() {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { role } = useAuth();
  const items = ALL_ITEMS.filter(i => !role || i.roles.includes(role));

  return (
    <>
      <nav className="bottom-nav" style={{ display: 'flex' }}>
        {items.map(item => {
          const Icon = item.icon;
          const active = pathname === item.href;
          return (
            <Link key={item.href} href={item.href} style={{
              flex: 1, display: 'flex', flexDirection: 'column',
              alignItems: 'center', justifyContent: 'center', gap: 3,
              color: active ? 'var(--or)' : 'var(--text-3)',
              textDecoration: 'none', fontSize: 9, fontWeight: 600,
            }}>
              <Icon size={22} />
              {item.label}
            </Link>
          );
        })}
        <button onClick={() => setDrawerOpen(true)} style={{
          flex: 1, display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center', gap: 3,
          color: 'var(--text-3)', background: 'none', border: 'none',
          cursor: 'pointer', fontSize: 9, fontWeight: 600,
        }}>
          <IconDots size={22} />
          Daha
        </button>
      </nav>
      <Drawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
    </>
  );
}
