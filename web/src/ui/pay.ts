import { useState } from 'react';
import type { Order } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { useStore } from '../store.tsx';
import { tg } from '../tg.ts';

/** Оплата заказа картой через Telegram: сервер выставляет счёт, Telegram показывает форму оплаты. */
export function usePay(onPaid?: () => void) {
  const { toast } = useStore();
  const [paying, setPaying] = useState(false);
  const pay = async (order: Pick<Order, 'id'>): Promise<boolean> => {
    if (!tg.canPay) {
      await tg.alert('Оплата картой работает в приложении Telegram. В демо-версии её можно только посмотреть.');
      return false;
    }
    setPaying(true);
    try {
      const { url } = await api<{ url: string }>(`/api/orders/my/${order.id}/invoice`, { method: 'POST' });
      const status = await tg.openInvoice(url);
      if (status === 'paid') {
        tg.haptic.success();
        toast('Оплата прошла — спасибо!');
        onPaid?.();
        return true;
      }
      if (status === 'failed') {
        tg.haptic.error();
        toast('Оплата не прошла. Попробуйте ещё раз', { tone: 'error' });
      }
      return false;
    } catch (e) {
      tg.haptic.error();
      toast((e as Error).message, { tone: 'error' });
      return false;
    } finally {
      setPaying(false);
    }
  };
  return { pay, paying };
}
