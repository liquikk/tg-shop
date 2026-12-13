import { useEffect, useMemo, useRef, useState } from 'react';
import { discountPercent, formatPrice } from '../../../shared/money.ts';
import { colorHex } from '../colors.ts';
import { navigate } from '../router.tsx';
import { useStore } from '../store.tsx';
import { tg } from '../tg.ts';
import { Icon } from '../ui/Icon.tsx';
import { Empty, Img, MainButton, PageHeader, Price, Stepper, useBackButton } from '../ui/kit.tsx';
import { ProductCard } from './Catalog.tsx';

function Gallery({ images, title, index, onIndex }: { images: number[]; title: string; index: number; onIndex: (i: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const programmatic = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const target = index * el.clientWidth;
    if (Math.abs(el.scrollLeft - target) > 4) {
      programmatic.current = true;
      el.scrollTo({ left: target, behavior: 'smooth' });
      setTimeout(() => (programmatic.current = false), 450);
    }
  }, [index]);

  return (
    <div className="gallery">
      <div className="gallery-track" ref={ref} onScroll={(e) => {
        if (programmatic.current) return;
        const el = e.currentTarget;
        const i = Math.round(el.scrollLeft / el.clientWidth);
        if (i !== index) onIndex(i);
      }}>
        {(images.length ? images : [0]).map((id, i) => (
          <div className="gallery-slide" key={id || i}>
            <Img id={id || null} alt={title} eager={i === 0} />
          </div>
        ))}
      </div>
      {images.length > 1 ? (
        <div className="dots">
          {images.map((id, i) => <span key={id} className={i === index ? 'is-active' : ''} />)}
        </div>
      ) : null}
      {images.length > 1 ? (
        <>
          <button className="gallery-arrow gallery-prev" onClick={() => onIndex(Math.max(0, index - 1))} disabled={index === 0} aria-label="Предыдущее фото"><Icon name="left" /></button>
          <button className="gallery-arrow gallery-next" onClick={() => onIndex(Math.min(images.length - 1, index + 1))} disabled={index === images.length - 1} aria-label="Следующее фото"><Icon name="right" /></button>
        </>
      ) : null}
    </div>
  );
}

function stockText(stock: number | null): { text: string; tone: string } {
  if (stock === null) return { text: 'Под заказ', tone: 'muted' };
  if (stock === 0) return { text: 'Нет в наличии', tone: 'bad' };
  if (stock <= 2) return { text: `Осталось ${stock} шт.`, tone: 'warn' };
  return { text: 'В наличии', tone: 'good' };
}

