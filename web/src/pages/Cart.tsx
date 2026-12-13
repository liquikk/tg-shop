import { deliveryPrice, formatPrice, plural } from '../../../shared/money.ts';
import { Link, navigate } from '../router.tsx';
import { useStore } from '../store.tsx';
import { variantImage } from '../colors.ts';
import { tg } from '../tg.ts';
import { Icon } from '../ui/Icon.tsx';
import { Empty, Img, MainButton, PageHeader, Stepper } from '../ui/kit.tsx';

export function CartPage() {
  const { lines, cartCount, cartTotal, setQty, removeFromCart, clearCart, shop } = useStore();
  const { settings } = shop!;

  if (!lines.length) {
    return (
      <>
        <PageHeader title="Корзина" />
        <Empty icon="bag" title="Корзина пуста" text="Загляните в каталог — там много тёплого" action={<Link to="/" replace className="btn btn-primary">В каталог</Link>} />
      </>
    );
  }

  const hasProblems = lines.some((l) => l.problem);
  const free = settings.freeDeliveryFrom;
  const paidDelivery = settings.deliveries.some((d) => d.price > 0);
  const left = free ? free - cartTotal : 0;
  const belowMin = settings.minOrder > 0 && cartTotal < settings.minOrder;
  const cheapest = Math.min(...settings.deliveries.map((d) => deliveryPrice(d, cartTotal, settings)));

  return (
    <div className="cart">
      <PageHeader
        title="Корзина"
        sub={`${cartCount} ${plural(cartCount, 'товар', 'товара', 'товаров')}`}
        right={
          <button className="link-btn" onClick={async () => { if (await tg.confirm('Очистить корзину?')) clearCart(); }}>Очистить</button>
        }
      />

      {free && paidDelivery ? (
        <div className="free-ship">
          {left > 0 ? (
            <span>До бесплатной доставки — <b>{formatPrice(left)}</b></span>
          ) : (
            <span><Icon name="check" size={16} /> Доставка будет бесплатной</span>
          )}
          <div className="progress"><span style={{ width: `${Math.min(100, (cartTotal / free) * 100)}%` }} /></div>
        </div>
      ) : null}

      <ul className="cart-list">
        {lines.map((l) => (
          <li key={l.variantId} className={`cart-line ${l.problem ? 'has-problem' : ''}`}>
            <Link to={`/p/${l.productId}`} className="cart-thumb">
              <Img id={variantImage(l.product, l.variant?.color)} alt={l.product?.title ?? ''} />
            </Link>
            <div className="cart-info">
              <div className="cart-title">{l.product?.title ?? 'Товар недоступен'}</div>
              <div className="cart-opts">{[l.variant?.size, l.variant?.color].filter(Boolean).join(' · ')}</div>
              {l.problem ? <div className="cart-problem">{l.problem}</div> : null}
              <div className="cart-bottom">
                <span className="cart-price">{l.product ? formatPrice(l.product.price * l.qty) : '—'}</span>
                {l.product && l.variant && l.available !== 0 ? (
                  <Stepper size="sm" value={l.qty} onChange={(v) => setQty(l.variantId, v)} max={l.available ?? 20} />
                ) : (
                  <button className="link-btn" onClick={() => removeFromCart(l.variantId)}>Удалить</button>
                )}
              </div>
            </div>
          </li>
        ))}
      </ul>

      <div className="summary">
        <div className="summary-row"><span>Товары</span><span>{formatPrice(cartTotal)}</span></div>
        <div className="summary-row muted"><span>Доставка</span><span>{cheapest === 0 ? 'от 0 ₽' : `от ${formatPrice(cheapest)}`}</span></div>
      </div>

      <MainButton
        text={hasProblems ? 'Исправьте корзину' : belowMin ? `Минимальный заказ ${formatPrice(settings.minOrder)}` : `Оформить · ${formatPrice(cartTotal)}`}
        disabled={hasProblems || belowMin}
        onClick={() => { tg.haptic.tap(); navigate('/checkout'); }}
      />
    </div>
  );
}
