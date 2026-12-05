import { type CreateOrderRequest, type Currency, Order, OrderQuote, Product } from '@orders/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, apiRequest } from './api.js';

export const queryKeys = {
  products: (currency: Currency) => ['products', currency] as const,
  preview: (request: CreateOrderRequest | null) => ['orders', 'preview', request] as const,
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