export function ProductPage({ id }: { id: number }) {
  const { shop, addToCart, cart, toast } = useStore();
  const p = shop!.products.find((x) => x.id === id);
  useBackButton('/');

  const colors = useMemo(() => [...new Set(p?.variants.map((v) => v.color).filter(Boolean) ?? [])], [p]);
  const sizes = useMemo(() => [...new Set(p?.variants.map((v) => v.size).filter(Boolean) ?? [])], [p]);
  const firstAvailable = p?.variants.find((v) => v.stock !== 0) ?? p?.variants[0];
  const [color, setColor] = useState(firstAvailable?.color ?? '');
  const [size, setSize] = useState<string>(sizes.length === 1 ? sizes[0] : '');
  const [qty, setQty] = useState(1);
  const [photo, setPhoto] = useState(0);
  const [sizeError, setSizeError] = useState(false);

  if (!p) return <><PageHeader title="Товар" backTo="/" /><Empty icon="search" title="Товар не найден" text="Возможно, его уже сняли с продажи" /></>;

  const variant = p.variants.find((v) => v.color === color && v.size === (sizes.length ? size : '')) ?? null;
  const sizeStock = (s: string) => p.variants.find((v) => v.color === color && v.size === s)?.stock;
  const inCart = variant ? cart.find((c) => c.variantId === variant.id)?.qty ?? 0 : 0;
  const maxQty = variant?.stock == null ? 20 : Math.max(0, Math.min(20, variant.stock - inCart));
  const sale = discountPercent(p.price, p.oldPrice);
  const related = shop!.products.filter((x) => x.id !== p.id && x.categoryId === p.categoryId).slice(0, 4);
  const status = variant ? stockText(variant.stock) : null;

  const pickColor = (c: string) => {
    tg.haptic.select();
    setColor(c);
    // В демо и у многих продавцов фото идут в том же порядке, что и цвета
    if (p.images.length === colors.length) setPhoto(colors.indexOf(c));
    if (size && p.variants.find((v) => v.color === c && v.size === size)?.stock === 0) setSize('');
  };

  const add = () => {
    if (sizes.length && !size) {
      setSizeError(true);
      tg.haptic.error();
      document.querySelector('.sizes')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    if (!variant || maxQty <= 0) return;
    addToCart(p.id, variant.id, Math.min(qty, maxQty));
    tg.haptic.success();
    setQty(1);
    toast('Добавлено в корзину', { action: { label: 'Перейти', onClick: () => navigate('/cart') } });
  };

  const colorVariants = p.variants.filter((v) => !colors.length || v.color === color);
  const soldOut = variant ? variant.stock === 0 : colorVariants.every((v) => v.stock === 0);
  const btnText = soldOut
    ? 'Нет в наличии'
    : variant && maxQty <= 0
      ? 'Уже в корзине — больше нет'
      : `В корзину · ${formatPrice(p.price * qty)}`;

  return (
    <div className="product">
      {!tg.hasBackButton ? (
        <button className="float-back icon-btn" onClick={() => navigate('/', { replace: true })} aria-label="Назад"><Icon name="left" /></button>
      ) : null}
      <Gallery images={p.images} title={p.title} index={Math.min(photo, Math.max(0, p.images.length - 1))} onIndex={setPhoto} />

      <div className="product-body">
        <div className="product-price-row">
          <Price value={p.price} old={p.oldPrice} size="lg" />
          {sale ? <span className="badge badge-sale badge-inline">−{sale}%</span> : p.badge ? <span className="badge badge-inline">{p.badge}</span> : null}
        </div>
        <h1 className="product-title">{p.title}</h1>

        {colors.length > 0 ? (
          <section className="option">
            <div className="option-label">Цвет: <b>{color || 'выберите'}</b></div>
            <div className="swatches">
              {colors.map((c) => {
                const hex = colorHex(c);
                const out = p.variants.filter((v) => v.color === c).every((v) => v.stock === 0);
                return (
                  <button key={c} className={`swatch ${c === color ? 'is-active' : ''} ${out ? 'is-out' : ''}`} onClick={() => pickColor(c)} aria-label={c} title={c}>
                    {hex ? <span style={{ background: hex }} /> : <span className="swatch-text">{c.slice(0, 2)}</span>}
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        {sizes.length > 0 ? (
          <section className={`option sizes ${sizeError ? 'has-error' : ''}`}>
            <div className="option-label">Размер{sizeError ? <span className="option-error"> — выберите размер</span> : null}</div>
            <div className="chips chips-wrap">
              {sizes.map((s) => {
                const st = sizeStock(s);
                const out = st === 0 || st === undefined;
                return (
                  <button key={s} className={`chip chip-size ${s === size ? 'is-active' : ''} ${out ? 'is-out' : ''}`} disabled={out}
                    onClick={() => { tg.haptic.select(); setSize(s); setSizeError(false); setQty(1); }}>
                    {s}
                  </button>
                );
              })}
            </div>
          </section>
        ) : null}

        <div className="buy-row">
          {status ? <span className={`stock stock-${status.tone}`}>{status.text}</span> : <span className="stock stock-muted">Выберите размер</span>}
          {!soldOut && maxQty > 1 ? <Stepper value={qty} onChange={setQty} min={1} max={maxQty} /> : null}
        </div>
        {inCart ? <div className="in-cart-note"><Icon name="bag" size={16} /> В корзине: {inCart} шт.</div> : null}

        {p.description ? (
          <section className="description">
            {p.description.split(/\n{2,}/).map((para, i) => <p key={i}>{para}</p>)}
          </section>
        ) : null}

        <section className="perks">
          <div><Icon name="truck" size={20} /><span>{shop!.settings.deliveries.map((d) => d.title).join(' · ')}</span></div>
          <div><Icon name="card" size={20} /><span>{shop!.settings.payments.join(' · ')}</span></div>
        </section>

        {related.length ? (
          <section className="related">
            <h2>Похожие товары</h2>
            <div className="grid">{related.map((r) => <ProductCard key={r.id} p={r} />)}</div>
          </section>
        ) : null}
      </div>

      <MainButton text={btnText} onClick={add} disabled={soldOut || (!!variant && maxQty <= 0)} />
    </div>
  );
}
