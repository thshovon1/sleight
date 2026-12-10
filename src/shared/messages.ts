// Message shapes exchanged between Sleight's contexts.
import type { FieldKind } from './accept.ts';

/** What the content script tells the service worker about the clicked field. */
export interface FieldInfo {
  accept: string;
  multiple: boolean;
  kind: FieldKind;
  /** Short visible label of the field, if the page gives one. */
  label: string;
  /** Origin of the frame that owns the field. */
  origin: string;
  /** Hostname of the site in the address bar (the frame's own, or the page it is shown in). */
  site: string;
}

export type SessionOutcome = 'attached' | 'native' | 'native-bypass' | 'cancelled' | 'target-lost' | 'navigated' | 'error';

export interface SessionRecord {
  id: string;
  tabId: number;
  frameId: number;
  documentId?: string;
  field: FieldInfo;
  createdAt: number;
  claimed: boolean;
}

export interface PendingCapture {
  dataUrl: string;
  name: string;
  width: number;
  height: number;
  createdAt: number;
}

/** Messages to the service worker (chrome.runtime.sendMessage). */
export type ToWorker =
  | { type: 'fp:open-session'; sessionId: string; field: FieldInfo }
  | { type: 'fp:end-session'; sessionId: string; outcome: SessionOutcome }
  | { type: 'fp:claim-session'; sessionId: string }
  | { type: 'fp:capture-rect'; rect: { x: number; y: number; w: number; h: number }; viewport: { width: number; height: number } }
  | { type: 'fp:capture-cancelled' }
  | { type: 'fp:popup-state'; tabId: number }
  | { type: 'fp:capture-start'; tabId: number }
  | { type: 'fp:open-settings' }
  /** createdAt names the capture that was used, so a newer one is kept. */
  | { type: 'fp:discard-capture'; createdAt?: number };

/** Answer to fp:open-session: whether the session was registered (the panel can then claim it). */
export type OpenSessionResult = { ok: boolean };

/** A session id: 128 random bits, written as 32 hex digits. */
export const SESSION_ID = /^[0-9a-f]{32}$/;

/** Messages from the service worker to content scripts (chrome.tabs.sendMessage). */
export type ToContent = { type: 'fp:toast'; text: string };

/** Private MessagePort protocol between the content script and its chooser frame. */
export type ToChooser =
  | { type: 'target-lost' }
  /** The page now shows the chooser and passes it pointer input. */
  | { type: 'revealed' }
  /** Height of the page viewport the chooser lives in, to size previews by. */
  | { type: 'viewport'; height: number }
  | { type: 'attach-result'; ok: true }
  | { type: 'attach-result'; ok: false; error: string };

export type FromChooser =
  | { type: 'ready' }
  /** fit: the view changed (crop opened or closed), so the panel may slide to stay whole in the window. */
  | { type: 'size'; height: number; fit?: boolean }
  /** usedCapture: the pending capture these files came from (its createdAt), cleared once attached. */
  | { type: 'attach'; files: File[]; usedCapture?: number }
  | { type: 'native' }
  | { type: 'close' };

export interface PopupState {
  supported: boolean;
  reason?: string;
  host?: string;
  /** Sleight is switched off for this site. */
  off: boolean;
  /** Chrome lets Sleight read downloaded files (Allow access to file URLs). */
  fileAccess: boolean;
  capture?: { dataUrl: string; width: number; height: number; name: string };
}

export const CAPTURE_KEY = 'capture';
export const SESSIONS_KEY = 'sessions';
/** chrome.storage.local: hostnames where Sleight leaves uploads to the system dialog. */
export const OFF_SITES_KEY = 'offSites';
