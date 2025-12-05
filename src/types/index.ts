export interface NormalizedMarket {
  id: string;
  source: 'polymarket' | 'kalshi';
  question: string;
  yesPrice: number | null;
  noPrice: number | null;
}

export interface MarketPairMapping {
  key: string;
  displayName: string;
  polymarketIdOrMatch: string;
  kalshiIdOrMatch: string;
}

export interface SpreadResult {
  key: string;
  displayName: string;
  polymarketYes: number | null;
  kalshiYes: number | null;
  spread: number | null;
  lastUpdated: string;
}

