export type ScanMode = 'auto' | 'card' | 'page';

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
  viewportWidth: number;
  viewportHeight: number;
}

export interface CapturedCropPayload {
  screenshotDataUrl: string;
  rect: CropRect;
  sourceUrl: string;
  sourceTitle: string;
  mode?: ScanMode;
}

export type ExtensionMessage =
  | { type: 'START_SCAN'; mode?: ScanMode }
  | { type: 'SCAN_STARTED'; mode?: ScanMode }
  | { type: 'CANCEL_SCAN' }
  | {
      type: 'CROP_SELECTED';
      rect: CropRect;
      sourceUrl: string;
      sourceTitle: string;
    }
  | { type: 'CROP_CANCELLED' }
  | { type: 'SCAN_RESULT_READY'; payload: CapturedCropPayload }
  | { type: 'SCAN_ERROR'; message: string }
  | { type: 'OPEN_LOGIN_POPUP' }
  | { type: 'AUTH_COMPLETED' }
  | {
      type: 'SEARCH_ARTWORK_ON_GOOGLE';
      imageUrl: string;
      imageDataUrl?: string;
      filename?: string;
    };
