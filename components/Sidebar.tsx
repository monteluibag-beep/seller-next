'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/hooks/useAuth';
import { useRates } from '@/hooks/useRates';
import { signOut } from 'firebase/auth';
import { auth } from '@/lib/firebase';
import { useRouter } from 'next/navigation';
import { useState, useEffect } from 'react';
import {
  IconLayoutDashboard, IconPackage, IconStack2,
  IconReceipt, IconFileText, IconTag, IconUsers,
  IconSettings, IconLogout, IconMenu2,
  IconChevronLeft, IconClipboardList, IconBuildingFactory2,
  IconSun, IconMoon, IconBook2, IconTruckDelivery, IconCoin,
} from '@tabler/icons-react';

const ALL_NAV = [
  { href: '/', label: 'Ana Ekran', icon: IconLayoutDashboard, group: 'Genel', roles: ['admin', 'sales', 'mudur'] },
  { href: '/products', label: 'Ürünler', icon: IconPackage, group: 'Yönetim', roles: ['admin', 'sales', 'mudur'] },
  { href: '/stock', label: 'Stoklar', icon: IconStack2, group: 'Yönetim', roles: ['admin', 'sales', 'mudur'] },
  { href: '/sales', label: 'Satışlar', icon: IconReceipt, group: 'Yönetim', roles: ['admin', 'sales', 'mudur'] },
  { href: '/offers', label: 'Teklifler', icon: IconFileText, group: 'Yönetim', roles: ['admin', 'sales', 'mudur'] },
  { href: '/catalog', label: 'Katalog', icon: IconBook2, group: 'Yönetim', roles: ['admin', 'sales', 'mudur'] },
  { href: '/production-orders', label: 'Üretim Siparişi', icon: IconTruckDelivery, group: 'Yönetim', roles: ['admin', 'mudur', 'sales', 'atolye'] },
  { href: '/fason', label: 'Fason Takip', icon: IconClipboardList, group: 'Yönetim', roles: ['admin', 'mudur', 'atolye', 'sales'] },
  { href: '/atolye', label: 'Atölyeler', icon: IconBuildingFactory2, group: 'Yönetim', roles: ['admin', 'mudur'] },
  { href: '/hakedis', label: 'Hakediş', icon: IconCoin, group: 'Yönetim', roles: ['admin', 'mudur'] },
  { href: '/categories', label: 'Kategoriler', icon: IconTag, group: 'Sistem', roles: ['admin', 'mudur'] },
  { href: '/users', label: 'Kullanıcılar', icon: IconUsers, group: 'Sistem', roles: ['admin'] },
  { href: '/settings', label: 'Ayarlar', icon: IconSettings, group: 'Sistem', roles: ['admin', 'mudur'] },
];

