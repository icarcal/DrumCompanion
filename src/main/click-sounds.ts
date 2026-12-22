import * as path from 'path';
import { serveFile } from './kit-protocol';

// Chromium adds one trailing slash to a click://name.wav URL fetched from the page.
const CLICK_URL = /^click:\/\/([a-z]+(?:-[a-z]+)*\.wav)\/?$/;

export function clicksRootFor(isPackaged: boolean, devRoot: string, resourcesPath: string): string {
  return isPackaged ? path.join(resourcesPath, 'clicks') : path.join(devRoot, 'assets', 'clicks');
}

export function resolveClickPath(root: string, url: string): string | null {
  const name = CLICK_URL.exec(url)?.[1];
  return name ? path.join(root, name) : null;
}

export function handleClickRequest(
  root: string,
  url: string,
  fetchFile: (fileUrl: string) => Promise<Response>
): Promise<Response> {
  return serveFile(resolveClickPath(root, url), fetchFile);
}
