// Общие типы для сервера и мини-приложения.

export type OrderStatus = 'new' | 'confirmed' | 'shipped' | 'done' | 'cancelled';

export const ORDER_STATUSES: readonly OrderStatus[] = ['new', 'confirmed', 'shipped', 'done', 'cancelled'];

export const STATUS_LABELS: Record<OrderStatus, string> = {
  new: 'Новый',
  confirmed: 'Подтверждён',
  shipped: 'Отправлен',
  done: 'Выполнен',
  cancelled: 'Отменён',
};

export const STATUS_EMOJI: Record<OrderStatus, string> = {
  new: '🆕',
  confirmed: '✅',
  shipped: '🚚',
  done: '🎉',
  cancelled: '✖️',
};

/** Какие статусы можно поставить из текущего. */
export const STATUS_FLOW: Record<OrderStatus, OrderStatus[]> = {
  new: ['confirmed', 'cancelled'],
  confirmed: ['shipped', 'done', 'cancelled'],
  shipped: ['done', 'cancelled'],
  done: [],
  cancelled: ['new'],
};

export interface Variant {
  id: number;
  size: string;
  color: string;
  /** Цвет образца (#rrggbb); null — по названию цвета или без образца */
  hex: string | null;
  /** null — без учёта остатков (делается под заказ) */
  stock: number | null;
}

export interface Product {
  id: number;
  title: string;
  description: string;
  categoryId: number | null;
  price: number;
  oldPrice: number | null;
  badge: string | null;
  active: boolean;
  images: number[];
  /**
   * Цвет каждого фото — в том же порядке, что и images. Пустая строка: фото подходит ко всем цветам
   * (общий вид, детали, размерная сетка). Выбрав цвет, покупатель видит сначала его фото.
   */
  imageColors: string[];
  variants: Variant[];
  createdAt: string;
}

export interface Category {
  id: number;
  title: string;
  emoji: string;
}

export interface DeliveryOption {
  id: string;
  title: string;
  price: number;
  needsAddress: boolean;
  note: string;
}

export interface ShopSettings {
  name: string;
  tagline: string;
  description: string;
  logoEmoji: string;
  accent: string;
  phone: string;
  telegram: string;
  address: string;
  workHours: string;
  deliveries: DeliveryOption[];
  payments: string[];
  freeDeliveryFrom: number | null;
  minOrder: number;
}

export interface ShopData {
  settings: ShopSettings;
  categories: Category[];
  products: Product[];
}

export interface OrderItemInput {
  variantId: number;
  qty: number;
}

export interface OrderInput {
  items: OrderItemInput[];
  name: string;
  phone: string;
  deliveryId: string;
  address: string;
  comment: string;
  payment: string;
  promoCode?: string;
  /** Поле-ловушка для спам-ботов, у людей всегда пустое */
  website?: string;
}

export interface OrderItem {
  productId: number | null;
  variantId: number | null;
  title: string;
  size: string;
  color: string;
  price: number;
  qty: number;
  imageId: number | null;
}

export type OrderEventKind = OrderStatus | 'paid';

export interface OrderEvent {
  kind: OrderEventKind;
  actor: 'customer' | 'seller' | 'system';
  createdAt: string;
}

export interface Order {
  id: number;
  userId: number | null;
  username: string | null;
  customerName: string;
  phone: string;
  deliveryId: string;
  deliveryTitle: string;
  deliveryPrice: number;
  address: string;
  comment: string;
  payment: string;
  itemsTotal: number;
  /** Скидка по промокоду, ₽ */
  discount: number;
  promoCode: string | null;
  total: number;
  status: OrderStatus;
  /** Когда оплачен онлайн (null — не оплачен онлайн) */
  paidAt: string | null;
  /** Заметка продавца — покупателю не показывается */
  sellerNote?: string;
  createdAt: string;
  updatedAt: string;
  items: OrderItem[];
  events: OrderEvent[];
}

export type PromoKind = 'percent' | 'fixed';

/** То, что видит покупатель после ввода промокода. */
export interface PromoPublic {
  code: string;
  kind: PromoKind;
  value: number;
  minTotal: number;
}

export interface PromoCode extends PromoPublic {
  id: number;
  maxUses: number | null;
  used: number;
  oncePerUser: boolean;
  /** Только на первый заказ покупателя (приветственный код). Отменённые заказы не считаются */
  firstOrder: boolean;
  expiresAt: string | null;
  active: boolean;
  createdAt: string;
}

export interface AdminUser {
  id: number;
  name: string;
  username: string | null;
  /** env — задан в ADMIN_IDS, его нельзя убрать из приложения */
  source: 'env' | 'bot';
}

/** Название способа оплаты онлайн (появляется, если подключена оплата) */
export const ONLINE_PAYMENT = 'Картой онлайн';

export interface Me {
  id: number;
  firstName: string;
  lastName: string;
  username: string | null;
  isAdmin: boolean;
  demo: boolean;
}

export interface Stats {
  newOrders: number;
  activeOrders: number;
  today: { orders: number; revenue: number };
  week: { orders: number; revenue: number };
  month: { orders: number; revenue: number };
  avgCheck: number;
  lowStock: { productId: number; title: string; size: string; color: string; stock: number }[];
  topProducts: { productId: number; title: string; qty: number; revenue: number }[];
  byDay: { date: string; orders: number; revenue: number }[];
}

/** Тело запроса на создание и изменение товара в админке. */
export interface ProductInput {
  title: string;
  description: string;
  categoryId: number | null;
  price: number;
  oldPrice: number | null;
  badge: string | null;
  active: boolean;
  variants: { id?: number; size: string; color: string; hex?: string | null; stock: number | null }[];
  /** Порядок уже загруженных фото и их цвета. Не передан — фото не меняются. */
  photos?: { id: number; color: string }[];
}