export default function Sidebar() {
  const pathname = usePathname();
  const { user, role } = useAuth();
  const { rates, updatedAt } = useRates();
  const router = useRouter();
  const [collapsed, setCollapsed] = useState(false);
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  useEffect(() => {
    const saved = localStorage.getItem('sb-collapsed');
    const isCollapsed = saved === '1';
    if (isCollapsed) setCollapsed(true);
    document.documentElement.style.setProperty('--sidebar-current-w', isCollapsed ? '60px' : '240px');

    const savedTheme = (localStorage.getItem('app-theme') as 'dark' | 'light') || 'dark';
    setTheme(savedTheme);
    document.documentElement.setAttribute('data-theme', savedTheme);
  }, []);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    localStorage.setItem('app-theme', next);
    document.documentElement.setAttribute('data-theme', next);
  };

  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    localStorage.setItem('sb-collapsed', next ? '1' : '0');
    document.documentElement.style.setProperty('--sidebar-current-w', next ? '60px' : '240px');
  };

  const handleLogout = async () => {
    await signOut(auth);
    router.push('/login');
  };

  const navItems = ALL_NAV.filter(i => !role || i.roles.includes(role));
  const groups = ['Genel', 'Yönetim', 'Sistem'];
  const initials = user?.email?.substring(0, 2).toUpperCase() || 'AD';
  const displayName = user?.displayName || user?.email?.split('@')[0] || 'Admin';

  return (
    <aside className="sidebar" style={{ width: collapsed ? 60 : 240 }}>
      {/* Brand */}
      <div className="sidebar-brand" style={collapsed ? { justifyContent: 'center', padding: '12px 0' } : undefined}>
        {!collapsed && (
          <div style={{
            background: 'var(--logo-wrap-bg)', borderRadius: 8, padding: '5px 10px',
            flex: 1, minWidth: 0, display: 'flex', alignItems: 'center',
          }}>
            <img
              src="/logo.png"
              alt="Çalışkan Çanta"
              style={{ height: 34, width: 'auto', objectFit: 'contain', maxWidth: 150 }}
            />
          </div>
        )}
        <button className="sidebar-toggle" onClick={toggle} style={{ flexShrink: 0 }}>
          {collapsed ? <IconMenu2 size={18} /> : <IconChevronLeft size={18} />}
        </button>
      </div>

      {/* Nav */}
      <nav style={{ flex: 1, paddingTop: 8 }}>
        {groups.map(group => {
          const groupItems = navItems.filter(i => i.group === group);
          if (groupItems.length === 0) return null;
          return (
          <div key={group}>
            {!collapsed && <div className="nav-label">{group}</div>}
            {groupItems.map(item => {
              const Icon = item.icon;
              const active = pathname === item.href;
              return (
                <Link key={item.href} href={item.href} className={`nav-item ${active ? 'active' : ''}`}>
                  <Icon size={18} style={{ flexShrink: 0 }} />
                  {!collapsed && <span>{item.label}</span>}
                </Link>
              );
            })}
          </div>
          );
        })}
      </nav>

      {/* Rates + User */}
      <div className="rates-bar">
        {!collapsed && (
          <>
            {[['🇺🇸 USD/TRY', rates.USD], ['🇪🇺 EUR/TRY', rates.EUR], ['🇬🇧 GBP/TRY', rates.GBP]].map(([label, val]) => (
              <div key={label as string} className="rate-row">
                <span className="rate-label">{label}</span>
                <span className="rate-val">₺{(val as number).toFixed(2)}</span>
              </div>
            ))}
            {updatedAt && <div className="rate-time">{updatedAt} güncellendi</div>}
            <div style={{ borderTop: '1px solid var(--border)', marginTop: 10, paddingTop: 10 }}>
              <div className="sidebar-user-row">
                <div className="user-av">{initials}</div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-1)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayName}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{user?.email}</div>
                </div>
              </div>
            </div>
          </>
        )}
        {/* Tema toggle */}
        <button
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Aydınlık Mod' : 'Karanlık Mod'}
          style={{
            display: 'flex', alignItems: 'center', gap: 8,
            padding: '9px 14px', margin: '0 8px 4px',
            background: theme === 'light' ? 'rgba(232,93,4,.12)' : 'var(--alpha-7)',
            color: theme === 'light' ? 'var(--or)' : 'var(--text-2)',
            border: `1px solid ${theme === 'light' ? 'rgba(232,93,4,.3)' : 'var(--border-2)'}`,
            borderRadius: 8, cursor: 'pointer', fontSize: 13, fontWeight: 600,
            width: 'calc(100% - 16px)',
          }}
        >
          {theme === 'dark' ? <IconSun size={16} /> : <IconMoon size={16} />}
          {!collapsed && <span>{theme === 'dark' ? 'Aydınlık Mod' : 'Karanlık Mod'}</span>}
        </button>
        <button className="sidebar-logout-btn" onClick={handleLogout}>
          <IconLogout size={16} />
          {!collapsed && <span>Çıkış Yap</span>}
        </button>
      </div>
    </aside>
  );
}
