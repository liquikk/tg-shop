// Обёртка над Telegram WebApp SDK. Вне Telegram все методы работают как заглушки,
// поэтому приложение открывается и в обычном браузере (демо-режим).

interface TgButton {
  setText(t: string): TgButton;
  show(): TgButton;
  hide(): TgButton;
  enable(): TgButton;
  disable(): TgButton;
  showProgress(leaveActive?: boolean): TgButton;
  hideProgress(): TgButton;
  setParams(p: { text?: string; color?: string; text_color?: string; is_active?: boolean; is_visible?: boolean; has_shine_effect?: boolean }): TgButton;
  onClick(cb: () => void): TgButton;
  offClick(cb: () => void): TgButton;
}

export interface TgUser {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
}

interface TgWebApp {
  initData: string;
  initDataUnsafe: { user?: TgUser; start_param?: string };
  version: string;
  platform: string;
  colorScheme: 'light' | 'dark';
  themeParams: Record<string, string>;
  isExpanded: boolean;
  ready(): void;
  expand(): void;
  close(): void;
  isVersionAtLeast(v: string): boolean;
  setHeaderColor(c: string): void;
  setBackgroundColor(c: string): void;
  setBottomBarColor?(c: string): void;
  enableClosingConfirmation(): void;
  disableClosingConfirmation(): void;
  disableVerticalSwipes?(): void;
  onEvent(e: string, cb: (...a: any[]) => void): void;
  offEvent(e: string, cb: (...a: any[]) => void): void;
  showConfirm(msg: string, cb: (ok: boolean) => void): void;
  showAlert(msg: string, cb?: () => void): void;
  openTelegramLink(url: string): void;
  openInvoice?(url: string, cb: (status: 'paid' | 'cancelled' | 'failed' | 'pending') => void): void;
  openLink(url: string): void;
  requestContact?(cb: (ok: boolean, res?: { responseUnsafe?: { contact?: { phone_number?: string } } }) => void): void;
  MainButton: TgButton;
  SecondaryButton?: TgButton;
  BackButton: { show(): void; hide(): void; onClick(cb: () => void): void; offClick(cb: () => void): void };
  HapticFeedback: {
    impactOccurred(s: 'light' | 'medium' | 'heavy' | 'rigid' | 'soft'): void;
    notificationOccurred(t: 'error' | 'success' | 'warning'): void;
    selectionChanged(): void;
  };
}

const wa: TgWebApp | undefined = (window as any).Telegram?.WebApp;

/** Открыто ли приложение внутри Telegram (а не просто в браузере). */
export const inTelegram = !!wa && !!wa.initData;
export const webApp = inTelegram ? wa! : null;

const atLeast = (v: string) => !!webApp && webApp.isVersionAtLeast(v);

export const tg = {
  user: (): TgUser | null => webApp?.initDataUnsafe.user ?? null,
  initData: () => webApp?.initData ?? '',
  startParam: () => webApp?.initDataUnsafe.start_param ?? null,
  colorScheme: () => webApp?.colorScheme ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  hasMainButton: inTelegram,
  hasBackButton: atLeast('6.1'),

  init() {
    if (!webApp) return;
    webApp.ready();
    webApp.expand();
    if (atLeast('7.7')) webApp.disableVerticalSwipes?.();
    document.documentElement.classList.add('tg', `tg-${webApp.platform}`);
  },

  setColors(bg: string) {
    if (!atLeast('6.1')) return;
    webApp!.setHeaderColor(bg);
    webApp!.setBackgroundColor(bg);
    if (atLeast('7.10')) webApp!.setBottomBarColor?.(bg);
  },

  haptic: {
    tap: () => atLeast('6.1') && webApp!.HapticFeedback.impactOccurred('light'),
    select: () => atLeast('6.1') && webApp!.HapticFeedback.selectionChanged(),
    success: () => atLeast('6.1') && webApp!.HapticFeedback.notificationOccurred('success'),
    error: () => atLeast('6.1') && webApp!.HapticFeedback.notificationOccurred('error'),
    warning: () => atLeast('6.1') && webApp!.HapticFeedback.notificationOccurred('warning'),
  },

  confirm(message: string): Promise<boolean> {
    if (atLeast('6.2')) return new Promise((resolve) => webApp!.showConfirm(message, resolve));
    return Promise.resolve(window.confirm(message));
  },

  alert(message: string): Promise<void> {
    if (atLeast('6.2')) return new Promise((resolve) => webApp!.showAlert(message, resolve));
    window.alert(message);
    return Promise.resolve();
  },

  openLink(url: string) {
    if (webApp && /^https:\/\/t\.me\//.test(url)) webApp.openTelegramLink(url);
    else if (webApp) webApp.openLink(url);
    else window.open(url, '_blank', 'noopener');
  },

  /** Оплата счёта внутри Telegram. Вне Telegram (демо) — null */
  canPay: atLeast('6.1'),
  openInvoice(url: string): Promise<'paid' | 'cancelled' | 'failed' | 'pending' | null> {
    if (!atLeast('6.1') || !webApp!.openInvoice) return Promise.resolve(null);
    return new Promise((resolve) => webApp!.openInvoice!(url, resolve));
  },

  /** Окно «Поделиться» Telegram; в браузере — системное или копирование ссылки */
  async share(url: string, text: string): Promise<'shared' | 'copied' | null> {
    if (webApp) {
      webApp.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`);
      return 'shared';
    }
    if (navigator.share) {
      try {
        await navigator.share({ url, text });
        return 'shared';
      } catch {
        return null;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      return 'copied';
    } catch {
      return null;
    }
  },

  canRequestContact: atLeast('6.9'),
  requestPhone(): Promise<string | null> {
    if (!atLeast('6.9') || !webApp!.requestContact) return Promise.resolve(null);
    return new Promise((resolve) =>
      webApp!.requestContact!((ok, res) => resolve(ok ? res?.responseUnsafe?.contact?.phone_number ?? null : null)),
    );
  },

  mainButton: webApp?.MainButton ?? null,
  backButton: webApp?.BackButton ?? null,

  closingConfirmation(on: boolean) {
    if (!atLeast('6.2')) return;
    if (on) webApp!.enableClosingConfirmation();
    else webApp!.disableClosingConfirmation();
  },

  onTheme(cb: () => void) {
    webApp?.onEvent('themeChanged', cb);
    return () => webApp?.offEvent('themeChanged', cb);
  },
};
