import type { APIRoute } from 'astro';

const NO_CACHE_HEADERS: Record<string, string> = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0',
  'CDN-Cache-Control': 'no-store',
  'Cloudflare-CDN-Cache-Control': 'no-store',
};

interface ByteRange {
  start: number;
  end: number;
}

function parseRangeHeader(rangeHeader: string, totalSize: number): ByteRange | null {
  if (totalSize <= 0 || !rangeHeader.startsWith('bytes=')) {
    return null;
  }

  const rangeSpec = rangeHeader.slice('bytes='.length).trim();
  // Reject multi-range specifications or malformed syntax
  if (!rangeSpec || rangeSpec.includes(',')) {
    return null;
  }

  const dashIndex = rangeSpec.indexOf('-');
  if (dashIndex === -1) {
    return null;
  }

  const startStr = rangeSpec.slice(0, dashIndex).trim();
  const endStr = rangeSpec.slice(dashIndex + 1).trim();

  if (startStr === '' && endStr === '') {
    return null;
  }

  // Suffix byte-range-spec: bytes=-N (last N bytes)
  if (startStr === '') {
    if (!/^\d+$/.test(endStr)) {
      return null;
    }
    const suffixLength = Number(endStr);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return null;
    }
    const length = Math.min(suffixLength, totalSize);
    return {
      start: totalSize - length,
      end: totalSize - 1,
    };
  }

  if (!/^\d+$/.test(startStr)) {
    return null;
  }

  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) {
    return null;
  }

  // Open-ended range: bytes=N-
  if (endStr === '') {
    return {
      start,
      end: totalSize - 1,
    };
  }

  if (!/^\d+$/.test(endStr)) {
    return null;
  }

  const requestedEnd = Number(endStr);
  if (!Number.isSafeInteger(requestedEnd) || requestedEnd < start) {
    return null;
  }

  return {
    start,
    end: Math.min(requestedEnd, totalSize - 1),
  };
}

export const GET: APIRoute = async (context) => {
  const bucket = context.locals.runtime.env.VIDEO_BUCKET;
  const rangeHeader = context.request.headers.get('range');

  if (!rangeHeader) {
    const object = await bucket.get('video.mp4');

    if (!object) {
      return new Response('Video not found', {
        status: 404,
        headers: {
          ...NO_CACHE_HEADERS,
          'Content-Type': 'text/plain; charset=utf-8',
        },
      });
    }

    return new Response(object.body as unknown as ReadableStream, {
      status: 200,
      headers: {
        ...NO_CACHE_HEADERS,
        'Content-Type': 'video/mp4',
        'Accept-Ranges': 'bytes',
        'Content-Length': String(object.size),
      },
    });
  }

  const headObject = await bucket.head('video.mp4');

  if (!headObject) {
    return new Response('Video not found', {
      status: 404,
      headers: {
        ...NO_CACHE_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
      },
    });
  }

  const totalSize = headObject.size;
  const parsedRange = parseRangeHeader(rangeHeader, totalSize);

  if (!parsedRange) {
    return new Response('Range Not Satisfiable', {
      status: 416,
      headers: {
        ...NO_CACHE_HEADERS,
        'Accept-Ranges': 'bytes',
        'Content-Range': `bytes */${totalSize}`,
      },
    });
  }

  const { start, end } = parsedRange;
  const contentLength = end - start + 1;

  const partialObject = await bucket.get('video.mp4', {
    range: {
      offset: start,
      length: contentLength,
    },
  });

  if (!partialObject || !('body' in partialObject)) {
    return new Response('Video not found', {
      status: 404,
      headers: {
        ...NO_CACHE_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
      },
    });
  }

  return new Response(partialObject.body as unknown as ReadableStream, {
    status: 206,
    headers: {
      ...NO_CACHE_HEADERS,
      'Content-Type': 'video/mp4',
      'Accept-Ranges': 'bytes',
      'Content-Range': `bytes ${start}-${end}/${totalSize}`,
      'Content-Length': String(contentLength),
    },
  });
};
