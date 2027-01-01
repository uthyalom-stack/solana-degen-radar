export interface PnlCardImageData {
  cardId: string;
  tradeType: "PAPER" | "LIVE";
  symbol?: string;
  name?: string;
  mint?: string;
  imageDataUrl?: string;
  investedUsd: number;
  realizedPnlUsd: number;
  unrealizedPnlUsd?: number;
  totalPnlUsd?: number;
  positionStatus?: "open" | "closed";
  currentPriceUsd?: number;
  currentValueUsd?: number;
  marketCapUsd?: number;
  currentObservedAt?: string;
  roiPct: number;
  buyPriceUsd?: number;
  sellPriceUsd?: number;
  quantity?: number;
  openedAt?: string;
  closedAt?: string;
  durationSeconds?: number;
  verificationUrl?: string;
  txSignature?: string;
}

const xml = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;",
}[character]!));
const usd = (value?: number) => Number.isFinite(Number(value))
  ? new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 8 }).format(Number(value))
  : "—";
const tokenPrice = (value?: number | null) => value == null || !Number.isFinite(Number(value)) ? "—" : "$" + Number(value).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 12 });
const date = (value?: string) => value && Number.isFinite(Date.parse(value))
  ? new Date(value).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" })
  : "—";
const duration = (seconds?: number) => {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return days ? days + "d " + hours + "h" : hours ? hours + "h " + minutes + "m" : minutes + "m";
};

