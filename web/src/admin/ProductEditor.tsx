import { useEffect, useRef, useState } from 'react';
import type { Product, ProductInput } from '../../../shared/types.ts';
import { api, ApiError, imageUrl } from '../api.ts';
import { colorHex } from '../colors.ts';
import { navigate } from '../router.tsx';
import { useStore } from '../store.tsx';
import { tg } from '../tg.ts';
import { Icon } from '../ui/Icon.tsx';
import { Button, Empty, Field, Loading, MainButton, PageHeader, Spinner, Switch } from '../ui/kit.tsx';
import { resizeImage } from './resize.ts';
import { ColorPicker, type PickedColor } from './ColorPicker.tsx';

interface VariantRow {
  key: string;
  id?: number;
  size: string;
  color: string;
  hex: string | null;
  stock: string;
}

interface Photo {
  key: string;
  id?: number;
  /** Ещё не загруженное фото нового товара */
  blob?: Blob;
  preview?: string;
  uploading?: boolean;
  /** Цвет товара, к которому относится фото; пусто — ко всем цветам */
  color: string;
}

let keySeq = 0;
const k = () => `k${++keySeq}`;

const SIZE_PRESETS = [
  { label: 'XS–XL', sizes: ['XS', 'S', 'M', 'L', 'XL'] },
  { label: '42–52', sizes: ['42', '44', '46', '48', '50', '52'] },
  { label: 'Один размер', sizes: [] as string[] },
];

