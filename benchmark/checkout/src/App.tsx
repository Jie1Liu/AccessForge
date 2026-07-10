import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { modeFromInputs, type BenchmarkMode } from './mode';

const MODE_STORAGE_KEY = 'accessforge-benchmark-mode';

function initialMode(): BenchmarkMode {
  const queryMode = new URLSearchParams(window.location.search).get('mode');
  const storedMode = window.localStorage.getItem(MODE_STORAGE_KEY);
  return modeFromInputs(queryMode, storedMode);
}

function focusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((element) => !element.hasAttribute('hidden'));
}

export function App() {
  const [mode, setMode] = useState<BenchmarkMode>(initialMode);
  const [modalOpen, setModalOpen] = useState(false);
  const [orderStatus, setOrderStatus] = useState('Order has not been submitted.');
  const [address, setAddress] = useState('8 Forge Street');
  const modalRef = useRef<HTMLDivElement>(null);
  const modalTriggerRef = useRef<HTMLButtonElement>(null);
  const repaired = mode !== 'before';

  useEffect(() => {
    window.localStorage.setItem(MODE_STORAGE_KEY, mode);
    const url = new URL(window.location.href);
    url.searchParams.set('mode', mode);
    window.history.replaceState({}, '', url);
  }, [mode]);

  useEffect(() => {
    if (!modalOpen || !repaired) return;
    const controls = modalRef.current ? focusableElements(modalRef.current) : [];
    controls[0]?.focus();
  }, [modalOpen, repaired]);

  const closeModal = () => {
    setModalOpen(false);
    if (repaired) {
      window.requestAnimationFrame(() => modalTriggerRef.current?.focus());
    }
  };

  const handleModalKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!repaired || !modalRef.current) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeModal();
      return;
    }
    if (event.key !== 'Tab') return;
    const controls = focusableElements(modalRef.current);
    const first = controls[0];
    const last = controls.at(-1);
    if (!first || !last) return;
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const submitOrder = () => {
    setOrderStatus('Order confirmed. Confirmation number AF-2042.');
  };

  return (
    <div className={`benchmark-shell ${mode === 'regressed' ? 'candidate-regression' : ''}`}>
      <header className="topbar">
        <a className="brand" href="#checkout">
          <span className="brand-mark" aria-hidden="true">AF</span>
          AccessForge benchmark
        </a>
        <nav aria-label="Benchmark state">
          <div className="mode-switch" role="group" aria-label="Choose benchmark state">
            <button
              className={mode === 'before' ? 'selected' : ''}
              type="button"
              aria-pressed={mode === 'before'}
              onClick={() => setMode('before')}
            >
              Before
            </button>
            <button
              className={mode === 'after' ? 'selected' : ''}
              type="button"
              aria-pressed={mode === 'after'}
              onClick={() => setMode('after')}
            >
              Verified repair
            </button>
            <button
              className={mode === 'regressed' ? 'selected' : ''}
              type="button"
              aria-pressed={mode === 'regressed'}
              onClick={() => setMode('regressed')}
            >
              Rejected regression
            </button>
          </div>
        </nav>
      </header>

      <main id="checkout" className="page-grid">
        <section className="checkout-card" data-testid="checkout-card" aria-labelledby="checkout-title">
          <p className="eyebrow">Secure checkout</p>
          <h1 id="checkout-title">Complete your order</h1>
          <p className="intro">A deterministic page with eight repair contracts.</p>

          {repaired ? <h2 className="section-heading" data-contract-id="AF-HEADING-006">Contact details</h2> : <h3 className="section-heading" data-contract-id="AF-HEADING-006">Contact details</h3>}
          <div className="field-grid" data-contract-id="AF-LABEL-003">
            <div className="field">
              {repaired ? (
                <label className="field-label" htmlFor="email">Email address</label>
              ) : (
                <span className="field-label">Email address</span>
              )}
              <input id="email" name="email" type="email" defaultValue="customer@example.com" />
            </div>
            <div className="field">
              {repaired ? (
                <label className="field-label" htmlFor="card">Card number</label>
              ) : (
                <span className="field-label">Card number</span>
              )}
              <input
                className="invalid-field"
                id="card"
                name="card"
                inputMode="numeric"
                aria-invalid="true"
                aria-describedby={repaired ? 'card-error' : undefined}
                defaultValue="4242 4242"
              />
              <div className="error-slot" id={repaired ? 'card-error' : undefined} data-contract-id="AF-COLOR-004">
                {repaired ? (
                  <span><span aria-hidden="true">⚠</span> Card number must contain 16 digits.</span>
                ) : (
                  <span className="error-dot" aria-hidden="true" />
                )}
              </div>
            </div>
          </div>

          <div className="delivery-row">
            <div>
              <span className="field-label">Delivery address</span>
              <p>{address}</p>
            </div>
            {repaired ? (
              <button className="text-control" type="button" data-contract-id="AF-KBD-001" onClick={() => setAddress('21 Inclusive Avenue')}>
                Edit delivery address
              </button>
            ) : (
              <span
                className="text-control"
                role="button"
                data-testid="inaccessible-address-control"
                data-contract-id="AF-KBD-001"
                onClick={() => setAddress('21 Inclusive Avenue')}
              >
                Edit delivery address
              </span>
            )}
          </div>

          <button
            ref={modalTriggerRef}
            className="secondary-button"
            type="button"
            data-contract-id="AF-MODAL-002"
            onClick={() => setModalOpen(true)}
          >
            Review shipping options
          </button>

          <div className="order-actions">
            <button className="primary-button" type="button" onClick={submitOrder} data-contract-id="AF-NAME-005">
              {repaired ? 'Place order — $42.00' : 'Confirm'}
            </button>
            {repaired ? (
              <p id="order-status" className="status-slot" role="status" aria-live="polite" data-contract-id="AF-STATUS-007">
                {orderStatus}
              </p>
            ) : (
              <p id="order-status" className="status-slot" data-contract-id="AF-STATUS-007">{orderStatus}</p>
            )}
          </div>
        </section>

        <aside className="order-summary" data-testid="order-summary" data-contract-id="AF-VISUAL-008" aria-labelledby="summary-title">
          <h2 id="summary-title">Order summary</h2>
          <div className="product-row">
            <div className="product-image" aria-hidden="true">⌨</div>
            <div>
              <strong>Inclusive keyboard</strong>
              <span>Graphite · 1 item</span>
            </div>
            <strong>$42</strong>
          </div>
          <dl>
            <div><dt>Subtotal</dt><dd>$42.00</dd></div>
            <div><dt>Shipping</dt><dd>Free</dd></div>
            <div className="total"><dt>Total</dt><dd>$42.00</dd></div>
          </dl>
          <p className="regression-note">
            {mode === 'regressed'
              ? 'Candidate rejected: the summary overlaps checkout content.'
              : 'The verified repair preserves this layout.'}
          </p>
        </aside>
      </main>

      {modalOpen && (
        <div className="modal-backdrop" data-testid="modal-backdrop">
          <div
            ref={modalRef}
            className="modal-panel"
            role={repaired ? 'dialog' : undefined}
            aria-modal={repaired ? 'true' : undefined}
            aria-labelledby={repaired ? 'shipping-title' : undefined}
            onKeyDown={handleModalKeyDown}
          >
            <button className="icon-button" type="button" aria-label="Close shipping options" onClick={closeModal}>
              ×
            </button>
            <h2 id="shipping-title">Shipping options</h2>
            <label className="radio-option">
              <input type="radio" name="shipping" defaultChecked /> Standard — free
            </label>
            <label className="radio-option">
              <input type="radio" name="shipping" /> Express — $9
            </label>
            <button className="primary-button" type="button" onClick={closeModal}>Save shipping</button>
          </div>
        </div>
      )}
    </div>
  );
}
