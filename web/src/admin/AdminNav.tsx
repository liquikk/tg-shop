import { Link } from '../router.tsx';
import { tg } from '../tg.ts';
import { Icon } from '../ui/Icon.tsx';

const ITEMS = [
  { to: '/admin', label: 'Сводка', icon: 'chart' },
  { to: '/admin/orders', label: 'Заказы', icon: 'box' },
  { to: '/admin/products', label: 'Товары', icon: 'grid' },
  { to: '/admin/marketing', label: 'Акции', icon: 'tag' },
  { to: '/admin/settings', label: 'Магазин', icon: 'settings' },
];

export function AdminNav({ active, badge }: { active: string; badge?: number }) {
  return (
    <nav className="admin-nav">
      {ITEMS.map((i) => (
        <Link key={i.to} to={i.to} replace className={active === i.to ? 'is-active' : ''} onClick={() => tg.haptic.select()}>
          <Icon name={i.icon} size={18} />
          {i.label}
          {i.to === '/admin/orders' && badge ? <span className="nav-badge">{badge}</span> : null}
        </Link>
      ))}
    </nav>
  );
}
