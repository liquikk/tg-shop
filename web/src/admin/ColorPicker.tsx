import { useEffect, useState } from 'react';
import { colorHex, nearestName, PALETTE } from '../colors.ts';
import { tg } from '../tg.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button } from '../ui/kit.tsx';

export interface PickedColor {
  name: string;
  hex: string | null;
}

/**
 * Выбор цвета: готовая палитра или свой цвет пипеткой. Название можно поправить —
 * его видит покупатель («Пыльная роза», «Шалфей»), а кружок рисуется по коду цвета.
 */
export function ColorPicker({ value, onPick, onClose, allowNone }: {
  value?: PickedColor | null;
  onPick: (c: PickedColor | null) => void;
  onClose: () => void;
  allowNone?: boolean;
}) {
  const [name, setName] = useState(value?.name ?? '');
  const [hex, setHex] = useState<string | null>(value ? colorHex(value.name, value.hex) : null);
  const [nameTouched, setNameTouched] = useState(!!value?.name);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const pickPreset = (c: { name: string; hex: string }) => {
    tg.haptic.select();
    setHex(c.hex);
    setName(c.name);
    setNameTouched(false);
  };
  const pickCustom = (h: string) => {
    setHex(h);
    // Пока продавец сам не написал название, подставляем ближайшее понятное
    if (!nameTouched) setName(nearestName(h));
  };

  const ok = name.trim().length > 0;
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" role="dialog" aria-label="Выбор цвета" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-head">
          <h2>Цвет</h2>
          <button className="icon-btn icon-btn-sm" onClick={onClose} aria-label="Закрыть"><Icon name="x" /></button>
        </div>
        <div className="palette">
          {PALETTE.map((c) => (
            <button key={c.name} type="button" className={`palette-swatch ${hex === c.hex && name === c.name ? 'is-active' : ''}`}
              style={{ background: c.hex }} onClick={() => pickPreset(c)} aria-label={c.name} title={c.name} />
          ))}
          <label className="palette-swatch palette-custom" title="Свой цвет">
            <input type="color" value={hex ?? '#c2603f'} onChange={(e) => pickCustom(e.target.value)} aria-label="Свой цвет" />
            <Icon name="plus" size={18} />
          </label>
        </div>
        <div className="picked">
          <span className="picked-dot" style={{ background: hex ?? 'transparent' }} />
          <input className="input" value={name} onChange={(e) => { setName(e.target.value); setNameTouched(true); }} maxLength={30}
            placeholder="Название цвета для покупателя" />
        </div>
        <p className="muted small">Название видит покупатель в карточке товара. Нужного оттенка нет — нажмите «+» и выберите свой.</p>
        <div className="sheet-actions">
          <Button block disabled={!ok} onClick={() => onPick({ name: name.trim(), hex })}>Готово</Button>
          {allowNone ? <Button variant="ghost" block onClick={() => onPick(null)}>Без цвета</Button> : null}
        </div>
      </div>
    </div>
  );
}
