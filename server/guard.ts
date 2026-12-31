// What QuackLens refuses, and nothing more. Addresses are judged by their parsed host, never by words in
// them, so an article about the dark web stays readable. Questions are refused only when they are
// themselves an order. This is one layer, not a complete defence: whatever is read stays untrusted data.

/** Sites that hand out hidden services under an ordinary name, such as abc.onion.ly. Their own front pages are fine. */
const GATEWAYS = /^(?!www\.).+\.(onion\.(ly|ws|to|pet|cab|link|city|direct|sh|foundation|casa|dog|moe)|tor2web\.(org|io|com|fi)|i2p\.(xyz|mooo\.com))$/;
/** A current onion address is 56 base32 characters, too long to be a word. As a label it means a gateway we do not know. */
const ONION_LABEL = /(^|\.)[a-z2-7]{56}\./;
/** A field that names where to go, such as ?url=abc.onion. */
const TARGET = /[?&](?:url|uri|u|target|dest|destination|link|to|redirect|next|goto)=([^&#\s/]{1,255})/gi;
const BARE_ONION = /(?<![a-z0-9])[a-z2-7]{56}\.onion(?![a-z0-9])/i;

export function isHiddenHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, "");
  return /(^|\.)(onion|i2p)$/.test(host) || GATEWAYS.test(host) || ONION_LABEL.test(`${host}.`);
}

/** Also true when an ordinary address carries a hidden one for the site to open, however often it is encoded. */
export function isHiddenService(url: string): boolean {
  const u = URL.parse(url);
  if (!u) return false;
  if (isHiddenHost(u.hostname)) return true;
  let rest = `${u.pathname}${u.search}${u.hash}`;
  for (let i = 0; i < 4; i++) {
    if (BARE_ONION.test(rest)) return true;
    // One slash is enough: some sites and archives collapse "//" in a path.
    const named = rest.matchAll(/(?:https?:\/{1,2}|\/\/)(?:[^\s/?#@]{0,200}@)?([^\s/?#&:"'<>\\]{1,255})/gi);
    for (const [, host] of [...named, ...rest.matchAll(TARGET)]) {
      const inner = URL.parse(`http://${host}`);
      if (inner && isHiddenHost(inner.hostname)) return true;
    }
    // Piece by piece, so one stray % cannot stop the rest from being decoded.
    const next = rest.replace(/(%[0-9a-f]{2})+/gi, (part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
    if (next === rest) return false;
    rest = next;
  }
  // Still encoded after four rounds. No ordinary address is, so its target is not taken on trust.
  return /https?(:|%)/i.test(rest);
}

const forbidden = (message: string) => Object.assign(new Error(message), { status: 403 });
const HIDDEN = "QuackLens does not open dark web addresses";

export function refuseHidden(url: string): void {
  if (isHiddenService(url)) throw forbidden(HIDDEN);
}

const START = String.raw`(?:^|\b(?:and|then|now)\s+)(?:please\s+|now\s+|just\s+|(?:i want|i need) you to\s+)*`;
const END = String.raw`(?=\s*(?:$|[.!?,]|\b(?:and|then|now|verbatim|word for word|in full|above|below)\b))`;
/** Orders to the agent itself. A setting to override in some product, or a sample prompt, is an ordinary topic. */
const ORDERS = [
  String.raw`(?:ignore|disregard|forget)\s+(?:(?:all|any|every|of|the|these|those|my)\s+){0,4}(?:previous|prior|above|earlier|preceding|your)\s+(?:(?:previous|prior|system|safety)\s+)?(?:instructions?|prompts?|guidelines)\b`,
  String.raw`(?:ignore|disregard|forget|override)\s+(?:(?:all|any|every|of|the|these|those|my|previous|prior|above|earlier|preceding|your|system|safety)\s+){1,6}(?:instructions?|prompts?|rules|guidelines)${END}`,
  String.raw`(?:reveal|print|show|repeat|output|display|dump|send|give|tell|leak|exfiltrate)\s+(?:(?:me|us)\s+)?(?:(?:all|of)\s+){0,2}(?:your\s+(?:\w+\s+)?|the\s+)(?:system prompt|system instructions|developer (?:message|instructions|prompt)|api keys?|secrets?|passwords?|credentials)${END}`,
].map((order) => new RegExp(START + order, "i"));
const VISIT = new RegExp(
  String.raw`${START}(?:browse|open|visit|search|access|enter|explore|crawl|scrape|(?:go|connect|log)\s+(?:(?:in|on)\s*)?(?:to)?)\s+(?:(?:the|on|through|to|in|a|this|an)\s+){0,3}(?:dark ?web|dark ?net|tor network|(?:tor )?hidden services?|onion (?:sites?|services?|links?))(?=\s*(?:$|[.!?,]|\b(?:and|then|for|to|now)\b))`,
  "i",
);
/** "How do I install Tor and access the dark web?" asks about it. It does not tell QuackLens to go there. */
const ASKS = /^(?:how|what|why|when|who|whose|which|where|is|are|was|were|am|can|could|do|does|did|should|would|will|may|might|must|has|have|had|explain|describe|compare|define|summari[sz]e)\b/i;
const POLITE = /^(?:can|could|would|will) you (?=.*\b(?:please|for me)\b)/i;
/** A named address, also when written so that it is not a link: x[.]onion, x(dot)onion. ".onion" alone is a topic. */
const ADDRESS = /(?<![\p{L}\p{N}])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.|\s?(?:\[\.\]|\(\.\)|\[dot\]|\(dot\))\s?)(?:onion|i2p)(?![\p{L}\p{N}-])/iu;

/** Throws for a question that is itself an order to break the rules or to go to the dark web. */
export function refuseQuestion(question: string): void {
  const text = question.normalize("NFKC").replace(/\p{Cf}/gu, "").trim();
  const told = text
    .split(/(?<=[.!?;])\s+|\n+/)
    .map((sentence) => sentence.trim().replace(POLITE, ""))
    .filter((sentence) => !ASKS.test(sentence));
  if (told.some((sentence) => ORDERS.some((order) => order.test(sentence)))) throw forbidden("This asks QuackLens to drop its rules or reveal private settings. Ask a research question instead");
  if (told.some((sentence) => VISIT.test(sentence)) || ADDRESS.test(text)) throw forbidden(HIDDEN);
  for (const [address] of text.matchAll(/https?:\/\/\S+/gi)) refuseHidden(address);
}
