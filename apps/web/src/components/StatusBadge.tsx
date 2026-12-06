import { type EmailStatus, type OrderStatus, type PaymentStatus } from '@orders/shared';

const TONE = {
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  orange: 'bg-orange-50 text-orange-800 ring-orange-200',
  emerald: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  rose: 'bg-rose-50 text-rose-800 ring-rose-200',
  sky: 'bg-sky-50 text-sky-800 ring-sky-200',
  stone: 'bg-stone-100 text-stone-700 ring-stone-200',
} as const;

const PAYMENT_TONE: Record<PaymentStatus, keyof typeof TONE> = {
  pending: 'amber',
  failed: 'rose',
  paid: 'emerald',
  expired: 'stone',
  refunded: 'sky',
};
const ORDER_TONE: Record<OrderStatus, keyof typeof TONE> = {
  pending: 'amber',
  confirmed: 'emerald',
  cancelled: 'stone',
  refunded: 'sky',
};
const EMAIL_TONE: Record<EmailStatus, keyof typeof TONE> = {
  pending: 'amber',
  retrying: 'orange',
  sent: 'emerald',
  failed: 'rose',
};

type BadgeProps =
  | { kind: 'payment'; status: PaymentStatus }
  | { kind: 'order'; status: OrderStatus }
  | { kind: 'email'; status: EmailStatus };

export function StatusBadge(props: BadgeProps) {
  const tone =
    props.kind === 'payment'
      ? PAYMENT_TONE[props.status]
      : props.kind === 'order'
        ? ORDER_TONE[props.status]
        : EMAIL_TONE[props.status];
  return (
    <span
      data-badge={props.kind}
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${TONE[tone]}`}
    >
      {props.status}
    </span>
  );
}
