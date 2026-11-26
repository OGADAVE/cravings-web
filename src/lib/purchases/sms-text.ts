// GSM 03.38 basic + extension tables. Anything else forces UCS-2 (unicode), which halves the capacity of a segment.
const GSM_BASIC = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞ\u001bÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
const GSM_EXT = '^{}\\[~]|€';

export function smsSegments(message: string): { unicode: boolean; length: number; segments: number } {
  let unicode = false;
  let length = 0;
  for (const ch of message) {
    if (GSM_BASIC.includes(ch)) length += 1;
    else if (GSM_EXT.includes(ch)) length += 2;
    else { unicode = true; break; }
  }
  if (unicode) {
    length = [...message].reduce((n, ch) => n + (ch.codePointAt(0)! > 0xffff ? 2 : 1), 0);
    return { unicode, length, segments: length <= 70 ? 1 : Math.ceil(length / 67) };
  }
  return { unicode, length, segments: length <= 160 ? 1 : Math.ceil(length / 153) };
}

export const MAX_SMS_RECIPIENTS = 100; // one provider request per campaign
