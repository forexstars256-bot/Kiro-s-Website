
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

const PORT = Number(process.env.KIRO_PORT || 4000);
const TOKEN = process.env.KIRO_API_TOKEN || '';
const MAX_FILE_SIZE = 20 * 1024 * 1024;

export type KiroUpload = {
  video: Buffer;
  filename: string;
  mimetype: string;
};

type KiroOptions = {
  online: () => boolean;
  processVideo: (upload: KiroUpload) => Promise<void>;
};

function authorized(req: IncomingMessage): boolean {
  const header = req.headers.authorization || '';
  const match = /^Bearer (.+)$/i.exec(header);

  if (!TOKEN || !match) return false;

  const a = Buffer.from(match[1]);
  const b = Buffer.from(TOKEN);

  return a.length === b.length && timingSafeEqual(a, b);
}

function reply(
  res: ServerResponse,
  status: number,
  data: object
) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  });

  res.end(JSON.stringify(data));
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const part of req) {
    const chunk = Buffer.from(part);
    size += chunk.length;

    if (size > MAX_FILE_SIZE) {
      throw new Error('VIDEO_TOO_LARGE');
    }

    chunks.push(chunk);
  }

  return Buffer.concat(chunks);
}

export function startKiroApi(options: KiroOptions) {
  const server = createServer(async (req, res) => {
    if (req.method === 'GET' && req.url === '/api/status') {
      return reply(res, 200, {
        ok: true,
        online: options.online()
      });
    }

    if (req.method !== 'POST' || req.url !== '/api/upload') {
      return reply(res, 404, { ok: false, error: 'NOT_FOUND' });
    }

    if (!authorized(req)) {
      return reply(res, 401, { ok: false, error: 'UNAUTHORIZED' });
    }

    if (!options.online()) {
      return reply(res, 503, { ok: false, error: 'BOT_OFFLINE' });
    }

    const type = req.headers['content-type'] || '';

    if (!type.startsWith('application/octet-stream')) {
      return reply(res, 415, { ok: false, error: 'INVALID_CONTENT_TYPE' });
    }

    try {
      const video = await readBody(req);

      if (!video.length) {
        return reply(res, 400, { ok: false, error: 'EMPTY_VIDEO' });
      }

      await options.processVideo({
        video,
        filename: 'upload.mp4',
        mimetype: 'video/mp4'
      });

      return reply(res, 200, {
        ok: true,
        status: 'sent'
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : '';

      return reply(
        res,
        message === 'VIDEO_TOO_LARGE' ? 413 : 500,
        {
          ok: false,
          error: message === 'VIDEO_TOO_LARGE'
            ? 'VIDEO_TOO_LARGE'
            : 'PROCESS_FAILED'
        }
      );
    }
  });

  server.listen(PORT, '127.0.0.1');

  return server;
}
