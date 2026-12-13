import { Component, type ReactNode } from 'react';

/** Если в интерфейсе что-то сломалось, показываем понятный экран вместо белой страницы. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(error);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div className="empty" style={{ minHeight: '80vh', justifyContent: 'center' }}>
        <h3>Что-то пошло не так</h3>
        <p>Попробуйте открыть магазин заново. Корзина сохранится.</p>
        <button className="btn btn-primary" onClick={() => { window.location.hash = '/'; window.location.reload(); }}>Перезагрузить</button>
      </div>
    );
  }
}
