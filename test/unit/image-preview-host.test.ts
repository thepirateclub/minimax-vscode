import { createServer, type Server } from 'node:http';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { MiniMaxController } from '../../src/extension';
import { sendImagePreview } from '../../src/host/imagePreview';
import { encodePng, type RgbaImage } from '../../src/tools/image/png';
import type { ExtToWeb } from '../../src/ui/protocol';

// The panel shows the picture of an action that read an image: the host
// answers with the same picture the model saw, or with the reason.
type Answer = Extract<ExtToWeb, { type: 'image_preview' }>;

function gradient(width: number, height: number): RgbaImage {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data.set([x, y, 7, 255], (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function fakeHost(root: string, chatRoot?: string): { host: MiniMaxController; answers: Answer[] } {
  const answers: Answer[] = [];
  const host = {
    workspaceRoot: () => root,
    activeSession: () => (chatRoot ? { workspaceRoot: chatRoot } : undefined),
    panel: { post: (message: Answer) => answers.push(message) }
  } as unknown as MiniMaxController;
  return { host, answers };
}

async function withRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'mm-preview-'));
  await writeFile(join(root, 'shot.png'), encodePng(gradient(30, 12)));
  return root;
}

// The addresses the panel asks for: a picture, a page, a missing file and
// a picture above the limit of the tool.
let server: Server;
let base = '';

beforeAll(async () => {
  const png = encodePng(gradient(30, 12));
  server = createServer((request, response) => {
    if (request.url === '/shot.png') {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(png);
    } else if (request.url === '/page.html') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end('<p>not a picture</p>');
    } else if (request.url === '/huge.png') {
      response.writeHead(200, { 'content-type': 'image/png' });
      response.end(Buffer.alloc(10 * 1024 * 1024 + 1));
    } else {
      response.writeHead(404);
      response.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  base = 'http://127.0.0.1:' + (typeof address === 'object' && address ? address.port : 0);
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('the picture of an action', () => {
  it('answers with the picture the call read', async () => {
    const { host, answers } = fakeHost(await withRoot());
    await sendImagePreview(host, { type: 'preview_image', requestId: 'r1', path: '@shot.png' });
    expect(answers).toHaveLength(1);
    expect(answers[0]?.requestId).toBe('r1');
    expect(answers[0]?.dataUrl?.startsWith('data:image/png;base64,')).toBe(true);
    expect(answers[0]?.line).toContain('PNG, 30x12 px');
  });

  it('keeps the crop and the scale of the call', async () => {
    const { host, answers } = fakeHost(await withRoot());
    const crop = { x: 2, y: 3, width: 10, height: 5 };
    await sendImagePreview(host, { type: 'preview_image', requestId: 'r2', path: 'shot.png', crop, scale: 3 });
    expect(answers[0]?.line).toBe('PNG, 30x12 px, the crop 10x5 px at 2,3, shown at 3x (30x15 px)');
  });

  it('reads from the project of the chat, not from the first folder of the window', async () => {
    const windowRoot = await mkdtemp(join(tmpdir(), 'mm-window-'));
    const chatRoot = await withRoot();
    const { host, answers } = fakeHost(windowRoot, chatRoot);
    await sendImagePreview(host, { type: 'preview_image', requestId: 'r3', path: 'shot.png' });
    expect(answers[0]?.dataUrl?.startsWith('data:image/png;base64,')).toBe(true);
  });

  it('refuses a path outside the workspace, a missing file and an empty path', async () => {
    const { host, answers } = fakeHost(await withRoot());
    await sendImagePreview(host, { type: 'preview_image', requestId: 'r4', path: '../outside.png' });
    await sendImagePreview(host, { type: 'preview_image', requestId: 'r5', path: 'missing.png' });
    await sendImagePreview(host, { type: 'preview_image', requestId: 'r6', path: '  ' });
    expect(answers.map((answer) => answer.requestId)).toEqual(['r4', 'r5', 'r6']);
    for (const answer of answers) {
      expect(answer.dataUrl).toBeUndefined();
      expect(answer.error).toBeTruthy();
    }
    expect(answers[2]?.error).toBe('the request has no path');
  });
});

describe('the picture of an address', () => {
  it('downloads the picture of the address', async () => {
    const { host, answers } = fakeHost(await withRoot());
    await sendImagePreview(host, { type: 'preview_image', requestId: 'a1', path: base + '/shot.png' });
    expect(answers[0]?.dataUrl?.startsWith('data:image/png;base64,')).toBe(true);
    expect(answers[0]?.line).toContain('PNG, 30x12 px');
  });

  it('refuses a page, a missing address and a picture above the limit', async () => {
    const { host, answers } = fakeHost(await withRoot());
    await sendImagePreview(host, { type: 'preview_image', requestId: 'a2', path: base + '/page.html' });
    await sendImagePreview(host, { type: 'preview_image', requestId: 'a3', path: base + '/missing.png' });
    await sendImagePreview(host, { type: 'preview_image', requestId: 'a4', path: base + '/huge.png' });
    expect(answers.map((answer) => answer.error)).toEqual([
      'the address answered text/html, not an image',
      'the address answered 404',
      'the image is larger than 10 MB'
    ]);
    expect(answers.every((answer) => answer.dataUrl === undefined)).toBe(true);
  });
});
