/** Browsers look for a `<meta>` with the encoding this far. */
const SNIFFED_BYTES = 1_024;

const BYTE_ORDER_MARKS: [encoding: string, bytes: number[]][] = [
  ['utf-8', [0xef, 0xbb, 0xbf]],
  ['utf-16le', [0xff, 0xfe]],
  ['utf-16be', [0xfe, 0xff]],
];

/** The text of a page, in the encoding it says it has. Never throws. */
export function decodeBody(body: Buffer, contentType: string): string {
  const markedEncoding = BYTE_ORDER_MARKS.find(([, markBytes]) =>
    markBytes.every((markByte, byteIndex) => body[byteIndex] === markByte),
  )?.[0];

  const pageStart = body.subarray(0, SNIFFED_BYTES).toString('latin1');

  const declaredEncodings = [
    markedEncoding,
    /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1],
    // If it were UTF-16, this couldn't be read. Browsers take UTF-8 instead too.
    /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(pageStart)?.[1]?.replace(/^utf-?16.*/i, 'utf-8'),
  ];

  for (const declaredEncoding of declaredEncodings) {
    if (declaredEncoding && isKnownEncoding(declaredEncoding)) {
      return new TextDecoder(declaredEncoding).decode(body);
    }
  }

  // Nobody said. Text in an old encoding is hardly ever valid UTF-8 by chance,
  // unless it was cut in the middle of a character.
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body, { stream: true });
  } catch {
    return new TextDecoder('windows-1252').decode(body);
  }
}

function isKnownEncoding(encodingName: string): boolean {
  try {
    new TextDecoder(encodingName);

    return true;
  } catch {
    return false;
  }
}
