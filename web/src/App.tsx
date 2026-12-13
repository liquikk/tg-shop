import { useEffect } from 'react';
import { match, navigate, useRoute, Link } from './router.tsx';
import { useStore } from './store.tsx';
import { inTelegram, tg } from './tg.ts';
import { Icon } from './ui/Icon.tsx';
import { Empty, Loading } from './ui/kit.tsx';
import { Catalog } from './pages/Catalog.tsx';
import { ProductPage } from './pages/Product.tsx';
import { CartPage } from './pages/Cart.tsx';
import { Checkout } from './pages/Checkout.tsx';
import { OrderDone } from './pages/OrderDone.tsx';
import { MyOrders, MyOrder } from './pages/Orders.tsx';
import { About } from './pages/About.tsx';
import { AdminHome } from './admin/AdminHome.tsx';
import { AdminOrders, AdminOrder } from './admin/AdminOrders.tsx';
import { AdminProducts } from './admin/AdminProducts.tsx';
import { ProductEditor } from './admin/ProductEditor.tsx';
import { AdminSettings } from './admin/AdminSettings.tsx';
import { AdminMarketing } from './admin/AdminMarketing.tsx';
import { DemoAside, DemoBar } from './DemoBar.tsx';

function Screen({ path }: { path: string }) {
  const { me, meReady } = useStore();
  let m: Record<string, string> | null;
  if (path === '/') return <Catalog />;
  if ((m = match('/p/:id', path))) return <ProductPage id={Number(m.id)} />;
  if (path === '/cart') return <CartPage />;
  if (path === '/checkout') return <Checkout />;
  if ((m = match('/done/:id', path))) return <OrderDone id={Number(m.id)} />;
  if (path === '/orders') return <MyOrders />;
  if ((m = match('/orders/:id', path))) return <MyOrder id={Number(m.id)} />;
  if (path === '/about') return <About />;
  if (path.startsWith('/admin')) {
    if (!me && !meReady) return <Loading />;
    if (!me?.isAdmin) return <Empty icon="store" title="Только для продавца" text="Этот раздел доступен владельцу магазина." />;
    if (path === '/admin') return <AdminHome />;
    if (path === '/admin/orders') return <AdminOrders />;
    if ((m = match('/admin/orders/:id', path))) return <AdminOrder id={Number(m.id)} />;
    if (path === '/admin/products') return <AdminProducts />;
    if (path === '/admin/products/new') return <ProductEditor id={null} />;
    if ((m = match('/admin/products/:id', path))) return <ProductEditor id={Number(m.id)} />;
    if (path === '/admin/settings') return <AdminSettings />;
    if (path === '/admin/marketing') return <AdminMarketing />;
  }
  return <Empty icon="search" title="Страница не найдена" action={<Link className="btn btn-secondary" to="/">В каталог</Link>} />;
}

/** Нижнее меню видно только на «корневых» экранах. */
const TAB_ROOTS = ['/', '/cart', '/orders', '/about', '/admin', '/admin/orders', '/admin/products', '/admin/settings', '/admin/marketing'];

function TabBar({ path }: { path: string }) {
  const { cartCount, me } = useStore();
  if (!TAB_ROOTS.includes(path)) return null;
  const tabs = [
    { to: '/', icon: 'grid', label: 'Каталог', active: path === '/' },
    { to: '/cart', icon: 'bag', label: 'Корзина', active: path === '/cart', badge: cartCount },
    { to: '/orders', icon: 'box', label: 'Заказы', active: path === '/orders' },
    me?.isAdmin
      ? { to: '/admin', icon: 'store', label: 'Продавец', active: path.startsWith('/admin') }
      : { to: '/about', icon: 'info', label: 'О нас', active: path === '/about' },
  ];
  return (
    <nav className="tabbar">
      {tabs.map((t) => (
        <Link key={t.to} to={t.to} replace className={`tab ${t.active ? 'is-active' : ''}`} onClick={() => tg.haptic.select()}>
          <span className="tab-icon">
            <Icon name={t.icon} />
            {t.badge ? <span className="tab-badge">{t.badge > 99 ? '99+' : t.badge}</span> : null}
          </span>
          <span>{t.label}</span>
        </Link>
      ))}
    </nav>
  );
}

function Toasts() {
  const { toasts } = useStore();
  return (
    <div className="toasts" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone === 'error' ? 'toast-error' : ''}`}>
          <span>{t.text}</span>
          {t.action ? <button onClick={t.action.onClick}>{t.action.label}</button> : null}
        </div>
      ))}
    </div>
  );
}

export function App() {
  const path = useRoute();
  const { shop, shopError, reloadShop, demo } = useStore();

  // Цвет магазина и шапки Telegram под тему
  useEffect(() => {
    if (!shop) return;
    document.documentElement.style.setProperty('--accent', shop.settings.accent);
    document.title = shop.settings.name;
    const apply = () => tg.setColors(getComputedStyle(document.documentElement).getPropertyValue('--bg').trim() || '#ffffff');
    apply();
    return tg.onTheme(apply);
  }, [shop]);

  // Ссылка вида t.me/bot/app?startapp=p12 открывает товар
  useEffect(() => {
    const sp = tg.startParam();
    if (sp && /^p\d+$/.test(sp) && path === '/') navigate(`/p/${sp.slice(1)}`, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showTabs = TAB_ROOTS.includes(path);
  return (
    <div className={`layout ${demo && !inTelegram ? 'layout-demo' : ''}`}>
      {demo && !inTelegram ? <DemoAside /> : null}
      <div className="phone">
      <div className={`app ${showTabs ? 'has-tabs' : ''}`}>
        {demo && !inTelegram ? <DemoBar /> : null}
        {shopError && !shop ? (
          <Empty icon="info" title="Магазин не загрузился" text={shopError} action={<button className="btn btn-secondary" onClick={reloadShop}>Повторить</button>} />
        ) : !shop ? (
          <Loading />
        ) : (
          <main className="screen" key={path}>
            <Screen path={path} />
          </main>
        )}
        <TabBar path={path} />
        <Toasts />
      </div>
      </div>
    </div>
  );
}
