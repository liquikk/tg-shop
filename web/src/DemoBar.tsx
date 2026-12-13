import { navigate } from './router.tsx';
import { useStore } from './store.tsx';
import { Icon } from './ui/Icon.tsx';

/** Переключатель «покупатель / продавец» — только в демо-версии в браузере. */
export function DemoBar() {
  const { role, switchRole } = useStore();
  return (
    <div className="demo-bar">
      <span className="demo-pill">Демо</span>
      <div className="demo-switch" role="tablist">
        <button className={role === 'customer' ? 'is-active' : ''} onClick={() => { switchRole('customer'); navigate('/', { replace: true }); }}>
          <Icon name="user" size={16} /> Покупатель
        </button>
        <button className={role === 'seller' ? 'is-active' : ''} onClick={() => { switchRole('seller'); navigate('/admin', { replace: true }); }}>
          <Icon name="store" size={16} /> Продавец
        </button>
      </div>
    </div>
  );
}

/** Пояснение рядом с «телефоном» на широком экране. */
export function DemoAside() {
  return (
    <aside className="demo-aside">
      <div className="demo-aside-inner">
        <span className="demo-kicker">Telegram Mini App</span>
        <h2>Магазин внутри Telegram</h2>
        <p>
          Каталог, корзина и оформление заказа открываются прямо в мессенджере — покупателю ничего не нужно устанавливать.
          Продавец получает заказы в бот и управляет магазином с телефона.
        </p>
        <ul>
          <li><Icon name="check" size={18} /> Заказ в 3 касания, цена и наличие — сразу</li>
          <li><Icon name="check" size={18} /> Уведомления продавцу с кнопками статусов</li>
          <li><Icon name="check" size={18} /> Товар добавляется фото в чат с ботом</li>
          <li><Icon name="check" size={18} /> Остатки, статистика, выгрузка в Excel</li>
        </ul>
        <p className="demo-note">Это демо: магазин вымышленный, данные сбрасываются раз в сутки. Переключитесь на «Продавца» сверху, чтобы посмотреть админку.</p>
      </div>
    </aside>
  );
}
