import { EXTENSION_SOURCE, SITE_BASE_URL } from './config';

export interface BinderPageUser {
  id: string;
  name: string;
  email: string;
  image: string | null;
}

export interface BinderPageSummary {
  index: number;
  label: string;
  cardCount: number;
  emptySlots: number;
}

export interface RemoteBinderItem {
  id: string;
  title: string;
  layout: { cols: number; rows: number };
  pageCount: number;
  cardCount: number;
  locked: boolean;
  url: string;
  pages: BinderPageSummary[];
  updatedAt: string;
}

export interface BindersResponse {
  user: BinderPageUser;
  isPro: boolean;
  maxBinders: number | null;
  maxPages: number | null;
  items: RemoteBinderItem[];
}

export interface RemoteTemplateDraft {
  id: string;
  title: string;
  cols: number;
  rows: number;
  cardCount: number;
  emptySlots: number;
  editUrl: string;
  updatedAt: string;
}

export interface TemplateDraftsResponse {
  items: RemoteTemplateDraft[];
}

export interface CardRefPayload {
  locale: string;
  externalId: string;
}

export interface AppendBinderResult {
  binderId: string;
  title?: string;
  created?: boolean;
  addedCount: number;
  skippedCount: number;
  targetPageIndex: number;
  totalPages: number;
  url: string;
}

export interface TemplateDraftMutationResult {
  id: string;
  status: 'draft';
  created?: boolean;
  addedCount?: number;
  cardCount: number;
  skippedCount: number;
  editUrl: string;
}

export class ApiRequestError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function parseError(res: Response): Promise<ApiRequestError> {
  try {
    const data = (await res.json()) as { error?: string; code?: string };
    return new ApiRequestError(
      data.error || `Request failed (${res.status})`,
      res.status,
      data.code
    );
  } catch {
    return new ApiRequestError(`Request failed (${res.status})`, res.status);
  }
}

/**
 * 读取当前 Better Auth 登录态 + 用户卡册列表。
 * 未登录返回 null，其他错误抛出 ApiRequestError。
 */
export async function fetchSessionAndBinders(): Promise<BindersResponse | null> {
  const res = await fetch(`${SITE_BASE_URL}/api/binders`, {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
  });
  if (res.status === 401) return null;
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as BindersResponse;
}

/** 读取当前用户的模板草稿列表。未登录返回 null。 */
export async function fetchTemplateDrafts(): Promise<TemplateDraftsResponse | null> {
  const res = await fetch(`${SITE_BASE_URL}/api/templates?mine=drafts`, {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
  });
  if (res.status === 401) return null;
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as TemplateDraftsResponse;
}

/** 将识别出的卡牌追加到指定卡册末尾空槽位。 */
export async function appendCardsToBinder(input: {
  binderId: string;
  pageIndex: number;
  cards: CardRefPayload[];
}): Promise<AppendBinderResult> {
  const res = await fetch(`${SITE_BASE_URL}/api/binders`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...input,
      source: EXTENSION_SOURCE,
    }),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as AppendBinderResult;
}

/** 新建卡册（支持指定 cols×rows 网格，并可同时写入首张已识别卡牌）。 */
export async function createBinderWithCards(input: {
  title: string;
  cols: number;
  rows: number;
  cards: CardRefPayload[];
}): Promise<AppendBinderResult> {
  const res = await fetch(`${SITE_BASE_URL}/api/binders`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: input.title,
      cols: input.cols,
      rows: input.rows,
      cards: input.cards,
      source: EXTENSION_SOURCE,
    }),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as AppendBinderResult;
}

/** 将识别出的卡牌追加到已有模板草稿的下一个空槽位。 */
export async function appendCardsToTemplateDraft(input: {
  templateId: string;
  cards: CardRefPayload[];
}): Promise<TemplateDraftMutationResult> {
  const res = await fetch(`${SITE_BASE_URL}/api/templates`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      templateId: input.templateId,
      cards: input.cards,
      source: EXTENSION_SOURCE,
    }),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as TemplateDraftMutationResult;
}

/** 新建模板草稿（支持指定 cols×rows 网格，并可同时写入已识别卡牌与来源链接）。 */
export async function createTemplateDraftWithCards(input: {
  title: string;
  cols: number;
  rows: number;
  cards: CardRefPayload[];
  sourceUrl?: string;
}): Promise<TemplateDraftMutationResult> {
  const res = await fetch(`${SITE_BASE_URL}/api/templates`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: input.title,
      cols: input.cols,
      rows: input.rows,
      cards: input.cards,
      ...(input.sourceUrl ? { sourceUrl: input.sourceUrl } : {}),
      source: EXTENSION_SOURCE,
    }),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as TemplateDraftMutationResult;
}

/** 退出当前 Better Auth 登录会话。 */
export async function signOutSession(): Promise<void> {
  const res = await fetch(`${SITE_BASE_URL}/api/auth/sign-out`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  if (!res.ok && res.status !== 401) {
    throw await parseError(res);
  }
}
