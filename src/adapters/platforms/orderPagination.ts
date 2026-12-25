export const ORDER_PAGE_SIZE = 50;
const PAGE_WRAPPERS = ['data', 'Data', 'result', 'ResultData', 'resultData', 'StatusData', 'statusData',
  'pageData', 'PageResult', 'pagination', 'pageInfo'];
const ORDER_LIST_KEYS = [...PAGE_WRAPPERS, 'list', 'List', 'items', 'Items', 'orders', 'Orders',
  'orderList', 'orderDataList', 'records', 'rows'];

export function hasOrderList(payload: unknown, depth = 0): boolean {
  if (Array.isArray(payload)) return true;
  if (!payload || typeof payload !== 'object' || depth > 5) return false;
  const row = payload as Record<string, unknown>;
  return ORDER_LIST_KEYS.some((key) => hasOrderList(row[key], depth + 1));
}

export function orderPageHasMore(payload: unknown, page: number, defaultPageSize = ORDER_PAGE_SIZE, depth = 0): boolean | undefined {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload) || depth > 4) return undefined;
  const row = new Map(Object.entries(payload).map(([key, value]) => [key.toLowerCase().replace(/_/g, ''), value]));
  const hasMore = row.get('hasmore') ?? row.get('hasnextpage') ?? row.get('hasnext');
  if (hasMore === true || hasMore === 'true' || hasMore === 1 || hasMore === '1') return true;
  if (hasMore === false || hasMore === 'false' || hasMore === 0 || hasMore === '0') return false;
  const lastPage = Number(row.get('totalpages') ?? row.get('totalpage') ?? row.get('pagecount') ?? row.get('pages'));
  if (Number.isSafeInteger(lastPage) && lastPage >= 0) return page < lastPage;
  const total = Number(row.get('totalcount') ?? row.get('total') ?? row.get('recordcount') ?? row.get('totalrecords'));
  const pageSize = Number(row.get('pagesize') ?? row.get('limit') ?? defaultPageSize);
  if (Number.isSafeInteger(total) && total >= 0 && Number.isSafeInteger(pageSize) && pageSize > 0) {
    return page * pageSize < total;
  }
  const parent = payload as Record<string, unknown>;
  for (const key of PAGE_WRAPPERS) {
    const nested = orderPageHasMore(parent[key], page, defaultPageSize, depth + 1);
    if (nested !== undefined) return nested;
  }
  return undefined;
}
