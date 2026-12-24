import { EXTENSION_SOURCE, SITE_BASE_URL } from './config';
import type {
  PlacedCard,
  StoredTemplateItem,
  TemplateGridItem,
} from './template-grid';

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

export type TemplateSimilarityKind = 'exact' | 'similar' | 'source';

export interface TemplateSimilarityMatch {
  id: string;
  title: string;
  kind: TemplateSimilarityKind;
  similarity: number;
  matchedCards: number;
  matchedPositions: number;
}

export interface TemplateDraftDetail {
  id: string;
  title: string;
  cols: number;
  rows: number;
  sourceUrl: string | null;
  isPro: boolean;
  cardCount: number;
  emptySlots: number;
  editUrl: string;
  updatedAt: string;
  items: TemplateGridItem[];
  similarityMatch?: TemplateSimilarityMatch | null;
}

export interface SaveTemplateItemsResult {
  id: string;
  status: 'draft';
  cardCount: number;
  emptySlots: number;
  editUrl: string;
  updatedAt: string;
  items: TemplateGridItem[];
  similarityMatch?: TemplateSimilarityMatch | null;
}

export interface PlaceTemplateCardResult {
  id: string;
  status: 'draft';
  itemId: string;
  x: number;
  y: number;
  cardId: number;
  cardCount: number;
  emptySlots: number;
  editUrl: string;
  updatedAt: string;
  similarityMatch?: TemplateSimilarityMatch | null;
}

export interface UploadSlotImageResult {
  card: PlacedCard;
  originalKey: string | null;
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
  similarityMatch?: TemplateSimilarityMatch | null;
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

/** 读取指定模板草稿的水合卡位详情。 */
export async function fetchTemplateDraftDetail(
  draftId: string
): Promise<TemplateDraftDetail | null> {
  const res = await fetch(
    `${SITE_BASE_URL}/api/templates?draftId=${encodeURIComponent(draftId)}`,
    {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
    }
  );
  if (res.status === 401) return null;
  if (!res.ok) throw await parseError(res);
  const data = (await res.json()) as Partial<TemplateDraftDetail>;
  if (typeof data.id !== 'string' || !Array.isArray(data.items)) {
    throw new ApiRequestError(
      'Template grid API is not available on this server yet. Please deploy the latest BinderPage backend.',
      501,
      'UNSUPPORTED_API'
    );
  }
  return data as TemplateDraftDetail;
}

/** 保存模板草稿的完整卡位布局（拖拽交换、合并缩放、移除、自定义图裁剪）。 */
export async function saveTemplateDraftItems(input: {
  templateId: string;
  items: StoredTemplateItem[];
}): Promise<SaveTemplateItemsResult> {
  const res = await fetch(`${SITE_BASE_URL}/api/templates`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'save_items',
      templateId: input.templateId,
      items: input.items,
    }),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as SaveTemplateItemsResult;
}

/** 将识别出的卡牌直接放入草稿的指定槽位（轻量回包，不重查整页卡面）。 */
export async function placeCardInTemplateSlot(input: {
  templateId: string;
  itemId: string;
  x?: number;
  y?: number;
  card: CardRefPayload;
}): Promise<PlaceTemplateCardResult> {
  const res = await fetch(`${SITE_BASE_URL}/api/templates`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'place_card',
      templateId: input.templateId,
      itemId: input.itemId,
      ...(input.x != null ? { x: input.x } : {}),
      ...(input.y != null ? { y: input.y } : {}),
      card: input.card,
    }),
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as PlaceTemplateCardResult;
}

/** 上传模板槽位自定义图（裁剪成品图 + 可选原图）到 R2（需 Pro）。 */
export async function uploadTemplateSlotImage(input: {
  file: File;
  originalFile?: File | null;
  originalKey?: string | null;
  name?: string;
}): Promise<UploadSlotImageResult> {
  const fd = new FormData();
  fd.append('file', input.file);
  if (input.originalFile) {
    fd.append('originalFile', input.originalFile);
  }
  if (input.originalKey) {
    fd.append('originalKey', input.originalKey);
  }
  if (input.name) {
    fd.append('name', input.name);
  }
  const res = await fetch(`${SITE_BASE_URL}/api/templates`, {
    method: 'POST',
    credentials: 'include',
    body: fd,
  });
  if (!res.ok) throw await parseError(res);
  return (await res.json()) as UploadSlotImageResult;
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
