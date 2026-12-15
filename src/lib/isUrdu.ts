export function isUrdu(text: string): boolean {
  if (!text) return false;
  return /[\u0600-\u06FF]/.test(text);
}

/** Returns true if the first strong bidi character in the string is RTL. */
export function isRtlFirst(text: string): boolean {
  if (!text) return false;
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    // Arabic, Hebrew, Thaana, etc. (broad RTL ranges)
    if ((cp >= 0x0590 && cp <= 0x08FF) || (cp >= 0xFB1D && cp <= 0xFDFF) || (cp >= 0xFE70 && cp <= 0xFEFF)) {
      return true;
    }
    // Basic Latin letters / Latin Extended
    if ((cp >= 0x0041 && cp <= 0x007A) || (cp >= 0x00C0 && cp <= 0x024F)) {
      return false;
    }
  }
  return false;
}
