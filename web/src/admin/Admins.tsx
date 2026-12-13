import type { AdminUser } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { useStore } from '../store.tsx';
import { tg } from '../tg.ts';
import { Icon } from '../ui/Icon.tsx';
import { useApi } from '../ui/useApi.ts';

/** Кто получает заказы и может управлять магазином. */
export function Admins() {
  const { me, toast, demo } = useStore();
  const { data, reload } = useApi<AdminUser[]>('/api/admin/admins');

  const revoke = async (a: AdminUser) => {
    if (!(await tg.confirm(`Убрать ${a.name} из продавцов? Заказы перестанут приходить ему в бота.`))) return;
    try {
      await api(`/api/admin/admins/${a.id}`, { method: 'DELETE' });
      tg.haptic.success();
      reload(true);
    } catch (e) {
      toast((e as Error).message, { tone: 'error' });
    }
  };

  return (
    <section className="form-section">
      <h2>Продавцы</h2>
      {demo ? (
        <p className="muted small">В демо-версии кабинет открыт всем посетителям. В настоящем магазине здесь список тех, кому приходят заказы.</p>
      ) : (
        <>
          <ul className="admins">
            {(data ?? []).map((a) => (
              <li key={a.id}>
                <span className="client-avatar">{a.name.slice(0, 1).toUpperCase()}</span>
                <span className="admins-name">
                  <b>{a.name}{a.id === me?.id ? ' (вы)' : ''}</b>
                  <small className="muted">{a.username ? `@${a.username}` : `ID ${a.id}`}{a.source === 'env' ? ' · владелец' : ''}</small>
                </span>
                {a.source === 'bot' && a.id !== me?.id ? (
                  <button className="icon-btn icon-btn-sm" onClick={() => revoke(a)} aria-label="Убрать"><Icon name="x" size={18} /></button>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="muted small">Чтобы добавить помощника, дайте ему пароль продавца: он отправит боту <code>/admin пароль</code>.</p>
        </>
      )}
    </section>
  );
}
