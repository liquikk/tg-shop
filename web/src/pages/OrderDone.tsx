import { useEffect } from 'react';
import { Link } from '../router.tsx';
import { useStore } from '../store.tsx';
import { inTelegram } from '../tg.ts';
import { useBackButton } from '../ui/kit.tsx';

export function OrderDone({ id }: { id: number }) {
  const { shop, botConnected } = useStore();
  useBackButton(undefined);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  return (
    <div className="done">
      <div className="done-check">
        <svg viewBox="0 0 52 52" aria-hidden="true">
          <circle cx="26" cy="26" r="24" />
          <path d="M15 27l7 7 15-15" />
        </svg>
      </div>
      <h1>Заказ №{id} оформлен!</h1>
      <p>
        «{shop!.settings.name}» уже получил заказ и скоро его подтвердит.
        {inTelegram && botConnected ? ' Статус заказа придёт сообщением от бота.' : ''}
      </p>
      {shop!.settings.workHours ? <p className="muted">{shop!.settings.workHours}</p> : null}
      <div className="done-actions">
        <Link to={`/orders/${id}`} replace className="btn btn-primary btn-block">Посмотреть заказ</Link>
        <Link to="/" replace className="btn btn-secondary btn-block">Вернуться в каталог</Link>
      </div>
    </div>
  );
}