/** Create a shareable 1200×675 PnL image with explicit entry/exit provenance. */
export function buildPnlCardSvg(card: PnlCardImageData): string {
  const isOpen = card.positionStatus === "open";
  const totalPnl = Number(card.totalPnlUsd ?? (Number(card.realizedPnlUsd || 0) + Number(card.unrealizedPnlUsd || 0)));
  const positive = totalPnl >= 0;
  const accent = positive ? "#62f2b0" : "#ff7d8b";
  const symbol = xml(card.symbol || card.name || "TOKEN");
  const name = xml(card.name || card.symbol || "Solana token");
  const mint = xml(card.mint || "Mint not recorded");
  const verification = xml(card.verificationUrl || "PRIVATE CARD · PUBLIC LINK DISABLED");
  const signature = xml(card.txSignature ? card.txSignature.slice(0, 12) + "…" + card.txSignature.slice(-8) : "Not applicable to paper simulation");
  const roi = (positive ? "+" : "") + Number(card.roiPct || 0).toFixed(2) + "%";
  const pnlLabel = (positive ? "+" : "−") + usd(Math.abs(totalPnl));
  const quantity = Number(card.quantity || 0).toLocaleString("en-US", { maximumFractionDigits: 4 });
  const priceLabel = isOpen ? "CURRENT PRICE" : "EXIT PRICE";
  const priceValue = isOpen ? (card.currentPriceUsd ?? card.sellPriceUsd) : card.sellPriceUsd;
  const valueLabel = isOpen ? "CURRENT VALUE" : "HOLD TIME";
  const valueText = isOpen ? usd(card.currentValueUsd) : duration(card.durationSeconds);
  const quantityLabel = isOpen ? "REMAINING QUANTITY" : "TOKEN QUANTITY";
  const timeLabel = isOpen ? "AS OF" : "EXIT";
  const timeValue = isOpen ? date(card.currentObservedAt) : date(card.closedAt);
  const pnlHeading = isOpen ? "TOTAL PNL · OPEN POSITION" : "REALIZED PNL · CLOSED TRADE";
  return [
    '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="675" viewBox="0 0 1200 675">',
    '<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#08111e"/><stop offset=".55" stop-color="#101d2d"/><stop offset="1" stop-color="#17233b"/></linearGradient><linearGradient id="shine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#62f2b0" stop-opacity=".05"/><stop offset="1" stop-color="#6e8cff" stop-opacity=".18"/></linearGradient><filter id="glow"><feGaussianBlur stdDeviation="22"/></filter></defs>',
    '<rect width="1200" height="675" rx="34" fill="url(#bg)"/><circle cx="1070" cy="85" r="190" fill="#4f74ff" opacity=".12" filter="url(#glow)"/><circle cx="110" cy="620" r="180" fill="#36d89a" opacity=".08" filter="url(#glow)"/>',
    '<rect x="30" y="30" width="1140" height="615" rx="26" fill="none" stroke="#ffffff" stroke-opacity=".12"/><path d="M30 175 H1170" stroke="#ffffff" stroke-opacity=".10"/>',
    '<text x="70" y="88" fill="#a8bad0" font-family="Arial,sans-serif" font-size="21" font-weight="700" letter-spacing="4">SOLANA DEGEN RADAR</text>',
    '<text x="70" y="126" fill="#ffffff" font-family="Arial,sans-serif" font-size="18">' + (isOpen ? "OPEN POSITION" : "CLOSED TRADE") + ' · ' + (card.tradeType === "PAPER" ? "SIMULATED" : "WALLET RECORD") + '</text>',
    '<rect x="925" y="64" width="190" height="46" rx="23" fill="url(#shine)" stroke="#ffffff" stroke-opacity=".18"/><text x="1020" y="94" fill="#dce7f5" text-anchor="middle" font-family="Arial,sans-serif" font-size="17" font-weight="700">' + (isOpen ? "OPEN POSITION" : "CLOSED TRADE") + '</text>',
    '<circle cx="103" cy="232" r="42" fill="#24364c" stroke="#ffffff" stroke-opacity=".25"/>',
    (card.imageDataUrl && /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(card.imageDataUrl)
      ? '<clipPath id="tokenClip"><circle cx="103" cy="232" r="39"/></clipPath><image href="' + xml(card.imageDataUrl) + '" x="64" y="193" width="78" height="78" preserveAspectRatio="xMidYMid slice" clip-path="url(#tokenClip)"/>'
      : '<text x="103" y="242" fill="#ffffff" text-anchor="middle" font-family="Arial,sans-serif" font-size="28" font-weight="800">' + xml((card.symbol || card.name || "T").slice(0, 2).toUpperCase()) + '</text>'),
    '<text x="165" y="230" fill="#ffffff" font-family="Arial,sans-serif" font-size="42" font-weight="800">
    '<text x="70" y="318" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">' + xml(pnlHeading) + '</text>',
    '<text x="70" y="382" fill="' + accent + '" font-family="Arial,sans-serif" font-size="68" font-weight="800" letter-spacing="-3">' + xml(pnlLabel) + '</text>',
    '<rect x="72" y="415" width="190" height="44" rx="24" fill="' + accent + '" fill-opacity=".13" stroke="' + accent + '" stroke-opacity=".45"/><text x="167" y="444" fill="' + accent + '" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" font-weight="700">' + xml(roi) + ' ROI</text>',
    '<text x="70" y="500" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16">MINT</text><text x="70" y="528" fill="#dce7f5" font-family="monospace" font-size="16">' + (mint.length > 48 ? mint.slice(0, 48) + "…" : mint) + '</text>',
    '<rect x="660" y="205" width="450" height="390" rx="20" fill="#ffffff" fill-opacity=".045" stroke="#ffffff" stroke-opacity=".12"/><text x="700" y="250" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">POSITION BREAKDOWN</text>',
    '<text x="700" y="294" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">ENTRY PRICE</text><text x="1065" y="294" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(card.buyPriceUsd)) + '</text>',
    '<text x="700" y="340" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + priceLabel + '</text><text x="1065" y="340" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(priceValue)) + '</text>',
    '<text x="700" y="386" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">CAPITAL DEPLOYED</text><text x="1065" y="386" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(usd(card.investedUsd)) + '</text>',
    '<text x="700" y="432" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + valueLabel + '</text><text x="1065" y="432" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(valueText) + '</text>',
    '<text x="700" y="478" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + quantityLabel + '</text><text x="1065" y="478" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(quantity) + '</text>',
    '<text x="700" y="494" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">MARKET CAP</text><text x="1065" y="494" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(card.marketCapUsd == null ? "—" : usd(card.marketCapUsd)) + '</text>',
    '<text x="700" y="534" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">REALIZED PNL</text><text x="1065" y="534" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(usd(card.realizedPnlUsd)) + '</text>',
    '<text x="700" y="574" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">UNREALIZED PNL</text><text x="1065" y="574" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(usd(card.unrealizedPnlUsd)) + '</text>',
    '<path d="M70 575 H1130" stroke="#ffffff" stroke-opacity=".12"/><text x="70" y="610" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="15">ENTRY ' + xml(date(card.openedAt)) + ' · ' + timeLabel + ' ' + xml(timeValue) + '</text>',
    '<text x="1130" y="610" fill="#8fa5bf" text-anchor="end" font-family="Arial,sans-serif" font-size="15">' + signature + '</text>',
    '<text x="70" y="635" fill="#647a94" font-family="Arial,sans-serif" font-size="12">' + xml(card.cardId) + ' · ' + verification + '</text>',
    '</svg>',
  ].join("\n");
}
 + symbol + '</text>',
    '<text x="70" y="266" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="20">' + name + '</text>',
    '<text x="70" y="318" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">' + xml(pnlHeading) + '</text>',
    '<text x="70" y="382" fill="' + accent + '" font-family="Arial,sans-serif" font-size="68" font-weight="800" letter-spacing="-3">' + xml(pnlLabel) + '</text>',
    '<rect x="72" y="415" width="190" height="44" rx="24" fill="' + accent + '" fill-opacity=".13" stroke="' + accent + '" stroke-opacity=".45"/><text x="167" y="444" fill="' + accent + '" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" font-weight="700">' + xml(roi) + ' ROI</text>',
    '<text x="70" y="500" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16">MINT</text><text x="70" y="528" fill="#dce7f5" font-family="monospace" font-size="16">' + (mint.length > 48 ? mint.slice(0, 48) + "…" : mint) + '</text>',
    '<rect x="660" y="205" width="450" height="345" rx="20" fill="#ffffff" fill-opacity=".045" stroke="#ffffff" stroke-opacity=".12"/><text x="700" y="250" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">POSITION BREAKDOWN</text>',
    '<text x="700" y="294" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">ENTRY PRICE</text><text x="1065" y="294" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(card.buyPriceUsd)) + '</text>',
    '<text x="700" y="340" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + priceLabel + '</text><text x="1065" y="340" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(priceValue)) + '</text>',
    '<text x="700" y="386" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">CAPITAL DEPLOYED</text><text x="1065" y="386" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(usd(card.investedUsd)) + '</text>',
    '<text x="700" y="432" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + valueLabel + '</text><text x="1065" y="432" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(valueText) + '</text>',
    '<text x="700" y="478" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + quantityLabel + '</text><text x="1065" y="478" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(quantity) + '</text>',
    '<text x="700" y="524" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">MARKET CAP</text><text x="1065" y="524" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(card.marketCapUsd == null ? "—" : usd(card.marketCapUsd)) + '</text>',
    '<path d="M70 575 H1130" stroke="#ffffff" stroke-opacity=".12"/><text x="70" y="610" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="15">ENTRY ' + xml(date(card.openedAt)) + ' · ' + timeLabel + ' ' + xml(timeValue) + '</text>',
    '<text x="1130" y="610" fill="#8fa5bf" text-anchor="end" font-family="Arial,sans-serif" font-size="15">' + signature + '</text>',
    '<text x="70" y="635" fill="#647a94" font-family="Arial,sans-serif" font-size="12">' + xml(card.cardId) + ' · ' + verification + '</text>',
    '</svg>',
  ].join("\n");
}
 + symbol + '</text>',
    '<text x="70" y="266" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="20">' + name + '</text>',
    '<text x="70" y="318" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">' + xml(pnlHeading) + '</text>',
    '<text x="70" y="382" fill="' + accent + '" font-family="Arial,sans-serif" font-size="68" font-weight="800" letter-spacing="-3">' + xml(pnlLabel) + '</text>',
    '<rect x="72" y="415" width="190" height="44" rx="24" fill="' + accent + '" fill-opacity=".13" stroke="' + accent + '" stroke-opacity=".45"/><text x="167" y="444" fill="' + accent + '" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" font-weight="700">' + xml(roi) + ' ROI</text>',
    '<text x="70" y="500" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16">MINT</text><text x="70" y="528" fill="#dce7f5" font-family="monospace" font-size="16">' + (mint.length > 48 ? mint.slice(0, 48) + "…" : mint) + '</text>',
    '<rect x="660" y="205" width="450" height="345" rx="20" fill="#ffffff" fill-opacity=".045" stroke="#ffffff" stroke-opacity=".12"/><text x="700" y="250" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">POSITION BREAKDOWN</text>',
    '<text x="700" y="294" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">ENTRY PRICE</text><text x="1065" y="294" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(card.buyPriceUsd)) + '</text>',
    '<text x="700" y="340" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + priceLabel + '</text><text x="1065" y="340" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(priceValue)) + '</text>',
    '<text x="700" y="386" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">CAPITAL DEPLOYED</text><text x="1065" y="386" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(usd(card.investedUsd)) + '</text>',
    '<text x="700" y="432" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + valueLabel + '</text><text x="1065" y="432" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(valueText) + '</text>',
    '<text x="700" y="478" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + quantityLabel + '</text><text x="1065" y="478" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(quantity) + '</text>',
    '<text x="700" y="524" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">MARKET CAP</text><text x="1065" y="524" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(card.marketCapUsd == null ? "—" : usd(card.marketCapUsd)) + '</text>',
    '<path d="M70 575 H1130" stroke="#ffffff" stroke-opacity=".12"/><text x="70" y="610" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="15">ENTRY ' + xml(date(card.openedAt)) + ' · ' + timeLabel + ' ' + xml(timeValue) + '</text>',
    '<text x="1130" y="610" fill="#8fa5bf" text-anchor="end" font-family="Arial,sans-serif" font-size="15">' + signature + '</text>',
    '<text x="70" y="635" fill="#647a94" font-family="Arial,sans-serif" font-size="12">' + xml(card.cardId) + ' · ' + verification + '</text>',
    '</svg>',
  ].join("\n");
}
 + symbol + '</text>',
    '<text x="70" y="266" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="20">' + name + '</text>',
    '<text x="70" y="318" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">' + xml(pnlHeading) + '</text>',
    '<text x="70" y="382" fill="' + accent + '" font-family="Arial,sans-serif" font-size="68" font-weight="800" letter-spacing="-3">' + xml(pnlLabel) + '</text>',
    '<rect x="72" y="415" width="190" height="44" rx="24" fill="' + accent + '" fill-opacity=".13" stroke="' + accent + '" stroke-opacity=".45"/><text x="167" y="444" fill="' + accent + '" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" font-weight="700">' + xml(roi) + ' ROI</text>',
    '<text x="70" y="500" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16">MINT</text><text x="70" y="528" fill="#dce7f5" font-family="monospace" font-size="16">' + (mint.length > 48 ? mint.slice(0, 48) + "…" : mint) + '</text>',
    '<rect x="660" y="205" width="450" height="345" rx="20" fill="#ffffff" fill-opacity=".045" stroke="#ffffff" stroke-opacity=".12"/><text x="700" y="250" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">POSITION BREAKDOWN</text>',
    '<text x="700" y="294" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">ENTRY PRICE</text><text x="1065" y="294" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(card.buyPriceUsd)) + '</text>',
    '<text x="700" y="340" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + priceLabel + '</text><text x="1065" y="340" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(priceValue)) + '</text>',
    '<text x="700" y="386" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">CAPITAL DEPLOYED</text><text x="1065" y="386" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(usd(card.investedUsd)) + '</text>',
    '<text x="700" y="432" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + valueLabel + '</text><text x="1065" y="432" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(valueText) + '</text>',
    '<text x="700" y="478" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + quantityLabel + '</text><text x="1065" y="478" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(quantity) + '</text>',
    '<text x="700" y="524" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">MARKET CAP</text><text x="1065" y="524" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(card.marketCapUsd == null ? "—" : usd(card.marketCapUsd)) + '</text>',
    '<path d="M70 575 H1130" stroke="#ffffff" stroke-opacity=".12"/><text x="70" y="610" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="15">ENTRY ' + xml(date(card.openedAt)) + ' · ' + timeLabel + ' ' + xml(timeValue) + '</text>',
    '<text x="1130" y="610" fill="#8fa5bf" text-anchor="end" font-family="Arial,sans-serif" font-size="15">' + signature + '</text>',
    '<text x="70" y="635" fill="#647a94" font-family="Arial,sans-serif" font-size="12">' + xml(card.cardId) + ' · ' + verification + '</text>',
    '</svg>',
  ].join("\n");
}
 + symbol + '</text>',
    '<text x="70" y="266" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="20">' + name + '</text>',
    '<text x="70" y="318" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">' + xml(pnlHeading) + '</text>',
    '<text x="70" y="382" fill="' + accent + '" font-family="Arial,sans-serif" font-size="68" font-weight="800" letter-spacing="-3">' + xml(pnlLabel) + '</text>',
    '<rect x="72" y="415" width="190" height="44" rx="24" fill="' + accent + '" fill-opacity=".13" stroke="' + accent + '" stroke-opacity=".45"/><text x="167" y="444" fill="' + accent + '" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" font-weight="700">' + xml(roi) + ' ROI</text>',
    '<text x="70" y="500" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16">MINT</text><text x="70" y="528" fill="#dce7f5" font-family="monospace" font-size="16">' + (mint.length > 48 ? mint.slice(0, 48) + "…" : mint) + '</text>',
    '<rect x="660" y="205" width="450" height="345" rx="20" fill="#ffffff" fill-opacity=".045" stroke="#ffffff" stroke-opacity=".12"/><text x="700" y="250" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">POSITION BREAKDOWN</text>',
    '<text x="700" y="294" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">ENTRY PRICE</text><text x="1065" y="294" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(card.buyPriceUsd)) + '</text>',
    '<text x="700" y="340" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + priceLabel + '</text><text x="1065" y="340" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(priceValue)) + '</text>',
    '<text x="700" y="386" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">CAPITAL DEPLOYED</text><text x="1065" y="386" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(usd(card.investedUsd)) + '</text>',
    '<text x="700" y="432" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + valueLabel + '</text><text x="1065" y="432" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(valueText) + '</text>',
    '<text x="700" y="478" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + quantityLabel + '</text><text x="1065" y="478" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(quantity) + '</text>',
    '<text x="700" y="524" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">MARKET CAP</text><text x="1065" y="524" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(card.marketCapUsd == null ? "—" : usd(card.marketCapUsd)) + '</text>',
    '<path d="M70 575 H1130" stroke="#ffffff" stroke-opacity=".12"/><text x="70" y="610" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="15">ENTRY ' + xml(date(card.openedAt)) + ' · ' + timeLabel + ' ' + xml(timeValue) + '</text>',
    '<text x="1130" y="610" fill="#8fa5bf" text-anchor="end" font-family="Arial,sans-serif" font-size="15">' + signature + '</text>',
    '<text x="70" y="635" fill="#647a94" font-family="Arial,sans-serif" font-size="12">' + xml(card.cardId) + ' · ' + verification + '</text>',
    '</svg>',
  ].join("\n");
}
 + symbol + '</text>',
    '<text x="70" y="266" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="20">' + name + '</text>',
    '<text x="70" y="318" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">' + xml(pnlHeading) + '</text>',
    '<text x="70" y="382" fill="' + accent + '" font-family="Arial,sans-serif" font-size="68" font-weight="800" letter-spacing="-3">' + xml(pnlLabel) + '</text>',
    '<rect x="72" y="415" width="190" height="44" rx="24" fill="' + accent + '" fill-opacity=".13" stroke="' + accent + '" stroke-opacity=".45"/><text x="167" y="444" fill="' + accent + '" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" font-weight="700">' + xml(roi) + ' ROI</text>',
    '<text x="70" y="500" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16">MINT</text><text x="70" y="528" fill="#dce7f5" font-family="monospace" font-size="16">' + (mint.length > 48 ? mint.slice(0, 48) + "…" : mint) + '</text>',
    '<rect x="660" y="205" width="450" height="345" rx="20" fill="#ffffff" fill-opacity=".045" stroke="#ffffff" stroke-opacity=".12"/><text x="700" y="250" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">POSITION BREAKDOWN</text>',
    '<text x="700" y="294" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">ENTRY PRICE</text><text x="1065" y="294" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(card.buyPriceUsd)) + '</text>',
    '<text x="700" y="340" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + priceLabel + '</text><text x="1065" y="340" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(priceValue)) + '</text>',
    '<text x="700" y="386" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">CAPITAL DEPLOYED</text><text x="1065" y="386" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(usd(card.investedUsd)) + '</text>',
    '<text x="700" y="432" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + valueLabel + '</text><text x="1065" y="432" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(valueText) + '</text>',
    '<text x="700" y="478" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + quantityLabel + '</text><text x="1065" y="478" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(quantity) + '</text>',
    '<text x="700" y="524" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">MARKET CAP</text><text x="1065" y="524" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(card.marketCapUsd == null ? "—" : usd(card.marketCapUsd)) + '</text>',
    '<path d="M70 575 H1130" stroke="#ffffff" stroke-opacity=".12"/><text x="70" y="610" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="15">ENTRY ' + xml(date(card.openedAt)) + ' · ' + timeLabel + ' ' + xml(timeValue) + '</text>',
    '<text x="1130" y="610" fill="#8fa5bf" text-anchor="end" font-family="Arial,sans-serif" font-size="15">' + signature + '</text>',
    '<text x="70" y="635" fill="#647a94" font-family="Arial,sans-serif" font-size="12">' + xml(card.cardId) + ' · ' + verification + '</text>',
    '</svg>',
  ].join("\n");
}
 + symbol + '</text>',
    '<text x="70" y="266" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="20">' + name + '</text>',
    '<text x="70" y="318" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">' + xml(pnlHeading) + '</text>',
    '<text x="70" y="382" fill="' + accent + '" font-family="Arial,sans-serif" font-size="68" font-weight="800" letter-spacing="-3">' + xml(pnlLabel) + '</text>',
    '<rect x="72" y="415" width="190" height="44" rx="24" fill="' + accent + '" fill-opacity=".13" stroke="' + accent + '" stroke-opacity=".45"/><text x="167" y="444" fill="' + accent + '" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" font-weight="700">' + xml(roi) + ' ROI</text>',
    '<text x="70" y="500" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16">MINT</text><text x="70" y="528" fill="#dce7f5" font-family="monospace" font-size="16">' + (mint.length > 48 ? mint.slice(0, 48) + "…" : mint) + '</text>',
    '<rect x="660" y="205" width="450" height="345" rx="20" fill="#ffffff" fill-opacity=".045" stroke="#ffffff" stroke-opacity=".12"/><text x="700" y="250" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">POSITION BREAKDOWN</text>',
    '<text x="700" y="294" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">ENTRY PRICE</text><text x="1065" y="294" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(card.buyPriceUsd)) + '</text>',
    '<text x="700" y="340" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + priceLabel + '</text><text x="1065" y="340" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(priceValue)) + '</text>',
    '<text x="700" y="386" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">CAPITAL DEPLOYED</text><text x="1065" y="386" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(usd(card.investedUsd)) + '</text>',
    '<text x="700" y="432" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + valueLabel + '</text><text x="1065" y="432" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(valueText) + '</text>',
    '<text x="700" y="478" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + quantityLabel + '</text><text x="1065" y="478" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(quantity) + '</text>',
    '<text x="700" y="524" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">MARKET CAP</text><text x="1065" y="524" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(card.marketCapUsd == null ? "—" : usd(card.marketCapUsd)) + '</text>',
    '<path d="M70 575 H1130" stroke="#ffffff" stroke-opacity=".12"/><text x="70" y="610" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="15">ENTRY ' + xml(date(card.openedAt)) + ' · ' + timeLabel + ' ' + xml(timeValue) + '</text>',
    '<text x="1130" y="610" fill="#8fa5bf" text-anchor="end" font-family="Arial,sans-serif" font-size="15">' + signature + '</text>',
    '<text x="70" y="635" fill="#647a94" font-family="Arial,sans-serif" font-size="12">' + xml(card.cardId) + ' · ' + verification + '</text>',
    '</svg>',
  ].join("\n");
}
 + symbol + '</text>',
    '<text x="70" y="266" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="20">' + name + '</text>',
    '<text x="70" y="318" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">' + xml(pnlHeading) + '</text>',
    '<text x="70" y="382" fill="' + accent + '" font-family="Arial,sans-serif" font-size="68" font-weight="800" letter-spacing="-3">' + xml(pnlLabel) + '</text>',
    '<rect x="72" y="415" width="190" height="44" rx="24" fill="' + accent + '" fill-opacity=".13" stroke="' + accent + '" stroke-opacity=".45"/><text x="167" y="444" fill="' + accent + '" text-anchor="middle" font-family="Arial,sans-serif" font-size="22" font-weight="700">' + xml(roi) + ' ROI</text>',
    '<text x="70" y="500" fill="#9fb1c8" font-family="Arial,sans-serif" font-size="16">MINT</text><text x="70" y="528" fill="#dce7f5" font-family="monospace" font-size="16">' + (mint.length > 48 ? mint.slice(0, 48) + "…" : mint) + '</text>',
    '<rect x="660" y="205" width="450" height="345" rx="20" fill="#ffffff" fill-opacity=".045" stroke="#ffffff" stroke-opacity=".12"/><text x="700" y="250" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16" letter-spacing="2">POSITION BREAKDOWN</text>',
    '<text x="700" y="294" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">ENTRY PRICE</text><text x="1065" y="294" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(card.buyPriceUsd)) + '</text>',
    '<text x="700" y="340" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + priceLabel + '</text><text x="1065" y="340" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(tokenPrice(priceValue)) + '</text>',
    '<text x="700" y="386" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">CAPITAL DEPLOYED</text><text x="1065" y="386" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(usd(card.investedUsd)) + '</text>',
    '<text x="700" y="432" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + valueLabel + '</text><text x="1065" y="432" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(valueText) + '</text>',
    '<text x="700" y="478" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">' + quantityLabel + '</text><text x="1065" y="478" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(quantity) + '</text>',
    '<text x="700" y="524" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="16">MARKET CAP</text><text x="1065" y="524" fill="#ffffff" text-anchor="end" font-family="Arial,sans-serif" font-size="21" font-weight="700">' + xml(card.marketCapUsd == null ? "—" : usd(card.marketCapUsd)) + '</text>',
    '<path d="M70 575 H1130" stroke="#ffffff" stroke-opacity=".12"/><text x="70" y="610" fill="#8fa5bf" font-family="Arial,sans-serif" font-size="15">ENTRY ' + xml(date(card.openedAt)) + ' · ' + timeLabel + ' ' + xml(timeValue) + '</text>',
    '<text x="1130" y="610" fill="#8fa5bf" text-anchor="end" font-family="Arial,sans-serif" font-size="15">' + signature + '</text>',
    '<text x="70" y="635" fill="#647a94" font-family="Arial,sans-serif" font-size="12">' + xml(card.cardId) + ' · ' + verification + '</text>',
    '</svg>',
  ].join("\n");
}
