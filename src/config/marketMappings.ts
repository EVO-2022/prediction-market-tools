import { MarketPairMapping } from '../types';

export const MARKET_MAPPINGS: MarketPairMapping[] = [
  // Current market mappings - system will also auto-discover markets
  // by matching similar questions between Polymarket and Kalshi
  {
    key: 'fed_rate_2025',
    displayName: 'Fed Rate Policy 2025',
    polymarketIdOrMatch: 'Fed rate',
    kalshiIdOrMatch: 'FED'
  },
  {
    key: 'inflation_cpi',
    displayName: 'US Inflation/CPI',
    polymarketIdOrMatch: 'CPI',
    kalshiIdOrMatch: 'CPI'
  },
  {
    key: 'unemployment',
    displayName: 'US Unemployment Rate',
    polymarketIdOrMatch: 'unemployment',
    kalshiIdOrMatch: 'UNEMPLOY'
  },
  {
    key: 'gdp_growth',
    displayName: 'US GDP Growth',
    polymarketIdOrMatch: 'GDP',
    kalshiIdOrMatch: 'GDP'
  },
  {
    key: 'stock_market',
    displayName: 'Stock Market Performance',
    polymarketIdOrMatch: 'S&P',
    kalshiIdOrMatch: 'SPX'
  }
];

