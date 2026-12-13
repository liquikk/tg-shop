import { formatPrice } from '../../../shared/money.ts';
import { useStore } from '../store.tsx';
import { tg } from '../tg.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, PageHeader } from '../ui/kit.tsx';

export function About() {
  const { shop } = useStore();
  const s = shop!.settings;
  return (
    <div className="about">
      <PageHeader title="О магазине" backTo="/" />
      <div className="about-hero">
        <div className="shop-logo shop-logo-lg">{s.logoEmoji}</div>
        <h2>{s.name}</h2>
        {s.tagline ? <p className="muted">{s.tagline}</p> : null}
      </div>
      {s.description ? <section className="form-section description">{s.description.split(/\n{2,}/).map((p, i) => <p key={i}>{p}</p>)}</section> : null}

      <section className="form-section">
        <h2>Доставка</h2>
        <ul className="info-list">
          {s.deliveries.map((d) => (
            <li key={d.id}>
              <Icon name={d.needsAddress ? 'truck' : 'pin'} size={20} />
              <span><b>{d.title}</b>{d.note ? <small>{d.note}</small> : null}</span>
              <span>{d.price ? formatPrice(d.price) : 'бесплатно'}</span>
            </li>
          ))}
        </ul>
        {s.freeDeliveryFrom ? <p className="muted">Бесплатная доставка при заказе от {formatPrice(s.freeDeliveryFrom)}</p> : null}
      </section>

      <section className="form-section">
        <h2>Оплата</h2>
        <ul className="info-list">
          {s.payments.map((p) => <li key={p}><Icon name="card" size={20} /><span>{p}</span></li>)}
        </ul>
      </section>

      <section className="form-section">
        <h2>Контакты</h2>
        <ul className="info-list">
          {s.address ? <li><Icon name="pin" size={20} /><span>{s.address}</span></li> : null}
          {s.workHours ? <li><Icon name="clock" size={20} /><span>{s.workHours}</span></li> : null}
        </ul>
        <div className="contact-row">
          {s.telegram ? <Button variant="secondary" onClick={() => tg.openLink(`https://t.me/${s.telegram}`)}><Icon name="send" size={18} /> Написать</Button> : null}
          {s.phone ? <a className="btn btn-secondary" href={`tel:${s.phone.replace(/[^\d+]/g, '')}`}><Icon name="phone" size={18} /> {s.phone}</a> : null}
        </div>
      </section>
    </div>
  );
}
