import { readFile, stat } from 'node:fs/promises';
import type { MiniMaxController } from '../extension';
import { resolveWorkspacePath } from '../paths';
import { MAX_IMAGE_BYTES, prepareImage, readCrop } from '../tools/image/readImage';
import type { WebToExt } from '../ui/protocol';

// The panel shows the picture of an action that read an image: it asks for
// the picture by the address of the call, the host answers with the same
// one the model saw, the same crop and the same scale. A file goes through
// the check of the workspace, a picture outside of it, one closed by
// minimax.denyPaths or one above the limit of the tool stays unread. A
// https address is the one `understand_image` looked at: the host
// downloads it, the panel never goes to the network. A refusal comes back
// as the reason of the answer, never as a failure of the panel: the card
// keeps the text of the action.
const DOWNLOAD_TIMEOUT_MS = 15_000;

async function download(url: string): Promise<Buffer> {
  const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!response.ok) {
    throw new Error('the address answered ' + response.status);
  }
  const type = (response.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (!type.startsWith('image/')) {
    throw new Error('the address answered ' + (type || 'an unknown type') + ', not an image');
  }
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error('the address sent nothing');
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    size += value.byteLength;
    if (size > MAX_IMAGE_BYTES) {
      await reader.cancel();
      throw new Error('the image is larger than 10 MB');
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks);
}

export async function sendImagePreview(
  host: MiniMaxController,
  message: Extract<WebToExt, { type: 'preview_image' }>
): Promise<void> {
  try {
    const address = String(message.path ?? '').trim().replace(/^@/, '');
    if (address.length === 0) {
      throw new Error('the request has no path');
    }
    const scale = Math.min(4, Math.max(1, Number(message.scale ?? 1) || 1));
    let bytes: Buffer;
    if (/^https?:\/\//i.test(address)) {
      bytes = await download(address);
    } else {
      const root = host.activeSession()?.workspaceRoot ?? host.workspaceRoot();
      const full = resolveWorkspacePath(root, address);
      if ((await stat(full)).size > MAX_IMAGE_BYTES) {
        throw new Error('the image is larger than 10 MB');
      }
      bytes = await readFile(full);
    }
    const prepared = await prepareImage(bytes, readCrop(message.crop), scale);
    host.panel.post({
      type: 'image_preview',
      requestId: message.requestId,
      dataUrl: prepared.dataUrl,
      line: prepared.line
    });
  } catch (error) {
    host.panel.post({
      type: 'image_preview',
      requestId: message.requestId,
      error: error instanceof Error ? error.message : String(error)
    });
  }
}
