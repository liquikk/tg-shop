import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Me, Product, ShopData, Variant } from '../../shared/types.ts';
import { api, getDemoRole, setDemo, setDemoRole } from './api.ts';
import { inTelegram } from './tg.ts';

export interface CartItem {
  productId: number;
  variantId: number;
  qty: number;
}

export interface CartLine extends CartItem {
  product: Product | null;
  variant: Variant | null;
  /** Сколько можно купить сейчас (null — без ограничений) */
  available: number | null;
  problem: string | null;
}

interface Toast {
  id: number;
  text: string;
  action?: { label: string; onClick: () => void };
  tone?: 'default' | 'error';
}

export interface AppConfig {
  demo: boolean;
  botConnected: boolean;
  onlinePayment: boolean;
  botUsername: string | null;
  miniAppName: string | null;
}

interface Store {
  demo: boolean;
  botConnected: boolean;
  config: AppConfig;
  favorites: number[];
  toggleFavorite: (productId: number) => boolean;
  shop: ShopData | null;
  shopError: string | null;
  reloadShop: () => Promise<void>;
  me: Me | null;
  /** Загрузка пользователя завершена (успешно или нет) */
  meReady: boolean;
  role: 'customer' | 'seller';
  switchRole: (r: 'customer' | 'seller') => void;
  cart: CartItem[];
  lines: CartLine[];
  cartCount: number;
  cartTotal: number;
  addToCart: (productId: number, variantId: number, qty: number) => void;
  setQty: (variantId: number, qty: number) => void;
  removeFromCart: (variantId: number) => void;
  clearCart: () => void;
  toast: (text: string, opts?: Omit<Toast, 'id' | 'text'>) => void;
  toasts: Toast[];
}

const Ctx = createContext<Store | null>(null);

export function useStore(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error('StoreProvider is missing');
  return s;
}

const CART_KEY = 'cart:v1';
const FAV_KEY = 'favorites:v1';

function loadFavorites(): number[] {
  try {
    const v = JSON.parse(localStorage.getItem(FAV_KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => Number.isInteger(x)).slice(0, 500) : [];
  } catch {
    return [];
  }
}

const NO_CONFIG: AppConfig = { demo: false, botConnected: false, onlinePayment: false, botUsername: null, miniAppName: null };

function loadCart(): CartItem[] {
  try {
    const v = JSON.parse(localStorage.getItem(CART_KEY) || '[]');
    return Array.isArray(v) ? v.filter((i) => i && Number.isInteger(i.variantId) && i.qty > 0) : [];
  } catch {
    return [];
  }
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [demo, setDemoState] = useState(false);
  const [config, setConfig] = useState<AppConfig>(NO_CONFIG);
  const [favorites, setFavorites] = useState<number[]>(loadFavorites);
  const [shop, setShop] = useState<ShopData | null>(null);
  const [shopError, setShopError] = useState<string | null>(null);
  const [me, setMe] = useState<Me | null>(null);
  const [meReady, setMeReady] = useState(false);
  const [role, setRole] = useState<'customer' | 'seller'>(getDemoRole());
  const [cart, setCart] = useState<CartItem[]>(loadCart);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const reloadShop = useCallback(async () => {
    try {
      setShop(await api<ShopData>('/api/shop'));
      setShopError(null);
    } catch (e) {
      setShopError((e as Error).message);
    }
  }, []);

  const loadMe = useCallback(async () => {
    try {
      setMe(await api<Me>('/api/me'));
    } catch {
      setMe(null);
    } finally {
      setMeReady(true);
    }
  }, []);

  useEffect(() => {
    (async () => {
      const cfg = await api<AppConfig>('/api/config').catch(() => NO_CONFIG);
      setDemo(cfg.demo && !inTelegram);
      setDemoState(cfg.demo);
      setConfig(cfg);
      await Promise.all([reloadShop(), inTelegram || cfg.demo ? loadMe() : Promise.resolve(setMeReady(true))]);
    })();
  }, [reloadShop, loadMe]);

  useEffect(() => {
    localStorage.setItem(CART_KEY, JSON.stringify(cart));
  }, [cart]);
  useEffect(() => {
    localStorage.setItem(FAV_KEY, JSON.stringify(favorites));
  }, [favorites]);

  /** Добавляет в избранное или убирает; возвращает новое состояние */
  const toggleFavorite = useCallback((productId: number) => {
    const has = favorites.includes(productId);
    setFavorites((f) => (has ? f.filter((x) => x !== productId) : [productId, ...f]));
    return !has;
  }, [favorites]);

  const switchRole = useCallback((r: 'customer' | 'seller') => {
    setDemoRole(r);
    setRole(r);
    loadMe();
  }, [loadMe]);

  const toast = useCallback((text: string, opts: Omit<Toast, 'id' | 'text'> = {}) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-2), { id, text, ...opts }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), opts.action ? 3500 : 2500);
  }, []);

  const addToCart = useCallback((productId: number, variantId: number, qty: number) => {
    setCart((c) => {
      const found = c.find((i) => i.variantId === variantId);
      if (found) return c.map((i) => (i.variantId === variantId ? { ...i, qty: Math.min(20, i.qty + qty) } : i));
      return [...c, { productId, variantId, qty }];
    });
  }, []);
  const setQty = useCallback((variantId: number, qty: number) => {
    setCart((c) => (qty <= 0 ? c.filter((i) => i.variantId !== variantId) : c.map((i) => (i.variantId === variantId ? { ...i, qty: Math.min(20, qty) } : i))));
  }, []);
  const removeFromCart = useCallback((variantId: number) => setCart((c) => c.filter((i) => i.variantId !== variantId)), []);
  const clearCart = useCallback(() => setCart([]), []);

  const lines = useMemo<CartLine[]>(() => {
    return cart.map((item) => {
      const product = shop?.products.find((p) => p.id === item.productId) ?? null;
      const variant = product?.variants.find((v) => v.id === item.variantId) ?? null;
      let problem: string | null = null;
      const available = variant ? variant.stock : 0;
      if (shop && (!product || !variant)) problem = 'Товар больше не продаётся';
      else if (available !== null && available === 0) problem = 'Закончился';
      else if (available !== null && item.qty > available) problem = `В наличии только ${available} шт.`;
      return { ...item, product, variant, available, problem };
    });
  }, [cart, shop]);

  const cartCount = cart.reduce((s, i) => s + i.qty, 0);
  const cartTotal = lines.reduce((s, l) => s + (l.product ? l.product.price * l.qty : 0), 0);

  const value: Store = {
    demo, botConnected: config.botConnected, config, favorites, toggleFavorite, shop, shopError, reloadShop, me, meReady, role, switchRole, cart, lines, cartCount, cartTotal,
    addToCart, setQty, removeFromCart, clearCart, toast, toasts,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