export function ProductEditor({ id }: { id: number | null }) {
  const { shop, reloadShop, toast, demo } = useStore();
  const [loading, setLoading] = useState(id !== null);
  const [notFound, setNotFound] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [oldPrice, setOldPrice] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(shop!.categories[0]?.id ?? null);
  const [badge, setBadge] = useState('');
  const [active, setActive] = useState(true);
  const [variants, setVariants] = useState<VariantRow[]>([{ key: k(), size: '', color: '', hex: null, stock: '' }]);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [gen, setGen] = useState({ sizes: '', stock: '' });
  const [genColors, setGenColors] = useState<PickedColor[]>([]);
  /** Открытый выбор цвета: для генератора ('gen') или для строки варианта (её key) */
  const [picker, setPicker] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** В какую группу (цвет) добавляются выбранные фото; '' — общие */
  const uploadColor = useRef('');

  const fill = (p: Product) => {
    setTitle(p.title);
    setDescription(p.description);
    setPrice(String(p.price));
    setOldPrice(p.oldPrice ? String(p.oldPrice) : '');
    setCategoryId(p.categoryId);
    setBadge(p.badge ?? '');
    setActive(p.active);
    setVariants(p.variants.map((v) => ({ key: k(), id: v.id, size: v.size, color: v.color, hex: v.hex, stock: v.stock === null ? '' : String(v.stock) })));
    // Цвета товара — сразу в генератор, чтобы добавить размер было просто
    setGenColors([...new Map(p.variants.filter((v) => v.color).map((v) => [v.color, { name: v.color, hex: v.hex }])).values()]);
    setGen((g) => ({ ...g, sizes: [...new Set(p.variants.map((v) => v.size).filter(Boolean))].join(', ') }));
    setPhotos(p.images.map((imgId, i) => ({ key: k(), id: imgId, color: p.imageColors?.[i] ?? '' })));
    setDirty(false);
  };

  useEffect(() => {
    if (id === null) return;
    api<Product>(`/api/admin/products/${id}`).then(fill).catch(() => setNotFound(true)).finally(() => setLoading(false));
  }, [id]);

  useEffect(() => {
    tg.closingConfirmation(dirty);
    return () => tg.closingConfirmation(false);
  }, [dirty]);

  const touch = () => setDirty(true);

  if (loading) return <><PageHeader title="Товар" backTo="/admin/products" /><Loading /></>;
  if (notFound) return <><PageHeader title="Товар" backTo="/admin/products" /><Empty icon="grid" title="Товар не найден" /></>;

  // ----- Фото -----

  const pickFiles = (color: string) => {
    uploadColor.current = color;
    fileRef.current?.click();
  };

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const color = uploadColor.current;
    const room = 10 - photos.length;
    const list = [...files].slice(0, room);
    if (files.length > room) toast('Можно не больше 10 фото у товара', { tone: 'error' });
    for (const file of list) {
      const key = k();
      const preview = URL.createObjectURL(file);
      setPhotos((ps) => [...ps, { key, preview, uploading: id !== null, color }]);
      try {
        const blob = await resizeImage(file);
        if (id === null) {
          setPhotos((ps) => ps.map((p) => (p.key === key ? { ...p, blob } : p)));
        } else {
          const res = await api<{ id: number }>(`/api/admin/products/${id}/images?color=${encodeURIComponent(color)}`, { method: 'POST', raw: blob });
          setPhotos((ps) => ps.map((p) => (p.key === key ? { key, id: res.id, color: p.color } : p)));
          URL.revokeObjectURL(preview);
        }
        touch();
      } catch (e) {
        setPhotos((ps) => ps.filter((p) => p.key !== key));
        toast((e as Error).message, { tone: 'error' });
      }
    }
    if (fileRef.current) fileRef.current.value = '';
  };

  const removePhoto = async (ph: Photo) => {
    if (ph.id && id !== null) {
      if (!(await tg.confirm('Удалить фото?'))) return;
      try {
        await api(`/api/admin/images/${ph.id}`, { method: 'DELETE' });
      } catch (e) {
        toast((e as Error).message, { tone: 'error' });
        return;
      }
    }
    if (ph.preview) URL.revokeObjectURL(ph.preview);
    setPhotos((ps) => ps.filter((p) => p.key !== ph.key));
    touch();
  };

  /** Сдвиг фото внутри своей группы (своего цвета). Порядок сохраняется вместе с товаром */
  const movePhoto = (ph: Photo, dir: -1 | 1) => {
    const group = orderedPhotos.filter((x) => groupOf(x) === groupOf(ph));
    const other = group[group.indexOf(ph) + dir];
    if (!other) return;
    setPhotos((ps) => ps.map((x) => (x.key === ph.key ? other : x.key === other.key ? ph : x)));
    tg.haptic.select();
    touch();
  };

  // ----- Варианты -----

  const setVariant = (key: string, patch: Partial<VariantRow>) => {
    setVariants((vs) => vs.map((v) => (v.key === key ? { ...v, ...patch } : v)));
    touch();
  };

  /**
   * Цвета — из чипов. Новый цвет сразу получает строки вариантов (с теми же размерами),
   * удалённый — убирает свои строки, а его фото становятся общими.
   */
  const changeColors = (next: PickedColor[]) => {
    const was = genColors.map((c) => c.name);
    const now = next.map((c) => c.name);
    setVariants((vs) => {
      let rows = vs;
      const sizes = [...new Set(rows.map((v) => v.size))];
      for (const c of next) {
        if (was.includes(c.name)) {
          rows = rows.map((v) => (v.color === c.name ? { ...v, hex: c.hex } : v));
          continue;
        }
        if (rows.every((v) => !v.color)) {
          // Первый цвет: строки без цвета становятся этим цветом
          rows = rows.map((v) => ({ ...v, color: c.name, hex: c.hex }));
        } else {
          rows = [...rows, ...(sizes.length ? sizes : ['']).map((size) => ({ key: k(), size, color: c.name, hex: c.hex, stock: gen.stock }))];
        }
      }
      for (const name of was.filter((n) => !now.includes(n))) {
        rows = now.length ? rows.filter((v) => v.color !== name) : rows.map((v) => (v.color === name ? { ...v, color: '', hex: null } : v));
      }
      // Без цвета строки могли совпасть по размеру — оставляем по одной
      const seen = new Set<string>();
      rows = rows.filter((v) => { const key = `${v.size}|${v.color}`; if (seen.has(key)) return false; seen.add(key); return true; });
      return rows.length ? rows : [{ key: k(), size: '', color: '', hex: null, stock: '' }];
    });
    setPhotos((ps) => ps.map((ph) => (ph.color && !now.includes(ph.color) ? { ...ph, color: '' } : ph)));
    setGenColors(next);
    touch();
  };

  const generate = () => {
    const split = (s: string) => [...new Set(s.split(/[,;]+/).map((x) => x.trim()).filter(Boolean))];
    const sizes = split(gen.sizes);
    const rows: VariantRow[] = [];
    for (const c of genColors.length ? genColors : [{ name: '', hex: null }]) {
      for (const size of sizes.length ? sizes : ['']) {
        const existing = variants.find((v) => v.size === size && v.color === c.name);
        rows.push(existing ? { ...existing, hex: c.hex } : { key: k(), size, color: c.name, hex: c.hex, stock: gen.stock });
      }
    }
    setVariants(rows);
    tg.haptic.success();
    touch();
  };

  /** Цвета, к которым можно привязать фото: из чипов и из строк вариантов */
  const photoColors = [...new Map([...genColors.map((c) => [c.name, c.hex] as const), ...variants.filter((v) => v.color.trim()).map((v) => [v.color.trim(), v.hex] as const)]).entries()];
  const colorNames = photoColors.map(([c]) => c);
  const groupOf = (ph: Photo) => (colorNames.includes(ph.color) ? ph.color : '');
  /** Фото по группам: сначала цвета по порядку, потом общие. В таком порядке они и сохраняются */
  const orderedPhotos = colorNames.length
    ? [...colorNames.flatMap((c) => photos.filter((ph) => ph.color === c)), ...photos.filter((ph) => !groupOf(ph))]
    : photos;
  const setPhotoColor = (key: string, color: string) => {
    setPhotos((ps) => ps.map((p) => (p.key === key ? { ...p, color } : p)));
    tg.haptic.select();
    touch();
  };

  const hasOptions = variants.length > 1 || variants.some((v) => v.size || v.color);

  // ----- Сохранение -----

  const save = async () => {
    const errs: Record<string, string> = {};
    if (title.trim().length < 2) errs.title = 'Введите название';
    if (!/^\d+$/.test(price.trim()) || Number(price) <= 0) errs.price = 'Укажите цену целым числом';
    if (oldPrice && (!/^\d+$/.test(oldPrice.trim()) || Number(oldPrice) <= Number(price))) errs.oldPrice = 'Старая цена должна быть больше новой';
    if (variants.some((v) => v.stock !== '' && !/^\d+$/.test(v.stock.trim()))) errs.variants = 'Остаток — целое число или пусто («под заказ»)';
    setErrors(errs);
    if (Object.keys(errs).length) {
      tg.haptic.error();
      return;
    }
    const body: ProductInput = {
      title: title.trim(),
      description: description.trim(),
      price: Number(price),
      oldPrice: oldPrice ? Number(oldPrice) : null,
      categoryId,
      badge: badge.trim() || null,
      active,
      variants: variants.map((v) => ({ id: v.id, size: v.size.trim(), color: v.color.trim(), hex: v.color.trim() ? v.hex : null, stock: v.stock.trim() === '' ? null : Number(v.stock) })),
      photos: orderedPhotos.filter((ph) => ph.id).map((ph) => ({ id: ph.id!, color: groupOf(ph) })),
    };
    setSaving(true);
    try {
      if (id === null) {
        const created = await api<Product>('/api/admin/products', { body });
        for (const ph of orderedPhotos) {
          if (ph.blob) await api(`/api/admin/products/${created.id}/images?color=${encodeURIComponent(groupOf(ph))}`, { method: 'POST', raw: ph.blob });
        }
        setDirty(false);
        tg.haptic.success();
        toast('Товар добавлен');
        await reloadShop();
        navigate(`/admin/products/${created.id}`, { replace: true });
      } else {
        fill(await api<Product>(`/api/admin/products/${id}`, { method: 'PUT', body }));
        tg.haptic.success();
        toast('Сохранено');
        reloadShop();
      }
    } catch (e) {
      tg.haptic.error();
      const err = e as ApiError;
      if (err.field) setErrors({ [err.field]: err.message });
      toast(err.message, { tone: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!(await tg.confirm(`Удалить «${title}»? Старые заказы с этим товаром сохранятся.`))) return;
    try {
      await api(`/api/admin/products/${id}`, { method: 'DELETE' });
      setDirty(false);
      toast('Товар удалён');
      reloadShop();
      navigate('/admin/products', { replace: true });
    } catch (e) {
      toast((e as Error).message, { tone: 'error' });
    }
  };

  const photoGrid = (list: Photo[], color: string) => (
    <div className="photo-grid">
      {list.map((ph, i) => {
        const n = orderedPhotos.indexOf(ph) + 1;
        return (
          <div key={ph.key} className="photo-cell">
            <div className="photo">
              <img src={ph.preview ?? imageUrl(ph.id!)} alt="" />
              {ph.uploading ? <div className="photo-loading"><Spinner /></div> : null}
              {n === 1 ? <span className="photo-main">Обложка</span> : null}
              <div className="photo-tools">
                <button onClick={() => movePhoto(ph, -1)} disabled={i === 0} aria-label="Левее"><Icon name="left" size={16} /></button>
                <button onClick={() => removePhoto(ph)} aria-label="Удалить"><Icon name="trash" size={16} /></button>
                <button onClick={() => movePhoto(ph, 1)} disabled={i === list.length - 1} aria-label="Правее"><Icon name="right" size={16} /></button>
              </div>
            </div>
            {colorNames.length ? (
              // Перенести фото в другую группу, если добавили не туда
              <label className="photo-color">
                <span className="photo-color-name">Переместить</span>
                <Icon name="down" size={14} />
                <select value={groupOf(ph)} onChange={(e) => setPhotoColor(ph.key, e.target.value)} aria-label={`Цвет фото ${n}`}>
                  <option value="">Общее фото</option>
                  {colorNames.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
            ) : null}
          </div>
        );
      })}
      {photos.length < 10 ? (
        <button className="photo photo-add" onClick={() => pickFiles(color)} aria-label={color ? `Добавить фото: ${color}` : 'Добавить фото'}>
          <Icon name="plus" size={26} />
          <span>{color ? 'Фото цвета' : 'Добавить'}</span>
        </button>
      ) : null}
    </div>
  );

  return (
    <div className="editor">
      <PageHeader title={id === null ? 'Новый товар' : 'Редактирование'} backTo="/admin/products"
        right={id !== null ? <button className="icon-btn" onClick={() => navigate(`/p/${id}`)} aria-label="Посмотреть в каталоге"><Icon name="eye" /></button> : null} />

      {demo ? (
        <div className="alert demo-note">
          Демо: товары витрины только для просмотра. Добавьте свой товар — его можно менять как угодно,
          но в общий каталог он не попадёт: видите его только вы.
        </div>
      ) : null}
      <section className="form-section">
        <h2>Фото и цвета <span className="muted">{photos.length}/10</span></h2>
        <div className="field">
          <span className="field-label">Цвета товара</span>
          <div className="color-chips">
            {genColors.map((c) => (
              <span key={c.name} className="color-chip">
                <span className="dot" style={{ background: colorHex(c.name, c.hex) ?? 'transparent' }} />
                {c.name}
                <button type="button" onClick={() => changeColors(genColors.filter((x) => x.name !== c.name))} aria-label={`Убрать ${c.name}`}><Icon name="x" size={14} /></button>
              </span>
            ))}
            <button type="button" className="color-chip color-chip-add" onClick={() => setPicker('gen')}><Icon name="plus" size={16} /> Цвет</button>
          </div>
          <span className="field-hint">
            {colorNames.length
              ? 'Добавьте фото в группу каждого цвета: выбрав цвет в карточке, покупатель увидит именно их.'
              : 'Товар одного цвета — пропустите. Если цветов несколько, добавьте их: у каждого будут свои фото.'}
          </span>
        </div>
        {colorNames.length ? (
          <>
            {photoColors.map(([c, hex]) => {
              const list = orderedPhotos.filter((ph) => ph.color === c);
              return (
                <div key={c} className="photo-group">
                  <div className="photo-group-head">
                    <span className="dot" style={{ background: colorHex(c, hex) ?? 'transparent' }} />
                    <b>{c}</b>
                    <span className="muted">{list.length ? `${list.length} фото` : 'нет фото'}</span>
                  </div>
                  {photoGrid(list, c)}
                </div>
              );
            })}
            <div className="photo-group">
              <div className="photo-group-head">
                <b>Общие фото</b>
                <span className="muted">для любого цвета: детали, бирка, размеры</span>
              </div>
              {photoGrid(orderedPhotos.filter((ph) => !groupOf(ph)), '')}
            </div>
          </>
        ) : photoGrid(photos, '')}
        <input ref={fileRef} type="file" accept="image/*" multiple hidden onChange={(e) => addFiles(e.target.files)} />
      </section>

      <section className="form-section">
        <h2>Основное</h2>
        <Field label="Название" error={errors.title}>
          <input className="input" value={title} onChange={(e) => { setTitle(e.target.value); touch(); }} maxLength={80} placeholder="Например: Свитер из мериноса" />
        </Field>
        <div className="row-2">
          <Field label="Цена, ₽" error={errors.price}>
            <input className="input" inputMode="numeric" value={price} onChange={(e) => { setPrice(e.target.value.replace(/\D/g, '')); touch(); }} placeholder="3490" />
          </Field>
          <Field label="Старая цена, ₽" error={errors.oldPrice} hint="Для скидки">
            <input className="input" inputMode="numeric" value={oldPrice} onChange={(e) => { setOldPrice(e.target.value.replace(/\D/g, '')); touch(); }} placeholder="—" />
          </Field>
        </div>
        <Field label="Категория">
          <select className="input" value={categoryId ?? ''} onChange={(e) => { setCategoryId(e.target.value ? Number(e.target.value) : null); touch(); }}>
            <option value="">Без категории</option>
            {shop!.categories.map((c) => <option key={c.id} value={c.id}>{c.emoji} {c.title}</option>)}
          </select>
        </Field>
        <Field label="Описание" error={errors.description}>
          <textarea className="input" rows={5} value={description} onChange={(e) => { setDescription(e.target.value); touch(); }} maxLength={3000}
            placeholder="Состав, размеры, уход. Пустая строка — новый абзац." />
        </Field>
        <Field label="Метка на карточке" hint="«Новинка», «Хит» — или оставьте пустым">
          <input className="input" value={badge} onChange={(e) => { setBadge(e.target.value); touch(); }} maxLength={20} />
        </Field>
        <div className="switch-row">
          <span><b>Показывать в каталоге</b><small className="muted">Скрытый товар видите только вы</small></span>
          <Switch checked={active} onChange={(v) => { setActive(v); touch(); }} />
        </div>
      </section>

      <section className="form-section">
        <h2>Размеры и остатки</h2>
        <div className="generator">
          <Field label="Размеры через запятую">
            <input className="input" value={gen.sizes} onChange={(e) => setGen({ ...gen, sizes: e.target.value })} placeholder="S, M, L" />
          </Field>
          <div className="chips chips-wrap">
            {SIZE_PRESETS.map((p) => (
              <button key={p.label} className="chip chip-sm" onClick={() => setGen({ ...gen, sizes: p.sizes.join(', ') })}>{p.label}</button>
            ))}
          </div>
          <label className="gen-stock">
            <span><b>Остаток каждого</b><small className="muted">Пусто — под заказ</small></span>
            <input className="input" inputMode="numeric" value={gen.stock} onChange={(e) => setGen({ ...gen, stock: e.target.value.replace(/\D/g, '') })} placeholder="∞" />
          </label>
          <Button variant="secondary" block onClick={generate}>{colorNames.length ? 'Создать варианты: размеры × цвета' : 'Создать варианты'}</Button>
        </div>

        {errors.variants ? <div className="field-error">{errors.variants}</div> : null}
        <div className="variants">
          <div className="variants-head">
            <span>Размер</span><span>Цвет</span><span>Остаток</span><span />
          </div>
          {variants.map((v) => (
            <div key={v.key} className="variant-row">
              <input className="input input-sm" value={v.size} onChange={(e) => setVariant(v.key, { size: e.target.value })} placeholder="—" maxLength={20} />
              <button type="button" className="input input-sm color-cell" onClick={() => setPicker(v.key)}>
                {v.color ? <span className="dot" style={{ background: colorHex(v.color, v.hex) ?? 'transparent' }} /> : null}
                <span>{v.color || '—'}</span>
              </button>
              <input className="input input-sm" inputMode="numeric" value={v.stock} onChange={(e) => setVariant(v.key, { stock: e.target.value.replace(/\D/g, '') })} placeholder="∞" />
              <button className="icon-btn icon-btn-sm" disabled={variants.length === 1} onClick={() => { setVariants((vs) => vs.filter((x) => x.key !== v.key)); touch(); }} aria-label="Удалить вариант">
                <Icon name="x" size={18} />
              </button>
            </div>
          ))}
          <button className="link-btn add-variant" onClick={() => { setVariants((vs) => [...vs, { key: k(), size: '', color: '', hex: null, stock: '' }]); touch(); }}>
            <Icon name="plus" size={16} /> Добавить вариант
          </button>
          <p className="muted small">{hasOptions ? 'Пустой остаток (∞) — товар делается под заказ, количество не ограничено.' : 'Без размеров и цветов. Пустой остаток — под заказ.'}</p>
        </div>
      </section>

      {id !== null ? (
        <div className="danger-zone">
          <Button variant="ghost" className="text-danger" onClick={remove}><Icon name="trash" size={18} /> Удалить товар</Button>
        </div>
      ) : null}

      {picker ? (
        <ColorPicker
          allowNone={picker !== 'gen'}
          value={picker === 'gen' ? null : (() => { const v = variants.find((x) => x.key === picker); return v?.color ? { name: v.color, hex: v.hex } : null; })()}
          onClose={() => setPicker(null)}
          onPick={(c) => {
            if (picker === 'gen') {
              if (c) {
                const same = genColors.find((x) => x.name.toLowerCase() === c.name.toLowerCase());
                changeColors(same ? genColors.map((x) => (x === same ? { ...c, name: same.name } : x)) : [...genColors, c]);
              }
            } else {
              setVariant(picker, { color: c?.name ?? '', hex: c?.hex ?? null });
              // Новый цвет в строке — появляется и в списке цветов (для фото)
              if (c && !genColors.some((x) => x.name === c.name)) setGenColors((cs) => [...cs, c]);
            }
            setPicker(null);
          }}
        />
      ) : null}

      <MainButton text={id === null ? 'Добавить товар' : dirty ? 'Сохранить изменения' : 'Сохранено'} onClick={save} loading={saving} disabled={id !== null && !dirty} />
    </div>
  );
}
