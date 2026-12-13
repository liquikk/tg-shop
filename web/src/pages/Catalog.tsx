import { useMemo, useState } from 'react';
import type { Product } from '../../../shared/types.ts';
import { discountPercent, plural } from '../../../shared/money.ts';
import { Link } from '../router.tsx';
import { useStore } from '../store.tsx';
import { tg } from '../tg.ts';
import { Icon } from '../ui/Icon.tsx';
import { Empty, Img, Price } from '../ui/kit.tsx';

export function isSoldOut(p: Product) {
  return p.variants.every((v) => v.stock === 0);
}

export function ProductCard({ p, index = 0 }: { p: Product; index?: number }) {
  const { favorites } = useStore();
  const fav = favorites.includes(p.id);
  const soldOut = isSoldOut(p);
  const sale = discountPercent(p.price, p.oldPrice);
  const colors = [...new Set(p.variants.map((v) => v.color).filter(Boolean))];
  return (
    <Link to={`/p/${p.id}`} className={`card ${soldOut ? 'is-soldout' : ''}`} onClick={() => tg.haptic.tap()}>
      <div className="card-media" style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}>
        <Img id={p.images[0]} alt={p.title} eager={index < 4} />
        {p.badge || sale ? <span className={`badge ${sale ? 'badge-sale' : ''}`}>{p.badge || `−${sale}%`}</span> : null}
        {soldOut ? <span className="card-soldout">Нет в наличии</span> : null}
        {fav ? <span className="card-fav" aria-label="В избранном"><Icon name="heart" size={16} stroke={2.2} /></span> : null}
      </div>
      <div className="card-body">
        <Price value={p.price} old={p.oldPrice} />
        <div className="card-title">{p.title}</div>
        {colors.length > 1 ? <div className="card-meta">{colors.length} {plural(colors.length, 'цвет', 'цвета', 'цветов')}</div> : null}
      </div>
    </Link>
  );
}

export function Catalog() {
  const { shop, favorites } = useStore();
  const [cat, setCat] = useState<number | 'all' | 'fav'>('all');
  const [q, setQ] = useState('');
  const { settings, categories, products } = shop!;

  const usedCats = categories.filter((c) => products.some((p) => p.categoryId === c.id));
  const list = useMemo(() => {
    const query = q.trim().toLowerCase();
    return products
      .filter((p) => cat === 'all' || (cat === 'fav' ? favorites.includes(p.id) : p.categoryId === cat))
      .filter((p) => !query || p.title.toLowerCase().includes(query) || p.description.toLowerCase().includes(query))
      // Закончившиеся товары — в конце списка
      .sort((a, b) => Number(isSoldOut(a)) - Number(isSoldOut(b)));
  }, [products, cat, q, favorites]);
  const favCount = products.filter((p) => favorites.includes(p.id)).length;

  return (
    <div className="catalog">
      <header className="shop-head">
        <div className="shop-logo">{settings.logoEmoji || '🛍️'}</div>
        <div className="shop-head-text">
          <h1>{settings.name}</h1>
          {settings.tagline ? <p>{settings.tagline}</p> : null}
        </div>
        <Link to="/about" className="icon-btn" aria-label="О магазине">
          <Icon name="info" />
        </Link>
      </header>

      <div className="search">
        <Icon name="search" size={19} />
        <input type="search" placeholder="Поиск по каталогу" value={q} onChange={(e) => setQ(e.target.value)} enterKeyHint="search" />
        {q ? (
          <button onClick={() => setQ('')} aria-label="Очистить">
            <Icon name="x" size={18} />
          </button>
        ) : null}
      </div>

      {usedCats.length > 1 || favCount ? (
        <div className="chips-scroll">
          <div className="chips">
            <button className={`chip ${cat === 'all' ? 'is-active' : ''}`} onClick={() => { tg.haptic.select(); setCat('all'); }}>Все</button>
            {usedCats.map((c) => (
              <button key={c.id} className={`chip ${cat === c.id ? 'is-active' : ''}`} onClick={() => { tg.haptic.select(); setCat(c.id); }}>
                {c.emoji ? <span className="chip-emoji">{c.emoji}</span> : null}
                {c.title}
              </button>
            ))}
            {favCount ? (
              <button className={`chip ${cat === 'fav' ? 'is-active' : ''}`} onClick={() => { tg.haptic.select(); setCat('fav'); }}>
                <Icon name="heart" size={15} /> Избранное <span className="chip-count">{favCount}</span>
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {settings.freeDeliveryFrom ? (
        <div className="promo">
          <Icon name="truck" size={20} />
          <span>Бесплатная доставка от {settings.freeDeliveryFrom.toLocaleString('ru-RU')} ₽</span>
        </div>
      ) : null}

      {list.length ? (
        <div className="grid">
          {list.map((p, i) => <ProductCard key={p.id} p={p} index={i} />)}
        </div>
      ) : (
        <Empty icon={cat === 'fav' ? 'heart' : 'search'} title={q ? 'Ничего не нашлось' : cat === 'fav' ? 'В избранном пусто' : 'Здесь пока пусто'} text={q ? 'Попробуйте другой запрос' : 'Скоро появятся товары'} />
      )}
    </div>
  );
}
