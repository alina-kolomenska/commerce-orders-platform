import { type Currency } from '@orders/shared';
import { DEMO_CUSTOMERS } from '../../lib/demo-customers.js';

interface Props {
  email: string;
  onEmailChange: (email: string) => void;
  onPick: (email: string, currency: Currency) => void;
}

export function CustomerPicker({ email, onEmailChange, onPick }: Props) {
  const normalised = email.trim().toLowerCase();
  return (
    <section
      aria-labelledby="customer-heading"
      className="rounded-2xl border border-stone-200 bg-white p-4 sm:p-5"
    >
      <h2 id="customer-heading" className="text-sm font-semibold text-stone-900">
        Customer
      </h2>
      <label htmlFor="customer-email" className="mt-3 block text-xs font-medium text-stone-600">
        Email
      </label>
      <input
        id="customer-email"
        type="email"
        autoComplete="email"
        placeholder="name@example.com"
        value={email}
        onChange={(e) => onEmailChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 text-sm outline-none focus-visible:border-stone-900 focus-visible:ring-2 focus-visible:ring-stone-900/15"
      />
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Demo customers">
        {DEMO_CUSTOMERS.map((c) => {
          const active = normalised === c.email;
          return (
            <button
              key={c.email}
              type="button"
              aria-pressed={active}
              onClick={() => onPick(c.email, c.currency)}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-stone-900 ${
                active
                  ? 'border-stone-900 bg-stone-900 text-white'
                  : 'border-stone-300 bg-white text-stone-700 hover:border-stone-500'
              }`}
            >
              {c.name} · {c.country} · {c.currency}
            </button>
          );
        })}
      </div>
    </section>
  );
}
