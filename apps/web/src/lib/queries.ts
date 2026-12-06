import {
  type CreateOrderRequest,
  type Currency,
  ListOrdersResponse,
  Order,
  OrderQuote,
  type PaymentOutcome,
  PaymentResponse,
  type PaymentStatus,
  Product,
} from '@orders/shared';
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { orderPollInterval } from '../features/orders/order-polling.js';
import { ApiError, apiRequest } from './api.js';

export interface OrderFilters {
  email?: string;
  paymentStatus?: PaymentStatus;
}

export const queryKeys = {
  products: (currency: Currency) => ['products', currency] as const,
  preview: (request: CreateOrderRequest | null) => ['orders', 'preview', request] as const,
  orderList: (filters: OrderFilters) => ['orders', 'list', filters] as const,
  order: (id: string) => ['orders', 'detail', id] as const,
};

const retryUnlessClientError = (failureCount: number, error: Error) =>
  !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failureCount < 1;

export function useProducts(currency: Currency) {
  return useQuery({
    queryKey: queryKeys.products(currency),
    queryFn: () => apiRequest(`/products?currency=${currency}`, Product.array()),
  });
}

/** Live server quote (spec §10 checkout); `null` request = nothing to quote yet. */
export function useOrderPreview(request: CreateOrderRequest | null) {
  return useQuery({
    queryKey: queryKeys.preview(request),
    queryFn: () =>
      apiRequest('/orders/preview', OrderQuote, { method: 'POST', body: JSON.stringify(request) }),
    enabled: request !== null,
    placeholderData: keepPreviousData,
    staleTime: 0,
    retry: retryUnlessClientError,
  });
}

export function useCreateOrder() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ request, idempotencyKey }: { request: CreateOrderRequest; idempotencyKey: string }) =>
      apiRequest('/orders', Order, {
        method: 'POST',
        headers: { 'idempotency-key': idempotencyKey },
        body: JSON.stringify(request),
      }),
    // Stock and coupon availability changed on the server.
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['products'] }),
  });
}

const ORDERS_PAGE_SIZE = 20;

/** R-MGT-1: newest first, cursor-paginated ("Load more"). */
export function useOrders(filters: OrderFilters) {
  return useInfiniteQuery({
    queryKey: queryKeys.orderList(filters),
    queryFn: ({ pageParam }) => {
      const params = new URLSearchParams({ limit: String(ORDERS_PAGE_SIZE) });
      if (filters.email) params.set('email', filters.email);
      if (filters.paymentStatus) params.set('paymentStatus', filters.paymentStatus);
      if (pageParam) params.set('cursor', pageParam);
      return apiRequest(`/orders?${params.toString()}`, ListOrdersResponse);
    },
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: keepPreviousData,
    staleTime: 0,
    retry: retryUnlessClientError,
  });
}

/** R-MGT-2; polls only while an email or the expiry is in flight (see orderPollInterval). */
export function useOrder(id: string, { enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: queryKeys.order(id),
    enabled,
    queryFn: () => apiRequest(`/orders/${encodeURIComponent(id)}`, Order),
    refetchInterval: (query) => orderPollInterval(query.state.data),
    staleTime: 0,
    retry: retryUnlessClientError,
  });
}

function useOrderMutation<TVariables, TResult>(
  id: string,
  request: (variables: TVariables) => Promise<TResult>,
  toOrder: (result: TResult) => Order,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: (result) => queryClient.setQueryData(queryKeys.order(id), toOrder(result)),
    // A 409 (e.g. ORDER_EXPIRED after the server committed the expiry) means our copy is stale.
    onError: () => queryClient.invalidateQueries({ queryKey: queryKeys.order(id) }),
    onSettled: async () => {
      await queryClient.invalidateQueries({ queryKey: ['orders', 'list'] });
      // Expiry and refund restore stock.
      await queryClient.invalidateQueries({ queryKey: ['products'] });
    },
  });
}

export function usePayOrder(id: string) {
  return useOrderMutation(
    id,
    (outcome: PaymentOutcome) =>
      apiRequest(`/orders/${encodeURIComponent(id)}/payments`, PaymentResponse, {
        method: 'POST',
        body: JSON.stringify({ outcome }),
      }),
    (result) => result.order,
  );
}

export function useRefundOrder(id: string) {
  return useOrderMutation(
    id,
    () => apiRequest(`/orders/${encodeURIComponent(id)}/refund`, Order, { method: 'POST' }),
    (order) => order,
  );
}
