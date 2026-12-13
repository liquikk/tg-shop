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
  total: number;
  status: OrderStatus;
  createdAt: string;
  updatedAt: string;
  items: OrderItem[];
}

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
  variants: { id?: number; size: string; color: string; stock: number | null }[];
}
