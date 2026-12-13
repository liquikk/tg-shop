import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { formatPrice } from '../../../shared/money.ts';
import { imageUrl } from '../api.ts';
import { back } from '../router.tsx';
import { tg } from '../tg.ts';
import { Icon } from './Icon.tsx';

export function Button({ variant = 'primary', size, block, loading, children, className = '', ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'primary' | 'secondary' | 'ghost' | 'danger'; size?: 'sm' | 'lg'; block?: boolean; loading?: boolean }) {
  return (
    <button className={`btn btn-${variant} ${size ? `btn-${size}` : ''} ${block ? 'btn-block' : ''} ${loading ? 'is-loading' : ''} ${className}`}
      disabled={rest.disabled || loading} {...rest}>
      {loading ? <span className="spinner" /> : children}
    </button>
  );
}

export function Price({ value, old, size }: { value: number; old?: number | null; size?: 'lg' }) {
  return (
    <span className={`price ${size === 'lg' ? 'price-lg' : ''}`}>
      <span className={old ? 'price-sale' : ''}>{formatPrice(value)}</span>
      {old ? <s className="price-old">{formatPrice(old)}</s> : null}
    </span>
  );
}

/** Фото товара с плавным появлением и заглушкой, пока грузится. */
export function Img({ id, alt, className = '', eager }: { id: number | null | undefined; alt: string; className?: string; eager?: boolean }) {
  const [loaded, setLoaded] = useState(false);
  const ref = useRef<HTMLImageElement>(null);
  useEffect(() => {
    if (ref.current?.complete) setLoaded(true);
  }, [id]);
  if (!id) {
    return (
      <div className={`img img-empty ${className}`}>
        <Icon name="image" size={28} stroke={1.5} />
      </div>
    );
  }
  return (
    <div className={`img ${loaded ? 'is-loaded' : ''} ${className}`}>
      <img ref={ref} src={imageUrl(id)} alt={alt} loading={eager ? 'eager' : 'lazy'} decoding="async" onLoad={() => setLoaded(true)} draggable={false} />
    </div>
  );
}

export function Stepper({ value, onChange, min = 0, max = 20, size }: { value: number; onChange: (v: number) => void; min?: number; max?: number; size?: 'sm' }) {
  const set = (v: number) => {
    tg.haptic.select();
    onChange(Math.max(min, Math.min(max, v)));
  };
  return (
    <div className={`stepper ${size === 'sm' ? 'stepper-sm' : ''}`}>
      <button type="button" onClick={() => set(value - 1)} disabled={value <= min} aria-label="Меньше">
        <Icon name={value <= 1 && min === 0 ? 'trash' : 'minus'} size={size === 'sm' ? 16 : 18} />
      </button>
      <span>{value}</span>
      <button type="button" onClick={() => set(value + 1)} disabled={value >= max} aria-label="Больше">
        <Icon name="plus" size={size === 'sm' ? 16 : 18} />
      </button>
    </div>
  );
}

export function Spinner({ big }: { big?: boolean }) {
  return <div className={`spinner ${big ? 'spinner-big' : ''}`} />;
}

export function Loading() {
  return (
    <div className="center-screen">
      <Spinner big />
    </div>
  );
}

export function Empty({ icon, title, text, action }: { icon: string; title: string; text?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Icon name={icon} size={34} stroke={1.6} />
      </div>
      <h3>{title}</h3>
      {text ? <p>{text}</p> : null}
      {action}
    </div>
  );
}

/** Шапка экрана. В Telegram вместо своей стрелки используется системная кнопка «Назад». */
export function PageHeader({ title, backTo, right, sub }: { title: ReactNode; backTo?: string; right?: ReactNode; sub?: ReactNode }) {
  useBackButton(backTo);
  return (
    <header className="page-header">
      {backTo !== undefined && !tg.hasBackButton ? (
        <button className="icon-btn" onClick={() => back(backTo)} aria-label="Назад">
          <Icon name="left" />
        </button>
      ) : null}
      <div className="page-header-title">
        <h1>{title}</h1>
        {sub ? <div className="page-header-sub">{sub}</div> : null}
      </div>
      {right}
    </header>
  );
}

export function useBackButton(backTo?: string) {
  useEffect(() => {
    const bb = tg.backButton;
    if (!bb || !tg.hasBackButton) return;
    if (backTo === undefined) {
      bb.hide();
      return;
    }
    const on = () => back(backTo);
    bb.onClick(on);
    bb.show();
    return () => {
      bb.offClick(on);
      bb.hide();
    };
  }, [backTo]);
}

/**
 * Главная кнопка экрана. В Telegram — системная MainButton внизу,
 * в браузере — своя закреплённая кнопка, выглядит так же.
 */
export function MainButton({ text, onClick, disabled, loading, hint }: { text: string; onClick: () => void; disabled?: boolean; loading?: boolean; hint?: ReactNode }) {
  const cb = useRef(onClick);
  cb.current = onClick;
  useEffect(() => {
    const mb = tg.mainButton;
    if (!mb) return;
    const handler = () => cb.current();
    mb.onClick(handler);
    return () => {
      mb.offClick(handler);
      mb.hideProgress();
      mb.hide();
    };
  }, []);
  useEffect(() => {
    const mb = tg.mainButton;
    if (!mb) return;
    const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
    mb.setParams({ text, is_visible: true, is_active: !disabled && !loading, color: disabled ? '#9a9a9a' : accent || undefined, text_color: '#ffffff' });
    if (loading) mb.showProgress(false);
    else mb.hideProgress();
  }, [text, disabled, loading]);

  if (tg.hasMainButton) return hint ? <div className="main-hint main-hint-tg">{hint}</div> : null;
  return (
    <div className="main-bar">
      {hint ? <div className="main-hint">{hint}</div> : null}
      <Button block size="lg" onClick={onClick} disabled={disabled} loading={loading}>
        {text}
      </Button>
    </div>
  );
}

export function Field({ label, error, hint, children }: { label: string; error?: string | null; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className={`field ${error ? 'has-error' : ''}`}>
      <span className="field-label">{label}</span>
      {children}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} className={`switch ${checked ? 'is-on' : ''}`}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        tg.haptic.select();
        onChange(!checked);
      }}>
      <span />
    </button>
  );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: ReactNode }[]; onChange: (v: T) => void }) {
  return (
    <div className="segmented" role="tablist">
      {options.map((o) => (
        <button key={o.value} role="tab" aria-selected={o.value === value} className={o.value === value ? 'is-active' : ''}
          onClick={() => {
            tg.haptic.select();
            onChange(o.value);
          }}>
          {o.label}
        </button>
      ))}
    </div>
  );
}
